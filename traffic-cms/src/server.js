const path = require('path')
const fs = require('fs')
const http = require('http')
const https = require('https')
require('dotenv').config({ path: path.join(__dirname, '..', '.env') })
const express = require('express')
const cors = require('cors')
const multer = require('multer')
const { validateConfig } = require('./validate')
const cos = require('./cos')
const { compressImage } = require('./imageCompress')
const dbMod = require('./db')
const configService = require('./services/configService')
const authService = require('./services/authService')
const jarService = require('./services/jarService')
const adminService = require('./services/adminService')
const commerceService = require('./services/commerceService')
const opsService = require('./services/opsService')
const mediaService = require('./services/mediaService')
const mediaUrl = require('./mediaUrl')

const app = express()
const PORT = process.env.PORT || 3100

/** yx.linyio.com 整站进本服务。/ldd 只转发到乐多多自己的云托管服务，不在这里处理业务。 */
function proxyLdd(req, res) {
  let target
  try {
    target = new URL(process.env.LDD_UPSTREAM || 'https://ldd-316843-10-1492159324.sh.run.tcloudbase.com')
  } catch (err) {
    res.status(500).type('text/plain').send('LDD_UPSTREAM 不正确')
    return
  }
  const lib = target.protocol === 'https:' ? https : http
  const headers = Object.assign({}, req.headers)
  delete headers.host
  delete headers.connection
  headers.host = target.host
  const proxyReq = lib.request({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port || (target.protocol === 'https:' ? 443 : 80),
    method: req.method,
    path: req.originalUrl || '/ldd',
    headers,
    timeout: 15000
  }, (proxyRes) => {
    const headers = Object.assign({}, proxyRes.headers)
    delete headers['content-disposition']
    res.writeHead(proxyRes.statusCode || 502, headers)
    proxyRes.pipe(res)
  })
  proxyReq.on('timeout', () => proxyReq.destroy(new Error('timeout')))
  proxyReq.on('error', (err) => {
    console.error('[ldd-proxy]', err && err.message)
    if (!res.headersSent) res.status(502).type('text/plain').send('乐多多服务暂时不可用')
  })
  req.pipe(proxyReq)
}
app.use('/ldd', proxyLdd)
const ROOT = path.join(__dirname, '..')

cos.ensureFolderTree()
if (typeof cos.warmWxGetauthAsync === 'function') cos.warmWxGetauthAsync()

// Node20 + deasync：未捕获超时会直接杀掉进程 → 云托管 502/503；只记日志不退出
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err && err.stack ? err.stack : err)
})
process.on('unhandledRejection', (err) => {
  const msg = String((err && err.message) || err || '')
  // SyncGate 满时偶发 Promise 未接：降噪，避免误判成进程级故障
  if (/DB_BUSY|sync gate full|DB timeout|circuit open/i.test(msg)) {
    console.warn('[unhandledRejection:busy]', msg)
    return
  }
  console.error('[unhandledRejection]', err && err.stack ? err.stack : err)
})

/**
 * 库初始化放到 listen 之后，且用 openAsync（无 deasync）。
 * 同步 DDL + deasync 会在 Node20 打崩进程 → Liveness connection refused。
 */
let dbBooted = false
let dbBooting = false
async function bootDb(attempt = 1) {
  if (dbBooted || dbBooting) return
  dbBooting = true
  try {
    await dbMod.openAsync()
    try {
      await require('./warmSchemas').warmAllSchemasAsync()
    } catch (e) {
      console.warn('[boot] warmSchemas', e && e.message)
    }
    try {
      await require('./services/configService').warmPublishedAsync()
    } catch (e) {
      console.warn('[boot] published warm', e && e.message)
    }
    try {
      await require('./services/opsService').getOpsAsync()
    } catch (e) {
      console.warn('[boot] ops warm', e && e.message)
    }
    // MySQL 禁止 boot 再跑 seedIfEmpty→deasync（会 Abort）；表已在 warmSchemas，商品由运营台维护
    if (dbMod.DIALECT !== 'mysql') {
      try {
        await dbMod.runSync(() => adminService.seedIfEmpty())
      } catch (e) {
        console.warn('[boot] seedIfEmpty', e && e.message)
      }
    } else if (typeof adminService.markSeedDone === 'function') {
      adminService.markSeedDone()
    }
    dbBooted = true
    dbBooting = false
    console.log('[boot] db ready (async warm + stability kernel)')
    // 方案B：启动后自动写入微信订单详情 path / 发货消息跳转（失败仅打日志）
    setTimeout(() => {
      require('./services/wxShippingService')
        .ensureMsgJumpPath({ force: true })
        .then((r) => console.log('[boot] wx order path', JSON.stringify(r && { ok: r.ok, skipped: r.skipped })))
        .catch((e) => console.warn('[boot] wx order path', e && e.message))
    }, 2500)
  } catch (e) {
    dbBooting = false
    console.error('[db] 启动失败(将重试，不退出进程):', e && e.message)
    const delay = Math.min(60000, 3000 * Math.max(1, attempt))
    setTimeout(() => {
      bootDb(attempt + 1).catch(() => {})
    }, delay)
  }
}

// 须大于 DB 查询超时，让 SQL 先失败返回，而不是 HTTP 先砍导致 SyncGate 槽位泄漏观感
const REQUEST_TIMEOUT_MS = Math.max(8000, Number(process.env.CMS_REQUEST_TIMEOUT_MS || 25000))
let _httpServer = null
let _shuttingDown = false

app.use(cors())
app.use(
  express.json({
    limit: '4mb',
    verify: (req, _res, buf) => {
      if (
        req.originalUrl &&
        (req.originalUrl.includes('/pay/wx/notify') || req.originalUrl.includes('/pay/wx/refund-notify'))
      ) {
        req.rawBody = buf
      }
    },
  })
)
/** 业务 API 墙钟超时：快速 503，不拖死事件循环 */
app.use((req, res, next) => {
  if (_shuttingDown) {
    return fail(res, 503, '服务重启中，请稍后')
  }
  const path = req.path || ''
  if (path === '/ping' || path === '/ready' || path === '/') return next()
  if (!path.startsWith('/api/')) return next()
  const timer = setTimeout(() => {
    if (res.headersSent) return
    console.warn('[api:timeout]', req.method, req.path)
    fail(res, 503, '请求超时，请稍后重试')
  }, REQUEST_TIMEOUT_MS)
  const clear = () => clearTimeout(timer)
  res.on('finish', clear)
  res.on('close', clear)
  next()
})
app.use('/uploads', express.static(cos.UPLOAD_ROOT))
/** 运营台入口：/qmyx/（不用 /admin，避免与 linyitech.cloud 其他项目冲突） */
app.use('/qmyx', express.static(path.join(ROOT, 'public/admin')))
/** 年会抽奖：主办方后台 + PC 大屏 */
app.use('/gala-admin', express.static(path.join(ROOT, 'public/gala-admin')))
app.use('/gala-screen', express.static(path.join(ROOT, 'public/gala-screen')))
/** SOQI 神气能量氧身馆高保真原型 */
app.use('/soqi', express.static(path.join(ROOT, 'public/soqi')))
app.get('/soqi', (_req, res) => {
  res.redirect(301, '/soqi/')
})
/** 悦生活方案高保真原型（单文件，资源内嵌 data URI） */
app.use('/sc', express.static(path.join(ROOT, 'public/sc')))
app.get('/sc', (_req, res) => {
  res.redirect(301, '/sc/')
})
/** 美业品牌示意 H5 原型：小程序端 + 管理后台 */
app.use('/my', express.static(path.join(ROOT, 'public/my')))
app.get('/my', (_req, res) => {
  res.redirect(301, '/my/')
})
app.get(['/admin', '/admin/'], (_req, res) => {
  res.redirect(301, '/qmyx/')
})

/** 调查问卷移动端 H5：/s/:token */
app.get('/s/:token', (req, res) => {
  try {
    const html = require('./services/surveyService').renderPublicPageHtml(req.params.token)
    res.setHeader('Cache-Control', 'no-store')
    res.type('html').send(html)
  } catch (e) {
    res.status(500).type('html').send(`<!DOCTYPE html><html><body>${String((e && e.message) || 'error')}</body></html>`)
  }
})

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
})

function baseUrl(req) {
  const host = req.get('host')
  const proto = req.protocol || 'http'
  return `${proto}://${host}`
}

function ok(res, data, msg = 'ok') {
  res.json({ code: 0, msg, data })
}

function fail(res, code, msg, data = null) {
  res.status(code >= 400 && code < 600 ? code : 400).json({ code, msg, data })
}

function qrFileName(kind, id, title) {
  const safe = String(title || '')
    .replace(/[\\/:*?"<>|\r\n]/g, '_')
    .trim()
    .slice(0, 40)
  return `${kind}-${id}${safe ? '-' + safe : ''}.png`
}

/** 活动 a=编号 → 活动详情；投票 v=编号 → 投票主页。scene 最长 32。对外码固定正式版。 */
async function sendEntryQr(res, { kind, id, title }) {
  const vote = kind === 'vote'
  const scene = `${vote ? 'v' : 'a'}=${id}`.slice(0, 32)
  const page = vote ? 'pages/vote/home' : 'pages/activity/detail'
  const wxAuth = require('./services/wxAuth')
  // 运营台「下载二维码」发给用户扫：必须正式版；仅当正式版接口失败时再降级（少见）
  let buf
  let usedEnv = 'release'
  const prefer = ['release', 'trial', 'develop']
  let lastErr
  for (const envVersion of prefer) {
    try {
      buf = await wxAuth.getWxaCodeUnlimited({ scene, page, envVersion })
      usedEnv = envVersion
      break
    } catch (e) {
      lastErr = e
      console.warn('[qr]', kind, id, envVersion, e && e.message)
    }
  }
  if (!buf) throw lastErr || new Error('生成二维码失败')
  if (usedEnv !== 'release') {
    console.warn('[qr]', kind, id, `正式版不可用，已降级为 ${usedEnv}；请确认小程序已发布正式版`)
  }
  const filename = qrFileName(vote ? 'vote' : 'activity', id, title)
  res.status(200)
  res.set('Content-Type', 'image/png')
  res.set('Cache-Control', 'private, no-store')
  res.set('X-Wx-Env-Version', usedEnv)
  res.set(
    'Content-Disposition',
    `attachment; filename="${vote ? 'vote' : 'activity'}-${id}.png"; filename*=UTF-8''${encodeURIComponent(filename)}`
  )
  res.end(buf)
}

function isBusyError(e) {
  if (!e) return false
  if (e.code === 'DB_BUSY' || e.code === 'DB_TIMEOUT') return true
  const msg = String(e.message || '')
  return /DB_BUSY|DB timeout|circuit open|sync gate full/i.test(msg)
}

/** 同步业务包装：把 deasync/SQL 异常收成 JSON，避免 Express 默认 HTML 500 */
function wrap(handler) {
  return (req, res, next) => {
    try {
      const out = handler(req, res, next)
      if (out && typeof out.then === 'function') {
        out.catch((e) => {
          console.error('[api]', req.method, req.path, e && e.message)
          if (res.headersSent) return
          if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
          fail(res, 500, (e && e.message) || '服务器错误')
        })
      }
    } catch (e) {
      console.error('[api]', req.method, req.path, e && e.message)
      if (res.headersSent) return
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || '服务器错误')
    }
  }
}

/** 运营台仍含同步 SQL 的入口：干净栈 runSync，忙则 503，不与 C 端抢死 SyncGate */
function adminSync(handler) {
  return wrap(async (req, res) => {
    await dbMod.runSync(() => handler(req, res))
  })
}

const cmsAuth = require('./services/cmsAuthService')

/** 运营台鉴权：除 login 外全部要求 CMS Bearer；有映射则校验模块权限 */
app.use('/api/traffic/v1/admin', (req, res, next) => {
  const p = String(req.path || '')
  if (req.method === 'POST' && /^\/auth\/login\/?$/.test(p)) return next()
  const run = () => {
    const admin = cmsAuth.requireCmsAdmin(req)
    const mod = cmsAuth.moduleForAdminPath('/api/traffic/v1/admin' + p)
    if (mod) cmsAuth.assertModule(admin, mod)
  }
  Promise.resolve()
    .then(() => dbMod.runSync(run))
    .then(() => next())
    .catch((e) => {
      if (res.headersSent) return
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      const st = Number(e && e.status) || 401
      fail(res, st, (e && e.message) || '未授权')
    })
})

app.post(
  '/api/traffic/v1/admin/auth/login',
  adminSync((req, res) => {
    try {
      ok(res, cmsAuth.login(req.body || {}))
    } catch (e) {
      fail(res, 401, (e && e.message) || '登录失败')
    }
  })
)

app.post(
  '/api/traffic/v1/admin/auth/logout',
  adminSync((req, res) => {
    ok(res, cmsAuth.logout(req.cmsToken || cmsAuth.extractBearer(req)))
  })
)

app.get(
  '/api/traffic/v1/admin/auth/me',
  adminSync((req, res) => {
    ok(res, {
      admin: req.cmsAdmin || cmsAuth.me(cmsAuth.extractBearer(req)),
      modules: cmsAuth.listModulesCatalog(),
    })
  })
)

app.post(
  '/api/traffic/v1/admin/auth/password',
  adminSync((req, res) => {
    try {
      const admin = req.cmsAdmin
      ok(res, cmsAuth.changeOwnPassword(admin && admin.id, req.body || {}))
    } catch (e) {
      fail(res, 400, (e && e.message) || '改密失败')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/modules',
  adminSync((_req, res) => {
    ok(res, cmsAuth.listModulesCatalog())
  })
)

app.get(
  '/api/traffic/v1/admin/staff',
  adminSync((req, res) => {
    ok(res, cmsAuth.listAdmins(req.cmsAdmin, { kind: req.query && req.query.kind }))
  })
)

app.get(
  '/api/traffic/v1/admin/organizations',
  adminSync((req, res) => {
    ok(res, cmsAuth.listOrganizations(req.cmsAdmin))
  })
)

app.post(
  '/api/traffic/v1/admin/organizations',
  adminSync((req, res) => {
    try {
      ok(res, cmsAuth.createOrganization(req.body || {}, req.cmsAdmin))
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '创建失败')
    }
  })
)

app.patch(
  '/api/traffic/v1/admin/organizations/:id',
  adminSync((req, res) => {
    try {
      ok(res, cmsAuth.updateOrganization(req.params.id, req.body || {}, req.cmsAdmin))
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '更新失败')
    }
  })
)

app.delete(
  '/api/traffic/v1/admin/organizations/:id',
  adminSync((req, res) => {
    try {
      ok(res, cmsAuth.deleteOrganization(req.params.id, req.cmsAdmin))
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '删除失败')
    }
  })
)

/** 系统设置 · B端公司维护（非运营组织 + /qmyx 账号，仅本组织活动） */
app.get(
  '/api/traffic/v1/admin/bend-users',
  adminSync((req, res) => {
    try {
      ok(res, cmsAuth.listBendUsers(req.cmsAdmin))
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '加载失败')
    }
  })
)

app.post(
  '/api/traffic/v1/admin/bend-users',
  adminSync((req, res) => {
    try {
      ok(res, cmsAuth.createBendUser(req.body || {}, req.cmsAdmin))
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '创建失败')
    }
  })
)

app.post(
  '/api/traffic/v1/admin/staff',
  adminSync((req, res) => {
    try {
      ok(res, cmsAuth.createAdmin(req.body || {}, req.cmsAdmin))
    } catch (e) {
      fail(res, 400, (e && e.message) || '创建失败')
    }
  })
)

app.patch(
  '/api/traffic/v1/admin/staff/:id',
  adminSync((req, res) => {
    try {
      ok(res, cmsAuth.updateAdmin(req.params.id, req.body || {}, req.cmsAdmin))
    } catch (e) {
      fail(res, 400, (e && e.message) || '更新失败')
    }
  })
)

