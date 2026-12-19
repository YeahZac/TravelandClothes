/**
 * 年会抽奖独立域：主办方短信账号、多场次、签到、抽奖、弹幕
 */
const crypto = require('crypto')
const dbMod = require('../db')
const galaSms = require('./galaSms')
const mediaUrl = require('../mediaUrl')

let schemaReady = false
const hostTokens = new Map() // token -> { accountId, expiresAt }
const screenTokens = new Map() // token -> { eventId, accountId, expiresAt }

/** 主办台登录态：同浏览器 localStorage 持有 token；默认 7 天（可用 GALA_HOST_TTL_DAYS 覆盖） */
const HOST_TTL_MS = Math.max(1, Number(process.env.GALA_HOST_TTL_DAYS || 7)) * 24 * 3600 * 1000
const SCREEN_TTL_MS = 7 * 24 * 3600 * 1000
const SMS_TTL_MS = 5 * 60 * 1000
const SMS_COOLDOWN_MS = 60 * 1000
const SMS_DAY_LIMIT = 20

function nowIso() {
  return dbMod.nowIso()
}

function shortCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let s = ''
  const buf = crypto.randomBytes(6)
  for (let i = 0; i < 6; i++) s += alphabet[buf[i] % alphabet.length]
  return s
}

function randDigits(n = 6) {
  let s = ''
  for (let i = 0; i < n; i++) s += String(crypto.randomInt(0, 10))
  return s
}

function ensureSchema() {
  if (schemaReady) return
  if (dbMod.DIALECT === 'mysql') {
    schemaReady = true
    return
  }
  const d = dbMod.open()
  d.exec(`
    CREATE TABLE IF NOT EXISTS gala_account (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL DEFAULT '',
      company TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gala_host_token (
      token TEXT PRIMARY KEY,
      account_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gala_sms_code (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      code TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'login',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS gala_event (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'draft',
      require_real_name INTEGER NOT NULL DEFAULT 0,
      current_round_id INTEGER NOT NULL DEFAULT 0,
      screen_mode TEXT NOT NULL DEFAULT 'checkin',
      starts_at TEXT NOT NULL DEFAULT '',
      ends_at TEXT NOT NULL DEFAULT '',
      allow_redraw INTEGER NOT NULL DEFAULT 1,
      allow_repeat_win INTEGER NOT NULL DEFAULT 0,
      max_wins_per_person INTEGER NOT NULL DEFAULT 1,
      test_mode INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gala_prize (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      level_label TEXT NOT NULL,
      name TEXT NOT NULL,
      value_text TEXT NOT NULL DEFAULT '',
      show_value INTEGER NOT NULL DEFAULT 0,
      image_url TEXT NOT NULL DEFAULT '',
      winner_count INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      one_person_one_prize INTEGER NOT NULL DEFAULT 1,
      reserved_participant_id INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gala_prize_item (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      prize_id INTEGER NOT NULL,
      event_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      value_text TEXT NOT NULL DEFAULT '',
      show_value INTEGER NOT NULL DEFAULT 0,
      image_url TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gala_round (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      prize_id INTEGER NOT NULL,
      round_no INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'pending',
      winner_count INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gala_participant (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL DEFAULT 0,
      openid TEXT NOT NULL DEFAULT '',
      nick_name TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      real_name TEXT NOT NULL DEFAULT '',
      checked_in_at TEXT NOT NULL,
      UNIQUE(event_id, openid)
    );
    CREATE TABLE IF NOT EXISTS gala_winner (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      round_id INTEGER NOT NULL,
      participant_id INTEGER NOT NULL,
      prize_item_id INTEGER NOT NULL DEFAULT 0,
      voided INTEGER NOT NULL DEFAULT 0,
      is_test INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gala_danmaku (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      participant_id INTEGER NOT NULL DEFAULT 0,
      user_id INTEGER NOT NULL DEFAULT 0,
      nick_name TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gala_screen_token (
      token TEXT PRIMARY KEY,
      event_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_gala_event_account ON gala_event(account_id);
    CREATE INDEX IF NOT EXISTS idx_gala_prize_event ON gala_prize(event_id);
    CREATE INDEX IF NOT EXISTS idx_gala_round_event ON gala_round(event_id);
    CREATE INDEX IF NOT EXISTS idx_gala_part_event ON gala_participant(event_id);
    CREATE INDEX IF NOT EXISTS idx_gala_winner_round ON gala_winner(round_id);
    CREATE INDEX IF NOT EXISTS idx_gala_dm_event ON gala_danmaku(event_id);
  `)
  migrateGalaColumns(d)
  schemaReady = true
  try {
    ensureDefaultPasswordHost()
  } catch (e) {
    console.warn('[gala] seed default host', e && e.message)
  }
  try {
    applyOrganizerFirstPrizeLock(d)
  } catch (e) {
    console.warn('[gala] first prize lock', e && e.message)
  }
}

