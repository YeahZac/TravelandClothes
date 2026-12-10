const crypto = require('crypto')
const dbMod = require('../db')
const { code2Session, wxConfig } = require('./wxAuth')

/** 进程内热缓存；权威在 DB auth_token（防云托管重启/多实例丢登录） */
const tokens = new Map()
/** 登录后尽量长期在线：默认约 10 年；可用 AUTH_TOKEN_TTL_DAYS 覆盖 */
const TOKEN_TTL_MS =
  Math.max(1, Number(process.env.AUTH_TOKEN_TTL_DAYS || 3650)) * 24 * 3600 * 1000
/** 滑动续期写库节流：同一 token 最多每天落盘一次 */
const TOKEN_TOUCH_DB_MS = 24 * 3600 * 1000
const tokenTouchAt = new Map()
let authTokenTableReady = false

function ensureAuthTokenTable() {
  if (authTokenTableReady) return
  // MySQL：表由 boot warmSchemas；热路径禁止 CREATE 抢 SyncGate
  if (dbMod.DIALECT === 'mysql') {
    authTokenTableReady = true
    return
  }
  const db = dbMod.open()
  db.prepare(
    `CREATE TABLE IF NOT EXISTS auth_token (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )`
  ).run()
  authTokenTableReady = true
}

function isUnknownExpiresCol(err) {
  const m = String((err && err.message) || '')
  return /Unknown column ['`]?expires_at/i.test(m) || /Unknown column ['`]?expire_at/i.test(m)
}

/** 写 token：优先 expires_at；旧库仅有 expire_at 时回退 */
async function persistTokenRow(token, userId, createdAt, expiresAt) {
  try {
    await dbMod.queryAsync(
      `INSERT INTO auth_token (token, user_id, created_at, expires_at) VALUES (?,?,?,?)`,
      [token, userId, createdAt, expiresAt]
    )
  } catch (e) {
    if (!isUnknownExpiresCol(e)) throw e
    await dbMod.queryAsync(
      `INSERT INTO auth_token (token, user_id, created_at, expire_at) VALUES (?,?,?,?)`,
      [token, userId, createdAt, expiresAt]
    )
  }
}

async function updateTokenExpiryRow(token, expiresAt) {
  try {
    await dbMod.queryAsync(`UPDATE auth_token SET expires_at=? WHERE token=?`, [
      expiresAt,
      token,
    ])
  } catch (e) {
    if (!isUnknownExpiresCol(e)) throw e
    await dbMod.queryAsync(`UPDATE auth_token SET expire_at=? WHERE token=?`, [expiresAt, token])
  }
}

async function loadTokenRowAsync(token) {
  try {
    const [rows] = await dbMod.queryAsync(
      `SELECT user_id, expires_at FROM auth_token WHERE token=? LIMIT 1`,
      [token]
    )
    return rows && rows[0]
  } catch (e) {
    if (!isUnknownExpiresCol(e)) throw e
    const [rows] = await dbMod.queryAsync(
      `SELECT user_id, expire_at AS expires_at FROM auth_token WHERE token=? LIMIT 1`,
      [token]
    )
    return rows && rows[0]
  }
}

function issueToken(userId) {
  ensureAuthTokenTable()
  const token = crypto.randomBytes(24).toString('hex')
  const at = Date.now()
  const createdAt = dbMod.nowIso()
  const expiresAt = new Date(at + TOKEN_TTL_MS).toISOString()
  tokens.set(token, { userId, at, expiresAt: at + TOKEN_TTL_MS })
  tokenTouchAt.set(token, at)
  // 登录写库异步：内存 token 已可用，避免 SyncGate 卡死整站
  persistTokenRow(token, userId, createdAt, expiresAt).catch((e) =>
    console.warn('[auth] persist token async', e && e.message)
  )
  return token
}

function revokeToken(token) {
  if (!token) return { ok: true }
  tokens.delete(token)
  tokenTouchAt.delete(token)
  ensureAuthTokenTable()
  // 注销/过期清理也属于鉴权热路径，异步删除，禁止占用 SyncGate。
  dbMod
    .queryAsync(`DELETE FROM auth_token WHERE token=?`, [token])
    .catch((e) => console.warn('[auth] revoke token async', e && e.message))
  return { ok: true }
}

/** 有效访问时把过期时间往后推，避免「隔天就要重新登录」 */
function slideTokenExpiry(token, userId) {
  if (!token || !userId) return
  const now = Date.now()
  const nextExp = now + TOKEN_TTL_MS
  tokens.set(token, { userId, at: now, expiresAt: nextExp })
  const last = tokenTouchAt.get(token) || 0
  if (now - last < TOKEN_TOUCH_DB_MS) return
  tokenTouchAt.set(token, now)
  ensureAuthTokenTable()
  // 鉴权是所有登录态接口的入口，续期写库绝不能占用 deasync/SyncGate。
  // 内存有效期已立即更新；落库异步完成，失败时撤销节流标记以便下次请求重试。
  updateTokenExpiryRow(token, new Date(nextExp).toISOString()).catch((e) => {
    tokenTouchAt.delete(token)
    console.warn('[auth] slide token async', e && e.message)
  })
}

function rememberToken(token, userId, expiresAtMs) {
  const exp = expiresAtMs || Date.now() + TOKEN_TTL_MS
  tokens.set(token, { userId, at: Date.now(), expiresAt: exp })
  slideTokenExpiry(token, userId)
  return userId
}

function userFromToken(token) {
  if (!token) return null
  const hit = tokens.get(token)
  if (hit) {
    if (hit.expiresAt && Date.now() > hit.expiresAt) {
      revokeToken(token)
      return null
    }
    slideTokenExpiry(token, hit.userId)
    return hit.userId
  }
  // MySQL 请求必须先经 server 的 async 鉴权预取；禁止任何冷 token 同步查库。
  if (dbMod.DIALECT === 'mysql') {
    return null
  }
  try {
    ensureAuthTokenTable()
    const row = dbMod.open().prepare(`SELECT user_id, expires_at FROM auth_token WHERE token=?`).get(token)
    if (!row) return null
    const exp = Date.parse(row.expires_at || '') || 0
    if (exp && Date.now() > exp) {
      revokeToken(token)
      return null
    }
    return rememberToken(token, row.user_id, exp || Date.now() + TOKEN_TTL_MS)
  } catch (_) {
    return null
  }
}

function authDbUnavailableError(cause) {
  const err = new Error((cause && cause.message) || 'AUTH_DB_UNAVAILABLE')
  err.code = 'AUTH_DB_UNAVAILABLE'
  err.cause = cause
  return err
}

/** async 路由鉴权：不占 SyncGate */
async function userFromTokenAsync(token) {
  if (!token) return null
  const hit = tokens.get(token)
  if (hit) {
    if (hit.expiresAt && Date.now() > hit.expiresAt) {
      revokeToken(token)
      return null
    }
    slideTokenExpiry(token, hit.userId)
    return hit.userId
  }
  try {
    ensureAuthTokenTable()
    const row = await loadTokenRowAsync(token)
    if (!row) return null
    const exp = Date.parse(row.expires_at || '') || 0
    if (exp && Date.now() > exp) {
      revokeToken(token)
      return null
    }
    return rememberToken(token, row.user_id, exp || Date.now() + TOKEN_TTL_MS)
  } catch (e) {
    // DB 超时/繁忙 ≠ token 无效；抛给上层返回 503，禁止误踢登录
    throw authDbUnavailableError(e)
  }
}

let userColumnsReady = false

function markUserColumnsReady() {
  userColumnsReady = true
}

function ensureUserColumns() {
  if (userColumnsReady) return
  // MySQL：列由 openAsync.ensureUserAccountColumnsAsync 补齐；热路径禁止 deasync information_schema
  if (dbMod.DIALECT === 'mysql') {
    userColumnsReady = true
    return
  }
  const db = dbMod.open()
  dbMod.addColumnIfMissing(db, 'user_account', 'session_key', `VARCHAR(128) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`)
  dbMod.addColumnIfMissing(db, 'user_account', 'unionid', `VARCHAR(128) NOT NULL DEFAULT ''`, `VARCHAR(128) NOT NULL DEFAULT ''`)
  dbMod.addColumnIfMissing(db, 'user_account', 'status', `VARCHAR(16) NOT NULL DEFAULT 'active'`, `TEXT NOT NULL DEFAULT 'active'`)
  dbMod.addColumnIfMissing(db, 'user_account', 'inviter_id', `INT NULL`, `INTEGER`)
  dbMod.addColumnIfMissing(db, 'user_account', 'gender', `VARCHAR(16) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`)
  dbMod.addColumnIfMissing(db, 'user_account', 'province', `VARCHAR(64) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`)
  dbMod.addColumnIfMissing(db, 'user_account', 'city', `VARCHAR(64) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`)
  dbMod.addColumnIfMissing(db, 'user_account', 'district', `VARCHAR(64) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`)
  dbMod.addColumnIfMissing(db, 'user_account', 'last_active_at', `VARCHAR(40) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`)
  dbMod.addColumnIfMissing(db, 'user_account', 'active_count', `INT NOT NULL DEFAULT 0`, `INTEGER NOT NULL DEFAULT 0`)
  ensureAuthTokenTable()
  userColumnsReady = true
}

const activeTouchCache = new Map()

/** 节流记活跃：同一用户 60s 内只 +1；永不在请求栈同步 UPDATE（防 deasync 占池） */
function touchActive(userId) {
  if (!userId) return
  const now = Date.now()
  const prev = activeTouchCache.get(userId) || 0
  if (now - prev < 60 * 1000) return
  // 熔断时不写活跃：UPDATE 也会占连接并刷超时日志
  try {
    if (typeof dbMod.isCircuitOpen === 'function' && dbMod.isCircuitOpen()) return
  } catch (_) {}
  activeTouchCache.set(userId, now)
  const iso = dbMod.nowIso()
  const uid = userId
  setImmediate(() => {
    dbMod
      .queryAsync(
        `UPDATE user_account SET last_active_at=?, active_count=IFNULL(active_count,0)+1, updated_at=? WHERE id=?`,
        [iso, iso, uid]
      )
      .catch((e) => {
        if (e && (e.code === 'DB_BUSY' || e.code === 'DB_TIMEOUT')) return
        console.warn('[auth] touchActive', e && e.message)
      })
  })
}

/** 新用户首次建号赠送能量；运营台 game.rewards.firstLoginEnergy，默认 120 */
function firstLoginEnergyAmount() {
  try {
    const pub = require('./configService').getPublished() || {}
    const rewards = (pub.game && pub.game.rewards) || {}
    const n = Number(rewards.firstLoginEnergy)
    if (Number.isFinite(n) && n >= 0) return Math.floor(n)
  } catch (_) {}
  return 120
}

function createUser(platform, openid, { nickName = '', avatarUrl = '', unionid = '', sessionKey = '', channel = 'organic' } = {}) {
  const db = dbMod.open()
  const now = dbMod.nowIso()
  const inviteCode = `YX${crypto.randomBytes(3).toString('hex').toUpperCase()}`
  const safeAvatar = sanitizeAvatarUrl(avatarUrl) || ''
  const info = db
    .prepare(
      `INSERT INTO user_account (platform, openid, unionid, nick_name, avatar_url, invite_code, channel, session_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      platform,
      openid,
      unionid || '',
      nickName || '',
      safeAvatar,
      inviteCode,
      channel || 'organic',
      sessionKey || '',
      now,
      now
    )
  const userId = info.lastInsertRowid
  const welcome = firstLoginEnergyAmount()
  // lottery_chance 必须为 0：抽奖已改能量扣费；旧逻辑送 1 抽次会被 ensureMerged 折成能量却曾漏记流水
  db.prepare(
    `INSERT INTO user_wallet (user_id, energy, points, coins, lottery_chance, updated_at)
     VALUES (?, 0, 0, 0, 0, ?)`
  ).run(userId, now)
  if (welcome > 0) {
    try {
      require('./currencyService').grantEnergy(userId, welcome, {
        note: '首次登录赠送',
        refType: 'first_login',
        refId: String(userId),
      })
    } catch (e) {
      // 记账失败时仍保证钱包有欢迎能量
      db.prepare(`UPDATE user_wallet SET energy=?, updated_at=? WHERE user_id=?`).run(welcome, now, userId)
      console.warn('[auth] firstLogin grantEnergy', e && e.message)
    }
  }
  db.prepare(
    `INSERT INTO jar_state (user_id, stage, liquid, pending, next_harvest_at, water_ready_at,
       water_count, steals_left, helped_json, event_json, updated_at)
     VALUES (?, 1, 0, 0, ?, ?, 0, 3, '[]', NULL, ?)`
  ).run(userId, Date.now() + 3 * 60 * 60 * 1000, Date.now() - 1000, now)
  return userId
}

function findOrCreateByOpenid(platform, openid, extras = {}) {
  ensureUserColumns()
  const db = dbMod.open()
  let row = db.prepare('SELECT id FROM user_account WHERE platform = ? AND openid = ?').get(platform, openid)
  if (!row) {
    return createUser(platform, openid, extras)
  }
  const now = dbMod.nowIso()
  const patches = []
  const args = []
  if (extras.sessionKey) {
    patches.push('session_key=?')
    args.push(extras.sessionKey)
  }
  if (extras.unionid) {
    patches.push('unionid=?')
    args.push(extras.unionid)
  }
  if (extras.nickName) {
    patches.push('nick_name=?')
    args.push(extras.nickName)
  }
  if (extras.avatarUrl) {
    const safeAvatar = sanitizeAvatarUrl(extras.avatarUrl)
    if (safeAvatar) {
      patches.push('avatar_url=?')
      args.push(safeAvatar)
    }
  }
  if (patches.length) {
    patches.push('updated_at=?')
    args.push(now, row.id)
    db.prepare(`UPDATE user_account SET ${patches.join(', ')} WHERE id=?`).run(...args)
  }
  return row.id
}

/** C 端登录热路径：纯 queryAsync，禁止 runSync/deasync */
async function createUserAsync(platform, openid, { nickName = '', avatarUrl = '', unionid = '', sessionKey = '', channel = 'organic' } = {}) {
  const now = dbMod.nowIso()
  const inviteCode = `YX${crypto.randomBytes(3).toString('hex').toUpperCase()}`
  const safeAvatar = sanitizeAvatarUrl(avatarUrl) || ''
  const [info] = await dbMod.queryAsync(
    `INSERT INTO user_account (platform, openid, unionid, nick_name, avatar_url, invite_code, channel, session_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      platform,
      openid,
      unionid || '',
      nickName || '',
      safeAvatar,
      inviteCode,
      channel || 'organic',
      sessionKey || '',
      now,
      now,
    ]
  )
  const userId = Number((info && (info.insertId || info.lastInsertRowid)) || 0)
  if (!userId) throw new Error('创建用户失败')
  // lottery_chance=0：勿再送免费抽次，避免折算能量与流水不一致
  await dbMod.queryAsync(
    `INSERT INTO user_wallet (user_id, energy, points, coins, lottery_chance, updated_at)
     VALUES (?, 0, 0, 0, 0, ?)`,
    [userId, now]
  )
  const welcome = firstLoginEnergyAmount()
  if (welcome > 0) {
    try {
      await require('./currencyService').grantEnergyAsync(userId, welcome, {
        note: '首次登录赠送',
        refType: 'first_login',
        refId: String(userId),
      })
    } catch (e) {
      await dbMod.queryAsync(`UPDATE user_wallet SET energy=?, updated_at=? WHERE user_id=?`, [
        welcome,
        now,
        userId,
      ])
      console.warn('[auth] firstLogin grantEnergyAsync', e && e.message)
    }
  }
  await dbMod.queryAsync(
    `INSERT INTO jar_state (user_id, stage, liquid, pending, next_harvest_at, water_ready_at,
       water_count, steals_left, helped_json, event_json, updated_at)
     VALUES (?, 1, 0, 0, ?, ?, 0, 3, '[]', NULL, ?)`,
    [userId, Date.now() + 3 * 60 * 60 * 1000, Date.now() - 1000, now]
  )
  return userId
}

function isPlaceholderNick(nick) {
  const s = String(nick || '').trim()
  if (!s) return true
  if (
    s === '微信用户' ||
    s === '优享用户' ||
    s === '本地用户' ||
    s === '游客' ||
    s === '点击登录' ||
    s === '未设置昵称'
  ) {
    return true
  }
  return /^wxid_/i.test(s)
}

async function findOrCreateByOpenidAsync(platform, openid, extras = {}) {
  ensureUserColumns()
  const oid = String(openid || '').trim()
  if (!oid) throw new Error('缺少 openid，无法登录')
  // 1) 主路径：platform + openid 唯一
  const [rows] = await dbMod.queryAsync(
    `SELECT id, nick_name, avatar_url, gender FROM user_account WHERE platform = ? AND openid = ? LIMIT 1`,
    [platform, oid]
  )
  let row = rows && rows[0]
  // 2) 同 unionid 归并：避免偶发 openid 变化时再开新号
  if (!row && extras.unionid) {
    const [byUnion] = await dbMod.queryAsync(
      `SELECT id, nick_name, avatar_url, gender, openid FROM user_account
       WHERE platform = ? AND unionid = ? AND unionid <> '' LIMIT 1`,
      [platform, String(extras.unionid)]
    )
    if (byUnion && byUnion[0]) {
      row = byUnion[0]
      try {
        await dbMod.queryAsync(
          `UPDATE user_account SET openid=?, updated_at=? WHERE id=? AND openid<>?`,
          [oid, dbMod.nowIso(), row.id, oid]
        )
      } catch (_) {}
    }
  }
  if (!row) {
    try {
      return await createUserAsync(platform, oid, extras)
    } catch (e) {
      // 并发首次登录撞唯一键：回读已有用户
      if (e && (e.code === 'ER_DUP_ENTRY' || /Duplicate/i.test(e.message || ''))) {
        const [again] = await dbMod.queryAsync(
          `SELECT id FROM user_account WHERE platform = ? AND openid = ? LIMIT 1`,
          [platform, oid]
        )
        if (again && again[0]) return again[0].id
      }
      throw e
    }
  }
  const now = dbMod.nowIso()
  const patches = []
  const args = []
  if (extras.sessionKey) {
    patches.push('session_key=?')
    args.push(extras.sessionKey)
  }
  if (extras.unionid) {
    patches.push('unionid=?')
    args.push(extras.unionid)
  }
  // 仅在库内仍是占位昵称时，用客户端新昵称覆盖
  if (extras.nickName && !isPlaceholderNick(extras.nickName)) {
    if (isPlaceholderNick(row.nick_name)) {
      patches.push('nick_name=?')
      args.push(String(extras.nickName).trim().slice(0, 64))
    }
  }
  if (extras.avatarUrl) {
    const safeAvatar = sanitizeAvatarUrl(extras.avatarUrl)
    if (safeAvatar && !row.avatar_url) {
      patches.push('avatar_url=?')
      args.push(safeAvatar)
    }
  }
  if (extras.gender && !String(row.gender || '').trim()) {
    patches.push('gender=?')
    args.push(String(extras.gender).slice(0, 16))
  }
  if (patches.length) {
    patches.push('updated_at=?')
    args.push(now, row.id)
    await dbMod.queryAsync(`UPDATE user_account SET ${patches.join(', ')} WHERE id=?`, args)
  }
  return row.id
}

async function saveSessionKeyAsync(userId, sessionKey, unionid) {
  if (!userId || !sessionKey) return
  const now = dbMod.nowIso()
  if (unionid) {
    await dbMod.queryAsync(
      `UPDATE user_account SET session_key=?, unionid=?, updated_at=? WHERE id=?`,
      [sessionKey, unionid, now, userId]
    )
  } else {
    await dbMod.queryAsync(`UPDATE user_account SET session_key=?, updated_at=? WHERE id=?`, [
      sessionKey,
      now,
      userId,
    ])
  }
  console.log('[auth] session_key saved for', userId)
}

/** 兼容旧调用 */
function ensureDemoUser(platform = 'mp-weixin', openid = 'demo_openid') {
  return findOrCreateByOpenid(platform, openid, {
    nickName: openid === 'demo_openid' ? '阿柚' : '微信用户',
  })
}

/**
 * 在「未 await」的同步栈里跑 deasync DB。
 * Node20：async 函数里一旦 await 过，再 prepare().get/run 会 Maximum call stack size exceeded。
 */
function runDbSync(fn) {
  return dbMod.runSync(fn)
}

/** 后台补 session_key：必须再套一层 setImmediate，禁止在 Promise.then 里 deasync */
function saveSessionKeySync(userId, sessionKey, unionid) {
  if (!userId || !sessionKey) return
  const db = dbMod.open()
  const now = dbMod.nowIso()
  if (unionid) {
    db.prepare(`UPDATE user_account SET session_key=?, unionid=?, updated_at=? WHERE id=?`).run(
      sessionKey,
      unionid,
      now,
      userId
    )
  } else {
    db.prepare(`UPDATE user_account SET session_key=?, updated_at=? WHERE id=?`).run(
      sessionKey,
      now,
      userId
    )
  }
  console.log('[auth] session_key saved for', userId)
}

async function login({
  platform = 'mp-weixin',
  code = '',
  inviteCode = '',
  channel = '',
  nickName = '',
  avatarUrl = '',
  gender = '',
  /** 云托管 callContainer 网关注入的 openid（优先于 code2session） */
  cloudOpenid = '',
  cloudUnionid = '',
  agreeLegal,
  tosVersion = '',
  privacyVersion = '',
} = {}) {
  const legalService = require('./legalService')
  const agreement = legalService.requireAgreement({
    agreeLegal,
    tosVersion,
    privacyVersion,
  })

  // 1) 只做网络：拿到 openid（可 await）
  let wx
  if (cloudOpenid) {
    wx = {
      openid: String(cloudOpenid),
      session_key: '',
      unionid: cloudUnionid || '',
      demo: false,
      fromCloudHeader: true,
    }
  } else {
    try {
      wx = await Promise.race([
        code2Session(code || 'demo'),
        new Promise((_, rej) => setTimeout(() => rej(new Error('微信登录超时，请重试')), 6000)),
      ])
    } catch (e) {
      console.error('[auth] code2Session', e && e.message)
      throw e
    }
  }

  // 2) 建号 / 回写资料：全程 queryAsync（禁用 deasync 后禁止再 runDbSync）
  ensureUserColumns()
  if (!wx || !wx.openid) throw new Error('微信未返回 openid')
  const userId = await findOrCreateByOpenidAsync(platform, wx.openid, {
    nickName,
    avatarUrl,
    gender,
    unionid: wx.unionid,
    sessionKey: wx.session_key,
    channel: channel || 'organic',
  })

  const nowIso = dbMod.nowIso()
  if (gender) {
    try {
      await dbMod.queryAsync(
        `UPDATE user_account SET gender=?, updated_at=? WHERE id=? AND (gender IS NULL OR gender='')`,
        [String(gender).slice(0, 16), nowIso, userId]
      )
    } catch (_) {}
  }
  if (channel) {
    try {
      await dbMod.queryAsync(
        `UPDATE user_account SET channel=? WHERE id=? AND (channel IS NULL OR channel='' OR channel='organic')`,
        [String(channel).slice(0, 64), userId]
      )
    } catch (_) {}
  }

  let bind = null
  if (inviteCode) {
    try {
      const inviteSvc = require('./inviteService')
      bind =
        typeof inviteSvc.tryBindAsync === 'function'
          ? await inviteSvc.tryBindAsync(userId, inviteCode)
          : null
    } catch (_) {}
  }
  try {
    await dbMod.queryAsync(
      `UPDATE user_account SET legal_tos_ver=?, legal_privacy_ver=?, legal_agreed_at=?, updated_at=? WHERE id=?`,
      [agreement.tosVersion, agreement.privacyVersion, agreement.agreedAt, nowIso, userId]
    )
  } catch (e) {
    console.warn('[auth] persist legal agreement', e && e.message)
  }

  const token = issueToken(userId)
  const [[users], [wallets]] = await Promise.all([
    dbMod.queryAsync(
      `SELECT id, platform, nick_name, avatar_url, invite_code, channel, gender, province, city, district, created_at
       FROM user_account WHERE id = ? LIMIT 1`,
      [userId]
    ),
    dbMod.queryAsync(
      `SELECT energy, points, coins, lottery_chance FROM user_wallet WHERE user_id = ? LIMIT 1`,
      [userId]
    ),
  ])
  const user = users && users[0]
  const wallet = (wallets && wallets[0]) || { energy: 0, points: 0, coins: 0, lottery_chance: 0 }
  let checkin = null
  try {
    checkin = await require('./checkinService').statusAsync(userId)
  } catch (_) {}
  const cfg = wxConfig()
  try {
    touchActive(userId)
  } catch (_) {}

  // 3) session_key 异步补齐：先回 token，再写库
  if (cloudOpenid && code && code !== 'demo') {
    const uidForKey = userId
    setImmediate(() => {
      Promise.race([
        code2Session(code),
        new Promise((_, rej) => setTimeout(() => rej(new Error('session_key timeout')), 5000)),
      ])
        .then((full) => {
          if (!full || !full.session_key) {
            console.warn('[auth] code2Session missing session_key after cloud login')
            return
          }
          if (full.openid && full.openid !== String(cloudOpenid)) return
          return saveSessionKeyAsync(uidForKey, full.session_key, full.unionid || '')
        })
        .catch((err) => console.warn('[auth] async code2Session', err && err.message))
    })
  }

  return {
    token,
    wxDemo: !!wx.demo,
    appId: cfg.appId,
    user: {
      id: user.id,
      platform: user.platform,
      nickName: user.nick_name,
      avatarUrl: user.avatar_url,
      gender: user.gender || '',
      province: user.province || '',
      city: user.city || '',
      district: user.district || '',
      inviteCode: user.invite_code,
      channel: user.channel,
      createdAt: user.created_at || '',
    },
    legal: {
      tosVersion: agreement.tosVersion,
      privacyVersion: agreement.privacyVersion,
      agreedAt: agreement.agreedAt,
    },
    wallet: {
      energy: wallet.energy,
      points: wallet.points,
      coins: wallet.coins,
      lotteryChance: wallet.lottery_chance,
    },
    checkin,
    inviteBind: bind,
  }
}

function sanitizeAvatarUrl(avatarUrl) {
  if (avatarUrl == null) return null
  if (typeof avatarUrl === 'object') {
    avatarUrl = avatarUrl.path || avatarUrl.avatarUrl || ''
  }
  let s = String(avatarUrl || '').trim()
  if (!s || s === '[object Object]') return ''
  // 拒绝把微信临时路径写进库（须先走 /me/avatar 上传为 /uploads/...）
  if (/^wxfile:\/\//i.test(s) || /^file:\/\//i.test(s)) return ''
  if (/^https?:\/\/tmp\b/i.test(s) || /^https?:\/\/usr\b/i.test(s)) return ''
  if (s.includes('/tmp/') || s.includes('tmp_')) return ''
  if (!/^https?:\/\//i.test(s) && !s.startsWith('/uploads/')) return ''
  if (s.length > 512) s = s.slice(0, 512)
  return s
}

function updateProfileSync(userId, { nickName, avatarUrl, gender, province, city, district } = {}) {
  ensureUserColumns()
  const db = dbMod.open()
  const now = dbMod.nowIso()
  if (nickName != null) {
    let nick = String(nickName).trim().slice(0, 64)
    // 拒绝把 CTA 文案写进库
    if (nick === '点击登录' || nick === '游客') nick = ''
    if (nick) {
      db.prepare(`UPDATE user_account SET nick_name=?, updated_at=? WHERE id=?`).run(nick, now, userId)
    }
  }
  if (avatarUrl != null) {
    const safe = sanitizeAvatarUrl(avatarUrl)
    if (safe) {
      db.prepare(`UPDATE user_account SET avatar_url=?, updated_at=? WHERE id=?`).run(safe, now, userId)
    }
  }
  if (gender != null) {
    const g = String(gender).slice(0, 16)
    db.prepare(`UPDATE user_account SET gender=?, updated_at=? WHERE id=?`).run(g, now, userId)
  }
  if (province != null || city != null || district != null) {
    const row = db.prepare('SELECT province, city, district FROM user_account WHERE id=?').get(userId) || {}
    db.prepare(`UPDATE user_account SET province=?, city=?, district=?, updated_at=? WHERE id=?`).run(
      province != null ? String(province).slice(0, 64) : row.province || '',
      city != null ? String(city).slice(0, 64) : row.city || '',
      district != null ? String(district).slice(0, 64) : row.district || '',
      now,
      userId
    )
  }
  return me(userId)
}

/** 资料更新：纯 queryAsync，禁止再走 SyncGate/deasync */
async function updateProfileAsync(userId, patch = {}) {
  ensureUserColumns()
  const now = dbMod.nowIso()
  const sets = []
  const args = []
  if (patch.nickName != null) {
    let nick = String(patch.nickName).trim().slice(0, 64)
    if (nick === '点击登录' || nick === '游客') nick = ''
    if (nick) {
      sets.push('nick_name=?')
      args.push(nick)
    }
  }
  if (patch.avatarUrl != null) {
    const safe = sanitizeAvatarUrl(patch.avatarUrl)
    if (safe) {
      sets.push('avatar_url=?')
      args.push(safe)
    }
  }
  if (patch.gender != null && String(patch.gender).trim() !== '') {
    sets.push('gender=?')
    args.push(String(patch.gender).slice(0, 16))
  }
  if (patch.province != null || patch.city != null || patch.district != null) {
    const [rows] = await dbMod.queryAsync(
      `SELECT province, city, district FROM user_account WHERE id=? LIMIT 1`,
      [userId]
    )
    const row = (rows && rows[0]) || {}
    sets.push('province=?', 'city=?', 'district=?')
    args.push(
      patch.province != null ? String(patch.province).slice(0, 64) : row.province || '',
      patch.city != null ? String(patch.city).slice(0, 64) : row.city || '',
      patch.district != null ? String(patch.district).slice(0, 64) : row.district || ''
    )
  }
  if (sets.length) {
    sets.push('updated_at=?')
    args.push(now, userId)
    await dbMod.queryAsync(`UPDATE user_account SET ${sets.join(', ')} WHERE id=?`, args)
  }
  return meAsync(userId)
}

/** 对外：MySQL 走 async；sqlite 仍可短同步 */
async function updateProfile(userId, patch = {}) {
  if (dbMod.DIALECT === 'mysql') return updateProfileAsync(userId, patch)
  return runDbSync(() => updateProfileSync(userId, patch))
}

function shapeMe(user, wallet, jar, checkin, invite) {
  let partner = {
    isCampusPartner: false,
    isL1Partner: false,
    partnerTier: '',
    partnerTierLabel: '',
  }
  try {
    partner = require('./promoterService').partnerIdentity(user.id) || partner
  } catch (_) {}
  return {
    user: {
      id: user.id,
      nickName: user.nick_name,
      avatarUrl: user.avatar_url,
      gender: user.gender || '',
      province: user.province || '',
      city: user.city || '',
      district: user.district || '',
      inviteCode: user.invite_code,
      platform: user.platform,
      createdAt: user.created_at || '',
      lastActiveAt: user.last_active_at || '',
      activeCount: Number(user.active_count || 0),
      frozenInviteReward: invite ? invite.frozenEnergy : 0,
      /** 校园合伙人角标：仅服务端 user_promoter.status=on 为真，勿信客户端伪造 */
      isCampusPartner: !!partner.isCampusPartner,
      isL1Partner: !!partner.isL1Partner,
      partnerTier: partner.partnerTier || '',
      partnerTierLabel: partner.partnerTierLabel || '',
    },
    /** 顶层冗余字段，便于小程序 /me 直接读 */
    isCampusPartner: !!partner.isCampusPartner,
    isL1Partner: !!partner.isL1Partner,
    partnerTier: partner.partnerTier || '',
    partnerTierLabel: partner.partnerTierLabel || '',
    wallet: wallet || null,
    jar: jar ? { stage: jar.stage, liquid: jar.liquid, pending: jar.pending } : null,
    checkin,
    invite,
  }
}

/**
 * C 端 /me 热路径：只取 user+wallet+jar（3 条 SQL）。
 * 以前顺带 await checkin+invite，一次 /me 打出 10+ 查询；首页再并发 steps/flash/ops，
 * 再叠加客户端对冲，就变成 23:42 那种「同一毫秒集体 3500ms 超时」。
 * checkin/invite 由各自页面接口拉取，这里不再捆绑。
 */
async function meAsync(userId) {
  ensureUserColumns()
  const [[users], [wallets], [jars]] = await Promise.all([
    dbMod.queryAsync(
      `SELECT id, platform, nick_name, avatar_url, invite_code, gender, province, city, district,
              created_at, last_active_at, active_count
       FROM user_account WHERE id = ?`,
      [userId]
    ),
    dbMod.queryAsync(
      `SELECT energy, points, coins, lottery_chance FROM user_wallet WHERE user_id = ?`,
      [userId]
    ),
    dbMod.queryAsync(`SELECT stage, liquid, pending FROM jar_state WHERE user_id = ?`, [userId]),
  ])
  const user = users && users[0]
  if (!user) return null
  const wallet = (wallets && wallets[0]) || null
  const jar = jars && jars[0]
  return shapeMe(user, wallet, jar, null, null)
}

function me(userId) {
  ensureUserColumns()
  const db = dbMod.open()
  const user = db
    .prepare(
      'SELECT id, platform, nick_name, avatar_url, invite_code, gender, province, city, district, created_at, last_active_at, active_count FROM user_account WHERE id = ?'
    )
    .get(userId)
  const wallet = db.prepare('SELECT energy, points, coins, lottery_chance FROM user_wallet WHERE user_id = ?').get(userId)
  const jar = db.prepare('SELECT stage, liquid, pending FROM jar_state WHERE user_id = ?').get(userId)
  if (!user) return null
  let checkin = null
  let invite = null
  try {
    checkin = require('./checkinService').status(userId)
  } catch (e) {}
  try {
    invite = require('./inviteService').summary(userId)
  } catch (e) {}
  return shapeMe(user, wallet, jar, checkin, invite)
}

/**
 * 用最新 wx.login code 刷新 session_key（步数解密前调用）
 */
async function refreshSessionKey(userId, code) {
  if (!userId || !code || code === 'demo') return { ok: false, msg: 'missing code' }
  const full = await Promise.race([
    code2Session(code),
    new Promise((_, rej) => setTimeout(() => rej(new Error('session_key timeout')), 5000)),
  ])
  if (!full || !full.session_key) return { ok: false, msg: 'no session_key' }
  await saveSessionKeyAsync(userId, full.session_key, full.unionid || '')
  return { ok: true }
}

module.exports = {
  login,
  me,
  meAsync,
  updateProfile,
  updateProfileAsync,
  updateProfileSync,
  touchActive,
  ensureUserColumns,
  markUserColumnsReady,
  userFromToken,
  userFromTokenAsync,
  ensureDemoUser,
  issueToken,
  revokeToken,
  refreshSessionKey,
  wxConfig,
  runDbSync,
}