app.delete(
  '/api/traffic/v1/admin/staff/:id',
  adminSync((req, res) => {
    try {
      ok(res, cmsAuth.deleteAdmin(req.params.id, req.cmsAdmin))
    } catch (e) {
      fail(res, 400, (e && e.message) || '删除失败')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/roles',
  adminSync((req, res) => {
    ok(res, cmsAuth.listRoles(req.cmsAdmin))
  })
)

app.post(
  '/api/traffic/v1/admin/roles',
  adminSync((req, res) => {
    try {
      ok(res, cmsAuth.createRole(req.body || {}, req.cmsAdmin))
    } catch (e) {
      fail(res, 400, (e && e.message) || '创建失败')
    }
  })
)

app.patch(
  '/api/traffic/v1/admin/roles/:id',
  adminSync((req, res) => {
    try {
      ok(res, cmsAuth.updateRole(req.params.id, req.body || {}, req.cmsAdmin))
    } catch (e) {
      fail(res, 400, (e && e.message) || '更新失败')
    }
  })
)

app.delete(
  '/api/traffic/v1/admin/roles/:id',
  adminSync((req, res) => {
    try {
      ok(res, cmsAuth.deleteRole(req.params.id, req.cmsAdmin))
    } catch (e) {
      fail(res, 400, (e && e.message) || '删除失败')
    }
  })
)

function authToken(req) {
  const h = req.get('authorization') || ''
  return h.startsWith('Bearer ') ? h.slice(7) : req.query.token || (req.body && req.body.token)
}

function authUser(req) {
  // 优先用全局 async 预取；MySQL 冷 token 禁止再走 sync userFromToken（会抢 SyncGate）
  if (req && req.authResolved) return req.authUserId || null
  if (dbMod.DIALECT === 'mysql') return null
  return authService.userFromToken(authToken(req))
}

function requireUser(req, res) {
  // 库抖动时 prefetch 会置 authDbError；绝不能当成「未登录」返回 401（小程序会清 token）
  if (req && req.authDbError) {
    fail(res, 503, '服务繁忙，请稍后')
    return null
  }
  const uid = authUser(req)
  if (!uid) {
    fail(res, 401, '未登录或 token 无效')
    return null
  }
  try {
    authService.touchActive(uid)
  } catch (_) {}
  return uid
}

/** async 路由：鉴权走 queryAsync，不抢 SyncGate */
async function requireUserAsync(req, res) {
  if (req && req.authDbError) {
    fail(res, 503, '服务繁忙，请稍后')
    return null
  }
  let uid = null
  try {
    uid =
      req && req.authResolved
        ? req.authUserId || null
        : await authService.userFromTokenAsync(authToken(req))
  } catch (e) {
    const dbDown =
      (e && e.code === 'AUTH_DB_UNAVAILABLE') ||
      /timeout|DB_BUSY|ECONN|AUTH_DB/i.test(String((e && e.message) || ''))
    if (dbDown) {
      fail(res, 503, '服务繁忙，请稍后')
      return null
    }
    fail(res, 401, '未登录或 token 无效')
    return null
  }
  if (!uid) {
    fail(res, 401, '未登录或 token 无效')
    return null
  }
  try {
    authService.touchActive(uid)
  } catch (_) {}
  return uid
}

/**
 * 统一异步鉴权预取：
 * - 有 token 的 API 请求在进入旧同步 handler 前先 queryAsync 校验并写入 req。
 * - requireUser 因而只读 req/内存，MySQL 冷 token 不再触发 deasync。
 * - 无 token 的公开接口直接放行，不增加数据库查询。
 * - 年会签到/弹幕挂在 /api/gala/v1，必须与 traffic 共用预取，否则云托管 MySQL 下 requireUser 恒空 → 401。
 */
function prefetchAuth(req, _res, next) {
  const token = authToken(req)
  if (!token) {
    req.authResolved = true
    req.authUserId = null
    req.authDbError = false
    return next()
  }
  authService
    .userFromTokenAsync(token)
    .then((uid) => {
      req.authResolved = true
      req.authUserId = uid || null
      req.authDbError = false
      next()
    })
    .catch((e) => {
      const dbDown =
        (e && e.code === 'AUTH_DB_UNAVAILABLE') ||
        /timeout|DB_BUSY|ECONN|ENOTFOUND|AUTH_DB/i.test(String((e && e.message) || ''))
      console.warn('[auth] prefetch', e && e.message)
      if (dbDown) {
        // 库抖动时绝不能写成「未登录」，否则小程序会清 token 天天重登
        req.authResolved = true
        req.authUserId = null
        req.authDbError = true
      } else {
        req.authResolved = true
        req.authUserId = null
        req.authDbError = false
      }
      next()
    })
}
app.use('/api/traffic/v1', prefetchAuth)
app.use('/api/gala/v1', prefetchAuth)

/** 探针专用：不碰 DB，保证容器能先变 Ready */
app.get('/ping', (_req, res) => {
  let wxAuth = null
  try {
    const wx = require('./services/wxAuth')
    wxAuth = {
      stamp: wx.BUILD_STAMP,
      cloud: wx.inCloudContainer(),
      openApi: wx.openApiBase(),
    }
  } catch (_) {}
  const stab = typeof dbMod.getStabilityStats === 'function' ? dbMod.getStabilityStats() : null
  ok(res, {
    status: 'ok',
    service: 'traffic-cms',
    dbBooted,
    shuttingDown: _shuttingDown,
    cosMode: cos.MODE,
    cos: typeof cos.cosDiag === 'function' ? cos.cosDiag() : { mode: cos.MODE },
    dialect: dbMod.DIALECT,
    db: dbMod.DIALECT === 'mysql' ? process.env.DB_NAME || 'travel_clothes' : dbMod.DB_PATH,
    build: process.env.BUILD_ID || process.env.GIT_COMMIT || 'async-hotpath-v54',
    // 与控制台 BUILD_ID 解耦：镜像里写死，用来确认是否真的拉到了本轮代码（env 常卡在旧 v41）
    codeStamp: 'campus-partner-20261210',
    deasync: !!dbMod.ALLOW_DEASYNC,
    syncWorker: !!(dbMod.USE_SYNC_WORKER || (dbMod.DIALECT === 'mysql' && !dbMod.ALLOW_DEASYNC)),
    // 容器是否刚被拉起/重启：网关 502 多半对应 uptime 很小的新实例，便于区分「代码错」与「冷启」
    pid: process.pid,
    uptimeSec: Math.round(process.uptime()),
    startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    wxAuth,
    stability: stab,
  })
})

/** 就绪：库已 boot、schema 已暖、熔断未开（云托管可选用；Liveness 仍用 /ping） */
app.get('/ready', (_req, res) => {
  const circuitOpen = typeof dbMod.isCircuitOpen === 'function' && dbMod.isCircuitOpen()
  const schemasWarmed =
    typeof dbMod.isSchemasWarmed === 'function' ? dbMod.isSchemasWarmed() : true
  if (!dbBooted || !schemasWarmed || circuitOpen || _shuttingDown) {
    return res.status(503).json({
      code: 503,
      msg: !dbBooted
        ? 'db booting'
        : !schemasWarmed
          ? 'schemas warming'
          : circuitOpen
            ? 'circuit open'
            : 'shutting down',
      data: { dbBooted, schemasWarmed, circuitOpen, shuttingDown: _shuttingDown },
    })
  }
  ok(res, { ready: true, dbBooted: true, schemasWarmed: true })
})

/** 主动探测云托管 getauth（发布 1～2 分钟后再打；启动瞬间失败属正常） */
app.get('/api/traffic/v1/admin/cos-probe', async (_req, res) => {
  try {
    if (typeof cos.probeWxGetauth !== 'function') {
      return fail(res, 500, '当前版本不支持 cos-probe')
    }
    const data = await cos.probeWxGetauth()
    ok(res, data, data.ok ? 'getauth ok' : 'getauth fail')
  } catch (e) {
    fail(res, 500, e.message || 'cos-probe 失败')
  }
})

/** 轻量版本探测 —— 前端缓存失效依据；库未就绪时走文件/内存，禁止 deasync 挂死 */
app.get('/api/traffic/v1/meta', async (req, res) => {
  try {
    const m = await configService.metaAsync(baseUrl(req))
    if (!m) return fail(res, 503, '尚未发布配置')
    ok(res, m)
  } catch (e) {
    console.warn('[meta]', e && e.message)
    fail(res, 503, (e && e.message) || 'meta 暂不可用')
  }
})

/** 小程序启动：全量壳层；?version= 相同则 304 */
app.get(
  '/api/traffic/v1/bootstrap',
  wrap(async (req, res) => {
    const published =
      (await configService.getPublishedAsync().catch(() => null)) ||
      configService.loadPublishedFromFile()
    if (!published) return fail(res, 503, '尚未发布配置')
    const degraded = published.__source === 'file-fallback'
    const clientVer = String(req.query.version || '')
    if (!degraded && clientVer && clientVer === String(published.version)) {
      return res.status(200).json({
        code: 304,
        msg: 'not modified',
        data: {
          version: published.version,
          publishedAt: published.publishedAt,
          unchanged: true,
        },
      })
    }
    const cfg = configService.absolutize(published)
    delete cfg.__source
    // 首屏必须先返回：这里禁止 runSync/deasync。catalog 由 /catalog 独立刷新。
    const catalog = cfg.catalog || { products: [], gifts: [], lottery: null }
    cfg.catalog = catalog
    if (!cfg.game) cfg.game = {}
    if (!cfg.game.lottery) cfg.game.lottery = catalog.lottery
    // 异步预热首屏常见图，不改 URL
    try {
      mediaService.warmKeysAsync(mediaService.collectKeysFromValue({ pages: cfg.pages, catalog }))
    } catch (_) {}
    let risk = null
    const economy = (cfg.game && cfg.game.economy) || null
    let lotteryRules = null
    try {
      const ops = require('./services/opsService')
      // 先 async 预热 ops，再拼汉服节票价——避免启动链路 deasync 超时冒泡成「汉服节」报错
      const full = await ops.getOpsAsync()
      // 下列衍生函数内部仍有同步统计查询；bootstrap 只发已加载配置，禁止 deasync。
      risk = full.risk || null
      cfg.risk = risk
      lotteryRules = cfg.lotteryRules || null
      const festPrices = (full.festival && full.festival.prices) || {}
      cfg.ops = {
        ...(cfg.ops || {}),
        homePopup: full.homePopup || {},
        monetize: full.monetize || {},
        demoActivityFeed: !!full.demoActivityFeed,
        festival: {
          registerEnabled: full.festival == null || full.festival.registerEnabled !== false,
          prices: festPrices,
        },
      }
    } catch (e) {
      console.warn('[bootstrap] ops/festival', e && e.message)
    }
    ok(res, {
      config: cfg,
      catalog,
      risk,
      economy,
      lotteryRules,
      degraded,
      meta: configService.metaFromPub(published, baseUrl(req)),
      platform: req.query.platform || 'mp-weixin',
      channel: req.query.channel || 'organic',
    })
  })
)

app.get(
  '/api/traffic/v1/config/:pageKey',
  wrap(async (req, res) => {
    const published = await configService.getPublishedAsync()
    if (!published) return fail(res, 503, '尚未发布配置')
    const page = published.pages && published.pages[req.params.pageKey]
    if (!page) return fail(res, 404, 'page 不存在')
    const slice = configService.absolutize({
      version: published.version,
      brand: published.brand,
      pageKey: req.params.pageKey,
      page,
      dicts: published.dicts,
      assets: published.assets,
      copy: published.copy,
      game: published.game,
    })
    ok(res, slice)
  })
)

app.get(
  '/api/traffic/v1/assets/manifest',
  wrap(async (req, res) => {
    const [man, m] = await Promise.all([
      configService.assetManifestAsync(),
      configService.metaAsync(baseUrl(req)),
    ])
    ok(res, { ...man, meta: m })
  })
)

/** 登录（多端 code → token） */
app.get(
  '/api/traffic/v1/legal',
  wrap(async (_req, res) => {
    ok(res, await require('./services/legalService').listPublicAsync())
  })
)

app.get(
  '/api/traffic/v1/legal/:docId',
  wrap(async (req, res) => {
    const doc = await require('./services/legalService').getPublicAsync(req.params.docId)
    if (!doc) return fail(res, 404, '协议不存在')
    ok(res, doc)
  })
)

/**
 * 微信登录。
 * 注意：自定义域 yx.linyio.com 上 POST /auth/login 会被网关挂死（0 字节超时），
 * 故同时挂 /auth/session 供 HTTPS 回退；callContainer 两条都可用。
 */
async function handleAuthLogin(req, res) {
  try {
    const body = req.body || {}
    // 云托管 callContainer 会注入 x-wx-openid / x-wx-unionid
    const cloudOpenid =
      req.get('x-wx-openid') || req.get('X-WX-OPENID') || body.cloudOpenid || ''
    const cloudUnionid =
      req.get('x-wx-unionid') || req.get('X-WX-UNIONID') || body.cloudUnionid || ''
    const data = await authService.login({
      platform: body.platform || 'mp-weixin',
      code: body.code || '',
      inviteCode: body.inviteCode || body.invite || '',
      channel: body.channel || '',
      nickName: body.nickName || body.nickname || '',
      avatarUrl: body.avatarUrl || body.avatar_url || '',
      gender: body.gender || '',
      cloudOpenid,
      cloudUnionid,
      agreeLegal: body.agreeLegal,
      tosVersion: body.tosVersion,
      privacyVersion: body.privacyVersion,
    })
    ok(res, data)
  } catch (e) {
    console.error('[auth/login]', e && e.message)
    if (isBusyError(e) || /timeout|DB wall|AUTH_DB|繁忙/i.test(String((e && e.message) || ''))) {
      return fail(res, 503, '服务繁忙，请稍后')
    }
    fail(res, 400, e.message || '登录失败')
  }
}

app.post('/api/traffic/v1/auth/login', handleAuthLogin)
app.post('/api/traffic/v1/auth/session', handleAuthLogin)

app.post('/api/traffic/v1/auth/logout', (req, res) => {
  const h = req.get('authorization') || ''
  const token = h.startsWith('Bearer ') ? h.slice(7) : (req.body && req.body.token) || ''
  authService.revokeToken(token)
  ok(res, { ok: true })
})

/** 年会抽奖 API（独立账号体系） */
try {
  require('./galaRoutes').mountGalaRoutes(app, {
    wrap,
    ok,
    fail,
    authToken,
    requireUser,
    requireUserAsync,
    upload,
    baseUrl,
  })
} catch (e) {
  console.warn('[boot] galaRoutes', e && e.message)
}

app.post(
  '/api/traffic/v1/auth/profile',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const body = req.body || {}
    const data = await authService.updateProfile(uid, {
      nickName: body.nickName || body.nickname,
      avatarUrl: body.avatarUrl || body.avatar_url,
      gender: body.gender,
      province: body.province,
      city: body.city,
      district: body.district,
    })
    ok(res, data)
  })
)

/** 小程序上传头像（base64），写入 COS/本地并回写 profile */
app.post(
  '/api/traffic/v1/me/avatar',
  wrap(async (req, res) => {
  const uid = await requireUserAsync(req, res)
  if (!uid) return
  try {
    const body = req.body || {}
    const raw = String(body.base64 || body.data || '')
    if (!raw) return fail(res, 400, '缺少头像数据')
    const m = raw.match(/^data:([^;]+);base64,(.+)$/) || []
    const mime = String(body.mime || m[1] || 'image/jpeg').slice(0, 64)
    const b64 = m[2] || raw.replace(/^data:[^;]+;base64,/, '')
    const buffer = Buffer.from(b64, 'base64')
    if (!buffer.length || buffer.length > 2 * 1024 * 1024) {
      return fail(res, 400, '头像过大或无效')
    }
    const compressed = await compressImage(buffer, mime)
    const ext = compressed.mime === 'image/webp' ? 'webp' : compressed.mime === 'image/png' ? 'png' : 'jpg'
    const key = `qmyx/avatars/u${uid}_${Date.now()}.${ext}`
    const put = await cos.putObject({
      key,
      buffer: compressed.buffer,
      mime: compressed.mime,
      originalName: `avatar.${ext}`,
    })
    const storagePath = mediaUrl.toStoragePath(put.path) || `/uploads/${put.cosKey}`
    // COS await 之后禁止直接 deasync；updateProfile 内部已 setImmediate
    const data = await authService.updateProfile(uid, { avatarUrl: storagePath })
    ok(res, { ...data, path: storagePath, cosKey: put.cosKey })
  } catch (e) {
    console.error('[me/avatar]', e && e.message)
    fail(res, 500, e.message || '头像上传失败')
  }
  })
)

app.get('/api/traffic/v1/auth/wx-meta', (_req, res) => {
  const cfg = authService.wxConfig()
  ok(res, {
    appId: cfg.appId,
    secretConfigured: !!cfg.secret,
    allowDemo: cfg.allowDemo,
  })
})

app.get(
  '/api/traffic/v1/me',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const data = await authService.meAsync(uid)
    if (!data) return fail(res, 404, '用户不存在')
    ok(res, data)
  })
)

app.get(
  '/api/traffic/v1/jar/state',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const st = await dbMod.runSync(() => jarService.getState(uid))
      if (!st) return fail(res, 404, '罐子不存在')
      ok(res, st)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'jar state failed')
    }
  })
)

function jarActionRoute(fn) {
  return wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const actionId = (req.body && req.body.actionId) || ''
    if (!actionId) return fail(res, 400, '缺少 actionId')
    try {
      const r = await dbMod.runSync(() => fn(uid, actionId, req.body || {}))
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'jar action failed')
    }
  })
}

app.post('/api/traffic/v1/jar/harvest', jarActionRoute((uid, actionId) => jarService.harvest(uid, actionId)))
app.post('/api/traffic/v1/jar/water', jarActionRoute((uid, actionId) => jarService.water(uid, actionId)))
app.post(
  '/api/traffic/v1/jar/fertilize',
  jarActionRoute((uid, actionId) => jarService.fertilize(uid, actionId))
)
app.post('/api/traffic/v1/jar/light', jarActionRoute((uid, actionId) => jarService.light(uid, actionId)))
app.post(
  '/api/traffic/v1/jar/clear-event',
  jarActionRoute((uid, actionId) => jarService.clearEvent(uid, actionId))
)
app.post('/api/traffic/v1/jar/redeem', jarActionRoute((uid, actionId) => jarService.redeem(uid, actionId)))

app.get('/api/traffic/v1/admin/tree-defaults', (_req, res) => {
  ok(res, require('./services/treeDefaults').defaultTreeConfig())
})

/** 能量树：吸收今日营养 / 种种子 / 收果 / 偷好友树上营养 */
app.post(
  '/api/traffic/v1/jar/claim-drop',
  jarActionRoute((uid, actionId) => require('./services/treeService').claimOwnDrop(uid, actionId))
)