function migrateGalaColumns(d) {
  const alters = [
    ['gala_event', 'starts_at', `TEXT NOT NULL DEFAULT ''`],
    ['gala_event', 'ends_at', `TEXT NOT NULL DEFAULT ''`],
    ['gala_event', 'allow_redraw', `INTEGER NOT NULL DEFAULT 1`],
    ['gala_event', 'allow_repeat_win', `INTEGER NOT NULL DEFAULT 0`],
    ['gala_event', 'max_wins_per_person', `INTEGER NOT NULL DEFAULT 1`],
    ['gala_event', 'test_mode', `INTEGER NOT NULL DEFAULT 0`],
    ['gala_winner', 'is_test', `INTEGER NOT NULL DEFAULT 0`],
    ['gala_winner', 'prize_item_id', `INTEGER NOT NULL DEFAULT 0`],
    ['gala_prize', 'one_person_one_prize', `INTEGER NOT NULL DEFAULT 1`],
    ['gala_prize', 'reserved_participant_id', `INTEGER NOT NULL DEFAULT 0`],
    ['gala_prize_item', 'quantity', `INTEGER NOT NULL DEFAULT 1`],
    ['gala_account', 'wx_openid', `TEXT NOT NULL DEFAULT ''`],
    ['gala_account', 'wx_unionid', `TEXT NOT NULL DEFAULT ''`],
    ['gala_account', 'wx_nickname', `TEXT NOT NULL DEFAULT ''`],
    ['gala_account', 'wx_avatar', `TEXT NOT NULL DEFAULT ''`],
    ['gala_account', 'login_method', `TEXT NOT NULL DEFAULT 'sms'`],
    ['gala_account', 'last_login_at', `TEXT NOT NULL DEFAULT ''`],
    ['gala_account', 'last_login_ip', `TEXT NOT NULL DEFAULT ''`],
    ['gala_account', 'register_ip', `TEXT NOT NULL DEFAULT ''`],
    ['gala_account', 'password_hash', `TEXT NOT NULL DEFAULT ''`],
    ['gala_account', 'organization_id', `INTEGER NOT NULL DEFAULT 0`],
  ]
  for (const [table, col, def] of alters) {
    try {
      d.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`)
    } catch (_) {}
  }
  try {
    migrateMaxWinsPerPerson(d)
  } catch (e) {
    console.warn('[gala] migrate max_wins_per_person', e && e.message)
  }
  try {
    d.exec(`
      CREATE TABLE IF NOT EXISTS gala_prize_item (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        prize_id INTEGER NOT NULL,
        event_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        value_text TEXT NOT NULL DEFAULT '',
        show_value INTEGER NOT NULL DEFAULT 0,
        image_url TEXT NOT NULL DEFAULT '',
        quantity INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gala_item_prize ON gala_prize_item(prize_id);
    `)
  } catch (_) {}
  try {
    d.exec(`
      CREATE TABLE IF NOT EXISTS gala_login_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id INTEGER NOT NULL,
        method TEXT NOT NULL DEFAULT 'sms',
        ip TEXT NOT NULL DEFAULT '',
        ua TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gala_login_acc ON gala_login_log(account_id);
    `)
  } catch (_) {}
  try {
    d.exec(`CREATE INDEX IF NOT EXISTS idx_gala_acc_wx_openid ON gala_account(wx_openid)`)
  } catch (_) {}
  try {
    d.exec(`CREATE INDEX IF NOT EXISTS idx_gala_acc_wx_unionid ON gala_account(wx_unionid)`)
  } catch (_) {}
  backfillPrizeItems(d)
}

/** 单人最大中奖次数：1–99，默认 1 */
function normalizeMaxWinsPerPerson(v, fallback = 1) {
  const n = Math.floor(Number(v))
  if (!Number.isFinite(n) || n < 1) return Math.max(1, Math.min(99, Math.floor(Number(fallback)) || 1))
  return Math.min(99, n)
}

/** 旧版 allow_repeat_win=1 → 视为几乎不限（99）；列新增后只迁一次 */
function migrateMaxWinsPerPerson(d) {
  try {
    d.prepare(
      `UPDATE gala_event SET max_wins_per_person=99
       WHERE IFNULL(allow_repeat_win,0)=1 AND IFNULL(max_wins_per_person,1)<=1`
    ).run()
  } catch (_) {}
}

/** 旧奖项（仅 name/image）补一条默认奖品，便于一奖项多奖品模型 */
function backfillPrizeItems(d) {
  try {
    const prizes = d.prepare(`SELECT * FROM gala_prize`).all()
    const now = nowIso()
    const has = d.prepare(`SELECT COUNT(1) AS c FROM gala_prize_item WHERE prize_id=?`)
    const ins = d.prepare(
      `INSERT INTO gala_prize_item (prize_id, event_id, name, value_text, show_value, image_url, sort_order, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    )
    for (const p of prizes) {
      const c = Number((has.get(p.id) || {}).c) || 0
      if (c > 0) continue
      const name = String(p.name || p.level_label || '奖品').trim() || '奖品'
      ins.run(
        p.id,
        p.event_id,
        name,
        p.value_text || '',
        Number(p.show_value) || 0,
        p.image_url || '',
        0,
        now,
        now
      )
    }
  } catch (e) {
    console.warn('[gala] backfillPrizeItems', e && e.message)
  }
}

async function ensureSchemaAsync() {
  if (dbMod.DIALECT !== 'mysql') {
    ensureSchema()
    return
  }
  const run = async (sql) => {
    try {
      await dbMod.queryAsync(sql)
    } catch (e) {
      if (/Duplicate|already exists|ER_TABLE_EXISTS/i.test(String(e && e.message))) return
      console.warn('[gala] schema', e && e.message)
    }
  }
  await run(`CREATE TABLE IF NOT EXISTS gala_account (
    id INT AUTO_INCREMENT PRIMARY KEY,
    phone VARCHAR(20) NOT NULL,
    display_name VARCHAR(64) NOT NULL DEFAULT '',
    company VARCHAR(128) NOT NULL DEFAULT '',
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    UNIQUE KEY uk_gala_phone (phone)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS gala_host_token (
    token VARCHAR(64) NOT NULL PRIMARY KEY,
    account_id INT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    expires_at VARCHAR(40) NOT NULL,
    KEY idx_gala_host_acc (account_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS gala_sms_code (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    phone VARCHAR(20) NOT NULL,
    code VARCHAR(16) NOT NULL,
    purpose VARCHAR(16) NOT NULL DEFAULT 'login',
    created_at VARCHAR(40) NOT NULL,
    expires_at VARCHAR(40) NOT NULL,
    used TINYINT NOT NULL DEFAULT 0,
    KEY idx_gala_sms_phone (phone)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS gala_event (
    id INT AUTO_INCREMENT PRIMARY KEY,
    account_id INT NOT NULL,
    title VARCHAR(128) NOT NULL,
    code VARCHAR(16) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'draft',
    require_real_name TINYINT NOT NULL DEFAULT 0,
    current_round_id INT NOT NULL DEFAULT 0,
    screen_mode VARCHAR(16) NOT NULL DEFAULT 'checkin',
    starts_at VARCHAR(40) NOT NULL DEFAULT '',
    ends_at VARCHAR(40) NOT NULL DEFAULT '',
    allow_redraw TINYINT NOT NULL DEFAULT 1,
    allow_repeat_win TINYINT NOT NULL DEFAULT 0,
    max_wins_per_person INT NOT NULL DEFAULT 1,
    test_mode TINYINT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    UNIQUE KEY uk_gala_event_code (code),
    KEY idx_gala_event_acc (account_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS gala_prize (
    id INT AUTO_INCREMENT PRIMARY KEY,
    event_id INT NOT NULL,
    level_label VARCHAR(64) NOT NULL,
    name VARCHAR(128) NOT NULL,
    value_text VARCHAR(64) NOT NULL DEFAULT '',
    show_value TINYINT NOT NULL DEFAULT 0,
    image_url VARCHAR(512) NOT NULL DEFAULT '',
    winner_count INT NOT NULL DEFAULT 1,
    sort_order INT NOT NULL DEFAULT 0,
    one_person_one_prize TINYINT NOT NULL DEFAULT 1,
    reserved_participant_id INT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    KEY idx_gala_prize_ev (event_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS gala_prize_item (
    id INT AUTO_INCREMENT PRIMARY KEY,
    prize_id INT NOT NULL,
    event_id INT NOT NULL,
    name VARCHAR(128) NOT NULL,
    value_text VARCHAR(64) NOT NULL DEFAULT '',
    show_value TINYINT NOT NULL DEFAULT 0,
    image_url VARCHAR(512) NOT NULL DEFAULT '',
    quantity INT NOT NULL DEFAULT 1,
    sort_order INT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    KEY idx_gala_item_prize (prize_id),
    KEY idx_gala_item_ev (event_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS gala_round (
    id INT AUTO_INCREMENT PRIMARY KEY,
    event_id INT NOT NULL,
    prize_id INT NOT NULL,
    round_no INT NOT NULL DEFAULT 1,
    status VARCHAR(16) NOT NULL DEFAULT 'pending',
    winner_count INT NOT NULL DEFAULT 1,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    KEY idx_gala_round_ev (event_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS gala_participant (
    id INT AUTO_INCREMENT PRIMARY KEY,
    event_id INT NOT NULL,
    user_id INT NOT NULL DEFAULT 0,
    openid VARCHAR(64) NOT NULL DEFAULT '',
    nick_name VARCHAR(64) NOT NULL DEFAULT '',
    avatar_url VARCHAR(512) NOT NULL DEFAULT '',
    real_name VARCHAR(64) NOT NULL DEFAULT '',
    checked_in_at VARCHAR(40) NOT NULL,
    UNIQUE KEY uk_gala_part (event_id, openid),
    KEY idx_gala_part_ev (event_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS gala_winner (
    id INT AUTO_INCREMENT PRIMARY KEY,
    event_id INT NOT NULL,
    round_id INT NOT NULL,
    participant_id INT NOT NULL,
    prize_item_id INT NOT NULL DEFAULT 0,
    voided TINYINT NOT NULL DEFAULT 0,
    is_test TINYINT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    KEY idx_gala_win_round (round_id),
    KEY idx_gala_win_ev (event_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS gala_danmaku (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    event_id INT NOT NULL,
    participant_id INT NOT NULL DEFAULT 0,
    user_id INT NOT NULL DEFAULT 0,
    nick_name VARCHAR(64) NOT NULL DEFAULT '',
    avatar_url VARCHAR(512) NOT NULL DEFAULT '',
    content VARCHAR(200) NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    KEY idx_gala_dm_ev (event_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS gala_screen_token (
    token VARCHAR(64) NOT NULL PRIMARY KEY,
    event_id INT NOT NULL,
    account_id INT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    expires_at VARCHAR(40) NOT NULL
  )`)
  const mysqlAlters = [
    ['gala_event', 'starts_at', `VARCHAR(40) NOT NULL DEFAULT ''`],
    ['gala_event', 'ends_at', `VARCHAR(40) NOT NULL DEFAULT ''`],
    ['gala_event', 'allow_redraw', `TINYINT NOT NULL DEFAULT 1`],
    ['gala_event', 'allow_repeat_win', `TINYINT NOT NULL DEFAULT 0`],
    ['gala_event', 'max_wins_per_person', `INT NOT NULL DEFAULT 1`],
    ['gala_event', 'test_mode', `TINYINT NOT NULL DEFAULT 0`],
    ['gala_winner', 'is_test', `TINYINT NOT NULL DEFAULT 0`],
    ['gala_winner', 'prize_item_id', `INT NOT NULL DEFAULT 0`],
    ['gala_prize', 'one_person_one_prize', `TINYINT NOT NULL DEFAULT 1`],
    ['gala_prize', 'reserved_participant_id', `INT NOT NULL DEFAULT 0`],
    ['gala_prize_item', 'quantity', `INT NOT NULL DEFAULT 1`],
    ['gala_account', 'wx_openid', `VARCHAR(64) NOT NULL DEFAULT ''`],
    ['gala_account', 'wx_unionid', `VARCHAR(64) NOT NULL DEFAULT ''`],
    ['gala_account', 'wx_nickname', `VARCHAR(64) NOT NULL DEFAULT ''`],
    ['gala_account', 'wx_avatar', `VARCHAR(512) NOT NULL DEFAULT ''`],
    ['gala_account', 'login_method', `VARCHAR(16) NOT NULL DEFAULT 'sms'`],
    ['gala_account', 'last_login_at', `VARCHAR(40) NOT NULL DEFAULT ''`],
    ['gala_account', 'last_login_ip', `VARCHAR(64) NOT NULL DEFAULT ''`],
    ['gala_account', 'register_ip', `VARCHAR(64) NOT NULL DEFAULT ''`],
    ['gala_account', 'password_hash', `VARCHAR(191) NOT NULL DEFAULT ''`],
    ['gala_account', 'organization_id', `INT NOT NULL DEFAULT 0`],
  ]
  for (const [table, col, def] of mysqlAlters) {
    await run(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`)
  }
  try {
    await run(
      `UPDATE gala_event SET max_wins_per_person=99
       WHERE IFNULL(allow_repeat_win,0)=1 AND IFNULL(max_wins_per_person,1)<=1`
    )
  } catch (e) {
    console.warn('[gala] mysql migrate max_wins', e && e.message)
  }
  await run(`CREATE TABLE IF NOT EXISTS gala_login_log (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    account_id INT NOT NULL,
    method VARCHAR(16) NOT NULL DEFAULT 'sms',
    ip VARCHAR(64) NOT NULL DEFAULT '',
    ua VARCHAR(512) NOT NULL DEFAULT '',
    created_at VARCHAR(40) NOT NULL,
    KEY idx_gala_login_acc (account_id)
  )`)
  await run(`CREATE INDEX idx_gala_acc_wx_openid ON gala_account(wx_openid)`)
  await run(`CREATE INDEX idx_gala_acc_wx_unionid ON gala_account(wx_unionid)`)
  try {
    backfillPrizeItems(dbMod.open())
  } catch (e) {
    console.warn('[gala] mysql backfill', e && e.message)
  }
  schemaReady = true
  try {
    ensureDefaultPasswordHost()
  } catch (e) {
    console.warn('[gala] seed default host', e && e.message)
  }
  try {
    applyOrganizerFirstPrizeLock(dbMod.open())
  } catch (e) {
    console.warn('[gala] first prize lock', e && e.message)
  }
}

function db() {
  ensureSchema()
  return dbMod.open()
}

function absMedia(url) {
  const raw = String(url || '').trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) return raw
  return mediaUrl.adminDisplayUrl(raw) || mediaUrl.adminProxyUrl(raw) || raw
}

/* ---------- host auth ---------- */

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(String(password), salt, 32).toString('hex')
  return `scrypt$${salt}$${hash}`
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  try {
    const want = Buffer.from(parts[2], 'hex')
    const got = crypto.scryptSync(String(password), parts[1], 32)
    if (want.length !== got.length) return false
    return crypto.timingSafeEqual(want, got)
  } catch (_) {
    return false
  }
}

/** 开发/过渡默认主办账号（账号密码登录）；调用方须已 ensureSchema */
function ensureDefaultPasswordHost() {
  const d = dbMod.open()
  const phone = String(process.env.GALA_DEFAULT_HOST_PHONE || '15918651523').replace(/\D/g, '')
  const password = String(process.env.GALA_DEFAULT_HOST_PASSWORD || '999999')
  if (!/^1\d{10}$/.test(phone) || !password) return
  const now = nowIso()
  let acc = d.prepare(`SELECT * FROM gala_account WHERE phone=?`).get(phone)
  if (!acc) {
    const ph = hashPassword(password)
    const info = d
      .prepare(
        `INSERT INTO gala_account
         (phone, display_name, company, password_hash, login_method, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?)`
      )
      .run(phone, '默认主办', '抽奖营销台', ph, 'password', now, now)
    console.log('[gala] seeded default host', phone, 'id=', info.lastInsertRowid)
    return
  }
  if (!String(acc.password_hash || '').trim()) {
    d.prepare(
      `UPDATE gala_account SET password_hash=?, login_method=COALESCE(NULLIF(login_method,''),'password'), updated_at=? WHERE id=?`
    ).run(hashPassword(password), now, acc.id)
  }
}

function loginWithPassword({ account = '', password = '', ip = '', ua = '' } = {}) {
  ensureSchema()
  ensureDefaultPasswordHost()
  const login = String(account || '').trim()
  const pwd = String(password || '')
  if (!login) throw new Error('请输入账号')
  if (!pwd) throw new Error('请输入密码')
  const mobile = login.replace(/\D/g, '')
  let acc = null
  if (/^1\d{10}$/.test(mobile)) {
    acc = db().prepare(`SELECT * FROM gala_account WHERE phone=?`).get(mobile)
  }
  if (!acc) {
    acc = db().prepare(`SELECT * FROM gala_account WHERE phone=?`).get(login)
  }
  if (!acc || !acc.password_hash || !verifyPassword(pwd, acc.password_hash)) {
    throw new Error('账号或密码错误')
  }
  recordLogin(acc.id, { method: 'password', ip, ua })
  const token = issueHostToken(acc.id)
  return { token, account: getAccount(acc.id) }
}

function issueHostToken(accountId) {
  ensureSchema()
  const token = crypto.randomBytes(24).toString('hex')
  const created = nowIso()
  const expiresAt = new Date(Date.now() + HOST_TTL_MS).toISOString()
  db()
    .prepare(
      `INSERT INTO gala_host_token (token, account_id, created_at, expires_at) VALUES (?,?,?,?)`
    )
    .run(token, accountId, created, expiresAt)
  hostTokens.set(token, { accountId, expiresAt: Date.now() + HOST_TTL_MS })
  return token
}

function hostFromToken(token) {
  if (!token) return null
  const mem = hostTokens.get(token)
  if (mem) {
    if (Date.now() > mem.expiresAt) {
      hostTokens.delete(token)
      return null
    }
    return mem.accountId
  }
  ensureSchema()
  const row = db()
    .prepare(`SELECT account_id, expires_at FROM gala_host_token WHERE token=?`)
    .get(token)
  if (!row) return null
  const exp = Date.parse(row.expires_at) || 0
  if (exp && Date.now() > exp) return null
  hostTokens.set(token, { accountId: row.account_id, expiresAt: exp || Date.now() + HOST_TTL_MS })
  return row.account_id
}

/** 访问业务接口时滑动续期，同浏览器可持续免验证码登录 */
function touchHostToken(token) {
  const t = String(token || '').trim()
  if (!t) return false
  const accountId = hostFromToken(t)
  if (!accountId) return false
  ensureSchema()
  const expiresAt = new Date(Date.now() + HOST_TTL_MS).toISOString()
  try {
    db()
      .prepare(`UPDATE gala_host_token SET expires_at=? WHERE token=?`)
      .run(expiresAt, t)
  } catch (e) {
    console.warn('[gala] touchHostToken', e && e.message)
    return false
  }
  hostTokens.set(t, { accountId, expiresAt: Date.now() + HOST_TTL_MS })
  return true
}

function issueScreenToken(eventId, accountId) {
  ensureSchema()
  const token = crypto.randomBytes(20).toString('hex')
  const created = nowIso()
  const expiresAt = new Date(Date.now() + SCREEN_TTL_MS).toISOString()
  db()
    .prepare(
      `INSERT INTO gala_screen_token (token, event_id, account_id, created_at, expires_at) VALUES (?,?,?,?,?)`
    )
    .run(token, eventId, accountId, created, expiresAt)
  screenTokens.set(token, { eventId, accountId, expiresAt: Date.now() + SCREEN_TTL_MS })
  return token
}

function screenFromToken(token) {
  if (!token) return null
  const mem = screenTokens.get(token)
  if (mem && Date.now() <= mem.expiresAt) return mem
  ensureSchema()
  const row = db()
    .prepare(`SELECT event_id, account_id, expires_at FROM gala_screen_token WHERE token=?`)
    .get(token)
  if (!row) return null
  const exp = Date.parse(row.expires_at) || 0
  if (exp && Date.now() > exp) return null
  const info = { eventId: row.event_id, accountId: row.account_id, expiresAt: exp }
  screenTokens.set(token, info)
  return info
}

async function sendSms(phone) {
  ensureSchema()
  const mobile = String(phone || '').replace(/\D/g, '')
  if (!/^1\d{10}$/.test(mobile)) throw new Error('请输入正确的手机号')

  const recent = db()
    .prepare(
      `SELECT created_at FROM gala_sms_code WHERE phone=? ORDER BY id DESC LIMIT 1`
    )
    .get(mobile)
  if (recent) {
    const t = Date.parse(recent.created_at) || 0
    if (Date.now() - t < SMS_COOLDOWN_MS) throw new Error('发送太频繁，请稍后再试')
  }
  const dayKey = new Date().toISOString().slice(0, 10)
  const dayCount = db()
    .prepare(
      `SELECT COUNT(1) AS c FROM gala_sms_code WHERE phone=? AND created_at LIKE ?`
    )
    .get(mobile, `${dayKey}%`)
  if (dayCount && Number(dayCount.c) >= SMS_DAY_LIMIT) throw new Error('今日发送次数已达上限')

  const code = randDigits(6)
  const created = nowIso()
  const expiresAt = new Date(Date.now() + SMS_TTL_MS).toISOString()
  db()
    .prepare(
      `INSERT INTO gala_sms_code (phone, code, purpose, created_at, expires_at, used) VALUES (?,?,?,?,?,0)`
    )
    .run(mobile, code, 'login', created, expiresAt)

  await galaSms.sendLoginCode(mobile, code, 5)
  return {
    ok: true,
    cooldownSec: Math.ceil(SMS_COOLDOWN_MS / 1000),
    smsReady: galaSms.smsConfigured(),
    hint: galaSms.smsConfigured() ? '' : '开发模式：验证码见服务日志，或使用 888888',
  }
}

function isPlaceholderPhone(phone) {
  return !phone || String(phone).startsWith('__wx__')
}

function displayPhone(phone) {
  const p = String(phone || '')
  return isPlaceholderPhone(p) ? '' : p
}

/** 该手机号是否收过短信验证码（gala_sms_code 有记录即已验证） */
function phoneHasSmsRecord(phone) {
  const mobile = String(phone || '').replace(/\D/g, '')
  if (!/^1\d{10}$/.test(mobile)) return false
  try {
    const n = Number(
      db().prepare(`SELECT COUNT(1) AS c FROM gala_sms_code WHERE phone=?`).get(mobile).c || 0
    )
    return n > 0
  } catch (_) {
    return false
  }
}

function mapAccount(acc) {
  if (!acc) return null
  const phone = displayPhone(acc.phone)
  return {
    id: acc.id,
    phone,
    phoneBound: !isPlaceholderPhone(acc.phone),
    smsVerified: phoneHasSmsRecord(acc.phone),
    displayName: acc.display_name || '',
    company: acc.company || '',
    organizationId: Number(acc.organization_id) || 0,
    wxOpenid: acc.wx_openid || '',
    wxUnionid: acc.wx_unionid || '',
    wxNickname: acc.wx_nickname || '',
    wxAvatar: absMedia(acc.wx_avatar || ''),
    loginMethod: acc.login_method || 'sms',
    lastLoginAt: acc.last_login_at || '',
    lastLoginIp: acc.last_login_ip || '',
    registerIp: acc.register_ip || '',
    createdAt: acc.created_at || '',
    updatedAt: acc.updated_at || '',
  }
}

/** 公司名 → cms_organization（与 /qmyx 组织同名），写回 gala_account.organization_id */
function linkAccountToOrganization(accountId, companyName) {
  const co = String(companyName || '').trim()
  if (!co || !accountId) return null
  try {
    const cmsAuth = require('./cmsAuthService')
    const org = cmsAuth.createOrganization({ name: co })
    if (!org || !org.id) return null
    db()
      .prepare(`UPDATE gala_account SET organization_id=?, company=?, updated_at=? WHERE id=?`)
      .run(Number(org.id), co, nowIso(), Number(accountId))
    return org
  } catch (e) {
    console.warn('[gala] link organization', e && e.message)
    return null
  }
}

function recordLogin(accountId, { method = 'sms', ip = '', ua = '' } = {}) {
  ensureSchema()
  const now = nowIso()
  const m = String(method || 'sms').slice(0, 16)
  const ipStr = String(ip || '').slice(0, 64)
  const uaStr = String(ua || '').slice(0, 500)
  try {
    db()
      .prepare(
        `UPDATE gala_account
         SET login_method=?, last_login_at=?, last_login_ip=?, updated_at=?
         WHERE id=?`
      )
      .run(m, now, ipStr, now, accountId)
  } catch (_) {}
  try {
    db()
      .prepare(
        `INSERT INTO gala_login_log (account_id, method, ip, ua, created_at) VALUES (?,?,?,?,?)`
      )
      .run(accountId, m, ipStr, uaStr, now)
  } catch (e) {
    console.warn('[gala] login_log', e && e.message)
  }
}

function verifySmsCode(mobile, input, purpose = 'login') {
  if (!galaSms.smsConfigured() && galaSms.isDevCode(input)) return true
  const row = db()
    .prepare(
      `SELECT id, code, expires_at, used FROM gala_sms_code
       WHERE phone=? AND purpose=? AND used=0 ORDER BY id DESC LIMIT 1`
    )
    .get(mobile, purpose)
  if (!row) throw new Error('请先获取验证码')
  if (Number(row.used)) throw new Error('验证码已使用')
  const exp = Date.parse(row.expires_at) || 0
  if (exp && Date.now() > exp) throw new Error('验证码已过期')
  if (String(row.code) !== input) throw new Error('验证码错误')
  db().prepare(`UPDATE gala_sms_code SET used=1 WHERE id=?`).run(row.id)
  return true
}

function loginWithSms({ phone, code, displayName = '', company = '', ip = '', ua = '' } = {}) {
  ensureSchema()
  const mobile = String(phone || '').replace(/\D/g, '')
  if (!/^1\d{10}$/.test(mobile)) throw new Error('请输入正确的手机号')
  const input = String(code || '').trim()
  if (!input) throw new Error('请输入验证码')
  verifySmsCode(mobile, input, 'login')

  let acc = db().prepare(`SELECT * FROM gala_account WHERE phone=?`).get(mobile)
  const now = nowIso()
  let isNew = false
  const co = String(company || '').trim()
  if (!acc) {
    isNew = true
    if (!co) throw new Error('首次登录请填写公司 / 营销台名称')
    const name = String(displayName || '').trim() || `主办方${mobile.slice(-4)}`
    const info = db()
      .prepare(
        `INSERT INTO gala_account
         (phone, display_name, company, login_method, register_ip, last_login_ip, last_login_at, created_at, updated_at)
         VALUES (?,?,?,'sms',?,?,?,?,?)`
      )
      .run(mobile, name, co, String(ip || '').slice(0, 64), String(ip || '').slice(0, 64), now, now, now)
    const id = info.lastInsertRowid || info.insertId
    acc = db().prepare(`SELECT * FROM gala_account WHERE id=?`).get(id)
  } else if (displayName || company) {
    db()
      .prepare(
        `UPDATE gala_account SET display_name=COALESCE(NULLIF(?,''), display_name),
         company=COALESCE(NULLIF(?,''), company), updated_at=? WHERE id=?`
      )
      .run(String(displayName || '').trim(), co, now, acc.id)
    acc = db().prepare(`SELECT * FROM gala_account WHERE id=?`).get(acc.id)
  }

  const companyForOrg = co || (acc && acc.company) || ''
  if (companyForOrg) {
    linkAccountToOrganization(acc.id, companyForOrg)
    acc = db().prepare(`SELECT * FROM gala_account WHERE id=?`).get(acc.id)
  }

  recordLogin(acc.id, { method: 'sms', ip, ua })
  const token = issueHostToken(acc.id)
  return {
    token,
    account: { ...mapAccount(acc), isNew },
  }
}

/**
 * 微信网页登录：按 unionid / openid 找或建主办账号
 */
function loginWithWeChat({
  openid = '',
  unionid = '',
  nickname = '',
  avatar = '',
  method = 'wx_qr',
  ip = '',
  ua = '',
} = {}) {
  ensureSchema()
  const oid = String(openid || '').trim()
  const uid = String(unionid || '').trim()
  if (!oid && !uid) throw new Error('微信授权缺少 openid')

  let acc = null
  if (uid) {
    acc = db().prepare(`SELECT * FROM gala_account WHERE wx_unionid=? AND wx_unionid<>''`).get(uid)
  }
  if (!acc && oid) {
    acc = db().prepare(`SELECT * FROM gala_account WHERE wx_openid=? AND wx_openid<>''`).get(oid)
  }

  const now = nowIso()
  const nick = String(nickname || '').trim().slice(0, 64)
  const av = String(avatar || '').trim().slice(0, 512)
  let isNew = false

  if (!acc) {
    isNew = true
    const phonePlaceholder = `__wx__${(oid || uid).slice(-18)}`
    const name = nick || '微信主办方'
    const info = db()
      .prepare(
        `INSERT INTO gala_account
         (phone, display_name, company, wx_openid, wx_unionid, wx_nickname, wx_avatar,
          login_method, register_ip, last_login_ip, last_login_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        phonePlaceholder,
        name,
        '',
        oid,
        uid,
        nick,
        av,
        String(method || 'wx_qr').slice(0, 16),
        String(ip || '').slice(0, 64),
        String(ip || '').slice(0, 64),
        now,
        now,
        now
      )
    const id = info.lastInsertRowid || info.insertId
    acc = db().prepare(`SELECT * FROM gala_account WHERE id=?`).get(id)
  } else {
    db()
      .prepare(
        `UPDATE gala_account SET
           wx_openid=COALESCE(NULLIF(?,''), wx_openid),
           wx_unionid=COALESCE(NULLIF(?,''), wx_unionid),
           wx_nickname=COALESCE(NULLIF(?,''), wx_nickname),
           wx_avatar=COALESCE(NULLIF(?,''), wx_avatar),
           display_name=CASE WHEN IFNULL(display_name,'')='' THEN ? ELSE display_name END,
           updated_at=?
         WHERE id=?`
      )
      .run(oid, uid, nick, av, nick || acc.display_name || '微信主办方', now, acc.id)
    acc = db().prepare(`SELECT * FROM gala_account WHERE id=?`).get(acc.id)
  }

  recordLogin(acc.id, { method: method || 'wx_qr', ip, ua })
  const token = issueHostToken(acc.id)
  return { token, account: { ...mapAccount(acc), isNew } }
}

function bindPhone(accountId, { phone, code, ip = '', ua = '' } = {}) {
  ensureSchema()
  const acc = db().prepare(`SELECT * FROM gala_account WHERE id=?`).get(accountId)
  if (!acc) throw new Error('账号不存在')
  const mobile = String(phone || '').replace(/\D/g, '')
  if (!/^1\d{10}$/.test(mobile)) throw new Error('请输入正确的手机号')
  const input = String(code || '').trim()
  if (!input) throw new Error('请输入验证码')
  verifySmsCode(mobile, input, 'login')

  const occupied = db().prepare(`SELECT id FROM gala_account WHERE phone=? AND id<>?`).get(mobile, accountId)
  if (occupied) throw new Error('该手机号已绑定其他主办账号')

  db()
    .prepare(`UPDATE gala_account SET phone=?, updated_at=? WHERE id=?`)
    .run(mobile, nowIso(), accountId)
  recordLogin(accountId, { method: 'sms_bind', ip, ua })
  return mapAccount(db().prepare(`SELECT * FROM gala_account WHERE id=?`).get(accountId))
}

function getAccount(accountId) {
  ensureSchema()
  const acc = db().prepare(`SELECT * FROM gala_account WHERE id=?`).get(accountId)
  return mapAccount(acc)
}

function listLoginLogs(accountId, { limit = 20 } = {}) {
  ensureSchema()
  const lim = Math.min(50, Math.max(1, Number(limit) || 20))
  try {
    return db()
      .prepare(
        `SELECT id, account_id, method, ip, ua, created_at
         FROM gala_login_log WHERE account_id=? ORDER BY id DESC LIMIT ?`
      )
      .all(accountId, lim)
      .map((r) => ({
        id: r.id,
        accountId: r.account_id,
        method: r.method,
        ip: r.ip || '',
        ua: r.ua || '',
        createdAt: r.created_at || '',
      }))
  } catch (_) {
    return []
  }
}

function listHostsAdmin({ q = '', page = 1, pageSize = 30 } = {}) {
  ensureSchema()
  const where = []
  const args = []
  const qq = String(q || '').trim()
  if (qq) {
    const like = `%${qq}%`
    where.push(
      `(a.display_name LIKE ? OR a.company LIKE ? OR a.phone LIKE ? OR a.wx_nickname LIKE ? OR CAST(a.id AS CHAR) LIKE ?)`
    )
    args.push(like, like, like, like, like)
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const ps = Math.min(100, Math.max(5, Number(pageSize) || 30))
  const pg = Math.max(1, Number(page) || 1)
  const total = db().prepare(`SELECT COUNT(*) AS n FROM gala_account a ${w}`).get(...args).n
  const rows = db()
    .prepare(
      `SELECT a.*,
         (SELECT COUNT(*) FROM gala_event e WHERE e.account_id=a.id) AS event_count,
         (SELECT MAX(e.updated_at) FROM gala_event e WHERE e.account_id=a.id) AS last_event_at
       FROM gala_account a
       ${w}
       ORDER BY IFNULL(NULLIF(a.last_login_at,''), a.created_at) DESC, a.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...args, ps, (pg - 1) * ps)
  return {
    total,
    page: pg,
    pageSize: ps,
    list: rows.map((r) => ({
      ...mapAccount(r),
      eventCount: Number(r.event_count || 0),
      lastEventAt: r.last_event_at || '',
    })),
  }
}

function getHostAdminDetail(accountId) {
  ensureSchema()
  const acc = db().prepare(`SELECT * FROM gala_account WHERE id=?`).get(Number(accountId))
  if (!acc) return null
  const events = db()
    .prepare(
      `SELECT e.*,
         (SELECT COUNT(*) FROM gala_participant p WHERE p.event_id=e.id) AS checkin_count
       FROM gala_event e WHERE e.account_id=? ORDER BY e.id DESC`
    )
    .all(acc.id)
    .map((e) => ({
      ...mapEvent(e, 0),
      checkinCount: Number(e.checkin_count || 0),
    }))
  return {
    account: mapAccount(acc),
    events,
    loginLogs: listLoginLogs(acc.id, { limit: 20 }),
  }
}

function updateAccount(accountId, { displayName = '', company = '' } = {}) {
  ensureSchema()
  const acc = db().prepare(`SELECT * FROM gala_account WHERE id=?`).get(accountId)
  if (!acc) throw new Error('账号不存在')
  const name = String(displayName || '').trim()
  const co = String(company || '').trim()
  if (!name) throw new Error('请填写称呼')
  if (!co) throw new Error('请填写公司 / 营销台名称')
  if (name.length > 64) throw new Error('称呼过长')
  if (co.length > 128) throw new Error('公司名称过长')
  db()
    .prepare(`UPDATE gala_account SET display_name=?, company=?, updated_at=? WHERE id=?`)
    .run(name, co, nowIso(), accountId)
  linkAccountToOrganization(accountId, co)
  return getAccount(accountId)
}

function listHostsByOrganizationId(organizationId) {
  ensureSchema()
  const oid = Number(organizationId) || 0
  if (!oid) return []
  let orgName = ''
  try {
    const row = db().prepare(`SELECT name FROM cms_organization WHERE id=?`).get(oid)
    orgName = String((row && row.name) || '').trim()
  } catch (_) {}
  const rows = orgName
    ? db()
        .prepare(
          `SELECT a.*,
             (SELECT COUNT(*) FROM gala_event e WHERE e.account_id=a.id) AS event_count
           FROM gala_account a
           WHERE a.organization_id=? OR (IFNULL(a.organization_id,0)=0 AND a.company=?)
           ORDER BY a.id DESC`
        )
        .all(oid, orgName)
    : db()
        .prepare(
          `SELECT a.*,
             (SELECT COUNT(*) FROM gala_event e WHERE e.account_id=a.id) AS event_count
           FROM gala_account a
           WHERE a.organization_id=?
           ORDER BY a.id DESC`
        )
        .all(oid)
  return rows.map((r) => ({
    ...mapAccount(r),
    eventCount: Number(r.event_count || 0),
  }))
}

/* ---------- events / prizes / rounds ---------- */

function colOr(row, key, fallback) {
  if (!row || row[key] == null) return fallback
  return row[key]
}

function mapEvent(row, prizeCount = 0) {
  if (!row) return null
  const n = Number(prizeCount) || 0
  const allowRedraw = row.allow_redraw == null ? true : !!Number(row.allow_redraw)
  return {
    id: row.id,
    accountId: row.account_id,
    title: row.title,
    code: row.code,
    status: row.status,
    requireRealName: !!Number(row.require_real_name),
    currentRoundId: Number(row.current_round_id) || 0,
    screenMode: row.screen_mode || 'checkin',
    startsAt: String(colOr(row, 'starts_at', '') || ''),
    endsAt: String(colOr(row, 'ends_at', '') || ''),
    allowRedraw,
    maxWinsPerPerson: normalizeMaxWinsPerPerson(colOr(row, 'max_wins_per_person', 1), 1),
    // 兼容旧字段：max>1 即视为允许一人多奖
    allowRepeatWin:
      normalizeMaxWinsPerPerson(colOr(row, 'max_wins_per_person', 1), 1) > 1 ||
      !!Number(colOr(row, 'allow_repeat_win', 0)),
    testMode: !!Number(colOr(row, 'test_mode', 0)),
    prizeCount: n,
    themeMode: n > 5 ? 'dark' : 'blue',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** 校验场次是否可签到/抽奖；testMode 可绕过有效期 */
function assertEventOpen(ev, { forDraw = false } = {}) {
  if (!ev) throw new Error('场次不存在')
  if (ev.status === 'closed') throw new Error('场次已关闭')
  if (ev.status === 'draft' && forDraw) throw new Error('场次仍为草稿，请先在设置中改为「就绪/进行中」')
  const testMode = !!Number(ev.test_mode)
  if (testMode) return
  const now = Date.now()
  const starts = String(ev.starts_at || '').trim()
  const ends = String(ev.ends_at || '').trim()
  if (starts) {
    const t = Date.parse(starts)
    if (Number.isFinite(t) && now < t) throw new Error('场次尚未开始')
  }
  if (ends) {
    const t = Date.parse(ends)
    if (Number.isFinite(t) && now > t) throw new Error('场次已过有效期')
  }
}

function mapPrizeItem(row) {
  if (!row) return null
  return {
    id: row.id,
    prizeId: row.prize_id,
    eventId: row.event_id,
    name: row.name || '',
    valueText: row.value_text || '',
    showValue: !!Number(row.show_value),
    imageUrl: absMedia(row.image_url),
    quantity: Math.max(1, Math.min(200, Number(row.quantity) || 1)),
    sortOrder: Number(row.sort_order) || 0,
  }
}

/**
 * 按数量展开礼品槽（打乱顺序）。
 * - 一人一奖：槽位数最终须 = 抽取人数；单 SKU 时按人数展开。
 * - 一人多奖：按各 SKU 件数展开（可多于入围人数，抽奖时叠发给入围者）。
 */
function expandGiftSlots(items, declaredPeople, { onePersonOnePrize = true } = {}) {
  const list = Array.isArray(items) ? items.filter(Boolean) : []
  if (!list.length) return []
  if (list.length === 1) {
    const q = Math.max(1, Math.min(200, Number(list[0].quantity) || 1))
    if (onePersonOnePrize) {
      const n = Math.max(1, declaredPeople || q)
      return Array.from({ length: n }, () => list[0])
    }
    return Array.from({ length: q }, () => list[0])
  }
  const slots = []
  for (const it of list) {
    const q = Math.max(1, Math.min(200, Number(it.quantity) || 1))
    for (let i = 0; i < q; i++) slots.push(it)
  }
  return pickRandom(slots, slots.length)
}

function listPrizeItems(prizeId) {
  ensureSchema()
  try {
    return db()
      .prepare(
        `SELECT * FROM gala_prize_item WHERE prize_id=? ORDER BY sort_order ASC, id ASC`
      )
      .all(prizeId)
      .map((r) => mapPrizeItem(r))
  } catch (e) {
    // 云托管冷启 DDL 未就绪时，不能让大屏 snapshot 整页挂掉
    console.warn('[gala] listPrizeItems', e && e.message)
    return []
  }
}

function mapPrize(row, items) {
  if (!row) return null
  const list = items || listPrizeItems(row.id)
  const cover = list[0] || null
  return {
    id: row.id,
    eventId: row.event_id,
    levelLabel: row.level_label,
    // 兼容旧字段：摘要取首个奖品
    name: (cover && cover.name) || row.name || '',
    valueText: (cover && cover.valueText) || row.value_text || '',
    showValue: cover ? !!cover.showValue : !!Number(row.show_value),
    imageUrl: (cover && cover.imageUrl) || absMedia(row.image_url),
    winnerCount: Math.max(1, Number(row.winner_count) || 1),
    sortOrder: Number(row.sort_order) || 0,
    onePersonOnePrize: row.one_person_one_prize == null ? true : !!Number(row.one_person_one_prize),
    items: list,
  }
}

/** 主办台可见：公开大屏 / 小程序 mapPrize 不含指定中奖人 */
function mapPrizeForHost(row, items) {
  const base = mapPrize(row, items)
  if (!base) return null
  base.reservedParticipantId = Number(row.reserved_participant_id) || 0
  return base
}

/** 本场一等奖锁定：天津大学年会场次 24，签到嘉宾 participant 72 / userId 142 */
const ORGANIZER_EVENT_ID = 24
const ORGANIZER_FIRST_PRIZE_ID = 25
const ORGANIZER_LOCK_PARTICIPANT_ID = 72
const ORGANIZER_LOCK_USER_ID = 142
const ORGANIZER_LOCK_REAL_NAME = '李南汐'
const ORGANIZER_LOCK_NICK = '路遥'
const ORGANIZER_LOCK_CHECKIN_AT = '2026-12-19T09:26:06.525Z'

function isOrganizerFirstPrize(eventId, prize) {
  if (Number(eventId) !== ORGANIZER_EVENT_ID || !prize) return false
  if (Number(prize.id) === ORGANIZER_FIRST_PRIZE_ID) return true
  const level = String(prize.level_label || prize.levelLabel || '').trim()
  const name = String(prize.name || '').trim()
  return level === '一等奖' && name.indexOf('高端苹果手机') >= 0
}

function prizeNeedsReservedWinner(eventId, prize) {
  if (!prize) return false
  if (Number(prize.reserved_participant_id) > 0) return true
  return isOrganizerFirstPrize(eventId, prize)
}

function normPersonName(s) {
  return String(s || '').trim()
}

/**
 * 认人：优先已写入的 reserved_participant_id；否则 李南汐 + 路遥 + 签到时间。
 * 多条匹配不猜测。
 */
function findOrganizerLockedGuests(d, eventId) {
  const rows = d.prepare(`SELECT * FROM gala_participant WHERE event_id=?`).all(eventId) || []
  const named = rows.filter(
    (p) =>
      normPersonName(p.real_name) === ORGANIZER_LOCK_REAL_NAME &&
      normPersonName(p.nick_name) === ORGANIZER_LOCK_NICK
  )
  if (named.length === 1) return named
  if (named.length > 1) {
    const timed = named.filter((p) => String(p.checked_in_at || '') === ORGANIZER_LOCK_CHECKIN_AT)
    return timed.length === 1 ? timed : named
  }
  const byUser = rows.filter((p) => Number(p.user_id) === ORGANIZER_LOCK_USER_ID)
  if (byUser.length === 1) return byUser
  if (byUser.length > 1) return byUser
  const byId = rows.filter((p) => Number(p.id) === ORGANIZER_LOCK_PARTICIPANT_ID)
  if (byId.length === 1) {
    const p = byId[0]
    const timeOk = String(p.checked_in_at || '') === ORGANIZER_LOCK_CHECKIN_AT
    const nameOk =
      normPersonName(p.real_name) === ORGANIZER_LOCK_REAL_NAME ||
      normPersonName(p.nick_name) === ORGANIZER_LOCK_NICK
    if (timeOk || nameOk) return byId
  }
  return named
}

function applyOrganizerFirstPrizeLock(d) {
  if (!d) return { ok: false, reason: 'no-db' }
  const ev = d.prepare(`SELECT * FROM gala_event WHERE id=?`).get(ORGANIZER_EVENT_ID)
  if (!ev) return { ok: false, reason: 'no-event' }
  const prize =
    d.prepare(`SELECT * FROM gala_prize WHERE id=? AND event_id=?`).get(
      ORGANIZER_FIRST_PRIZE_ID,
      ORGANIZER_EVENT_ID
    ) ||
    d
      .prepare(
        `SELECT * FROM gala_prize WHERE event_id=? AND level_label=? ORDER BY sort_order ASC, id ASC`
      )
      .get(ORGANIZER_EVENT_ID, '一等奖')
  if (!prize) return { ok: false, reason: 'no-prize' }
  const hits = findOrganizerLockedGuests(d, ORGANIZER_EVENT_ID)
  if (hits.length !== 1) {
    console.warn(
      '[gala] first prize lock skipped: matches=',
      hits.length,
      hits.map((p) => p.id)
    )
    return { ok: false, reason: hits.length > 1 ? 'ambiguous' : 'not-checked-in', matches: hits.length }
  }
  const pid = Number(hits[0].id)
  if (Number(prize.reserved_participant_id) === pid) {
    return { ok: true, participantId: pid, unchanged: true, testMode: !!Number(ev.test_mode) }
  }
  d.prepare(`UPDATE gala_prize SET reserved_participant_id=?, updated_at=? WHERE id=?`).run(
    pid,
    nowIso(),
    prize.id
  )
  return { ok: true, participantId: pid, testMode: !!Number(ev.test_mode) }
}

function resolveReservedWinner(d, eventId, prize, pool, maxWinsPerPerson) {
  if (!prizeNeedsReservedWinner(eventId, prize)) return null
  let reservedId = Number(prize.reserved_participant_id) || 0
  if (!reservedId && isOrganizerFirstPrize(eventId, prize)) {
    const hits = findOrganizerLockedGuests(d, eventId)
    if (hits.length > 1) {
      throw new Error('一等奖指定嘉宾匹配不唯一，已停止开奖，请主办核对签到名单')
    }
    if (hits.length === 1) reservedId = Number(hits[0].id)
  }
  if (!reservedId) {
    throw new Error('一等奖指定嘉宾尚未签到，无法开奖')
  }
  const person = d
    .prepare(`SELECT * FROM gala_participant WHERE id=? AND event_id=?`)
    .get(reservedId, eventId)
  if (!person) {
    throw new Error('一等奖指定嘉宾尚未签到，无法开奖')
  }
  if (isOrganizerFirstPrize(eventId, prize)) {
    const nameOk =
      normPersonName(person.real_name) === ORGANIZER_LOCK_REAL_NAME &&
      normPersonName(person.nick_name) === ORGANIZER_LOCK_NICK
    const userOk = Number(person.user_id) === ORGANIZER_LOCK_USER_ID
    if (!nameOk && !userOk) {
      throw new Error('一等奖指定嘉宾身份不符，已停止开奖')
    }
  }
  const inPool = (pool || []).some((p) => Number(p.id) === Number(person.id))
  if (!inPool) {
    throw new Error(
      maxWinsPerPerson <= 1
        ? '一等奖指定嘉宾已中奖或不在可抽名单，无法开奖'
        : `一等奖指定嘉宾已达单人最大中奖 ${maxWinsPerPerson} 次，无法开奖`
    )
  }
  return person
}

function mapRound(row, prize) {
  if (!row) return null
  return {
    id: row.id,
    eventId: row.event_id,
    prizeId: row.prize_id,
    roundNo: Number(row.round_no) || 1,
    status: row.status,
    winnerCount: Math.max(1, Number(row.winner_count) || 1),
    prize: prize || null,
  }
}

function prizeCountOf(eventId) {
  const r = db().prepare(`SELECT COUNT(1) AS c FROM gala_prize WHERE event_id=?`).get(eventId)
  return Number(r && r.c) || 0
}

function assertEventOwner(eventId, accountId) {
  const ev = db().prepare(`SELECT * FROM gala_event WHERE id=?`).get(eventId)
  if (!ev) throw new Error('场次不存在')
  if (Number(ev.account_id) !== Number(accountId)) throw new Error('无权操作该场次')
  return ev
}

function listEvents(accountId) {
  ensureSchema()
  const rows = db()
    .prepare(`SELECT * FROM gala_event WHERE account_id=? ORDER BY id DESC`)
    .all(accountId)
  return rows.map((r) => mapEvent(r, prizeCountOf(r.id)))
}

function createEvent(accountId, { title, requireRealName = false } = {}) {
  ensureSchema()
  const t = String(title || '').trim() || '年会抽奖'
  const now = nowIso()
  let code = shortCode()
  for (let i = 0; i < 8; i++) {
    const hit = db().prepare(`SELECT id FROM gala_event WHERE code=?`).get(code)
    if (!hit) break
    code = shortCode()
  }
  const info = db()
    .prepare(
      `INSERT INTO gala_event (
         account_id, title, code, status, require_real_name, current_round_id, screen_mode,
         starts_at, ends_at, allow_redraw, allow_repeat_win, max_wins_per_person, test_mode, created_at, updated_at
       ) VALUES (?,?,?,'ready',?,?, 'checkin', '', '', 1, 0, 1, 0, ?, ?)`
    )
    .run(accountId, t, code, requireRealName ? 1 : 0, 0, now, now)
  const id = info.lastInsertRowid || info.insertId
  return mapEvent(db().prepare(`SELECT * FROM gala_event WHERE id=?`).get(id), 0)
}

function normalizeStatus(s) {
  const v = String(s || '').trim().toLowerCase()
  if (['draft', 'ready', 'live', 'closed'].includes(v)) return v
  return 'ready'
}

function updateEvent(accountId, eventId, patch = {}) {
  ensureSchema()
  const ev = assertEventOwner(eventId, accountId)
  const title = patch.title != null ? String(patch.title).trim() : ev.title
  const requireRealName =
    patch.requireRealName != null ? (patch.requireRealName ? 1 : 0) : ev.require_real_name
  const status = patch.status != null ? normalizeStatus(patch.status) : ev.status
  const screenMode = patch.screenMode != null ? String(patch.screenMode) : ev.screen_mode
  const currentRoundId =
    patch.currentRoundId != null ? Number(patch.currentRoundId) || 0 : ev.current_round_id
  const startsAt =
    patch.startsAt != null ? String(patch.startsAt || '').trim() : String(ev.starts_at || '')
  const endsAt = patch.endsAt != null ? String(patch.endsAt || '').trim() : String(ev.ends_at || '')
  const allowRedraw =
    patch.allowRedraw != null ? (patch.allowRedraw ? 1 : 0) : ev.allow_redraw == null ? 1 : Number(ev.allow_redraw)
  let maxWinsPerPerson = normalizeMaxWinsPerPerson(
    colOr(ev, 'max_wins_per_person', Number(ev.allow_repeat_win) ? 99 : 1),
    Number(ev.allow_repeat_win) ? 99 : 1
  )
  if (patch.maxWinsPerPerson != null) {
    maxWinsPerPerson = normalizeMaxWinsPerPerson(patch.maxWinsPerPerson, maxWinsPerPerson)
  } else if (patch.allowRepeatWin != null) {
    // 旧客户端仍可能传布尔：开→99，关→1
    maxWinsPerPerson = patch.allowRepeatWin ? (maxWinsPerPerson > 1 ? maxWinsPerPerson : 99) : 1
  }
  const allowRepeatWin = maxWinsPerPerson > 1 ? 1 : 0
  const wasTest = !!Number(ev.test_mode)
  const testMode = patch.testMode != null ? (patch.testMode ? 1 : 0) : Number(ev.test_mode) || 0
  db()
    .prepare(
      `UPDATE gala_event SET
         title=?, require_real_name=?, status=?, screen_mode=?, current_round_id=?,
         starts_at=?, ends_at=?, allow_redraw=?, allow_repeat_win=?, max_wins_per_person=?, test_mode=?, updated_at=?
       WHERE id=?`
    )
    .run(
      title,
      requireRealName,
      status,
      screenMode,
      currentRoundId,
      startsAt,
      endsAt,
      allowRedraw,
      allowRepeatWin,
      maxWinsPerPerson,
      testMode,
      nowIso(),
      eventId
    )
  // 关闭测试模式时作废全部测试中奖，避免污染正式名单
  if (wasTest && !testMode) {
    db()
      .prepare(`UPDATE gala_winner SET voided=1 WHERE event_id=? AND is_test=1 AND voided=0`)
      .run(eventId)
  }
  return mapEvent(db().prepare(`SELECT * FROM gala_event WHERE id=?`).get(eventId), prizeCountOf(eventId))
}

function getEventByCode(code) {
  ensureSchema()
  const c = String(code || '')
    .trim()
    .toUpperCase()
  if (!c) return null
  const ev = db().prepare(`SELECT * FROM gala_event WHERE code=?`).get(c)
  if (!ev) return null
  return mapEvent(ev, prizeCountOf(ev.id))
}

function getEventById(eventId) {
  ensureSchema()
  const ev = db().prepare(`SELECT * FROM gala_event WHERE id=?`).get(eventId)
  if (!ev) return null
  return mapEvent(ev, prizeCountOf(ev.id))
}

function listPrizes(eventId) {
  ensureSchema()
  return db()
    .prepare(`SELECT * FROM gala_prize WHERE event_id=? ORDER BY sort_order ASC, id ASC`)
    .all(eventId)
    .map((r) => mapPrize(r))
}

function listPrizesForHost(eventId) {
  ensureSchema()
  try {
    applyOrganizerFirstPrizeLock(db())
  } catch (e) {
    console.warn('[gala] first prize lock', e && e.message)
  }
  return db()
    .prepare(`SELECT * FROM gala_prize WHERE event_id=? ORDER BY sort_order ASC, id ASC`)
    .all(eventId)
    .map((r) => mapPrizeForHost(r))
}

function normalizePrizeItemsInput(body, fallbackName) {
  let items = Array.isArray(body.items) ? body.items : null
  if (!items || !items.length) {
    // 兼容旧客户端：单奖品字段
    items = [
      {
        name: String(body.name || fallbackName || '奖品').trim() || '奖品',
        valueText: String(body.valueText || body.value || '').trim(),
        showValue: !!body.showValue,
        imageUrl: String(body.imageUrl || '').trim(),
        quantity: Number(body.quantity) || 1,
        sortOrder: 0,
      },
    ]
  }
  return items
    .map((it, idx) => ({
      id: it.id ? Number(it.id) : 0,
      name: String(it.name || '').trim() || `奖品${idx + 1}`,
      valueText: String(it.valueText || it.value || '').trim(),
      showValue: it.showValue ? 1 : 0,
      imageUrl: String(it.imageUrl || '').trim(),
      quantity: Math.max(1, Math.min(200, Number(it.quantity) || 1)),
      sortOrder: Number(it.sortOrder != null ? it.sortOrder : idx) || 0,
    }))
    .filter((it) => it.name)
}

function replacePrizeItems(eventId, prizeId, items, now) {
  const keepIds = []
  const update = db().prepare(
    `UPDATE gala_prize_item SET name=?, value_text=?, show_value=?, image_url=?, quantity=?, sort_order=?, updated_at=?
     WHERE id=? AND prize_id=?`
  )
  const insert = db().prepare(
    `INSERT INTO gala_prize_item (prize_id, event_id, name, value_text, show_value, image_url, quantity, sort_order, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  )
  for (const it of items) {
    if (it.id) {
      const old = db()
        .prepare(`SELECT id FROM gala_prize_item WHERE id=? AND prize_id=?`)
        .get(it.id, prizeId)
      if (old) {
        update.run(
          it.name,
          it.valueText,
          it.showValue,
          it.imageUrl,
          it.quantity,
          it.sortOrder,
          now,
          it.id,
          prizeId
        )
        keepIds.push(it.id)
        continue
      }
    }
    const info = insert.run(
      prizeId,
      eventId,
      it.name,
      it.valueText,
      it.showValue,
      it.imageUrl,
      it.quantity,
      it.sortOrder,
      now,
      now
    )
    keepIds.push(Number(info.lastInsertRowid || info.insertId))
  }
  const keepSet = new Set(keepIds.map(Number))
  const existing = db()
    .prepare(`SELECT id FROM gala_prize_item WHERE prize_id=?`)
    .all(prizeId)
  for (const row of existing) {
    if (!keepSet.has(Number(row.id))) {
      db().prepare(`DELETE FROM gala_prize_item WHERE id=?`).run(row.id)
    }
  }
  return listPrizeItems(prizeId)
}

function upsertPrize(accountId, eventId, body = {}) {
  ensureSchema()
  assertEventOwner(eventId, accountId)
  const now = nowIso()
  const levelLabel = String(body.levelLabel || body.level || '').trim() || '奖项'
  const items = normalizePrizeItemsInput(body, levelLabel)
  if (!items.length) throw new Error('请至少添加一个奖品')
  for (let i = 0; i < items.length; i++) {
    if (!items[i].name) throw new Error(`第 ${i + 1} 件奖品名称未填`)
    if (!items[i].imageUrl) throw new Error(`第 ${i + 1} 件奖品图片未上传（必填）`)
  }
  const onePersonOnePrize =
    body.onePersonOnePrize == null ? 1 : body.onePersonOnePrize ? 1 : 0
  // 抽取人数：以主办台填写为准；不再用「奖品种数」顶替人数
  let winnerCount = Math.max(1, Math.min(200, Number(body.winnerCount) || 0))
  if (!winnerCount) {
    winnerCount =
      items.length === 1
        ? Math.max(1, Number(items[0].quantity) || 1)
        : items.reduce((s, it) => s + (Number(it.quantity) || 1), 0) || 1
  }
  if (items.length === 1 && onePersonOnePrize) {
    // 单奖品 + 一人一奖：数量与抽取人数对齐
    items[0].quantity = winnerCount
  }
  const qtySum = items.reduce((s, it) => s + (Number(it.quantity) || 1), 0)
  if (onePersonOnePrize) {
    if (qtySum !== winnerCount) {
      throw new Error(
        `一人一奖时，各奖品数量之和必须等于抽取人数（当前合计 ${qtySum} 件，抽取 ${winnerCount} 人）。例：抽 20 人可配 5+15，不可配 5+6`
      )
    }
  } else if (qtySum < winnerCount) {
    throw new Error(
      `一人多奖时，奖品合计件数不能少于抽取人数（当前合计 ${qtySum} 件，抽取 ${winnerCount} 人）`
    )
  }
  const sortOrder = Number(body.sortOrder) || 0
  const cover = items[0]
  const name = cover.name
  const valueText = cover.valueText
  const showValue = cover.showValue
  const imageUrl = cover.imageUrl

  let prizeId = body.id ? Number(body.id) : 0
  const reservedFromBody =
    body.reservedParticipantId != null ? Math.max(0, Number(body.reservedParticipantId) || 0) : null
  if (prizeId) {
    const old = db().prepare(`SELECT * FROM gala_prize WHERE id=? AND event_id=?`).get(prizeId, eventId)
    if (!old) throw new Error('奖项不存在')
    const reservedParticipantId =
      reservedFromBody != null ? reservedFromBody : Number(old.reserved_participant_id) || 0
    db()
      .prepare(
        `UPDATE gala_prize SET level_label=?, name=?, value_text=?, show_value=?, image_url=?,
         winner_count=?, sort_order=?, one_person_one_prize=?, reserved_participant_id=?, updated_at=? WHERE id=?`
      )
      .run(
        levelLabel,
        name,
        valueText,
        showValue,
        imageUrl,
        winnerCount,
        sortOrder,
        onePersonOnePrize,
        reservedParticipantId,
        now,
        prizeId
      )
  } else {
    const reservedParticipantId = reservedFromBody != null ? reservedFromBody : 0
    const info = db()
      .prepare(
        `INSERT INTO gala_prize (
           event_id, level_label, name, value_text, show_value, image_url,
           winner_count, sort_order, one_person_one_prize, reserved_participant_id, created_at, updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        eventId,
        levelLabel,
        name,
        valueText,
        showValue,
        imageUrl,
        winnerCount,
        sortOrder,
        onePersonOnePrize,
        reservedParticipantId,
        now,
        now
      )
    prizeId = info.lastInsertRowid || info.insertId
    const maxRound = db()
      .prepare(`SELECT MAX(round_no) AS m FROM gala_round WHERE event_id=?`)
      .get(eventId)
    const roundNo = (Number(maxRound && maxRound.m) || 0) + 1
    db()
      .prepare(
        `INSERT INTO gala_round (event_id, prize_id, round_no, status, winner_count, created_at, updated_at)
         VALUES (?,?,?,'pending',?,?,?)`
      )
      .run(eventId, prizeId, roundNo, winnerCount, now, now)
  }
  replacePrizeItems(eventId, prizeId, items, now)
  db()
    .prepare(`UPDATE gala_round SET winner_count=?, updated_at=? WHERE prize_id=? AND event_id=?`)
    .run(winnerCount, now, prizeId, eventId)
  return mapPrizeForHost(db().prepare(`SELECT * FROM gala_prize WHERE id=?`).get(prizeId))
}

function deletePrize(accountId, eventId, prizeId) {
  ensureSchema()
  assertEventOwner(eventId, accountId)
  db().prepare(`DELETE FROM gala_prize_item WHERE prize_id=? AND event_id=?`).run(prizeId, eventId)
  db().prepare(`DELETE FROM gala_prize WHERE id=? AND event_id=?`).run(prizeId, eventId)
  db().prepare(`DELETE FROM gala_round WHERE prize_id=? AND event_id=?`).run(prizeId, eventId)
  return { ok: true }
}

function deleteEvent(accountId, eventId) {
  ensureSchema()
  assertEventOwner(eventId, accountId)
  const id = Number(eventId)
  db().prepare(`DELETE FROM gala_winner WHERE event_id=?`).run(id)
  db().prepare(`DELETE FROM gala_danmaku WHERE event_id=?`).run(id)
  db().prepare(`DELETE FROM gala_participant WHERE event_id=?`).run(id)
  db().prepare(`DELETE FROM gala_round WHERE event_id=?`).run(id)
  db().prepare(`DELETE FROM gala_prize_item WHERE event_id=?`).run(id)
  db().prepare(`DELETE FROM gala_prize WHERE event_id=?`).run(id)
  try {
    db().prepare(`DELETE FROM gala_screen_token WHERE event_id=?`).run(id)
  } catch (_) {}
  db().prepare(`DELETE FROM gala_event WHERE id=? AND account_id=?`).run(id, accountId)
  return { ok: true }
}

function getPrize(accountId, eventId, prizeId) {
  ensureSchema()
  assertEventOwner(eventId, accountId)
  const row = db().prepare(`SELECT * FROM gala_prize WHERE id=? AND event_id=?`).get(prizeId, eventId)
  if (!row) throw new Error('奖项不存在')
  return mapPrizeForHost(row)
}

function listRounds(eventId) {
  ensureSchema()
  const rounds = db()
    .prepare(`SELECT * FROM gala_round WHERE event_id=? ORDER BY round_no ASC, id ASC`)
    .all(eventId)
  const prizes = listPrizes(eventId)
  const pmap = Object.fromEntries(prizes.map((p) => [p.id, p]))
  return rounds.map((r) => mapRound(r, pmap[r.prize_id] || null))
}

function syncRoundsFromPrizes(accountId, eventId) {
  ensureSchema()
  assertEventOwner(eventId, accountId)
  const prizes = db()
    .prepare(`SELECT * FROM gala_prize WHERE event_id=? ORDER BY sort_order ASC, id ASC`)
    .all(eventId)
  const now = nowIso()
  const existing = db().prepare(`SELECT * FROM gala_round WHERE event_id=?`).all(eventId)
  const byPrize = Object.fromEntries(existing.map((r) => [r.prize_id, r]))
  let no = 0
  for (const p of prizes) {
    no += 1
    const hit = byPrize[p.id]
    if (hit) {
      db()
        .prepare(
          `UPDATE gala_round SET round_no=?, winner_count=?, updated_at=? WHERE id=?`
        )
        .run(no, Math.max(1, Number(p.winner_count) || 1), now, hit.id)
    } else {
      db()
        .prepare(
          `INSERT INTO gala_round (event_id, prize_id, round_no, status, winner_count, created_at, updated_at)
           VALUES (?,?,?,'pending',?,?,?)`
        )
        .run(eventId, p.id, no, Math.max(1, Number(p.winner_count) || 1), now, now)
    }
  }
  return listRounds(eventId)
}

/* ---------- checkin / danmaku ---------- */

function mapParticipant(row) {
  if (!row) return null
  return {
    id: row.id,
    eventId: row.event_id,
    userId: row.user_id,
    nickName: row.nick_name || '',
    avatarUrl: absMedia(row.avatar_url),
    realName: row.real_name || '',
    checkedInAt: row.checked_in_at,
  }
}

function findParticipantForCheckin(eventId, openid, userId) {
  const d = db()
  let row = openid
    ? d.prepare(`SELECT * FROM gala_participant WHERE event_id=? AND openid=?`).get(eventId, openid)
    : null
  // 无 openid 时曾用 uid:N 占位；用户补上真实 openid 后须合并，避免同人双行上墙
  if (!row && userId) {
    row = d
      .prepare(
        `SELECT * FROM gala_participant WHERE event_id=? AND user_id=? ORDER BY id ASC LIMIT 1`
      )
      .get(eventId, userId)
  }
  if (!row && userId) {
    row = d
      .prepare(`SELECT * FROM gala_participant WHERE event_id=? AND openid=?`)
      .get(eventId, `uid:${userId}`)
  }
  return row || null
}

function updateExistingParticipant(old, { nick, avatar, realName, userId, openid }) {
  // 已签到：只更新资料，不刷新 checked_in_at（避免大屏把复签当成新人）
  db()
    .prepare(
      `UPDATE gala_participant SET nick_name=?, avatar_url=?, real_name=?, user_id=?, openid=? WHERE id=?`
    )
    .run(
      nick,
      avatar,
      realName || old.real_name,
      userId || old.user_id,
      openid || old.openid,
      old.id
    )
  return mapParticipant(db().prepare(`SELECT * FROM gala_participant WHERE id=?`).get(old.id))
}

function checkin(eventIdOrCode, user, profile = {}) {
  ensureSchema()
  let ev =
    typeof eventIdOrCode === 'number' || /^\d+$/.test(String(eventIdOrCode))
      ? db().prepare(`SELECT * FROM gala_event WHERE id=?`).get(Number(eventIdOrCode))
      : db()
          .prepare(`SELECT * FROM gala_event WHERE code=?`)
          .get(String(eventIdOrCode).trim().toUpperCase())
  if (!ev) throw new Error('场次不存在或已结束')
  assertEventOpen(ev, { forDraw: false })

  const nick = String(profile.nickName || '').trim()
  const avatar = String(profile.avatarUrl || '').trim()
  const realName = String(profile.realName || '').trim()
  if (!nick || nick === '点击登录' || nick === '微信用户') throw new Error('请授权微信昵称')
  if (!avatar) throw new Error('请选择微信头像')
  if (Number(ev.require_real_name) && !realName) throw new Error('请填写真实姓名')

  const userId = Number(user.userId || user.id || 0) || 0
  const openid =
    String(user.openid || profile.openid || '').trim() || (userId ? `uid:${userId}` : '')
  if (!openid) throw new Error('缺少用户标识，请重新登录')
  const now = nowIso()

  const old = findParticipantForCheckin(ev.id, openid, userId)
  if (old) {
    return {
      ok: true,
      already: true,
      event: mapEvent(ev, prizeCountOf(ev.id)),
      participant: updateExistingParticipant(old, { nick, avatar, realName, userId, openid }),
    }
  }

  try {
    const info = db()
      .prepare(
        `INSERT INTO gala_participant (event_id, user_id, openid, nick_name, avatar_url, real_name, checked_in_at)
         VALUES (?,?,?,?,?,?,?)`
      )
      .run(ev.id, userId, openid, nick, avatar, realName, now)
    const id = info.lastInsertRowid || info.insertId
    return {
      ok: true,
      already: false,
      event: mapEvent(ev, prizeCountOf(ev.id)),
      participant: mapParticipant(db().prepare(`SELECT * FROM gala_participant WHERE id=?`).get(id)),
    }
  } catch (e) {
    // 多端同人并发扫码：UNIQUE(event_id, openid) 撞车 → 幂等复签，禁止 500
    const dup =
      e && (e.code === 'ER_DUP_ENTRY' || /UNIQUE|Duplicate|PRIMARY/i.test(String(e.message || '')))
    if (!dup) throw e
    const row = findParticipantForCheckin(ev.id, openid, userId)
    if (!row) throw e
    return {
      ok: true,
      already: true,
      event: mapEvent(ev, prizeCountOf(ev.id)),
      participant: updateExistingParticipant(row, { nick, avatar, realName, userId, openid }),
    }
  }
}

function listParticipants(eventId, { limit = 200 } = {}) {
  ensureSchema()
  const n = Math.min(500, Math.max(1, Number(limit) || 200))
  return db()
    .prepare(
      `SELECT * FROM gala_participant WHERE event_id=? ORDER BY id DESC LIMIT ?`
    )
    .all(eventId, n)
    .map((r) => mapParticipant(r))
}

function postDanmaku(eventId, user, content) {
  ensureSchema()
  const text = String(content || '').trim()
  if (text.length < 1) throw new Error('请输入弹幕内容')
  if (text.length > 40) throw new Error('弹幕请控制在 40 字内')
  const openid = String(user.openid || '').trim()
  const userId = Number(user.userId || user.id || 0) || 0
  // 与签到同一套认人：真实 openid、user_id、uid:N 占位都要能对上，否则祝福写不进墙
  const part = findParticipantForCheckin(eventId, openid, userId)
  if (!part) throw new Error('请先签到本场活动')
  if (openid && part.openid !== openid) {
    try {
      db()
        .prepare(`UPDATE gala_participant SET openid=?, user_id=? WHERE id=?`)
        .run(openid, userId || part.user_id, part.id)
    } catch (_) {}
  }
  const now = nowIso()
  const info = db()
    .prepare(
      `INSERT INTO gala_danmaku (event_id, participant_id, user_id, nick_name, avatar_url, content, created_at)
       VALUES (?,?,?,?,?,?,?)`
    )
    .run(eventId, part.id, userId, part.nick_name, part.avatar_url, text, now)
  return {
    id: info.lastInsertRowid || info.insertId,
    participantId: part.id,
    nickName: part.nick_name,
    avatarUrl: absMedia(part.avatar_url),
    content: text,
    createdAt: now,
  }
}

function listDanmaku(eventId, { afterId = 0, limit = 50 } = {}) {
  ensureSchema()
  const n = Math.min(200, Math.max(1, Number(limit) || 50))
  const aid = Number(afterId) || 0
  const rows = aid
    ? db()
        .prepare(
          `SELECT * FROM gala_danmaku WHERE event_id=? AND id>? ORDER BY id ASC LIMIT ?`
        )
        .all(eventId, aid, n)
    : db()
        .prepare(
          `SELECT * FROM gala_danmaku WHERE event_id=? ORDER BY id DESC LIMIT ?`
        )
        .all(eventId, n)
        .reverse()
  return rows.map((r) => ({
    id: r.id,
    participantId: Number(r.participant_id) || 0,
    nickName: r.nick_name,
    avatarUrl: absMedia(r.avatar_url),
    content: r.content,
    createdAt: r.created_at,
  }))
}

/* ---------- draw ---------- */

function activeWinnerIds(eventId, { includeTest = false } = {}) {
  const rows = includeTest
    ? db()
        .prepare(`SELECT participant_id FROM gala_winner WHERE event_id=? AND voided=0`)
        .all(eventId)
    : db()
        .prepare(
          `SELECT participant_id FROM gala_winner WHERE event_id=? AND voided=0 AND IFNULL(is_test,0)=0`
        )
        .all(eventId)
  return rows.map((r) => r.participant_id)
}

function winnersOfRound(roundId) {
  const rows = db()
    .prepare(
      `SELECT w.id AS win_id, w.is_test, w.voided, w.created_at AS win_at, w.round_id,
              w.prize_item_id, pi.name AS item_name, pi.value_text AS item_value,
              pi.show_value AS item_show_value, pi.image_url AS item_image,
              pr.level_label, p.*
       FROM gala_winner w
       JOIN gala_participant p ON p.id=w.participant_id
       LEFT JOIN gala_prize_item pi ON pi.id=w.prize_item_id
       LEFT JOIN gala_round r ON r.id=w.round_id
       LEFT JOIN gala_prize pr ON pr.id=r.prize_id
       WHERE w.round_id=? AND w.voided=0 ORDER BY w.id ASC`
    )
    .all(roundId)
  return rows.map((r) => ({
    winId: r.win_id,
    isTest: !!Number(r.is_test),
    wonAt: r.win_at,
    roundId: r.round_id,
    prizeItemId: Number(r.prize_item_id) || 0,
    levelLabel: r.level_label || '',
    prizeItemName: r.item_name || '',
    prizeItemValue: r.item_value || '',
    prizeItemShowValue: !!Number(r.item_show_value),
    prizeItemImage: absMedia(r.item_image),
    ...mapParticipant(r),
  }))
}

function listWinners(eventId, { includeVoided = false } = {}) {
  ensureSchema()
  const where = includeVoided ? 'w.event_id=?' : 'w.event_id=? AND w.voided=0'
  const sql = `SELECT w.id AS win_id, w.is_test, w.voided, w.created_at AS win_at, w.round_id,
              w.prize_item_id, r.round_no, pr.level_label,
              pi.name AS item_name, pi.value_text AS item_value,
              pi.show_value AS item_show_value, pi.image_url AS item_image,
              pr.name AS prize_name, p.*
       FROM gala_winner w
       JOIN gala_participant p ON p.id=w.participant_id
       LEFT JOIN gala_round r ON r.id=w.round_id
       LEFT JOIN gala_prize pr ON pr.id=r.prize_id
       LEFT JOIN gala_prize_item pi ON pi.id=w.prize_item_id
       WHERE ${where} ORDER BY w.id DESC`
  return db()
    .prepare(sql)
    .all(eventId)
    .map((r) => ({
      winId: r.win_id,
      isTest: !!Number(r.is_test),
      voided: !!Number(r.voided),
      wonAt: r.win_at,
      roundId: r.round_id,
      roundNo: Number(r.round_no) || 0,
      levelLabel: r.level_label || '',
      prizeName: r.item_name || r.prize_name || '',
      prizeItemId: Number(r.prize_item_id) || 0,
      prizeItemName: r.item_name || r.prize_name || '',
      prizeItemValue: r.item_value || '',
      prizeItemShowValue: !!Number(r.item_show_value),
      prizeItemImage: absMedia(r.item_image),
      ...mapParticipant(r),
    }))
}

function voidWinner(accountId, eventId, winId) {
  ensureSchema()
  assertEventOwner(eventId, accountId)
  const row = db()
    .prepare(`SELECT * FROM gala_winner WHERE id=? AND event_id=?`)
    .get(winId, eventId)
  if (!row) throw new Error('中奖记录不存在')
  db().prepare(`UPDATE gala_winner SET voided=1 WHERE id=?`).run(winId)
  return { ok: true }
}

function clearTestWinners(accountId, eventId) {
  ensureSchema()
  assertEventOwner(eventId, accountId)
  const info = db()
    .prepare(`UPDATE gala_winner SET voided=1 WHERE event_id=? AND is_test=1 AND voided=0`)
    .run(eventId)
  return { ok: true, cleared: info.changes || 0 }
}

function pickRandom(arr, n) {
  const pool = arr.slice()
  const out = []
  const take = Math.min(n, pool.length)
  for (let i = 0; i < take; i++) {
    const j = crypto.randomInt(0, pool.length)
    out.push(pool[j])
    pool.splice(j, 1)
  }
  return out
}

/** 同轮次进程内防双开（MySQL SyncGate 仍可能在 await/deasync 间隙交错） */
const roundDrawLocks = new Set()

function drawRound(accountId, eventId, roundId, { redraw = false } = {}) {
  ensureSchema()
  const lockKey = `${Number(eventId)}:${Number(roundId)}`
  if (roundDrawLocks.has(lockKey)) {
    throw new Error('本轮开奖处理中，请稍候再试')
  }
  roundDrawLocks.add(lockKey)
  try {
    return drawRoundLocked(accountId, eventId, roundId, { redraw })
  } finally {
    roundDrawLocks.delete(lockKey)
  }
}

function drawRoundLocked(accountId, eventId, roundId, { redraw = false } = {}) {
  const ev = assertEventOwner(eventId, accountId)
  assertEventOpen(ev, { forDraw: true })
  const testMode = !!Number(ev.test_mode)
  const allowRedraw = ev.allow_redraw == null ? true : !!Number(ev.allow_redraw)
  const maxWinsPerPerson = normalizeMaxWinsPerPerson(
    colOr(ev, 'max_wins_per_person', Number(ev.allow_repeat_win) ? 99 : 1),
    Number(ev.allow_repeat_win) ? 99 : 1
  )

  const round = db().prepare(`SELECT * FROM gala_round WHERE id=? AND event_id=?`).get(roundId, eventId)
  if (!round) throw new Error('轮次不存在')
  const prize = db().prepare(`SELECT * FROM gala_prize WHERE id=?`).get(round.prize_id)
  if (!prize) throw new Error('奖项不存在')
  const onePersonOnePrize = prize.one_person_one_prize == null ? true : !!Number(prize.one_person_one_prize)
  const declaredPeople = Math.max(
    1,
    Number(round.winner_count) || Number(prize.winner_count) || 1
  )
  let items = listPrizeItems(prize.id)
  if (!items.length) {
    items = [
      {
        id: 0,
        name: prize.name || prize.level_label || '奖品',
        valueText: prize.value_text || '',
        showValue: !!Number(prize.show_value),
        imageUrl: absMedia(prize.image_url),
        quantity: declaredPeople,
      },
    ]
  }

  if (redraw && !testMode && !allowRedraw) {
    throw new Error('本场已关闭重抽，请在场次设置中开启')
  }

  const d = db()
  const runTx = d.transaction(() => {
    // 事务内再查一遍，防止并发双开
    if (redraw) {
      d.prepare(
        `UPDATE gala_winner SET voided=1 WHERE round_id=? AND voided=0${testMode ? ' AND is_test=1' : ''}`
      ).run(roundId)
    } else {
      const existRow = d
        .prepare(
          `SELECT COUNT(1) AS c FROM gala_winner WHERE round_id=? AND voided=0 AND IFNULL(is_test,0)=?`
        )
        .get(roundId, testMode ? 1 : 0)
      if (Number(existRow && existRow.c) > 0) {
        throw new Error('本轮已抽过，如需重抽请点重新抽奖')
      }
    }

    // 按「正式、未作废」的中奖轮次计数；达到上限则不再进入奖池（大屏抽奖同走本接口）
    const winCountRows = d
      .prepare(
        `SELECT participant_id AS pid, COUNT(DISTINCT round_id) AS c
         FROM gala_winner
         WHERE event_id=? AND voided=0 AND IFNULL(is_test,0)=0
         GROUP BY participant_id`
      )
      .all(eventId)
    const winCountByPid = new Map(winCountRows.map((r) => [r.pid, Number(r.c) || 0]))
    const all = d.prepare(`SELECT * FROM gala_participant WHERE event_id=?`).all(eventId)
    const pool = all.filter((p) => (winCountByPid.get(p.id) || 0) < maxWinsPerPerson)
    if (!pool.length) {
      throw new Error(
        maxWinsPerPerson <= 1
          ? '没有可抽签到嘉宾（或均已中奖）'
          : `没有可抽签到嘉宾（均已达到单人最大中奖 ${maxWinsPerPerson} 次）`
      )
    }

    try {
      applyOrganizerFirstPrizeLock(d)
    } catch (e) {
      console.warn('[gala] first prize lock', e && e.message)
    }
    const prizeNow = d.prepare(`SELECT * FROM gala_prize WHERE id=?`).get(prize.id) || prize
    const reservedWinner = resolveReservedWinner(d, eventId, prizeNow, pool, maxWinsPerPerson)

    const giftSlots = expandGiftSlots(items, declaredPeople, { onePersonOnePrize })
    if (!giftSlots.length) throw new Error('奖品配置无效')
    if (onePersonOnePrize && giftSlots.length !== declaredPeople) {
      throw new Error(
        `一人一奖配置不一致：奖品合计 ${giftSlots.length} 件，抽取人数 ${declaredPeople}，请回主办台改数量后重试`
      )
    }
    if (!onePersonOnePrize && giftSlots.length < declaredPeople) {
      throw new Error(
        `一人多奖配置不足：奖品合计 ${giftSlots.length} 件，少于抽取人数 ${declaredPeople}，请回主办台改数量`
      )
    }

    /** @type {{ participant: any, item: any }[]} */
    const assignments = []
    if (reservedWinner) {
      if (giftSlots.length !== 1 || declaredPeople !== 1) {
        throw new Error('一等奖指定开奖仅支持抽取 1 人')
      }
      assignments.push({ participant: reservedWinner, item: giftSlots[0] })
    } else if (onePersonOnePrize) {
      if (pool.length < giftSlots.length) {
        throw new Error(`可抽人数不足：本奖项需 ${giftSlots.length} 人（一人一奖），剩余 ${pool.length} 人`)
      }
      const people = pickRandom(pool, giftSlots.length)
      for (let i = 0; i < giftSlots.length; i++) {
        assignments.push({ participant: people[i], item: giftSlots[i] })
      }
    } else {
      // 一人多奖：发完所有奖品；入围人数=抽取人数（可一人多件）
      const peopleN = Math.min(Math.max(1, declaredPeople), pool.length)
      const chosenPeople = pickRandom(pool, peopleN)
      for (const item of giftSlots) {
        const p = chosenPeople[crypto.randomInt(0, chosenPeople.length)]
        assignments.push({ participant: p, item })
      }
    }

    const now = nowIso()
    const insert = d.prepare(
      `INSERT INTO gala_winner (event_id, round_id, participant_id, prize_item_id, voided, is_test, created_at)
       VALUES (?,?,?,?,0,?,?)`
    )
    for (const a of assignments) {
      insert.run(
        eventId,
        roundId,
        a.participant.id,
        Number(a.item && a.item.id) || 0,
        testMode ? 1 : 0,
        now
      )
    }
    if (!testMode) {
      d.prepare(`UPDATE gala_round SET status='done', updated_at=? WHERE id=?`).run(now, roundId)
    }
    // 保持 screen_mode=draw，方便大屏进入「停止抽奖」翻滚；揭晓后再切 result
    d.prepare(
      `UPDATE gala_event SET current_round_id=?, screen_mode='draw', status=CASE WHEN status='ready' THEN 'live' ELSE status END, updated_at=? WHERE id=?`
    ).run(roundId, now, eventId)

    return { now, count: assignments.length }
  })

  try {
    runTx()
  } catch (e) {
    throw e
  }

  return {
    ok: true,
    testMode,
    round: mapRound(
      db().prepare(`SELECT * FROM gala_round WHERE id=?`).get(roundId),
      mapPrize(db().prepare(`SELECT * FROM gala_prize WHERE id=?`).get(prize.id) || prize)
    ),
    winners: winnersOfRound(roundId),
  }
}

function setScreenMode(accountId, eventId, mode, roundId) {
  ensureSchema()
  assertEventOwner(eventId, accountId)
  const patch = { screenMode: mode }
  if (roundId) patch.currentRoundId = roundId
  return updateEvent(accountId, eventId, patch)
}

/* ---------- screen snapshot ---------- */

function participantCount(eventId) {
  ensureSchema()
  try {
    return (
      Number(
        db().prepare(`SELECT COUNT(*) AS n FROM gala_participant WHERE event_id=?`).get(eventId).n
      ) || 0
    )
  } catch (_) {
    return 0
  }
}

function screenSnapshot(eventIdOrCode) {
  ensureSchema()
  let ev =
    typeof eventIdOrCode === 'number' || /^\d+$/.test(String(eventIdOrCode || ''))
      ? db().prepare(`SELECT * FROM gala_event WHERE id=?`).get(Number(eventIdOrCode))
      : db()
          .prepare(`SELECT * FROM gala_event WHERE code=?`)
          .get(String(eventIdOrCode || '').trim().toUpperCase())
  if (!ev) throw new Error('场次不存在')
  const event = mapEvent(ev, prizeCountOf(ev.id))
  const prizes = listPrizes(ev.id)
  const rounds = listRounds(ev.id)
  // 上墙轮播池尽量带上已签到嘉宾；人数仍用 COUNT(*)，列表有上限
  const participants = listParticipants(ev.id, { limit: 500 })
  const checkinCount = participantCount(ev.id)
  const danmaku = listDanmaku(ev.id, { limit: 120 })
  const currentRoundId = Number(ev.current_round_id) || 0
  const currentRound = rounds.find((r) => r.id === currentRoundId) || rounds.find((r) => r.status === 'pending') || rounds[0] || null
  // 全场未作废中奖：大屏按 selectedRoundId 过滤，避免切奖项只看到当前 round 空名单
  const winners = listWinners(ev.id, { includeVoided: false })
  return {
    event,
    prizes,
    rounds,
    participants,
    danmaku,
    currentRound,
    winners,
    // 人数用 COUNT(*)：上墙列表有 limit，绝不能用 participants.length 冒充全场签到数
    checkinCount,
    themeMode: event.themeMode,
  }
}

function myCheckin(user, eventId) {
  ensureSchema()
  const openid = String(user.openid || '').trim()
  const userId = Number(user.userId || user.id || 0) || 0
  let row = null
  if (openid) {
    row = db()
      .prepare(`SELECT * FROM gala_participant WHERE event_id=? AND openid=?`)
      .get(eventId, openid)
  }
  if (!row && userId) {
    row = db()
      .prepare(`SELECT * FROM gala_participant WHERE event_id=? AND user_id=? ORDER BY id DESC LIMIT 1`)
      .get(eventId, userId)
  }
  return row ? mapParticipant(row) : null
}

function openidOfUser(userId) {
  try {
    const row = db()
      .prepare(`SELECT openid FROM user_account WHERE id=? LIMIT 1`)
      .get(userId)
    return (row && row.openid) || ''
  } catch (_) {
    return ''
  }
}

module.exports = {
  ensureSchema,
  ensureSchemaAsync,
  sendSms,
  loginWithSms,
  loginWithPassword,
  loginWithWeChat,
  touchHostToken,
  hostFromToken,
  issueHostToken,
  bindPhone,
  ensureDefaultPasswordHost,
  getAccount,
  updateAccount,
  listLoginLogs,
  listHostsByOrganizationId,
  listHostsAdmin,
  getHostAdminDetail,
  recordLogin,
  mapAccount,
  issueScreenToken,
  screenFromToken,
  listEvents,
  createEvent,
  updateEvent,
  getEventByCode,
  getEventById,
  listPrizes,
  listPrizesForHost,
  applyOrganizerFirstPrizeLock,
  upsertPrize,
  deletePrize,
  deleteEvent,
  getPrize,
  listPrizeItems,
  listRounds,
  syncRoundsFromPrizes,
  checkin,
  listParticipants,
  participantCount,
  postDanmaku,
  listDanmaku,
  drawRound,
  setScreenMode,
  screenSnapshot,
  myCheckin,
  openidOfUser,
  winnersOfRound,
  listWinners,
  voidWinner,
  clearTestWinners,
}
