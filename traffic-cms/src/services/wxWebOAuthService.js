/**
 * 微信网页登录：开放平台网站应用扫码（PC）+ 公众号网页授权（微信内）。
 * 不复用小程序 WX_APPID。
 */
const crypto = require('crypto')
const http = require('http')
const https = require('https')

function openWebAppId() {
  return String(process.env.WX_OPEN_WEB_APPID || '').trim()
}
function openWebSecret() {
  return String(process.env.WX_OPEN_WEB_SECRET || '').trim()
}
function oaAppId() {
  return String(process.env.WX_OA_APPID || '').trim()
}
function oaSecret() {
  return String(process.env.WX_OA_SECRET || '').trim()
}

function redirectUri() {
  const explicit = String(process.env.WX_WEB_OAUTH_REDIRECT || '').trim()
  if (explicit) return explicit
  const base = String(process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '')
  if (!base) return ''
  return `${base}/api/gala/v1/auth/wx/callback`
}

function configStatus() {
  return {
    openWebReady: !!(openWebAppId() && openWebSecret()),
    oaReady: !!(oaAppId() && oaSecret()),
    redirectUri: redirectUri() || '',
  }
}

function assertRedirect() {
  const uri = redirectUri()
  if (!uri) {
    throw new Error('未配置 WX_WEB_OAUTH_REDIRECT 或 PUBLIC_BASE_URL，无法发起微信登录')
  }
  return uri
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const lib = u.protocol === 'https:' ? https : http
    const req = lib.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: `${u.pathname}${u.search}`,
        method: 'GET',
        family: 4,
        timeout: 15000,
        headers: { Accept: 'application/json' },
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
          } catch (e) {
            reject(new Error('微信接口响应无效'))
          }
        })
      }
    )
    req.on('error', reject)
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('微信接口超时'))
    })
    req.end()
  })
}

/** state 防 CSRF：短时效内存表 */
const stateStore = new Map()
const STATE_TTL_MS = 10 * 60 * 1000

function issueState(payload = {}) {
  const state = crypto.randomBytes(16).toString('hex')
  stateStore.set(state, { ...payload, exp: Date.now() + STATE_TTL_MS })
  return state
}

function consumeState(state) {
  const s = String(state || '')
  const row = stateStore.get(s)
  stateStore.delete(s)
  if (!row) return null
  if (Date.now() > row.exp) return null
  return row
}

/**
 * @param {'qr'|'oa'} mode
 * @param {{ returnTo?: string }} opts
 */
function buildAuthorizeUrl(mode = 'qr', opts = {}) {
  const redirect = assertRedirect()
  const m = mode === 'oa' ? 'oa' : 'qr'
  if (m === 'qr') {
    if (!openWebAppId() || !openWebSecret()) {
      throw new Error('未配置 WX_OPEN_WEB_APPID / WX_OPEN_WEB_SECRET（开放平台网站应用）')
    }
  } else if (!oaAppId() || !oaSecret()) {
    throw new Error('未配置 WX_OA_APPID / WX_OA_SECRET（公众号网页授权）')
  }

  const state = issueState({
    mode: m,
    returnTo: String(opts.returnTo || '/gala-admin/').slice(0, 512),
  })

  if (m === 'qr') {
    const q = new URLSearchParams({
      appid: openWebAppId(),
      redirect_uri: redirect,
      response_type: 'code',
      scope: 'snsapi_login',
      state,
    })
    return `https://open.weixin.qq.com/connect/qrconnect?${q.toString()}#wechat_redirect`
  }

  const q = new URLSearchParams({
    appid: oaAppId(),
    redirect_uri: redirect,
    response_type: 'code',
    scope: 'snsapi_userinfo',
    state,
  })
  return `https://open.weixin.qq.com/connect/oauth2/authorize?${q.toString()}#wechat_redirect`
}

async function exchangeCode(code, mode) {
  const m = mode === 'oa' ? 'oa' : 'qr'
  const appid = m === 'oa' ? oaAppId() : openWebAppId()
  const secret = m === 'oa' ? oaSecret() : openWebSecret()
  if (!appid || !secret) throw new Error('微信登录凭证未配置')

  const tokenUrl =
    `https://api.weixin.qq.com/sns/oauth2/access_token` +
    `?appid=${encodeURIComponent(appid)}` +
    `&secret=${encodeURIComponent(secret)}` +
    `&code=${encodeURIComponent(code)}` +
    `&grant_type=authorization_code`
  const tokenData = await httpGetJson(tokenUrl)
  if (tokenData.errcode) {
    throw new Error(tokenData.errmsg || `微信换票失败 ${tokenData.errcode}`)
  }
  const accessToken = tokenData.access_token
  const openid = tokenData.openid
  const unionid = tokenData.unionid || ''
  if (!accessToken || !openid) throw new Error('微信换票缺少 access_token/openid')

  let nickname = ''
  let avatar = ''
  try {
    const infoUrl =
      `https://api.weixin.qq.com/sns/userinfo` +
      `?access_token=${encodeURIComponent(accessToken)}` +
      `&openid=${encodeURIComponent(openid)}` +
      `&lang=zh_CN`
    const info = await httpGetJson(infoUrl)
    if (!info.errcode) {
      nickname = info.nickname || info.nickName || ''
      avatar = info.headimgurl || info.avatarUrl || ''
    }
  } catch (_) {}

  return {
    openid,
    unionid,
    nickname,
    avatar,
    mode: m,
  }
}

/**
 * 处理回调：校验 state + 换票
 */
async function handleCallback({ code, state }) {
  if (!code) throw new Error('缺少微信 code')
  const st = consumeState(state)
  if (!st) throw new Error('登录状态已失效，请重试')
  const profile = await exchangeCode(code, st.mode)
  return {
    ...profile,
    method: st.mode === 'oa' ? 'wx_oa' : 'wx_qr',
    returnTo: st.returnTo || '/gala-admin/',
  }
}

function clientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim()
  return xf || req.ip || (req.socket && req.socket.remoteAddress) || ''
}

function safeReturnTo(raw) {
  const s = String(raw || '/gala-admin/').trim() || '/gala-admin/'
  // 仅允许站内相对路径，防开放重定向
  if (!s.startsWith('/') || s.startsWith('//')) return '/gala-admin/'
  if (s.includes('://')) return '/gala-admin/'
  return s.slice(0, 512)
}

module.exports = {
  configStatus,
  buildAuthorizeUrl,
  handleCallback,
  clientIp,
  safeReturnTo,
  redirectUri,
}