app.post(
  '/api/traffic/v1/jar/plant',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const actionId = (req.body && req.body.actionId) || ''
    const seedId = (req.body && req.body.seedId) || ''
    if (!actionId) return fail(res, 400, '缺少 actionId')
    if (!seedId) return fail(res, 400, '缺少 seedId')
    try {
      const r = await dbMod.runSync(() =>
        require('./services/treeService').plantSeed(uid, seedId, actionId)
      )
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'plant failed')
    }
  })
)

app.post(
  '/api/traffic/v1/jar/harvest-fruit',
  jarActionRoute((uid, actionId) => require('./services/treeService').harvestFruit(uid, actionId))
)

app.post(
  '/api/traffic/v1/friends/steal-nutrition',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const friendId = Number((req.body && req.body.friendId) || 0)
    const actionId = (req.body && req.body.actionId) || ''
    if (!friendId) return fail(res, 400, '缺少 friendId')
    if (!actionId) return fail(res, 400, '缺少 actionId')
    try {
      const r = await dbMod.runSync(() =>
        require('./services/treeService').stealNutrition(uid, friendId, actionId)
      )
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'steal nutrition failed')
    }
  })
)

app.get(
  '/api/traffic/v1/jar/feed',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, await dbMod.runSync(() => jarService.feed(uid)))
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'feed failed')
    }
  })
)

app.post(
  '/api/traffic/v1/jar/feed/read',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, await dbMod.runSync(() => jarService.markFeedRead(uid)))
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'feed read failed')
    }
  })
)

app.post(
  '/api/traffic/v1/subscribe/grant',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const saved = await dbMod.runSync(() => {
        const s = jarService.saveSubscribe(uid, (req.body && req.body.grants) || [])
        try {
          const st = jarService.getState(uid)
          require('./services/subscribeService').scheduleFromJar(uid, st)
        } catch (_) {}
        return s
      })
      ok(res, saved)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'subscribe grant failed')
    }
  })
)
/** P0：签到账本 */
app.post(
  '/api/traffic/v1/checkin',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const r = await dbMod.runSync(() => require('./services/checkinService').checkin(uid))
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'checkin failed')
    }
  })
)

app.get(
  '/api/traffic/v1/checkin/status',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const data = await require('./services/checkinService').statusAsync(uid)
    ok(res, data)
  })
)

/** P0：好友 / 偷 / 助力 */
app.get(
  '/api/traffic/v1/friends',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, await dbMod.runSync(() => require('./services/socialService').listFriends(uid)))
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'friends failed')
    }
  })
)

app.post(
  '/api/traffic/v1/friends/steal',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const friendId = Number((req.body && req.body.friendId) || 0)
    const actionId = (req.body && req.body.actionId) || ''
    if (!friendId) return fail(res, 400, '缺少 friendId')
    try {
      const r = await dbMod.runSync(() =>
        require('./services/socialService').steal(uid, friendId, actionId)
      )
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'steal failed')
    }
  })
)

app.post(
  '/api/traffic/v1/friends/help',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const friendId = Number((req.body && req.body.friendId) || 0)
    const actionId = (req.body && req.body.actionId) || ''
    if (!friendId) return fail(res, 400, '缺少 friendId')
    try {
      const r = await dbMod.runSync(() =>
        require('./services/socialService').help(uid, friendId, actionId)
      )
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'help failed')
    }
  })
)
/** P1：邀请摘要 / 解冻 */
/** 登录前校验邀请码（无需登录） */
app.get(
  '/api/traffic/v1/invite/check',
  wrap(async (req, res) => {
    const code = (req.query && (req.query.code || req.query.invite)) || ''
    ok(res, await require('./services/inviteService').checkCodeAsync(code))
  })
)

app.get(
  '/api/traffic/v1/invite/summary',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, await require('./services/inviteService').summaryAsync(uid))
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'invite summary failed')
    }
  })
)

app.get(
  '/api/traffic/v1/invite/invitees',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const page = Number((req.query && req.query.page) || 1)
      const pageSize = Number((req.query && req.query.pageSize) || 50)
      ok(
        res,
        await require('./services/inviteService').listInviteesForClientAsync(uid, { page, pageSize })
      )
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'invite invitees failed')
    }
  })
)

app.get(
  '/api/traffic/v1/invite/qrcode',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const force = req.query.force === '1' || req.query.force === 'true'
      const r = await require('./services/inviteService').getInviteQrcode(uid, { force })
      if (!r.ok && !r.inviteCode) return fail(res, 400, r.msg || '生成失败')
      ok(res, r)
    } catch (e) {
      fail(res, 500, e.message || '生成小程序码失败')
    }
  })
)

app.post(
  '/api/traffic/v1/invite/unlock',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, await dbMod.runSync(() => require('./services/inviteService').unlockDue(uid)))
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'invite unlock failed')
    }
  })
)

/** 仅允许尚未绑定邀请人的用户绑定一次；登录后前端不展示入口 */
app.post(
  '/api/traffic/v1/invite/bind',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const code = (req.body && (req.body.inviteCode || req.body.invite)) || ''
    try {
      const r = await dbMod.runSync(() => require('./services/inviteService').tryBind(uid, code))
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'invite bind failed')
    }
  })
)
/** P2：微信运动 */
app.get(
  '/api/traffic/v1/steps/status',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    ok(res, await require('./services/stepsService').statusAsync(uid))
  })
)

/**
 * 官方步数同步准备：wx.login code → code2Session → 落库 session_key
 * 客户端须在 getWeRunData 之前调用，保证密文与库内 key 一致。
 * @see https://developers.weixin.qq.com/miniprogram/dev/api/open-api/werun/wx.getWeRunData.html
 */
app.post(
  '/api/traffic/v1/steps/prepare',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const code = (req.body && req.body.code) || ''
    if (!code || code === 'demo') return fail(res, 400, '缺少微信登录 code')
    try {
      const r = await authService.refreshSessionKey(uid, code)
      if (!r || !r.ok) return fail(res, 400, (r && r.msg) || '刷新会话失败', { needRelogin: true })
      ok(res, { ok: true, prepared: true })
    } catch (e) {
      console.error('[steps/prepare]', e && e.message)
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 400, (e && e.message) || '刷新会话失败', { needRelogin: true })
    }
  })
)

app.post(
  '/api/traffic/v1/steps/sync',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const body = req.body || {}
    try {
      // 兼容旧客户端：同请求带 code + 密文时，仅在现有 key 解不开时才刷新
      if (body.code && String(body.code) !== 'demo' && body.encryptedData && body.iv) {
        const stepsSvc = require('./services/stepsService')
        const decryptable = await stepsSvc
          .canDecryptAsync(uid, body.encryptedData, body.iv)
          .catch(() => false)
        if (!decryptable) {
          const refreshed = await authService.refreshSessionKey(uid, body.code)
          if (!refreshed || !refreshed.ok) {
            return fail(res, 400, (refreshed && refreshed.msg) || '会话刷新失败，请重试', {
              needRelogin: true,
            })
          }
        }
      }
    } catch (e) {
      console.warn('[steps/sync] session_key', e && e.message)
      return fail(res, 400, (e && e.message) || '会话刷新失败，请重试', { needRelogin: true })
    }
    try {
      const stepsSvc = require('./services/stepsService')
      const r =
        typeof stepsSvc.syncAsync === 'function'
          ? await stepsSvc.syncAsync(uid, body)
          : await dbMod.runSync(() => stepsSvc.sync(uid, body))
      if (!r.ok) {
        return fail(res, 400, r.msg || '同步失败', r.needRelogin ? { needRelogin: true } : undefined)
      }
      ok(res, r)
    } catch (e) {
      console.error('[steps/sync]', e && e.message)
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'steps sync failed')
    }
  })
)

app.post(
  '/api/traffic/v1/steps/claim',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const actionId = (req.body && req.body.actionId) || ''
    try {
      const r = await dbMod.runSync(() => require('./services/stepsService').claim(uid, actionId))
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'steps claim failed')
    }
  })
)

app.get(
  '/api/traffic/v1/steps/history',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(
        res,
        await dbMod.runSync(() =>
          require('./services/stepsService').history(uid, {
            days: Number(req.query.days || 30),
          })
        )
      )
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, e.message || 'steps history failed')
    }
  })
)

/** P2：IAA 激励视频 */
app.get(
  '/api/traffic/v1/iaa/status',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, await dbMod.runSync(() => require('./services/iaaService').status(uid)))
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'iaa status failed')
    }
  })
)

app.post(
  '/api/traffic/v1/iaa/claim',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const r = await dbMod.runSync(() => require('./services/iaaService').claim(uid, req.body || {}))
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'iaa claim failed')
    }
  })
)

/** P2：订阅出站 flush（运营巡检 / 定时） */
app.post(
  '/api/traffic/v1/admin/subscribe/flush',
  adminSync((req, res) => {
    const r = require('./services/subscribeService').flush({
      limit: Number((req.body && req.body.limit) || 50),
    })
    ok(res, r)
  })
)

app.get(
  '/api/traffic/v1/admin/subscribe/stats',
  adminSync((_req, res) => {
    ok(res, require('./services/subscribeService').outboxStats())
  })
)
/** —— Admin —— */
app.get(
  '/api/traffic/v1/admin/config',
  wrap(async (req, res) => {
    // 运营台编辑用「入库相对路径」原稿；纯 async，避免 deasync 占满连接导致整页卡死
    const normalizeAdmin = (cfg) => {
      if (!cfg) return cfg
      const base = baseUrl(req)
      return JSON.parse(
        JSON.stringify(cfg)
          .replace(new RegExp(`${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/uploads/`, 'g'), '/uploads/')
          .replace(
            cos.CDN_HOST
              ? new RegExp(`${String(cos.CDN_HOST).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`, 'g')
              : /$^/,
            '/uploads/'
          )
      )
    }
    const [draft, published] = await Promise.all([
      configService.getDraftAsync(),
      configService.getPublishedAsync(),
    ])
    ok(res, {
      draft: normalizeAdmin(draft),
      published: normalizeAdmin(published),
    })
  })
)

app.put(
  '/api/traffic/v1/admin/config',
  wrap(async (req, res) => {
    const body = req.body && (req.body.config || req.body)
    const check = validateConfig(body)
    if (!check.ok) return fail(res, 400, check.errors.join('; '))
    const base = baseUrl(req)
    const normalized = JSON.parse(
      JSON.stringify(body)
        .replace(new RegExp(`${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/uploads/`, 'g'), '/uploads/')
        .replace(
          cos.CDN_HOST
            ? new RegExp(`${cos.CDN_HOST.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`, 'g')
            : /$^/,
          '/uploads/'
        )
    )
    try {
      await dbMod.runSync(() => configService.saveDraft(normalized))
      ok(res, { version: normalized.version }, '草稿已保存')
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'save draft failed')
    }
  })
)
app.post(
  '/api/traffic/v1/admin/publish',
  adminSync((req, res) => {
    const draft = configService.getDraft()
    const check = validateConfig(draft)
    if (!check.ok) return fail(res, 400, check.errors.join('; '))
    const published = configService.publish()
    ok(res, { version: published.version, publishedAt: published.publishedAt }, '已发布')
  })
)
app.post('/api/traffic/v1/admin/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return fail(res, 400, '未收到文件')
    const folder = (req.body && req.body.folder) || 'icons'
    const compressed = await compressImage(req.file.buffer, req.file.mimetype)
    const ext = compressed.mime === 'image/webp' ? 'webp' : compressed.mime === 'image/png' ? 'png' : 'jpg'
    const baseName = (req.file.originalname || 'bin').replace(/\.[^.]+$/, '').replace(/[^\w.\-]+/g, '_')
    const safe = `${baseName}.${ext}`
    const key = `qmyx/${folder}/${Date.now()}_${safe}`
    const put = await cos.putObject({
      key,
      buffer: compressed.buffer,
      mime: compressed.mime,
      originalName: safe,
    })
    const storagePath = mediaUrl.toStoragePath(put.path) || `/uploads/${put.cosKey}`
    const proxyUrl = mediaUrl.adminProxyUrl(storagePath)
    // await 之后禁止同步 DB（deasync + Node20 → async hook 崩溃 → 整站 503）
    if (typeof configService.registerAssetAsync === 'function') {
      await configService.registerAssetAsync({
        cosKey: put.cosKey,
        purpose: folder,
        mime: put.mime,
        bytes: put.bytes,
        etag: put.etag,
      })
    }
    if (req.body && req.body.iconId) {
      const iconId = String(req.body.iconId).trim()
      const label = String(req.body.iconLabel || iconId)
      const t = dbMod.nowIso()
      const [rows] = await dbMod.queryAsync(`SELECT id FROM icon_asset WHERE id=?`, [iconId])
      if (rows && rows[0]) {
        await dbMod.queryAsync(
          `UPDATE icon_asset SET label=?, purpose=?, path=?, updated_at=? WHERE id=?`,
          [label, folder, storagePath, t, iconId]
        )
      } else {
        await dbMod.queryAsync(
          `INSERT INTO icon_asset (id,label,purpose,path,updated_at) VALUES (?,?,?,?,?)`,
          [iconId, label, folder, storagePath, t]
        )
      }
    }
    mediaService.warmKeysAsync([put.cosKey])
    ok(res, {
      path: storagePath,
      url: proxyUrl,
      proxyUrl,
      cosKey: put.cosKey,
      etag: put.etag,
      folder,
      mode: put.mode,
      warning: put.warning || '',
      bytes: put.bytes || compressed.bytes,
      originalBytes: req.file.size,
      compressed: !!compressed.compressed,
    })
  } catch (e) {
    console.error('[upload]', e && e.message)
    fail(res, 500, e.message || '上传失败')
  }
})

/** 媒体代理：小程序 callContainer / 管理台预览读 COS */
app.get('/api/traffic/v1/media/file', async (req, res) => {
  try {
    const key = String(req.query.key || '')
    const file = await mediaService.getFile(key)
    const envelope = String(req.query.envelope || req.query.format || '') === '1' || req.query.format === 'json'
    if (envelope) {
      return ok(res, {
        key: file.key,
        mime: file.mime,
        bytes: file.bytes,
        etag: file.etag,
        cached: !!file.cached,
        base64: file.buffer.toString('base64'),
      })
    }
    res.setHeader('Content-Type', file.mime || 'application/octet-stream')
    res.setHeader('Cache-Control', 'public, max-age=86400')
    if (file.etag) res.setHeader('ETag', file.etag)
    res.setHeader('Content-Disposition', 'inline')
    res.send(file.buffer)
  } catch (e) {
    fail(res, e.status || 404, e.message || '媒体不存在')
  }
})

/** —— 运营后台扩展 API —— */
app.get(
  '/api/traffic/v1/admin/stats',
  wrap(async (req, res) => {
    try {
      ok(
        res,
        await adminService.statsOverviewAsync({
          range: req.query.range || req.query.period || 'today',
          from: req.query.from || '',
          to: req.query.to || '',
        })
      )
    } catch (e) {
      console.warn('[admin/stats]', e && e.message)
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'stats failed')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/users',
  wrap(async (req, res) => {
    ok(
      res,
      await adminService.listUsersAsync({
        q: req.query.q || '',
        status: req.query.status || '',
        page: Number(req.query.page || 1),
        pageSize: Number(req.query.pageSize || 20),
        // 默认只看真实微信用户；?realOnly=0 才含 demo_/dev_
        realOnly: req.query.realOnly == null ? true : req.query.realOnly,
        riskLevel: req.query.riskLevel || '',
        riskMin: req.query.riskMin || '',
        suspiciousOnly: req.query.suspiciousOnly || '',
        isPromoter: req.query.isPromoter || '',
      })
    )
  })
)

app.post(
  '/api/traffic/v1/admin/users/risk/rescan',
  adminSync((req, res) => {
    const body = req.body || {}
    ok(
      res,
      require('./services/riskService').rescan({
        limit: Number(body.limit || 200),
        onlyWithInvites: body.onlyWithInvites !== false,
      })
    )
  })
)

app.get(
  '/api/traffic/v1/admin/users/risk/rules',
  adminSync((_req, res) => {
    ok(res, { rules: require('./services/riskService').listRuleCatalog() })
  })
)

app.post(
  '/api/traffic/v1/admin/users/:id/risk/score',
  adminSync((req, res) => {
    const r = require('./services/riskService').scoreUser(Number(req.params.id))
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r)
  })
)

app.get(
  '/api/traffic/v1/admin/users/:id',
  wrap(async (req, res) => {
    try {
      const r = await dbMod.runSync(() =>
        adminService.getUserDetail(Number(req.params.id), {
          tab: req.query.tab || 'overview',
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 20),
          direction: req.query.direction || '',
        })
      )
      if (!r.ok) return fail(res, 404, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'user detail failed')
    }
  })
)
app.patch(
  '/api/traffic/v1/admin/users/:id',
  wrap(async (req, res) => {
    try {
      const r = await adminService.updateUserAsync(Number(req.params.id), req.body || {})
      if (!r.ok) return fail(res, 404, r.msg)
      ok(res, r.user)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || '更新用户失败')
    }
  })
)

/** —— C 端 · 校园合伙人 / 推广大使 —— */
app.get(
  '/api/traffic/v1/promoter/access',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, await dbMod.runSync(() => require('./services/promoterService').accessForUser(uid)))
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'promoter access failed')
    }
  })
)

app.get(
  '/api/traffic/v1/promoter/dashboard',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const r = await dbMod.runSync(() => require('./services/promoterService').clientDashboard(uid))
      if (!r.ok) return fail(res, r.code || 403, r.msg || '无权访问')
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'promoter dashboard failed')
    }
  })
)

/** C 端分成只读：一律拒绝写入（比例仅运营台可配） */
app.put(
  '/api/traffic/v1/promoter/commission',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const r = await dbMod.runSync(() =>
        require('./services/promoterService').clientSetDownlineCommission(uid)
      )
      if (!r.ok) return fail(res, r.code || 403, r.msg || '分成比例只读')
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'commission update failed')
    }
  })
)

app.post(
  '/api/traffic/v1/promoter/withdraw',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const r = await dbMod.runSync(() =>
        require('./services/promoterService').clientApplyWithdraw(uid, req.body || {})
      )
      if (!r.ok) return fail(res, r.code || 400, r.msg || '提现失败')
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'withdraw failed')
    }
  })
)

app.get(
  '/api/traffic/v1/promoter/withdrawals',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const r = await dbMod.runSync(() => {
        const gate = require('./services/promoterService').accessForUser(uid)
        if (!gate.allowed) return { ok: false, code: 403, msg: '仅校园合伙人可访问' }
        const pack = require('./services/promoterService').listSettlements({
          userId: uid,
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 30),
        })
        return {
          ok: true,
          ...pack,
          list: (pack.list || []).map((s) => ({
            ...s,
            settled: !!(s.settled || s.status === 'paid'),
          })),
        }
      })
      if (!r.ok) return fail(res, r.code || 403, r.msg || '无权访问')
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'withdrawals failed')
    }
  })
)

/** —— 系统设置 · 校园合伙人（推广用户） —— */
app.get(
  '/api/traffic/v1/admin/promoters',
  adminSync((req, res) => {
    const svc = require('./services/promoterService')
    ok(
      res,
      svc.listPromoters({
        q: req.query.q || '',
        status: req.query.status || '',
        page: Number(req.query.page || 1),
        pageSize: Number(req.query.pageSize || 50),
      })
    )
  })
)

app.get(
  '/api/traffic/v1/admin/promoters/search',
  adminSync((req, res) => {
    const svc = require('./services/promoterService')
    ok(res, { list: svc.searchUsers(req.query.q || '', Number(req.query.limit || 30)) })
  })
)

app.get(
  '/api/traffic/v1/admin/promoters/:userId/summary',
  adminSync((req, res) => {
    const uid = Number(req.params.userId)
    if (!uid) return fail(res, 400, '缺少用户 ID')
    ok(
      res,
      require('./services/promoterService').partnerOpsSummary(uid, {
        invitePage: Number(req.query.page || 1),
        invitePageSize: Number(req.query.pageSize || 20),
        dailyDays: Number(req.query.days || 30),
      })
    )
  })
)

app.get(
  '/api/traffic/v1/admin/promoters/:userId/valid-daily',
  adminSync((req, res) => {
    const uid = Number(req.params.userId)
    if (!uid) return fail(res, 400, '缺少用户 ID')
    ok(
      res,
      require('./services/promoterService').listValidInviteDaily(uid, {
        days: Number(req.query.days || 30),
      })
    )
  })
)

app.post(
  '/api/traffic/v1/admin/promoters',
  adminSync((req, res) => {
    const r = require('./services/promoterService').upsertPromoter(req.body || {})
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r.item)
  })
)

app.put(
  '/api/traffic/v1/admin/promoters/:userId',
  adminSync((req, res) => {
    const r = require('./services/promoterService').upsertPromoter({
      ...(req.body || {}),
      userId: Number(req.params.userId),
    })
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r.item)
  })
)

app.delete(
  '/api/traffic/v1/admin/promoters/:userId',
  adminSync((req, res) => {
    const r = require('./services/promoterService').unbindPromoter(Number(req.params.userId))
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r)
  })
)

/** —— 推广结算申请 / 记录 —— */
app.get(
  '/api/traffic/v1/admin/promoter-settlements',
  adminSync((req, res) => {
    ok(
      res,
      require('./services/promoterService').listSettlements({
        userId: req.query.userId || '',
        status: req.query.status || '',
        q: req.query.q || '',
        page: Number(req.query.page || 1),
        pageSize: Number(req.query.pageSize || 30),
      })
    )
  })
)

app.post(
  '/api/traffic/v1/admin/promoter-settlements',
  adminSync((req, res) => {
    const r = require('./services/promoterService').applySettlement(req.body || {})
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r)
  })
)

app.put(
  '/api/traffic/v1/admin/promoter-settlements/:id',
  adminSync((req, res) => {
    const body = req.body || {}
    const r = require('./services/promoterService').updateSettlementStatus(Number(req.params.id), {
      status: body.status,
      rejectReason: body.rejectReason || body.reject_reason || '',
      operator: body.operator || 'admin',
      settleAt: body.settleAt || body.settle_at || '',
    })
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r)
  })
)

/** —— 系统设置 · 测试账号沙箱 —— */
app.get(
  '/api/traffic/v1/admin/test-accounts',
  adminSync((_req, res) => {
    const svc = require('./services/testAccountService')
    ok(res, { list: svc.listSandboxes() })
  })
)

app.get(
  '/api/traffic/v1/admin/test-accounts/search',
  adminSync((req, res) => {
    // 验票管理员 / 测试账号共用：q 为空返回最近用户
    const svc = require('./services/testAccountService')
    ok(res, { list: svc.searchUsers(req.query.q || '', Number(req.query.limit || 30)) })
  })
)

app.get(
  '/api/traffic/v1/admin/test-accounts/:id',
  adminSync((req, res) => {
    const r = require('./services/testAccountService').getDetail(Number(req.params.id))
    if (!r.ok) return fail(res, 404, r.msg)
    ok(res, r)
  })
)

app.post(
  '/api/traffic/v1/admin/test-accounts/:id/grant',
  adminSync((req, res) => {
    const r = require('./services/testAccountService').applyGrant(
      Number(req.params.id),
      req.body || {}
    )
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r)
  })
)

app.post(
  '/api/traffic/v1/admin/test-accounts/:id/clear',
  adminSync((req, res) => {
    const r = require('./services/testAccountService').clearSandbox(
      Number(req.params.id),
      req.body || {}
    )
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r)
  })
)
app.get(
  '/api/traffic/v1/admin/products',
  wrap(async (req, res) => {
    ok(res, { list: await adminService.listProductsAsync() })
  })
)

/** 兑换经营 · SKU 下拉（须挂在 :id 路由之前） */
app.get(
  '/api/traffic/v1/admin/products/picker',
  wrap(async (req, res) => {
    const list = await require('./services/offerService').pickerListAsync({
      kind: req.query.kind || '',
      q: req.query.q || '',
      status: req.query.status != null ? req.query.status : 'on',
      limit: Number(req.query.limit || 200),
      listed: req.query.listed || '',
      minStock: req.query.minStock != null && req.query.minStock !== '' ? Number(req.query.minStock) : null,
      includeId: req.query.includeId || '',
    })
    ok(res, { list })
  })
)

app.put(
  '/api/traffic/v1/admin/products',
  adminSync((req, res) => {
    const body = { ...(req.body || {}), _baseUrl: baseUrl(req) }
    const r = adminService.upsertProduct(body)
    if (!r.ok) return fail(res, 400, r.msg)
    ok(
      res,
      {
        ...r.item,
        draftSynced: r.draftSynced !== false,
        draftError: r.draftError || null,
      },
      r.draftSynced === false ? r.msg || '商品已保存（草稿未同步）' : 'ok'
    )
  })
)

app.delete(
  '/api/traffic/v1/admin/products/:id',
  adminSync((req, res) => {
    ok(res, adminService.deleteProduct(req.params.id))
  })
)

app.get(
  '/api/traffic/v1/admin/products/:id/bindings',
  adminSync((req, res) => {
    ok(res, require('./services/offerService').channelBindings(req.params.id))
  })
)

app.post(
  '/api/traffic/v1/admin/products/:id/sort',
  adminSync((req, res) => {
    const direction = String((req.body && req.body.direction) || 'up')
    const r = adminService.moveProductSort(req.params.id, direction === 'down' ? 'down' : 'up')
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r)
  })
)
app.get(
  '/api/traffic/v1/lottery/rules',
  wrap(async (req, res) => {
    try {
      const uid = req.authResolved ? req.authUserId : authUser(req)
      const ops = require('./services/opsService')
      // 优先内存/async ops；避免 riskSnapshot 同步扫库拖死
      if (typeof ops.clientLotteryRulesAsync === 'function') {
        ok(res, await ops.clientLotteryRulesAsync(uid))
      } else {
        ok(res, ops.clientLotteryRules(uid))
      }
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, e.message || 'rules failed')
    }
  })
)

/** 文章：C 端详情 / 公告列表 */
app.get(
  '/api/traffic/v1/articles/notices',
  wrap(async (_req, res) => {
    try {
      ok(res, { items: await require('./services/articleService').noticeFeedItemsAsync(20) })
    } catch (e) {
      fail(res, 500, e.message || 'articles failed')
    }
  })
)

/** 完整 HTML 文章页：供小程序 web-view 按原规格渲染（须先于 :id JSON 路由注册也可，路径更具体） */
app.get(
  '/api/traffic/v1/articles/:id/page.html',
  wrap(async (req, res) => {
    try {
      const html = await require('./services/articleService').renderPageHtmlAsync(req.params.id)
      if (!html) {
        res.status(404).type('html').send('<!DOCTYPE html><html><body>文章不存在或已下架</body></html>')
        return
      }
      res.setHeader('Cache-Control', 'public, max-age=60')
      res.type('html').send(html)
    } catch (e) {
      res
        .status(500)
        .type('html')
        .send(`<!DOCTYPE html><html><body>${String((e && e.message) || 'render failed')}</body></html>`)
    }
  })
)

app.get(
  '/api/traffic/v1/articles/:id',
  wrap(async (req, res) => {
    try {
      const a = await require('./services/articleService').getByIdAsync(req.params.id, {
        publishedOnly: true,
      })
      if (!a) return fail(res, 404, '文章不存在或已下架')
      ok(res, a)
    } catch (e) {
      fail(res, 500, e.message || 'article failed')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/articles',
  wrap(async (_req, res) => {
    const list = await require('./services/articleService').listAdminAsync()
    ok(res, { list })
  })
)

app.put(
  '/api/traffic/v1/admin/articles',
  wrap(async (req, res) => {
    const r = await require('./services/articleService').upsertAsync(req.body || {})
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r)
  })
)

app.delete(
  '/api/traffic/v1/admin/articles/:id',
  wrap(async (req, res) => {
    ok(res, await require('./services/articleService').removeAsync(req.params.id))
  })
)

/** 管理端完整抽奖参数（含概率/峰顶；勿给小程序） */
app.get(
  '/api/traffic/v1/admin/lottery-rules',
  adminSync((_req, res) => {
    ok(res, require('./services/opsService').adminLotteryRules())
  })
)

app.put(
  '/api/traffic/v1/admin/lottery-rules',
  adminSync((req, res) => {
    const body = req.body || {}
    const ops = require('./services/opsService')
    const next = ops.saveLotteryRules({
      customRules: body.customRules,
      energyCost: body.energyCost != null ? body.energyCost : body.lotteryEnergyCost,
      dailyDrawLimit: body.dailyDrawLimit != null ? body.dailyDrawLimit : body.dailyLimit,
      emptyRatePercent: body.emptyRatePercent,
      globalWinRate: body.globalWinRate,
      dailyWinUserCap: body.dailyWinUserCap,
      maxWinsPerUserPerDay: body.maxWinsPerUserPerDay,
      newAccountHours: body.newAccountHours,
      softMiss: body.softMiss,
      hardMiss: body.hardMiss,
      softBoost: body.softBoost,
    })
    ok(res, {
      lotteryPage: next.lotteryPage,
      lotteryPity: next.lotteryPity,
      preview: ops.clientLotteryRules(),
    })
  })
)
app.get(
  '/api/traffic/v1/admin/lottery',
  wrap(async (_req, res) => {
    ok(res, { list: await adminService.listLotteryAsync() })
  })
)

app.put(
  '/api/traffic/v1/admin/lottery',
  adminSync((req, res) => {
    const r = adminService.upsertLottery(req.body || {})
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r.item)
  })
)
app.delete(
  '/api/traffic/v1/admin/lottery/:id',
  adminSync((req, res) => {
    ok(res, adminService.deleteLottery(req.params.id))
  })
)
app.get(
  '/api/traffic/v1/admin/tasks',
  wrap(async (_req, res) => {
    ok(res, { list: await adminService.listTasksAsync() })
  })
)

app.get('/api/traffic/v1/admin/task-actions', (_req, res) => {
  // 纯内存元数据，不碰 DB
  ok(res, { list: require('./services/taskService').getBuiltinActions() })
})

app.put(
  '/api/traffic/v1/admin/tasks',
  adminSync((req, res) => {
    const r = adminService.upsertTask(req.body || {})
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, { ok: true, actionKey: r.actionKey, targetCount: r.targetCount })
  })
)

app.delete(
  '/api/traffic/v1/admin/tasks/:id',
  adminSync((req, res) => {
    ok(res, adminService.deleteTask(req.params.id))
  })
)
app.get(
  '/api/traffic/v1/admin/task-completions',
  wrap(async (req, res) => {
    try {
      ok(
        res,
        await adminService.listTaskCompletionsAsync({
          day: req.query.day || '',
          taskId: req.query.taskId || '',
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 50),
        })
      )
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'task completions failed')
    }
  })
)
app.get(
  '/api/traffic/v1/admin/redeems',
  wrap(async (req, res) => {
    ok(
      res,
      await adminService.listRedeemsAsync({
        status: req.query.status || '',
        orderType: req.query.orderType || '',
        page: Number(req.query.page || 1),
        pageSize: Number(req.query.pageSize || 30),
      })
    )
  })
)

app.patch(
  '/api/traffic/v1/admin/redeems/:id',
  adminSync((req, res) => {
    const r = adminService.updateRedeem(Number(req.params.id), req.body || {})
    if (!r.ok) return fail(res, 404, r.msg)
    ok(res, { ok: true })
  })
)
app.get(
  '/api/traffic/v1/admin/icons',
  adminSync((req, res) => {
    ok(res, { list: adminService.listIcons(baseUrl(req)) })
  })
)

app.put(
  '/api/traffic/v1/admin/icons',
  adminSync((req, res) => {
    const r = adminService.upsertIcon({ ...(req.body || {}), _baseUrl: baseUrl(req) })
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, { ok: true })
  })
)

app.delete(
  '/api/traffic/v1/admin/icons/:id',
  adminSync((req, res) => {
    ok(res, adminService.deleteIcon(req.params.id))
  })
)
app.get(
  '/api/traffic/v1/admin/finance',
  wrap(async (req, res) => {
    try {
      ok(
        res,
        await adminService.listFinanceAsync({
          entryType: req.query.entryType || '',
          from: req.query.from || '',
          to: req.query.to || '',
          category: req.query.category || '',
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 50),
        })
      )
    } catch (e) {
      console.warn('[admin/finance]', e && e.message)
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'finance failed')
    }
  })
)

app.post(
  '/api/traffic/v1/admin/finance',
  adminSync((req, res) => {
    const b = req.body || {}
    const amountCent =
      b.amountCent != null ? Number(b.amountCent) : adminService.yuanToCent(b.amountYuan)
    if (!b.entryType || !amountCent) return fail(res, 400, '缺少 entryType 或金额')
    const id = adminService.addFinance({
      entryType: b.entryType,
      category: b.category || 'misc',
      amountCent,
      refType: b.refType || 'manual',
      refId: b.refId || '',
      note: b.note || '',
      day: b.day || '',
    })
    ok(res, { id })
  })
)

/** 回填已支付微信订单漏记流水 */
app.post(
  '/api/traffic/v1/admin/finance/backfill-wx',
  adminSync((_req, res) => {
    // 显式回填：可能较慢，勿与列表/看板绑在一起
    ok(res, adminService.backfillWxPayFinance())
  })
)
/** 客户端 catalog / 抽奖 / 任务 / 下单（与后台数据互通） */
app.get(
  '/api/traffic/v1/catalog',
  wrap(async (req, res) => {
    ok(res, await adminService.catalogForClientAsync(baseUrl(req)))
  })
)

app.post(
  '/api/traffic/v1/lottery/draw',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const actionId = (req.body && req.body.actionId) || ''
    const poolId = (req.body && req.body.poolId) || 'default'
    try {
      const r = await require('./services/lotteryService').drawAsync(uid, { actionId, poolId })
      if (!r || !r.ok) return fail(res, 400, (r && r.msg) || '抽奖失败')
      ok(res, r)
    } catch (e) {
      console.error('[lottery/draw]', e && e.message)
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || '抽奖失败')
    }
  })
)

app.get(
  '/api/traffic/v1/lottery/history',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    ok(
      res,
      await require('./services/lotteryService').historyAsync(uid, {
        page: req.query.page,
        pageSize: req.query.pageSize,
      })
    )
  })
)

app.get(
  '/api/traffic/v1/me/seeds',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(
        res,
        await dbMod.runSync(() => {
          try {
            require('./services/skuService').migrateKinds()
          } catch (_) {}
          return require('./services/skuService').listUserSeeds(uid)
        })
      )
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'seeds failed')
    }
  })
)
app.get(
  '/api/traffic/v1/admin/skus',
  wrap(async (req, res) => {
    ok(
      res,
      await require('./services/skuService').listSkusAsync({
        kind: req.query.kind || '',
        status: req.query.status || '',
        q: req.query.q || '',
      })
    )
  })
)

app.get(
  '/api/traffic/v1/offers/:id',
  wrap(async (req, res) => {
    const channel = req.query.channel || ''
    try {
      const offer = await dbMod.runSync(() =>
        require('./services/offerService').resolveOffer(req.params.id, channel)
      )
      ok(res, { offer })
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'offer failed')
    }
  })
)

app.put(
  '/api/traffic/v1/admin/skus',
  adminSync((req, res) => {
    const r = require('./services/skuService').upsertSku(req.body || {})
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r)
  })
)
/** 渠道上架：商城 / 兑好礼 */
app.get(
  '/api/traffic/v1/admin/listings',
  wrap(async (req, res) => {
    const channel = String(req.query.channel || 'mall')
    try {
      const list = await dbMod.runSync(() => {
        const listing = require('./services/listingService')
        listing.ensureReady()
        return listing.listListingsAdmin(channel)
      })
      ok(res, { list })
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, e.message || 'listings failed')
    }
  })
)

app.put(
  '/api/traffic/v1/admin/listings',
  wrap(async (req, res) => {
    try {
      const r = await dbMod.runSync(() =>
        require('./services/listingService').upsertListing(req.body || {})
      )
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'listing upsert failed')
    }
  })
)

app.delete(
  '/api/traffic/v1/admin/listings/:channel/:productId',
  wrap(async (req, res) => {
    try {
      const r = await dbMod.runSync(() =>
        require('./services/listingService').deleteListing(
          req.params.channel,
          req.params.productId
        )
      )
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'listing delete failed')
    }
  })
)

app.post(
  '/api/traffic/v1/admin/listings/:channel/:productId/sort',
  wrap(async (req, res) => {
    const direction = String((req.body && req.body.direction) || 'up')
    try {
      const r = await dbMod.runSync(() =>
        require('./services/listingService').moveListingSort(
          req.params.channel,
          req.params.productId,
          direction === 'down' ? 'down' : 'up'
        )
      )
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'listing sort failed')
    }
  })
)
app.get(
  '/api/traffic/v1/admin/lottery-pools',
  adminSync((_req, res) => {
    ok(res, require('./services/lotteryService').listPools())
  })
)

app.put(
  '/api/traffic/v1/admin/lottery-pools',
  adminSync((req, res) => {
    const r = require('./services/lotteryService').upsertPool(req.body || {})
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r)
  })
)
/** 今日任务列表（进度 0/N、已完成/可领取，日切重置） */
app.get(
  '/api/traffic/v1/tasks/today',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, await require('./services/taskService').listTodayAsync(uid))
    } catch (e) {
      fail(res, 500, (e && e.message) || 'tasks today failed')
    }
  })
)

app.post(
  '/api/traffic/v1/tasks/complete',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const taskId = (req.body && req.body.taskId) || ''
    if (!taskId) return fail(res, 400, '缺少 taskId')
    try {
      const r = await require('./services/taskService').completeAsync(uid, taskId)
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'task complete failed')
    }
  })
)

/** 上报当日可统计行为：share / browse_mall / browse_festival */
app.post(
  '/api/traffic/v1/tasks/action',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const actionKey = (req.body && (req.body.actionKey || req.body.action)) || ''
    if (!actionKey) return fail(res, 400, '缺少 actionKey')
    try {
      const r = await require('./services/taskService').recordActionAsync(uid, actionKey)
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'task action failed')
    }
  })
)
app.post(
  '/api/traffic/v1/orders/create',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const body = req.body || {}
    try {
      let r
      if (body.orderType === 'activity' || body.activityId) {
        r = await require('./services/activityService').createRegistration(uid, body)
      } else if (body.orderType === 'festival' || body.ticketId) {
        r = await require('./services/festivalTicketService').createOrderAsync(uid, body)
      } else {
        r = await commerceService.placeOrderAsync(uid, body)
      }
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'order create failed')
    }
  })
)

/** 汉服节票种价目 */
app.get(
  '/api/traffic/v1/festival/tickets',
  wrap(async (_req, res) => {
    try {
      ok(res, await require('./services/festivalTicketService').listTicketsAsync())
    } catch (e) {
      console.warn('[festival/tickets]', e && e.message)
      // 禁止再 runSync 降级：SyncGate 正忙时同步回退会把整站拖死
      fail(res, 503, (e && e.message) || 'festival tickets failed')
    }
  })
)

app.post(
  '/api/traffic/v1/festival/orders',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const r = await require('./services/festivalTicketService').createOrderAsync(
        uid,
        req.body || {}
      )
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'festival order failed')
    }
  })
)

/** 我的汉服节电子票（自动补开已支付未出票订单） */
app.get(
  '/api/traffic/v1/festival/my-tickets',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, await require('./services/festivalTicketService').listMyTicketsAsync(uid))
    } catch (e) {
      console.error('[festival] my-tickets', e && e.message)
      fail(res, 503, (e && e.message) || 'my tickets failed')
    }
  })
)

/** 电子票详情（本人） */
app.get(
  '/api/traffic/v1/festival/tickets/:ticketNo',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const pass = await require('./services/festivalTicketService').getPassByTicketNoAsync(
        req.params.ticketNo,
        uid
      )
      if (!pass) return fail(res, 404, '票不存在')
      ok(res, { ticket: pass })
    } catch (e) {
      fail(res, 500, (e && e.message) || 'ticket detail failed')
    }
  })
)

/** 当前用户是否活动验票管理员（控制小程序入口；可返回多活动列表） */
app.get(
  '/api/traffic/v1/activity/verify/access',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const act = require('./services/activityService')
      const data = await dbMod.runSync(() => act.verifyAccess(uid))
      ok(res, data)
    } catch (e) {
      console.warn('[activity/verify/access]', e && e.message)
      ok(res, { allowed: false, activities: [], today: '', tip: '验票权限暂不可用' })
    }
  })
)

/** 兼容旧路径：转发到活动验票权限 */
app.get(
  '/api/traffic/v1/festival/verify/access',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const act = require('./services/activityService')
      const data = await dbMod.runSync(() => act.verifyAccess(uid))
      ok(res, data)
    } catch (e) {
      ok(res, { allowed: false, activities: [], today: '', tip: '验票权限暂不可用' })
    }
  })
)

/**
 * 工作人员扫码验票（需登录且绑定该活动）
 * 业务失败也返回 200 + data.ok=false，便于前端展示票面信息
 */
app.post(
  '/api/traffic/v1/activity/verify',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const act = require('./services/activityService')
      const body = req.body || {}
      const activityId = Number(body.activityId || body.activity_id || 0)
      const allowed = await dbMod.runSync(() => act.isActivityVerifier(uid, activityId))
      if (!allowed) return fail(res, 403, '无该活动验票权限，请联系运营配置「验票管理员」')
      const code = body.code || body.verifyCode || body.ticketNo || ''
      const r = await dbMod.runSync(() =>
        act.verifyActivityPass({
          activityId,
          code,
          by: `user:${uid}`,
          invalidate: !!(body.invalidate || body.void),
          verifyAll: !!(body.verifyAll || body.verify_all),
          verifyQty: body.verifyQty != null ? body.verifyQty : body.verify_qty,
        })
      )
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'verify failed')
    }
  })
)

app.post(
  '/api/traffic/v1/festival/verify',
  wrap(async (_req, res) => {
    fail(res, 410, '汉服节验票已下线，请使用活动验票')
  })
)

/** 运营台核销（不校验验票管理员名单，仍须指定活动） */
app.post(
  '/api/traffic/v1/admin/activity/verify',
  adminSync((req, res) => {
    const body = req.body || {}
    const activityId = Number(body.activityId || body.activity_id || 0)
    const code = body.code || body.verifyCode || body.ticketNo || ''
    const r = require('./services/activityService').verifyActivityPass({
      activityId,
      code,
      by: `admin:${String(body.by || 'ops').slice(0, 40)}`,
      invalidate: !!(body.invalidate || body.void),
      verifyAll: !!(body.verifyAll || body.verify_all),
      verifyQty: body.verifyQty != null ? body.verifyQty : body.verify_qty,
    })
    ok(res, r)
  })
)

/** 系统设置 · 活动验票管理员（用户 ↔ 活动） */
app.get(
  '/api/traffic/v1/admin/activity-verify-staff',
  adminSync((req, res) => {
    const act = require('./services/activityService')
    const list = act.listVerifyStaffAdmin(req.cmsAdmin)
    ok(res, {
      list,
      ids: list.map((x) => x.id),
      activities: act.listAdmin({ page: 1, pageSize: 100, actor: req.cmsAdmin }).list.map((a) => ({
        id: a.id,
        title: a.title,
        status: a.status,
      })),
    })
  })
)

app.put(
  '/api/traffic/v1/admin/activity-verify-staff',
  adminSync((req, res) => {
    const body = req.body || {}
    const act = require('./services/activityService')
    let assignments = Array.isArray(body.assignments) ? body.assignments : null
    if (!assignments && Array.isArray(body.list)) {
      assignments = body.list.map((u) => ({
        userId: u.id || u.userId,
        activityIds: u.activityIds || u.activity_ids || [],
      }))
    }
    if (!assignments) assignments = []
    const r = act.saveVerifyStaffAssignments(assignments, req.cmsAdmin)
    ok(res, r)
  })
)

/** 旧汉服节验票员接口：改为活动验票员读写，避免运营台旧缓存报错 */
app.get(
  '/api/traffic/v1/admin/festival/verify-staff',
  adminSync((req, res) => {
    const act = require('./services/activityService')
    const list = act.listVerifyStaffAdmin(req.cmsAdmin)
    ok(res, { list, ids: list.map((x) => x.id) })
  })
)

app.put(
  '/api/traffic/v1/admin/festival/verify-staff',
  adminSync((req, res) => {
    const body = req.body || {}
    const act = require('./services/activityService')
    const assignments = Array.isArray(body.assignments)
      ? body.assignments
      : Array.isArray(body.list)
        ? body.list.map((u) => ({
            userId: u.id || u.userId,
            activityIds: u.activityIds || [],
          }))
        : []
    ok(res, act.saveVerifyStaffAssignments(assignments, req.cmsAdmin))
  })
)

/** 购物车 */
app.get(
  '/api/traffic/v1/me/cart',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, await require('./services/cartService').listCartAsync(uid))
    } catch (e) {
      fail(res, 500, e.message || 'cart failed')
    }
  })
)

async function handleCartUpsert(req, res) {
  const uid = await requireUserAsync(req, res)
  if (!uid) return
  const body = req.body || {}
  try {
    const r = await dbMod.runSync(() =>
      require('./services/cartService').upsertItem(
        uid,
        body.productId || body.id,
        body.qty != null ? body.qty : 1
      )
    )
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r.cart)
  } catch (e) {
    if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
    fail(res, 500, (e && e.message) || 'cart upsert failed')
  }
}
// PUT body 在 callContainer 上不稳定，同时提供 POST
app.put('/api/traffic/v1/me/cart', wrap(handleCartUpsert))
app.post('/api/traffic/v1/me/cart', wrap(handleCartUpsert))

app.post(
  '/api/traffic/v1/me/cart/merge',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const items = (req.body && req.body.items) || []
    try {
      const r = await dbMod.runSync(() => require('./services/cartService').mergeLocal(uid, items))
      ok(res, r.cart)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'cart merge failed')
    }
  })
)

async function handleCartRemove(req, res) {
  const uid = await requireUserAsync(req, res)
  if (!uid) return
  try {
    const r = await dbMod.runSync(() =>
      require('./services/cartService').removeItem(uid, req.params.productId)
    )
    ok(res, r.cart)
  } catch (e) {
    if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
    fail(res, 500, (e && e.message) || 'cart remove failed')
  }
}
app.delete('/api/traffic/v1/me/cart/:productId', wrap(handleCartRemove))
app.post('/api/traffic/v1/me/cart/:productId/remove', wrap(handleCartRemove))

async function handleCartClear(req, res) {
  const uid = await requireUserAsync(req, res)
  if (!uid) return
  try {
    const r = await dbMod.runSync(() => require('./services/cartService').clearCart(uid))
    ok(res, r.cart)
  } catch (e) {
    if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
    fail(res, 500, (e && e.message) || 'cart clear failed')
  }
}
app.delete('/api/traffic/v1/me/cart', wrap(handleCartClear))
app.post('/api/traffic/v1/me/cart/clear', wrap(handleCartClear))

/** 微信支付配置探测（不含密钥明文） */
app.get('/api/traffic/v1/pay/wx/status', (_req, res) => {
  try {
    const wxPay = require('./services/wxPayService')
    ok(res, wxPay.status())
  } catch (e) {
    fail(res, 500, e.message)
  }
})

/** 小程序调起支付：返回 wx.requestPayment 参数；失败信息对商城/兑礼通用，勿提中奖凭证 */
/** 支付成功后主动查单入账（回调验签失败时的兜底） */
async function handleWxPayConfirm(req, res) {
  const uid = await requireUserAsync(req, res)
  if (!uid) return
  try {
    const orderNo =
      (req.body && (req.body.orderNo || req.body.outTradeNo)) ||
      req.query.orderNo ||
      req.query.outTradeNo ||
      ''
    const data = await require('./services/wxPayService').confirmPaidByQuery(uid, orderNo)
    ok(res, data)
  } catch (e) {
    const msg = (e && e.message) || '查单失败'
    fail(res, 400, msg)
  }
}
app.post('/api/traffic/v1/pay/wx/confirm', wrap(handleWxPayConfirm))
// 兼容别名：旧包/网关偶发 404 时前端可降级打这条
app.post('/api/traffic/v1/pay/confirm', wrap(handleWxPayConfirm))
app.post('/api/traffic/v1/me/orders/sync-pay', wrap(handleWxPayConfirm))

app.post(
  '/api/traffic/v1/pay/wx/prepay',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const orderNo = (req.body && req.body.orderNo) || ''
    if (!orderNo) return fail(res, 400, '缺少 orderNo')
    try {
      const wxPay = require('./services/wxPayService')
      const data = await wxPay.createJsapiPrepay(uid, orderNo)
      ok(res, data)
    } catch (e) {
      const msg = (e && e.message) || '预下单失败'
      console.error('[wxpay prepay]', orderNo, msg)
      if (/DECODER|私钥无法解析|未配置商户私钥|微信支付未配置/i.test(msg)) {
        return fail(res, 503, '微信支付暂不可用，请稍后重试或联系客服')
      }
      fail(res, 400, msg)
    }
  })
)
/** 微信支付结果回调（公网 HTTPS） */
app.post('/api/traffic/v1/pay/wx/notify', async (req, res) => {
  try {
    const wxPay = require('./services/wxPayService')
    const raw =
      req.rawBody != null
        ? Buffer.isBuffer(req.rawBody)
          ? req.rawBody.toString('utf8')
          : String(req.rawBody)
        : JSON.stringify(req.body || {})
    const result = await wxPay.handleNotify(req.headers, raw)
    res.json(result)
  } catch (e) {
    console.error('[wxpay notify]', e.message)
    res.status(500).json({ code: 'FAIL', message: e.message || '处理失败' })
  }
})

/** 微信退款结果回调 */
app.post('/api/traffic/v1/pay/wx/refund-notify', async (req, res) => {
  try {
    const wxPay = require('./services/wxPayService')
    const raw =
      req.rawBody != null
        ? Buffer.isBuffer(req.rawBody)
          ? req.rawBody.toString('utf8')
          : String(req.rawBody)
        : JSON.stringify(req.body || {})
    const result = await wxPay.handleRefundNotify(req.headers, raw)
    res.json(result)
  } catch (e) {
    console.error('[wxpay refund-notify]', e.message)
    res.status(500).json({ code: 'FAIL', message: e.message || '处理失败' })
  }
})

app.get('/api/traffic/v1/me/orders', async (req, res) => {
  const uid = await requireUserAsync(req, res)
  if (!uid) return
  try {
    // 列表只读：关单交给定时任务；微信补记最多 1 单，详情页再精修
    const data = await commerceService.listOrdersAsync(uid, {
      status: req.query.status || '',
      statusIn: req.query.statusIn || '',
      orderType: req.query.orderType || '',
      types: req.query.types || '',
      page: Number(req.query.page || 1),
      pageSize: Number(req.query.pageSize || 50),
    })
    const list = Array.isArray(data.list) ? data.list : []
    let syncBudget = 1
    const synced = []
    for (const o of list) {
      if (
        syncBudget > 0 &&
        o &&
        o.needWxPay &&
        o.wxPrepayId &&
        (o.status === 'unpaid' || o.payStatus === 'prepay')
      ) {
        syncBudget -= 1
        try {
          synced.push(await commerceService.syncOrderPayIfNeeded(uid, o))
        } catch (_) {
          synced.push(o)
        }
      } else {
        synced.push(o)
      }
    }
    ok(res, { ...data, list: synced })
  } catch (e) {
    console.error('[orders] list', e && e.message)
    if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
    fail(res, 500, (e && e.message) || '订单列表失败')
  }
})

app.get(
  '/api/traffic/v1/me/orders/:id',
  wrap(async (req, res) => {
  const uid = await requireUserAsync(req, res)
  if (!uid) return
  try {
    // 整段走 queryAsync：async 路由里禁止 deasync 查单（支付后补记会 await 微信）
    let order = await commerceService.getOrderAsync(uid, req.params.id)
    if (!order) return fail(res, 404, '订单不存在')
    try {
      order = await commerceService.syncOrderPayIfNeeded(uid, order)
    } catch (e) {
      console.warn('[orders] detail sync pay', req.params.id, e && e.message)
    }
    ok(res, order)
  } catch (e) {
    console.error('[orders] detail', req.params.id, e && e.message)
    fail(res, 500, (e && e.message) || '订单查询失败')
  }
  })
)

app.post(
  '/api/traffic/v1/me/orders/:id/cancel',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const r = await dbMod.runSync(() => {
        let id = Number(req.params.id)
        if (!id) {
          const byNo = commerceService.getOrderByNo(uid, req.params.id)
          id = byNo && byNo.id
        }
        if (!id) return { ok: false, http: 404, msg: '订单不存在' }
        return commerceService.cancelOrder(uid, id)
      })
      if (r.http === 404) return fail(res, 404, r.msg)
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'cancel failed')
    }
  })
)

app.post(
  '/api/traffic/v1/me/orders/:id/confirm',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const r = await dbMod.runSync(() => {
        let id = Number(req.params.id)
        if (!id) {
          const byNo = commerceService.getOrderByNo(uid, req.params.id)
          id = byNo && byNo.id
        }
        if (!id) return { ok: false, http: 404, msg: '订单不存在' }
        return commerceService.confirmOrder(uid, id)
      })
      if (r.http === 404) return fail(res, 404, r.msg)
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'confirm failed')
    }
  })
)
app.get(
  '/api/traffic/v1/me/addresses',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    ok(res, { list: await commerceService.listAddressesAsync(uid) })
  })
)

async function handleSaveAddress(req, res) {
  const uid = await requireUserAsync(req, res)
  if (!uid) return
  // callContainer 偶发 body 空：兼容 data 包一层
  const body = (req.body && (req.body.data || req.body)) || {}
  try {
    const r = await dbMod.runSync(() => commerceService.saveAddress(uid, body))
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r.address, '地址已保存')
  } catch (e) {
    if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
    fail(res, 500, (e && e.message) || 'save address failed')
  }
}

// 小程序云托管对 POST 体更稳；保留 PUT 兼容
app.post('/api/traffic/v1/me/addresses', wrap(handleSaveAddress))
app.put('/api/traffic/v1/me/addresses', wrap(handleSaveAddress))

app.delete(
  '/api/traffic/v1/me/addresses/:id',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const r = await dbMod.runSync(() =>
        commerceService.deleteAddress(uid, Number(req.params.id))
      )
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'delete address failed')
    }
  })
)

app.post(
  '/api/traffic/v1/me/addresses/:id/default',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const r = await dbMod.runSync(() =>
        commerceService.setDefaultAddress(uid, Number(req.params.id))
      )
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r.address)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'default address failed')
    }
  })
)
app.get(
  '/api/traffic/v1/gifts',
  wrap(async (_req, res) => {
    const listing = require('./services/listingService')
    const list = (await listing.listGiftCatalogAsync()).map((o) => listing.mapGiftClient(o))
    ok(res, { list })
  })
)

/** —— 限时开兑 / 兑换动态 —— */
app.get(
  '/api/traffic/v1/flash/current',
  wrap(async (_req, res) => {
    try {
      ok(res, await require('./services/flashRedeemService').currentAsync())
    } catch (e) {
      console.warn('[flash/current]', e && e.message)
      // 降级空态，勿 500 拖死首页模块
      ok(res, {
        moduleTitle: '准点兑换',
        status: 'idle',
        title: '准点兑换',
        canRedeem: false,
        countdown: '00:00:00',
        countdownSec: 0,
        soldoutMsg: '',
        productId: '',
        productName: '',
        imageUrl: '',
        payLabel: '',
        payPoints: 0,
        payCashCent: 0,
        payCashYuan: 0,
      })
    }
  })
)

app.post(
  '/api/traffic/v1/flash/redeem',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const r = await dbMod.runSync(() =>
        require('./services/flashRedeemService').redeem(uid, req.body || {})
      )
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'flash redeem failed')
    }
  })
)

app.get(
  '/api/traffic/v1/flash/history',
  wrap(async (req, res) => {
    try {
      const data = await require('./services/flashRedeemService').historyAsync({
        page: Number(req.query.page || 1),
        pageSize: Number(req.query.pageSize || 20),
      })
      ok(res, data)
    } catch (e) {
      fail(res, 500, e.message || 'flash history failed')
    }
  })
)

/** 准点各整点礼品目录（小程序兑换记录页，兑好礼列表同款） */
app.get(
  '/api/traffic/v1/flash/slots',
  wrap(async (req, res) => {
    try {
      const data = await require('./services/flashRedeemService').listSlotGiftsPublicAsync()
      ok(res, data)
    } catch (e) {
      fail(res, 500, e.message || 'flash slots failed')
    }
  })
)

app.get(
  '/api/traffic/v1/activity/feed',
  wrap(async (req, res) => {
    try {
      const ops = await require('./services/opsService').getOpsAsync()
      const data = await require('./services/flashRedeemService').activityFeedAsync(
        Number(req.query.limit || 50),
        { allowDemo: !!ops.demoActivityFeed }
      )
      ok(res, data)
    } catch (e) {
      console.warn('[activity/feed]', e && e.message)
      ok(res, { items: [], list: [] })
    }
  })
)

app.get(
  '/api/traffic/v1/admin/flash-slots',
  wrap(async (_req, res) => {
    ok(res, { list: await require('./services/flashRedeemService').listSlotsAdminAsync() })
  })
)

app.put(
  '/api/traffic/v1/admin/flash-slots',
  adminSync((req, res) => {
    const body = req.body || {}
    if (Array.isArray(body.list)) {
      const r = require('./services/flashRedeemService').upsertBatch(body.list)
      if (!r.ok) {
        const first = (r.results || []).find((x) => !x.ok)
        return fail(res, 400, (first && first.msg) || '批量保存失败')
      }
      return ok(res, r)
    }
    const r = require('./services/flashRedeemService').upsertSlot(body)
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r)
  })
)
app.get(
  '/api/traffic/v1/admin/home-popup',
  wrap(async (_req, res) => {
    const ops = await require('./services/opsService').getOpsAsync()
    ok(res, { ...(ops.homePopup || {}), demoActivityFeed: !!ops.demoActivityFeed })
  })
)

app.put(
  '/api/traffic/v1/admin/home-popup',
  adminSync((req, res) => {
    const b = req.body || {}
    const patch = {
      homePopup: {
        enabled: b.enabled !== false,
        frequency: b.frequency === 'once' ? 'once' : 'daily',
        imageUrl: String(b.imageUrl || '').trim(),
        title: String(b.title || '').trim(),
        confirmText: String(b.confirmText || '去看看').trim(),
        confirmPath: String(b.confirmPath || 'gift').trim(),
        remark: String(b.remark || '').trim(),
      },
    }
    if (b.demoActivityFeed != null) patch.demoActivityFeed = !!b.demoActivityFeed
    const next = require('./services/opsService').saveOps(patch)
    ok(res, { ...(next.homePopup || {}), demoActivityFeed: !!next.demoActivityFeed })
  })
)
/** 测试专用：指定票号强制按「今天」可验（不影响其它票） */
app.get(
  '/api/traffic/v1/admin/festival/test-force-today',
  wrap(async (_req, res) => {
    const fest = require('./services/festivalTicketService')
    const ops = await require('./services/opsService').getOpsAsync()
    const f = (ops && ops.festival) || {}
    const nos = Array.isArray(f.testForceTodayTicketNos) ? f.testForceTodayTicketNos : []
    ok(res, {
      today: fest.shanghaiDayKey(),
      ticketNos: nos,
      hint: '仅名单内票号按今天可验/展示；测完请清空。其它票日期逻辑不变。',
    })
  })
)

app.put(
  '/api/traffic/v1/admin/festival/test-force-today',
  adminSync((req, res) => {
    const b = req.body || {}
    const raw = b.ticketNos != null ? b.ticketNos : b.ticketNo
    let list = []
    if (Array.isArray(raw)) list = raw
    else if (raw != null) list = String(raw).split(/[\s,;]+/)
    const ticketNos = [
      ...new Set(
        list
          .map((x) => String(x || '').trim().toUpperCase())
          .filter(Boolean)
      ),
    ]
    const next = require('./services/opsService').saveOps({
      festival: { testForceTodayTicketNos: ticketNos },
    })
    const fest = require('./services/festivalTicketService')
    ok(res, {
      today: fest.shanghaiDayKey(),
      ticketNos: (next.festival && next.festival.testForceTodayTicketNos) || ticketNos,
    })
  })
)

/** 汉服节页：原生报名开关 + 票价（关则仅 HTML 富文本） */
app.get(
  '/api/traffic/v1/admin/festival-ui',
  adminSync((_req, res) => {
    const ops = require('./services/opsService').getOps()
    const fest = require('./services/festivalTicketService')
    const f = ops.festival || {}
    ok(res, {
      registerEnabled: f.registerEnabled !== false,
      prices: fest.priceMap(),
      defaults: fest.DEFAULT_PRICE_YUAN,
    })
  })
)

app.put(
  '/api/traffic/v1/admin/festival-ui',
  adminSync((req, res) => {
    const b = req.body || {}
    const fest = require('./services/festivalTicketService')
    const patch = {
      festival: {
        registerEnabled:
          b.registerEnabled !== false && b.registerEnabled !== 0 && b.registerEnabled !== '0',
      },
    }
    if (b.prices && typeof b.prices === 'object') {
      const nextPrices = { ...(fest.DEFAULT_PRICE_YUAN || {}) }
      Object.keys(nextPrices).forEach((id) => {
        const v = Number(b.prices[id])
        if (Number.isFinite(v) && v > 0) nextPrices[id] = v
      })
      // 未单独配联报时，用两日之和
      if (!(Number(b.prices.fest_adult_both) > 0)) {
        nextPrices.fest_adult_both = Number(
          (Number(nextPrices.fest_adult_28) + Number(nextPrices.fest_adult_29)).toFixed(2)
        )
      }
      if (!(Number(b.prices.fest_child_both) > 0)) {
        nextPrices.fest_child_both = Number(
          (Number(nextPrices.fest_child_28) + Number(nextPrices.fest_child_29)).toFixed(2)
        )
      }
      patch.festival.prices = nextPrices
    }
    const next = require('./services/opsService').saveOps(patch)
    const prices = fest.priceMap()
    let htmlSync = null
    if (patch.festival && patch.festival.prices) {
      try {
        htmlSync = require('./services/festivalHtmlPriceSync').syncFestivalHtmlPrices(prices)
      } catch (e) {
        htmlSync = { error: (e && e.message) || 'html sync failed' }
        console.warn('[festival-ui] html price sync', e && e.message)
      }
    }
    ok(res, {
      registerEnabled: next.festival.registerEnabled !== false,
      prices,
      htmlSync,
    })
  })
)
/** —— 运营风控 / 内容 / 渠道 / 履约 —— */
app.get(
  '/api/traffic/v1/admin/risk',
  wrap(async (_req, res) => {
    ok(res, await opsService.riskSnapshotAsync())
  })
)

app.put('/api/traffic/v1/admin/risk', wrap(async (req, res) => {
  const b = req.body || {}
  const patch = {
    risk: {
      dailyIncentiveBudgetCent:
        b.dailyIncentiveBudgetCent != null
          ? Number(b.dailyIncentiveBudgetCent)
          : adminService.yuanToCent(b.dailyBudgetYuan),
      monthlyIncentiveBudgetCent:
        b.monthlyIncentiveBudgetCent != null
          ? Number(b.monthlyIncentiveBudgetCent)
          : adminService.yuanToCent(b.monthlyBudgetYuan),
      perUserDailyRedeemLimit: Number(b.perUserDailyRedeemLimit),
      perUserDailyLotteryLimit: Number(b.perUserDailyLotteryLimit),
      bigPrizeDailyCap: Number(b.bigPrizeDailyCap),
      fuseEnabled: b.fuseEnabled !== false,
      haltOnBudgetExceed: b.haltOnBudgetExceed !== false,
      allowCashRedeem: b.allowCashRedeem !== false,
      allowLotteryPhysical: b.allowLotteryPhysical !== false,
    },
  }
  patch.monetize = {}
  if (b.iaaEnabled != null) patch.monetize.iaaEnabled = !!b.iaaEnabled
  if (b.energyPerYuan != null) {
    patch.monetize.energyPerYuan = Math.max(1, Number(b.energyPerYuan) || 1000)
    patch.monetize.pointsToYuanRate = 1 / patch.monetize.energyPerYuan
  }
  if (b.lotteryEnergyCost != null) {
    patch.monetize.lotteryEnergyCost = Math.max(0, Number(b.lotteryEnergyCost) || 0)
  }
  if (!Object.keys(patch.monetize).length) delete patch.monetize
  try {
    await opsService.saveOpsAsync(patch)
    // 同步到草稿 game.economy，便于 bootstrap（纯 async）
    try {
      const draft =
        (await configService.getDraftAsync().catch(() => null)) ||
        (await configService.getPublishedAsync().catch(() => null)) ||
        {}
      if (!draft.game) draft.game = {}
      draft.game.economy = {
        ...(draft.game.economy || {}),
        energyPerYuan:
          (patch.monetize && patch.monetize.energyPerYuan) ||
          (draft.game.economy && draft.game.economy.energyPerYuan) ||
          1000,
        lotteryEnergyCost:
          (patch.monetize && patch.monetize.lotteryEnergyCost) != null
            ? patch.monetize.lotteryEnergyCost
            : (draft.game.economy && draft.game.economy.lotteryEnergyCost) != null
              ? draft.game.economy.lotteryEnergyCost
              : 50,
      }
      await configService.saveDraftAsync(draft)
    } catch (_) {}
  } catch (e) {
    if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
    return fail(res, 500, (e && e.message) || 'risk save failed')
  }
  ok(res, await opsService.riskSnapshotAsync())
}))

app.post(
  '/api/traffic/v1/admin/risk/fuse',
  wrap(async (req, res) => {
    const fused = !!(req.body && req.body.fused)
    try {
      ok(
        res,
        await dbMod.runSync(() =>
          opsService.setFuse(fused, (req.body && req.body.reason) || '')
        )
      )
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'fuse failed')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/banners',
  wrap(async (req, res) => {
    try {
      ok(
        res,
        {
          list: await dbMod.runSync(() =>
            opsService.listBanners(req.query.pageKey || '', baseUrl(req))
          ),
        }
      )
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'banners failed')
    }
  })
)

app.put(
  '/api/traffic/v1/admin/banners',
  wrap(async (req, res) => {
    try {
      const r = await dbMod.runSync(() =>
        opsService.upsertBanner({ ...(req.body || {}), _baseUrl: baseUrl(req) })
      )
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r.item)
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'banner upsert failed')
    }
  })
)

app.delete(
  '/api/traffic/v1/admin/banners/:id',
  wrap(async (req, res) => {
    try {
      ok(res, await dbMod.runSync(() => opsService.deleteBanner(req.params.id)))
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'banner delete failed')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/copy',
  wrap(async (_req, res) => {
    try {
      ok(res, { list: await dbMod.runSync(() => opsService.listCopy()) })
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'copy list failed')
    }
  })
)

app.put(
  '/api/traffic/v1/admin/copy',
  wrap(async (req, res) => {
    try {
      const r = await dbMod.runSync(() => opsService.upsertCopy(req.body || {}))
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, { ok: true })
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'copy upsert failed')
    }
  })
)
app.get(
  '/api/traffic/v1/admin/channels',
  wrap(async (_req, res) => {
    const [list, stats] = await Promise.all([
      opsService.listChannelsAsync(),
      opsService.channelStatsAsync(),
    ])
    ok(res, { list, stats })
  })
)

app.put(
  '/api/traffic/v1/admin/channels',
  adminSync((req, res) => {
    const r = opsService.upsertChannel(req.body || {})
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, { ok: true })
  })
)

app.get(
  '/api/traffic/v1/admin/gifts',
  adminSync((_req, res) => {
    ok(res, { list: opsService.listGiftSkus() })
  })
)

app.put(
  '/api/traffic/v1/admin/gifts',
  adminSync((req, res) => {
    const r = opsService.upsertGiftSku(req.body || {})
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r.item || { ok: true })
  })
)
/** —— 活动（C 端） —— */
app.get(
  '/api/traffic/v1/organizations/:id',
  wrap(async (req, res) => {
    try {
      const org = require('./services/cmsAuthService').getOrganizationPublic(Number(req.params.id))
      if (!org) return fail(res, 404, '主办方不存在')
      ok(res, { organization: org })
    } catch (e) {
      fail(res, 400, (e && e.message) || '读取失败')
    }
  })
)

app.get(
  '/api/traffic/v1/activities',
  wrap(async (req, res) => {
    try {
      ok(
        res,
        require('./services/activityService').listPublic({
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 20),
          organizationId: Number(req.query.organizationId || 0) || undefined,
        })
      )
    } catch (e) {
      fail(res, 500, (e && e.message) || 'activities failed')
    }
  })
)

app.get(
  '/api/traffic/v1/activity-registrations/:id',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const row = require('./services/activityService').getRegistration(uid, Number(req.params.id))
    if (!row) return fail(res, 404, '报名不存在')
    ok(res, { registration: row })
  })
)

app.get(
  '/api/traffic/v1/me/activity-registrations',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(
        res,
        require('./services/activityService').listMyRegistrations(uid, {
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 30),
        })
      )
    } catch (e) {
      fail(res, 500, (e && e.message) || 'list failed')
    }
  })
)

app.get(
  '/api/traffic/v1/activities/:id',
  wrap(async (req, res) => {
    try {
      const act = require('./services/activityService')
      let uid = 0
      try {
        uid =
          (req && req.authResolved ? req.authUserId : null) ||
          (await authService.userFromTokenAsync(authToken(req))) ||
          0
      } catch (_) {
        uid = 0
      }
      const detail = act.getPublic(Number(req.params.id), { userId: uid })
      if (!detail) return fail(res, 404, '活动不存在或已下架')
      ok(res, {
        activity: detail,
        recommend: act.listRecommend(detail.id, 6),
      })
    } catch (e) {
      fail(res, 500, (e && e.message) || 'activity detail failed')
    }
  })
)

app.post(
  '/api/traffic/v1/activities/:id/favorite',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, require('./services/activityService').toggleFavorite(uid, Number(req.params.id)))
    } catch (e) {
      fail(res, 400, (e && e.message) || '收藏失败')
    }
  })
)

app.post(
  '/api/traffic/v1/activities/:id/register',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const r = require('./services/activityService').createRegistration(uid, {
        ...(req.body || {}),
        activityId: Number(req.params.id),
      })
      if (!r.ok) return fail(res, 400, r.msg)
      ok(res, r)
    } catch (e) {
      fail(res, 400, (e && e.message) || '报名失败')
    }
  })
)

/** —— 运营台 · 活动管理 —— */
app.get(
  '/api/traffic/v1/admin/activities',
  adminSync((req, res) => {
    ok(
      res,
      require('./services/activityService').listAdmin({
        q: req.query.q || '',
        page: Number(req.query.page || 1),
        pageSize: Number(req.query.pageSize || 30),
        organizationIds: req.query.organizationIds || req.query.orgIds || '',
        actor: req.cmsAdmin,
      })
    )
  })
)

app.get(
  '/api/traffic/v1/admin/activities/:id',
  adminSync((req, res) => {
    try {
      const detail = require('./services/activityService').getAdmin(Number(req.params.id), req.cmsAdmin)
      if (!detail) return fail(res, 404, '活动不存在')
      ok(res, detail)
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '读取失败')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/activities/:id/qrcode',
  wrap(async (req, res) => {
    const id = Number(req.params.id)
    let title = ''
    try {
      const detail = await dbMod.runSync(() =>
        require('./services/activityService').getAdmin(id, req.cmsAdmin)
      )
      if (!detail) return fail(res, 404, '活动不存在')
      title = (detail.activity && detail.activity.title) || ''
    } catch (e) {
      return fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '读取失败')
    }
    try {
      await sendEntryQr(res, { kind: 'activity', id, title })
    } catch (e) {
      if (!res.headersSent) fail(res, 500, (e && e.message) || '生成二维码失败')
    }
  })
)

app.post(
  '/api/traffic/v1/admin/activities',
  adminSync((req, res) => {
    try {
      ok(res, {
        activity: require('./services/activityService').upsertActivity(req.body || {}, req.cmsAdmin),
      })
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '保存失败')
    }
  })
)

app.put(
  '/api/traffic/v1/admin/activities/:id',
  adminSync((req, res) => {
    try {
      ok(
        res,
        {
          activity: require('./services/activityService').upsertActivity(
            {
              ...(req.body || {}),
              id: Number(req.params.id),
            },
            req.cmsAdmin
          ),
        }
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '保存失败')
    }
  })
)

app.delete(
  '/api/traffic/v1/admin/activities/:id',
  adminSync((req, res) => {
    try {
      ok(res, require('./services/activityService').deleteActivity(Number(req.params.id), req.cmsAdmin))
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '删除失败')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/activities/:id/registrations',
  adminSync((req, res) => {
    try {
      ok(
        res,
        require('./services/activityService').listRegistrationsAdmin(Number(req.params.id), {
          q: req.query.q || '',
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 50),
          actor: req.cmsAdmin,
        })
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '读取失败')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/trade-orders',
  adminSync((req, res) => {
    try {
      ok(
        res,
        require('./services/activityService').listTradeOrdersAdmin({
          actor: req.cmsAdmin,
          q: req.query.q || '',
          payStatus: req.query.payStatus || '',
          orderStatus: req.query.orderStatus || req.query.status || '',
          organizationIds: req.query.organizationIds || req.query.orgIds || '',
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 30),
        })
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '读取失败')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/activities/:id/finance-stats',
  adminSync((req, res) => {
    try {
      ok(
        res,
        require('./services/activityService').getActivityFinanceStats(Number(req.params.id), req.cmsAdmin)
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '统计失败')
    }
  })
)

app.patch('/api/traffic/v1/admin/activity-registrations/:id', async (req, res) => {
  try {
    const body = req.body || {}
    const out = await require('./services/activityService').setRegistrationAuditAsync(
      Number(req.params.id),
      body.auditStatus || '',
      { retryRefund: !!body.retryRefund, actor: req.cmsAdmin }
    )
    if (out.refund && out.refund.ok === false) {
      return ok(res, {
        ...out,
        warning: out.refund.msg || '审核已更新，但退款失败，可点「重试退款」',
      })
    }
    ok(res, out)
  } catch (e) {
    console.error('[activity audit]', e && e.message)
    fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '更新失败')
  }
})

app.post('/api/traffic/v1/admin/activity-registrations/:id/refund', async (req, res) => {
  try {
    const body = req.body || {}
    const out = await require('./services/activityService').refundRegistrationAsync(Number(req.params.id), {
      actor: req.cmsAdmin,
      reason: body.reason || '活动报名退款',
    })
    if (out.refund && out.refund.ok === false) {
      return ok(res, {
        ...out,
        warning: out.refund.msg || '退款失败',
      })
    }
    ok(res, out)
  } catch (e) {
    console.error('[activity refund]', e && e.message)
    fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '退款失败')
  }
})

app.post('/api/traffic/v1/admin/activity-registrations/:id/reconcile', async (req, res) => {
  try {
    const out = await require('./services/activityService').reconcileRegistrationPayAsync(
      Number(req.params.id),
      { actor: req.cmsAdmin }
    )
    ok(res, out)
  } catch (e) {
    console.error('[activity reconcile]', e && e.message)
    fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '核对失败')
  }
})

app.patch(
  '/api/traffic/v1/admin/activities/:id/status',
  adminSync((req, res) => {
    try {
      ok(
        res,
        require('./services/activityService').setActivityStatus(
          Number(req.params.id),
          (req.body && req.body.status) || 'on',
          req.cmsAdmin
        )
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '更新失败')
    }
  })
)

app.patch(
  '/api/traffic/v1/admin/activities/:id/audit',
  adminSync((req, res) => {
    try {
      ok(
        res,
        require('./services/activityService').setActivityAuditAdmin(
          Number(req.params.id),
          (req.body && (req.body.auditStatus || req.body.audit_status)) || 'pending',
          req.cmsAdmin
        )
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '审核失败')
    }
  })
)

app.patch(
  '/api/traffic/v1/admin/organizations/:id/audit',
  adminSync((req, res) => {
    try {
      ok(
        res,
        cmsAuth.setOrganizationAuditAdmin(
          Number(req.params.id),
          (req.body && (req.body.auditStatus || req.body.audit_status)) || 'pending',
          req.cmsAdmin
        )
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '审核失败')
    }
  })
)

/** —— 调查问卷（B 端）—— */
app.get(
  '/api/traffic/v1/surveys/:token',
  adminSync((req, res) => {
    try {
      const survey = require('./services/surveyService').getPublicByToken(req.params.token, {
        bumpView: true,
      })
      if (!survey) return fail(res, 404, '问卷不存在或已下架')
      ok(res, { survey })
    } catch (e) {
      fail(res, 400, (e && e.message) || '读取失败')
    }
  })
)

app.post(
  '/api/traffic/v1/surveys/:token/submit',
  adminSync((req, res) => {
    try {
      const ip =
        (req.headers['x-forwarded-for'] && String(req.headers['x-forwarded-for']).split(',')[0].trim()) ||
        req.ip ||
        ''
      const out = require('./services/surveyService').submitByToken(req.params.token, req.body || {}, {
        ip,
        ua: req.get('user-agent') || '',
      })
      ok(res, out)
    } catch (e) {
      fail(res, e && e.status ? e.status : 400, (e && e.message) || '提交失败')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/surveys',
  adminSync((req, res) => {
    ok(
      res,
      require('./services/surveyService').listAdmin({
        q: req.query.q || '',
        page: Number(req.query.page || 1),
        pageSize: Number(req.query.pageSize || 30),
        organizationIds: req.query.organizationIds || req.query.orgIds || '',
        actor: req.cmsAdmin,
      })
    )
  })
)

app.get(
  '/api/traffic/v1/admin/surveys/:id',
  adminSync((req, res) => {
    try {
      const detail = require('./services/surveyService').getAdmin(Number(req.params.id), req.cmsAdmin)
      if (!detail) return fail(res, 404, '问卷不存在')
      ok(res, detail)
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '读取失败')
    }
  })
)

app.post(
  '/api/traffic/v1/admin/surveys',
  adminSync((req, res) => {
    try {
      ok(res, require('./services/surveyService').upsertSurvey(req.body || {}, req.cmsAdmin))
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '保存失败')
    }
  })
)

app.put(
  '/api/traffic/v1/admin/surveys/:id',
  adminSync((req, res) => {
    try {
      ok(
        res,
        require('./services/surveyService').upsertSurvey(
          { ...(req.body || {}), id: Number(req.params.id) },
          req.cmsAdmin
        )
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '保存失败')
    }
  })
)

app.delete(
  '/api/traffic/v1/admin/surveys/:id',
  adminSync((req, res) => {
    try {
      ok(res, require('./services/surveyService').deleteSurvey(Number(req.params.id), req.cmsAdmin))
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '删除失败')
    }
  })
)

app.patch(
  '/api/traffic/v1/admin/surveys/:id/status',
  adminSync((req, res) => {
    try {
      ok(
        res,
        require('./services/surveyService').setSurveyStatus(
          Number(req.params.id),
          (req.body && req.body.status) || 'on',
          req.cmsAdmin
        )
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '更新失败')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/surveys/:id/submissions',
  adminSync((req, res) => {
    try {
      ok(
        res,
        require('./services/surveyService').listSubmissionsAdmin(Number(req.params.id), {
          q: req.query.q || '',
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 50),
          actor: req.cmsAdmin,
        })
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '读取失败')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/surveys/:id/submissions.csv',
  adminSync((req, res) => {
    try {
      const out = require('./services/surveyService').buildCsv(Number(req.params.id), {
        q: req.query.q || '',
        actor: req.cmsAdmin,
      })
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(out.filename)}`
      )
      res.send(out.csv)
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '导出失败')
    }
  })
)

/** C 端：我的主办方 / 我创建的活动 */
app.get(
  '/api/traffic/v1/me/activity-orgs',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, { list: cmsAuth.listOrganizationsByOwner(uid) })
    } catch (e) {
      fail(res, 500, (e && e.message) || 'list failed')
    }
  })
)

app.post(
  '/api/traffic/v1/me/activity-orgs',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, { organization: cmsAuth.upsertOrganizationByOwner(uid, req.body || {}) })
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '保存失败')
    }
  })
)

app.get(
  '/api/traffic/v1/me/activities',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(
        res,
        require('./services/activityService').listMineActivities(uid, {
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 20),
        })
      )
    } catch (e) {
      fail(res, 500, (e && e.message) || 'list failed')
    }
  })
)

app.post(
  '/api/traffic/v1/me/activities',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, require('./services/activityService').upsertActivityByOwner(uid, req.body || {}))
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '保存失败')
    }
  })
)

app.get(
  '/api/traffic/v1/me/activities/:id',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const data = require('./services/activityService').getOwned(uid, Number(req.params.id))
      if (!data) return fail(res, 404, '不存在')
      ok(res, data)
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '读取失败')
    }
  })
)

/** —— 网络投票（C 端） —— */
app.get(
  '/api/traffic/v1/banners',
  wrap(async (req, res) => {
    try {
      const pageKey = String(req.query.pageKey || req.query.page || 'home').trim() || 'home'
      const rows = require('./services/opsService')
        .listBanners(pageKey)
        .filter((b) => b.status === 'on')
        .map((b) => {
          const imageUrl = mediaUrl.clientMediaPath(b.image_url_raw || b.image_url || '') || ''
          return {
            id: b.id,
            title: b.title || '',
            sub: b.sub || '',
            imageUrl: imageUrl.startsWith('/static/') ? '' : imageUrl,
            tone: b.tone || 'orange',
            linkKey: b.link_key || '',
          }
        })
        .filter((b) => !!b.imageUrl)
      ok(res, { list: rows, pageKey })
    } catch (e) {
      fail(res, 500, (e && e.message) || 'banners failed')
    }
  })
)

app.get(
  '/api/traffic/v1/votes',
  wrap(async (req, res) => {
    try {
      ok(
        res,
        require('./services/voteService').listPublic({
          q: req.query.q || '',
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 20),
        })
      )
    } catch (e) {
      fail(res, 500, (e && e.message) || 'votes failed')
    }
  })
)

app.get(
  '/api/traffic/v1/votes/:id',
  wrap(async (req, res) => {
    try {
      const bump = String(req.query.bumpView || '1') !== '0'
      const data = require('./services/voteService').getPublic(Number(req.params.id), { bumpView: bump })
      if (!data) return fail(res, 404, '投票活动不存在')
      ok(res, data)
    } catch (e) {
      fail(res, 400, (e && e.message) || '读取失败')
    }
  })
)

app.get(
  '/api/traffic/v1/votes/:id/entries',
  wrap(async (req, res) => {
    try {
      ok(
        res,
        require('./services/voteService').listEntriesPublic(Number(req.params.id), {
          q: req.query.q || '',
          groupId: Number(req.query.groupId || 0),
          sort: req.query.sort || '',
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 20),
        })
      )
    } catch (e) {
      fail(res, 400, (e && e.message) || '读取失败')
    }
  })
)

app.get(
  '/api/traffic/v1/votes/:id/rank',
  wrap(async (req, res) => {
    try {
      ok(
        res,
        require('./services/voteService').rankEntries(Number(req.params.id), {
          groupId: Number(req.query.groupId || 0),
          limit: Number(req.query.limit || 50),
        })
      )
    } catch (e) {
      fail(res, 400, (e && e.message) || '读取失败')
    }
  })
)

app.get(
  '/api/traffic/v1/votes/:id/quota',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, require('./services/voteService').getQuota(uid, Number(req.params.id)))
    } catch (e) {
      fail(res, 400, (e && e.message) || '读取失败')
    }
  })
)

app.post(
  '/api/traffic/v1/votes/:id/vote',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const entryId = Number((req.body && req.body.entryId) || req.query.entryId || 0)
      ok(res, require('./services/voteService').castVote(uid, Number(req.params.id), entryId))
    } catch (e) {
      fail(res, 400, (e && e.message) || '投票失败')
    }
  })
)

app.post(
  '/api/traffic/v1/votes/:id/entries',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, require('./services/voteService').submitEntry(uid, Number(req.params.id), req.body || {}))
    } catch (e) {
      fail(res, 400, (e && e.message) || '报名失败')
    }
  })
)

app.get(
  '/api/traffic/v1/me/votes',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(
        res,
        require('./services/voteService').listMine(uid, {
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 20),
        })
      )
    } catch (e) {
      fail(res, 500, (e && e.message) || 'list failed')
    }
  })
)

app.post(
  '/api/traffic/v1/me/votes',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(res, require('./services/voteService').upsertCampaignByOwner(uid, req.body || {}))
    } catch (e) {
      fail(res, 400, (e && e.message) || '保存失败')
    }
  })
)

app.get(
  '/api/traffic/v1/me/votes/:id',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const data = require('./services/voteService').getOwned(uid, Number(req.params.id))
      if (!data) return fail(res, 404, '不存在')
      ok(res, data)
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '读取失败')
    }
  })
)

app.get(
  '/api/traffic/v1/me/votes/:id/entries',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(
        res,
        require('./services/voteService').listEntriesForOwner(uid, Number(req.params.id), {
          auditStatus: req.query.auditStatus || '',
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 50),
        })
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '读取失败')
    }
  })
)

app.patch(
  '/api/traffic/v1/me/vote-entries/:id',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const entry = require('./services/voteService').setEntryAudit(
        uid,
        Number(req.params.id),
        (req.body && req.body.auditStatus) || ''
      )
      ok(res, { entry })
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '更新失败')
    }
  })
)

app.post(
  '/api/traffic/v1/me/upload',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      const body = req.body || {}
      const raw = String(body.base64 || body.data || '')
      if (!raw) return fail(res, 400, '缺少文件数据')
      const m = raw.match(/^data:([^;]+);base64,(.+)$/) || []
      const mime = String(body.mime || m[1] || 'image/jpeg').slice(0, 64)
      const b64 = m[2] || raw.replace(/^data:[^;]+;base64,/, '')
      const buffer = Buffer.from(b64, 'base64')
      const max = /video\//i.test(mime) ? 20 * 1024 * 1024 : 3 * 1024 * 1024
      if (!buffer.length || buffer.length > max) return fail(res, 400, '文件过大或无效')
      let outBuf = buffer
      let outMime = mime
      let ext = 'bin'
      if (/^image\//i.test(mime)) {
        const compressed = await compressImage(buffer, mime)
        outBuf = compressed.buffer
        outMime = compressed.mime
        ext = outMime === 'image/webp' ? 'webp' : outMime === 'image/png' ? 'png' : 'jpg'
      } else if (/video\//i.test(mime)) {
        ext = 'mp4'
        outMime = 'video/mp4'
      } else {
        return fail(res, 400, '仅支持图片或视频')
      }
      const folder = String(body.folder || 'vote').replace(/[^\w-]/g, '') || 'vote'
      const key = `qmyx/${folder}/u${uid}_${Date.now()}.${ext}`
      const put = await cos.putObject({
        key,
        buffer: outBuf,
        mime: outMime,
        originalName: `upload.${ext}`,
      })
      const storagePath = mediaUrl.toStoragePath(put.path) || `/uploads/${put.cosKey}`
      ok(res, { path: storagePath, cosKey: put.cosKey })
    } catch (e) {
      console.error('[me/upload]', e && e.message)
      fail(res, 500, e.message || '上传失败')
    }
  })
)

/** —— 运营台 · 网络投票 —— */
app.get(
  '/api/traffic/v1/admin/votes',
  adminSync((req, res) => {
    try {
      ok(
        res,
        require('./services/voteService').listAdmin({
          q: req.query.q || '',
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 30),
          organizationIds: req.query.organizationIds || req.query.orgIds || '',
          actor: req.cmsAdmin,
        })
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '读取失败')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/votes/:id',
  adminSync((req, res) => {
    try {
      const data = require('./services/voteService').getAdmin(Number(req.params.id), req.cmsAdmin)
      if (!data) return fail(res, 404, '不存在')
      ok(res, data)
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '读取失败')
    }
  })
)

app.get(
  '/api/traffic/v1/admin/votes/:id/qrcode',
  wrap(async (req, res) => {
    const id = Number(req.params.id)
    let title = ''
    try {
      const data = await dbMod.runSync(() =>
        require('./services/voteService').getAdmin(id, req.cmsAdmin)
      )
      if (!data) return fail(res, 404, '投票不存在')
      title = (data.campaign && data.campaign.title) || ''
    } catch (e) {
      return fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '读取失败')
    }
    try {
      await sendEntryQr(res, { kind: 'vote', id, title })
    } catch (e) {
      if (!res.headersSent) fail(res, 500, (e && e.message) || '生成二维码失败')
    }
  })
)

app.patch(
  '/api/traffic/v1/admin/votes/:id/status',
  adminSync((req, res) => {
    try {
      ok(
        res,
        require('./services/voteService').setCampaignStatusAdmin(
          Number(req.params.id),
          (req.body && req.body.status) || 'off',
          req.cmsAdmin
        )
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '更新失败')
    }
  })
)

app.patch(
  '/api/traffic/v1/admin/votes/:id/audit',
  adminSync((req, res) => {
    try {
      ok(
        res,
        require('./services/voteService').setCampaignAuditAdmin(
          Number(req.params.id),
          (req.body && req.body.auditStatus) || 'pending',
          req.cmsAdmin
        )
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '审核失败')
    }
  })
)

app.post(
  '/api/traffic/v1/admin/votes',
  adminSync((req, res) => {
    try {
      ok(res, require('./services/voteService').upsertCampaignAdmin(req.body || {}, req.cmsAdmin))
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '创建失败')
    }
  })
)

app.put(
  '/api/traffic/v1/admin/votes/:id',
  adminSync((req, res) => {
    try {
      const body = Object.assign({}, req.body || {}, { id: Number(req.params.id) })
      ok(res, require('./services/voteService').upsertCampaignAdmin(body, req.cmsAdmin))
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '保存失败')
    }
  })
)

function adminDeleteVote(req, res) {
  try {
    ok(res, require('./services/voteService').deleteCampaignAdmin(Number(req.params.id), req.cmsAdmin))
  } catch (e) {
    fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '删除失败')
  }
}

app.delete('/api/traffic/v1/admin/votes/:id', adminSync(adminDeleteVote))
// 部分网关对 DELETE 不友好：同语义 POST 兜底
app.post('/api/traffic/v1/admin/votes/:id/delete', adminSync(adminDeleteVote))

app.get(
  '/api/traffic/v1/admin/votes/:id/entries',
  adminSync((req, res) => {
    try {
      ok(
        res,
        require('./services/voteService').listEntriesAdmin(Number(req.params.id), {
          auditStatus: req.query.auditStatus || '',
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 50),
          actor: req.cmsAdmin,
        })
      )
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '读取失败')
    }
  })
)

app.patch(
  '/api/traffic/v1/admin/vote-entries/:id',
  adminSync((req, res) => {
    try {
      const body = req.body || {}
      const vote = require('./services/voteService')
      if (body.auditStatus && body.name == null && body.images == null && body.intro == null) {
        const entry = vote.setEntryAudit(null, Number(req.params.id), body.auditStatus, {
          actor: req.cmsAdmin,
        })
        return ok(res, { entry })
      }
      const campId = Number(body.campaignId || 0)
      if (!campId) throw new Error('缺少 campaignId')
      const entry = vote.upsertEntryAdmin(campId, { ...body, id: Number(req.params.id) }, {
        actor: req.cmsAdmin,
      })
      ok(res, { entry })
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '更新失败')
    }
  })
)

app.post(
  '/api/traffic/v1/admin/votes/:id/entries',
  adminSync((req, res) => {
    try {
      const entry = require('./services/voteService').upsertEntryAdmin(
        Number(req.params.id),
        req.body || {},
        { actor: req.cmsAdmin }
      )
      ok(res, { entry })
    } catch (e) {
      fail(res, e && e.status === 403 ? 403 : 400, (e && e.message) || '保存失败')
    }
  })
)

/** —— 运营台 · B端抽奖用户（gala 主办账号） —— */
app.get(
  '/api/traffic/v1/admin/gala-hosts',
  adminSync((req, res) => {
    const gala = require('./services/galaService')
    ok(
      res,
      gala.listHostsAdmin({
        q: req.query.q || '',
        page: Number(req.query.page || 1),
        pageSize: Number(req.query.pageSize || 30),
      })
    )
  })
)

app.get(
  '/api/traffic/v1/admin/gala-hosts/:id',
  adminSync((req, res) => {
    const detail = require('./services/galaService').getHostAdminDetail(Number(req.params.id))
    if (!detail) return fail(res, 404, '账号不存在')
    ok(res, detail)
  })
)

app.post('/api/traffic/v1/admin/redeems/:id/ship', async (req, res) => {
  try {
    const r = await opsService.shipOrder(Number(req.params.id), {
      carrier: (req.body && req.body.carrier) || '',
      trackingNo: (req.body && req.body.trackingNo) || '',
    })
    if (!r.ok) return fail(res, 400, r.msg)
    ok(res, r)
  } catch (e) {
    console.error('[admin ship]', e && e.message)
    fail(res, 400, (e && e.message) || '发货失败')
  }
})

/** 单条重推微信发货信息 */
app.post('/api/traffic/v1/admin/redeems/:id/wx-shipping/resync', async (req, res) => {
  try {
    const r = await require('./services/wxShippingService').resyncOrderById(Number(req.params.id))
    if (!r.ok) return fail(res, 400, r.msg || '重推失败')
    ok(res, r)
  } catch (e) {
    console.error('[admin wx-shipping resync one]', e && e.message)
    fail(res, 400, (e && e.message) || '重推失败')
  }
})

/** 批量补同步：兑换履约实物已发货漏推 */
app.post('/api/traffic/v1/admin/redeems/wx-shipping/resync', async (req, res) => {
  try {
    const limit = Number((req.body && req.body.limit) || req.query.limit || 50)
    const r = await require('./services/wxShippingService').resyncPending({ limit, virtualOnly: false })
    ok(res, r)
  } catch (e) {
    console.error('[admin wx-shipping resync batch]', e && e.message)
    fail(res, 400, (e && e.message) || '补同步失败')
  }
})

/** 交易订单：活动/汉服节虚拟单批量补同步微信发货（先查微信支付单号再录入） */
app.post('/api/traffic/v1/admin/trade-orders/wx-shipping/resync', async (req, res) => {
  try {
    const limit = Number((req.body && req.body.limit) || req.query.limit || 50)
    const r = await require('./services/wxShippingService').resyncPending({ limit, virtualOnly: true })
    ok(res, r)
  } catch (e) {
    console.error('[admin trade-orders wx-shipping resync]', e && e.message)
    fail(res, 400, (e && e.message) || '补同步失败')
  }
})

/** 核对：微信是否已开通发货管理 + 是否完成商户结算确认 + 订单详情 path */
app.get('/api/traffic/v1/admin/wx/trade-managed', async (req, res) => {
  try {
    const r = await require('./services/wxShippingService').tradeManagedStatus()
    ok(res, r)
  } catch (e) {
    console.error('[admin trade-managed]', e && e.message)
    fail(res, 400, (e && e.message) || '查询失败')
  }
})

/** 主动写入订单详情 path（等同后台「订单信息录入」） */
app.post('/api/traffic/v1/admin/wx/order-detail-path', async (req, res) => {
  try {
    const ship = require('./services/wxShippingService')
    const r = await ship.ensureMsgJumpPath({ force: true })
    const st = await ship.tradeManagedStatus()
    ok(res, { ensure: r, status: st })
  } catch (e) {
    console.error('[admin order-detail-path]', e && e.message)
    fail(res, 400, (e && e.message) || '设置失败')
  }
})

/** 运营台发起微信退款（记支出） */
app.post('/api/traffic/v1/admin/redeems/:id/refund', async (req, res) => {
  try {
    const [rows] = await dbMod.queryAsync(`SELECT * FROM redeem_order WHERE id=? LIMIT 1`, [
      Number(req.params.id),
    ])
    const order = rows && rows[0]
    if (!order) return fail(res, 404, '订单不存在')
    const wxPay = require('./services/wxPayService')
    const amountCent =
      req.body && req.body.amountCent != null
        ? Number(req.body.amountCent)
        : req.body && req.body.amountYuan != null
          ? adminService.yuanToCent(req.body.amountYuan)
          : undefined
    const r = await wxPay.createRefund({
      orderNo: order.order_no,
      amountCent,
      reason: (req.body && req.body.reason) || '运营退款',
    })
    if (!r.ok) return fail(res, 400, r.msg || '退款失败')
    ok(res, r)
  } catch (e) {
    console.error('[admin refund]', e.message)
    if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
    fail(res, 400, e.message || '退款失败')
  }
})

app.get(
  '/api/traffic/v1/admin/audit',
  wrap(async (req, res) => {
    try {
      ok(
        res,
        await dbMod.runSync(() =>
          opsService.listAudit({
            page: Number(req.query.page || 1),
            pageSize: Number(req.query.pageSize || 50),
          })
        )
      )
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'audit failed')
    }
  })
)
app.post(
  '/api/traffic/v1/feedback',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    const fb = require('./services/feedbackService')
    try {
      ok(res, await dbMod.runSync(() => fb.submit(uid, req.body || {})))
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 400, (e && e.message) || '提交失败')
    }
  })
)

app.get(
  '/api/traffic/v1/feedback/mine',
  wrap(async (req, res) => {
    const uid = await requireUserAsync(req, res)
    if (!uid) return
    try {
      ok(
        res,
        await dbMod.runSync(() =>
          require('./services/feedbackService').listMine(uid, {
            limit: Number(req.query.limit || 20),
          })
        )
      )
    } catch (e) {
      if (isBusyError(e)) return fail(res, 503, '服务繁忙，请稍后')
      fail(res, 500, (e && e.message) || 'feedback mine failed')
    }
  })
)
app.get('/api/traffic/v1/admin/feedback', wrap(async (req, res) => {
  ok(
    res,
    await require('./services/feedbackService').adminListAsync({
      status: req.query.status || '',
      limit: Number(req.query.limit || 50),
      offset: Number(req.query.offset || 0),
    })
  )
}))

app.post(
  '/api/traffic/v1/admin/feedback/:id/reply',
  adminSync((req, res) => {
    const row = require('./services/feedbackService').adminReply(req.params.id, {
      reply: (req.body && req.body.reply) || '',
      status: (req.body && req.body.status) || 'replied',
    })
    ok(res, row)
  })
)

app.post(
  '/api/traffic/v1/admin/feedback/:id/status',
  adminSync((req, res) => {
    ok(
      res,
      require('./services/feedbackService').adminSetStatus(
        req.params.id,
        (req.body && req.body.status) || ''
      )
    )
  })
)
app.get(
  '/api/traffic/v1/risk',
  wrap(async (_req, res) => {
    const payload = await opsService.clientRiskPayloadAsync()
    ok(res, payload)
  })
)

app.get('/', (_req, res) => {
  res.redirect('/qmyx/')
})

app.get('/api/traffic/v1/admin/health/db', wrap(async (_req, res) => {
  const [[pingRows], [draftRows], [productRows]] = await Promise.all([
    dbMod.queryAsync('SELECT 1 AS ok'),
    dbMod.queryAsync('SELECT version, LENGTH(payload_json) AS n FROM config_draft WHERE id=1'),
    dbMod.queryAsync('SELECT COUNT(*) AS n FROM product'),
  ])
  const row = pingRows && pingRows[0]
  const draft = draftRows && draftRows[0]
  const products = productRows && productRows[0]
  ok(res, {
    dialect: dbMod.DIALECT,
    ping: row && row.ok === 1,
    draftVersion: draft && draft.version,
    draftBytes: draft && draft.n,
    productCount: products && products.n,
  })
}))

app.use((err, req, res, _next) => {
  console.error('[api:unhandled]', req.method, req.path, err && err.message)
  if (res.headersSent) return
  if (isBusyError(err)) return fail(res, 503, '服务繁忙，请稍后')
  fail(res, 500, (err && err.message) || '服务器错误')
})

function gracefulShutdown(signal) {
  if (_shuttingDown) return
  _shuttingDown = true
  console.log(`[shutdown] ${signal} received`)
  const done = () => {
    Promise.resolve(dbMod.closePool ? dbMod.closePool() : null)
      .catch(() => {})
      .finally(() => process.exit(0))
  }
  if (_httpServer) {
    _httpServer.close(() => done())
    setTimeout(done, 8000).unref()
  } else {
    done()
  }
}

function startServer() {
  // 必须 0.0.0.0，否则探针打 Pod IP 会 connection refused
  const host = process.env.CMS_BIND_HOST || '0.0.0.0'
  const deferBootMs = Math.max(0, Number(process.env.CMS_DEFER_BOOT_MS || 2500))
  _httpServer = app.listen(PORT, host, () => {
    console.log(`traffic-cms 运行在 http://${host}:${PORT}`)
    console.log(`运营台 http://127.0.0.1:${PORT}/qmyx/`)
    console.log(`公网/云托管见 deploy/CLOUD_HOSTING.md ；本地反代见 deploy/nginx-qmyx.conf.example`)
    console.log(`COS_MODE=${cos.MODE}`)
    try {
      const wx = require('./services/wxAuth')
      console.log(
        `wxAuth=${wx.BUILD_STAMP} cloud=${wx.inCloudContainer()} openApi=${wx.openApiBase()} build=${process.env.BUILD_ID || process.env.GIT_COMMIT || 'dev'}`
      )
    } catch (e) {
      console.warn('[boot] wxAuth stamp fail', e.message)
    }
    // 立刻异步暖库（默认 defer=0）；/ping 仍不碰 DB，探针可先绿
    const kickBoot = () => {
      bootDb(1).catch((e) => console.error('[boot] db', e && e.message))
    }
    if (deferBootMs > 0) setTimeout(kickBoot, deferBootMs)
    else setImmediate(kickBoot)
    const expireMs = Math.max(60, Number(process.env.ORDER_EXPIRE_INTERVAL_SEC || 300)) * 1000
    let expireJobRunning = false
    setInterval(() => {
      if (!dbBooted || _shuttingDown || expireJobRunning) return
      if (typeof dbMod.isCircuitOpen === 'function' && dbMod.isCircuitOpen()) return
      expireJobRunning = true
      commerceService
        .closeExpiredUnpaidOrdersAsync({ limit: 20 })
        .then((r) => {
          if (r && r.closed) console.log('[orders] closed unpaid', r.closed)
        })
        .catch((e) => {
          if (e && e.code === 'DB_BUSY') return
          console.warn('[orders] expire job', e && e.message)
        })
        .finally(() => {
          expireJobRunning = false
        })
    }, expireMs)
  })
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'))
  process.on('SIGINT', () => gracefulShutdown('SIGINT'))
}

/** entry.js 可只取 app；直接 node server.js 则自行 listen */
module.exports = { app, startServer, bootDb, get dbBooted() { return dbBooted } }

if (require.main === module || process.env.CMS_AUTO_START === '1') {
  startServer()
}
