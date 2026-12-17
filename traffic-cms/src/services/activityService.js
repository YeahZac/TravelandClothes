/**
 * 通用活动：列表/详情配置、票种、报名表单、报名与支付状态
 * 小程序「活动」Tab；运营台「活动管理」
 */
const crypto = require('crypto')
const dbMod = require('../db')
const mediaUrl = require('../mediaUrl')

let schemaReady = false

function nowIso() {
  return dbMod.nowIso()
}

/** 小程序端：相对 /uploads/...，由 callContainer 拉图 */
function clientMedia(url) {
  const raw = String(url || '').trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) return raw
  return mediaUrl.clientMediaPath(raw) || raw
}

/** 运营台预览：同域 media proxy */
function adminMedia(url) {
  const raw = String(url || '').trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) return raw
  return mediaUrl.adminDisplayUrl(raw) || mediaUrl.adminProxyUrl(raw) || raw
}

function absMedia(url) {
  return clientMedia(url)
}

function orderNo() {
  const t = new Date()
  const p =
    String(t.getFullYear()) +
    String(t.getMonth() + 1).padStart(2, '0') +
    String(t.getDate()).padStart(2, '0') +
    String(t.getHours()).padStart(2, '0') +
    String(t.getMinutes()).padStart(2, '0') +
    String(t.getSeconds()).padStart(2, '0')
  return `ACT${p}${crypto.randomBytes(3).toString('hex').toUpperCase()}`
}

function yuanToCent(yuan) {
  const n = Number(yuan)
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.round(n * 100)
}

function parseJson(s, fallback) {
  try {
    if (s == null || s === '') return fallback
    if (typeof s === 'object') return s
    return JSON.parse(String(s))
  } catch (_) {
    return fallback
  }
}

function ensureSchema() {
  if (schemaReady) return
  const d = dbMod.open()
  if (dbMod.DIALECT === 'mysql') {
    // sync path only marks; async DDL in ensureSchemaAsync
    schemaReady = true
    return
  }
  d.exec(`
    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL DEFAULT '',
      cover_url TEXT NOT NULL DEFAULT '',
      badge TEXT NOT NULL DEFAULT '',
      badge_tone TEXT NOT NULL DEFAULT 'hot',
      verified INTEGER NOT NULL DEFAULT 1,
      status_label TEXT NOT NULL DEFAULT '',
      topic_tag TEXT NOT NULL DEFAULT '',
      start_at TEXT NOT NULL DEFAULT '',
      end_at TEXT NOT NULL DEFAULT '',
      province TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      district TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      price_min_yuan REAL NOT NULL DEFAULT 0,
      price_max_yuan REAL NOT NULL DEFAULT 0,
      price_display TEXT NOT NULL DEFAULT '',
      services_json TEXT NOT NULL DEFAULT '[]',
      organizer_name TEXT NOT NULL DEFAULT '',
      organizer_logo TEXT NOT NULL DEFAULT '',
      organizer_verified INTEGER NOT NULL DEFAULT 1,
      organizer_acts INTEGER NOT NULL DEFAULT 0,
      organizer_fans INTEGER NOT NULL DEFAULT 0,
      detail_html TEXT NOT NULL DEFAULT '',
      notice_html TEXT NOT NULL DEFAULT '',
      detail_images_json TEXT NOT NULL DEFAULT '[]',
      contact_qr_url TEXT NOT NULL DEFAULT '',
      contact_name TEXT NOT NULL DEFAULT '',
      contact_hint TEXT NOT NULL DEFAULT '',
      ticket_select_mode TEXT NOT NULL DEFAULT 'single',
      qty_limit INTEGER NOT NULL DEFAULT 1,
      need_audit INTEGER NOT NULL DEFAULT 0,
      need_qr_verify INTEGER NOT NULL DEFAULT 1,
      register_deadline TEXT NOT NULL DEFAULT '',
      view_count INTEGER NOT NULL DEFAULT 0,
      fav_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'on',
      pinned INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS activity_ticket (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      activity_id INTEGER NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      price_yuan REAL NOT NULL DEFAULT 0,
      need_audit INTEGER NOT NULL DEFAULT 0,
      audit_hint TEXT NOT NULL DEFAULT '',
      stock INTEGER NOT NULL DEFAULT 9999,
      status TEXT NOT NULL DEFAULT 'on',
      sort_order INTEGER NOT NULL DEFAULT 0,
      sales_end_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS activity_form_field (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      activity_id INTEGER NOT NULL,
      field_key TEXT NOT NULL DEFAULT '',
      label TEXT NOT NULL DEFAULT '',
      field_type TEXT NOT NULL DEFAULT 'text',
      required INTEGER NOT NULL DEFAULT 1,
      hint TEXT NOT NULL DEFAULT '',
      placeholder TEXT NOT NULL DEFAULT '',
      options_json TEXT NOT NULL DEFAULT '[]',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS activity_registration (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      activity_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      order_no TEXT NOT NULL DEFAULT '',
      ticket_ids_json TEXT NOT NULL DEFAULT '[]',
      ticket_names TEXT NOT NULL DEFAULT '',
      qty INTEGER NOT NULL DEFAULT 1,
      pay_cash_cent INTEGER NOT NULL DEFAULT 0,
      pay_status TEXT NOT NULL DEFAULT 'unpaid',
      audit_status TEXT NOT NULL DEFAULT 'none',
      form_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_act_status ON activity(status, pinned, sort_order);
    CREATE INDEX IF NOT EXISTS idx_act_ticket_aid ON activity_ticket(activity_id);
    CREATE INDEX IF NOT EXISTS idx_act_field_aid ON activity_form_field(activity_id);
    CREATE INDEX IF NOT EXISTS idx_act_reg_aid ON activity_registration(activity_id);
    CREATE INDEX IF NOT EXISTS idx_act_reg_user ON activity_registration(user_id);
    CREATE INDEX IF NOT EXISTS idx_act_reg_order ON activity_registration(order_no);
    CREATE TABLE IF NOT EXISTS activity_verify_staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      activity_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(activity_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_act_vs_user ON activity_verify_staff(user_id);
    CREATE TABLE IF NOT EXISTS activity_favorite (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      activity_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(activity_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_act_fav_user ON activity_favorite(user_id);
  `)
  try {
    dbMod.addColumnIfMissing(d, 'activity', 'district', `VARCHAR(64) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`)
  } catch (_) {}
  try {
    dbMod.addColumnIfMissing(d, 'activity', 'pinned', `TINYINT NOT NULL DEFAULT 0`, `INTEGER NOT NULL DEFAULT 0`)
  } catch (_) {}
  try {
    dbMod.addColumnIfMissing(
      d,
      'activity',
      'organization_id',
      'BIGINT NOT NULL DEFAULT 0',
      'INTEGER NOT NULL DEFAULT 0'
    )
  } catch (_) {}
  try {
    dbMod.addColumnIfMissing(
      d,
      'activity',
      'created_by_admin_id',
      'BIGINT NOT NULL DEFAULT 0',
      'INTEGER NOT NULL DEFAULT 0'
    )
  } catch (_) {}
  try {
    dbMod.addColumnIfMissing(
      d,
      'activity',
      'need_qr_verify',
      'TINYINT NOT NULL DEFAULT 1',
      'INTEGER NOT NULL DEFAULT 1'
    )
  } catch (_) {}
  ;[
    ['owner_user_id', 'BIGINT NOT NULL DEFAULT 0', 'INTEGER NOT NULL DEFAULT 0'],
    ['audit_status', `VARCHAR(16) NOT NULL DEFAULT 'approved'`, `TEXT NOT NULL DEFAULT 'approved'`],
    ['highlight', `VARCHAR(255) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`],
    ['address_after_reg', 'TINYINT NOT NULL DEFAULT 0', 'INTEGER NOT NULL DEFAULT 0'],
    ['refund_policy', `VARCHAR(32) NOT NULL DEFAULT 'none'`, `TEXT NOT NULL DEFAULT 'none'`],
    ['invoice_mode', `VARCHAR(32) NOT NULL DEFAULT 'host'`, `TEXT NOT NULL DEFAULT 'host'`],
    ['is_public', 'TINYINT NOT NULL DEFAULT 1', 'INTEGER NOT NULL DEFAULT 1'],
  ].forEach(([col, my, lite]) => {
    try {
      dbMod.addColumnIfMissing(d, 'activity', col, my, lite)
    } catch (_) {}
  })
  try {
    const cmsAuth = require('./cmsAuthService')
    const ops = cmsAuth.ensureOpsOrganization()
    if (ops && ops.id) {
      d.prepare(
        `UPDATE activity SET organization_id=? WHERE IFNULL(organization_id,0)=0`
      ).run(Number(ops.id))
    }
  } catch (_) {}
  ;[
    ['ticket_no', `VARCHAR(40) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`],
    ['verify_code', `VARCHAR(64) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`],
    ['verify_status', `VARCHAR(16) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`],
    ['verified_at', `VARCHAR(40) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`],
    ['verified_by', `VARCHAR(64) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`],
    ['ticket_kind', `VARCHAR(16) NOT NULL DEFAULT 'normal'`, `TEXT NOT NULL DEFAULT 'normal'`],
    ['verified_qty', `INT NOT NULL DEFAULT 0`, `INTEGER NOT NULL DEFAULT 0`],
    ['passes_json', `TEXT`, `TEXT NOT NULL DEFAULT '[]'`],
  ].forEach(([col, my, lite]) => {
    try {
      dbMod.addColumnIfMissing(d, 'activity_registration', col, my, lite)
    } catch (_) {}
  })
  ;[
    ['ticket_kind', `VARCHAR(16) NOT NULL DEFAULT 'normal'`, `TEXT NOT NULL DEFAULT 'normal'`],
    ['group_min_qty', `INT NOT NULL DEFAULT 1`, `INTEGER NOT NULL DEFAULT 1`],
    ['group_max_qty', `INT NOT NULL DEFAULT 1`, `INTEGER NOT NULL DEFAULT 1`],
    ['sales_end_at', `VARCHAR(40) NOT NULL DEFAULT ''`, `TEXT NOT NULL DEFAULT ''`],
  ].forEach(([col, my, lite]) => {
    try {
      dbMod.addColumnIfMissing(d, 'activity_ticket', col, my, lite)
    } catch (_) {}
  })
  try {
    dbMod.addColumnIfMissing(
      d,
      'activity_form_field',
      'ticket_ids_json',
      `TEXT`,
      `TEXT NOT NULL DEFAULT '[]'`
    )
  } catch (_) {}
  try {
    dbMod.addColumnIfMissing(
      d,
      'activity_form_field',
      'show_when_json',
      `TEXT`,
      `TEXT NOT NULL DEFAULT ''`
    )
  } catch (_) {}
  schemaReady = true
}

async function ensureSchemaAsync() {
  if (dbMod.DIALECT !== 'mysql') {
    ensureSchema()
    return
  }
  const run = (sql) => dbMod.queryAsync(sql)
  await run(`CREATE TABLE IF NOT EXISTS activity (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(191) NOT NULL DEFAULT '',
    cover_url VARCHAR(512) NOT NULL DEFAULT '',
    badge VARCHAR(32) NOT NULL DEFAULT '',
    badge_tone VARCHAR(16) NOT NULL DEFAULT 'hot',
    verified TINYINT NOT NULL DEFAULT 1,
    status_label VARCHAR(64) NOT NULL DEFAULT '',
    topic_tag VARCHAR(64) NOT NULL DEFAULT '',
    start_at VARCHAR(40) NOT NULL DEFAULT '',
    end_at VARCHAR(40) NOT NULL DEFAULT '',
    province VARCHAR(32) NOT NULL DEFAULT '',
    city VARCHAR(32) NOT NULL DEFAULT '',
    district VARCHAR(64) NOT NULL DEFAULT '',
    address VARCHAR(255) NOT NULL DEFAULT '',
    price_min_yuan DECIMAL(12,2) NOT NULL DEFAULT 0,
    price_max_yuan DECIMAL(12,2) NOT NULL DEFAULT 0,
    price_display VARCHAR(64) NOT NULL DEFAULT '',
    services_json TEXT,
    organizer_name VARCHAR(128) NOT NULL DEFAULT '',
    organizer_logo VARCHAR(512) NOT NULL DEFAULT '',
    organizer_verified TINYINT NOT NULL DEFAULT 1,
    organizer_acts INT NOT NULL DEFAULT 0,
    organizer_fans INT NOT NULL DEFAULT 0,
    detail_html MEDIUMTEXT,
    notice_html MEDIUMTEXT,
    detail_images_json TEXT,
    contact_qr_url VARCHAR(512) NOT NULL DEFAULT '',
    contact_name VARCHAR(64) NOT NULL DEFAULT '',
    contact_hint VARCHAR(255) NOT NULL DEFAULT '',
    ticket_select_mode VARCHAR(16) NOT NULL DEFAULT 'single',
    qty_limit INT NOT NULL DEFAULT 1,
    need_audit TINYINT NOT NULL DEFAULT 0,
    need_qr_verify TINYINT NOT NULL DEFAULT 1,
    register_deadline VARCHAR(40) NOT NULL DEFAULT '',
    view_count INT NOT NULL DEFAULT 0,
    fav_count INT NOT NULL DEFAULT 0,
    status VARCHAR(16) NOT NULL DEFAULT 'on',
    pinned TINYINT NOT NULL DEFAULT 0,
    sort_order INT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    KEY idx_act_status (status, pinned, sort_order)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS activity_ticket (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    activity_id BIGINT NOT NULL,
    name VARCHAR(128) NOT NULL DEFAULT '',
    price_yuan DECIMAL(12,2) NOT NULL DEFAULT 0,
    need_audit TINYINT NOT NULL DEFAULT 0,
    audit_hint VARCHAR(255) NOT NULL DEFAULT '',
    stock INT NOT NULL DEFAULT 9999,
    status VARCHAR(16) NOT NULL DEFAULT 'on',
    sort_order INT NOT NULL DEFAULT 0,
    sales_end_at VARCHAR(40) NOT NULL DEFAULT '',
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    KEY idx_act_ticket_aid (activity_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS activity_form_field (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    activity_id BIGINT NOT NULL,
    field_key VARCHAR(64) NOT NULL DEFAULT '',
    label VARCHAR(64) NOT NULL DEFAULT '',
    field_type VARCHAR(24) NOT NULL DEFAULT 'text',
    required TINYINT NOT NULL DEFAULT 1,
    hint VARCHAR(255) NOT NULL DEFAULT '',
    placeholder VARCHAR(128) NOT NULL DEFAULT '',
    options_json TEXT,
    sort_order INT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    KEY idx_act_field_aid (activity_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS activity_registration (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    activity_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    order_no VARCHAR(64) NOT NULL DEFAULT '',
    ticket_ids_json TEXT,
    ticket_names VARCHAR(255) NOT NULL DEFAULT '',
    qty INT NOT NULL DEFAULT 1,
    pay_cash_cent INT NOT NULL DEFAULT 0,
    pay_status VARCHAR(16) NOT NULL DEFAULT 'unpaid',
    audit_status VARCHAR(16) NOT NULL DEFAULT 'none',
    form_json TEXT,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    KEY idx_act_reg_aid (activity_id),
    KEY idx_act_reg_user (user_id),
    KEY idx_act_reg_order (order_no)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS activity_verify_staff (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    activity_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    UNIQUE KEY uk_act_vs (activity_id, user_id),
    KEY idx_act_vs_user (user_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS activity_favorite (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    activity_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    UNIQUE KEY uk_act_fav (activity_id, user_id),
    KEY idx_act_fav_user (user_id)
  )`)
  try {
    await run(`ALTER TABLE activity ADD COLUMN district VARCHAR(64) NOT NULL DEFAULT ''`)
  } catch (_) {}
  try {
    await run(`ALTER TABLE activity ADD COLUMN pinned TINYINT NOT NULL DEFAULT 0`)
  } catch (_) {}
  try {
    await run(`ALTER TABLE activity ADD COLUMN organization_id BIGINT NOT NULL DEFAULT 0`)
  } catch (_) {}
  try {
    await run(`ALTER TABLE activity ADD COLUMN created_by_admin_id BIGINT NOT NULL DEFAULT 0`)
  } catch (_) {}
  try {
    await run(`ALTER TABLE activity ADD COLUMN need_qr_verify TINYINT NOT NULL DEFAULT 1`)
  } catch (_) {}
  for (const col of [
    `owner_user_id BIGINT NOT NULL DEFAULT 0`,
    `audit_status VARCHAR(16) NOT NULL DEFAULT 'approved'`,
    `highlight VARCHAR(255) NOT NULL DEFAULT ''`,
    `address_after_reg TINYINT NOT NULL DEFAULT 0`,
    `refund_policy VARCHAR(32) NOT NULL DEFAULT 'none'`,
    `invoice_mode VARCHAR(32) NOT NULL DEFAULT 'host'`,
    `is_public TINYINT NOT NULL DEFAULT 1`,
  ]) {
    try {
      await run(`ALTER TABLE activity ADD COLUMN ${col}`)
    } catch (_) {}
  }
  for (const col of [
    `ticket_no VARCHAR(40) NOT NULL DEFAULT ''`,
    `verify_code VARCHAR(64) NOT NULL DEFAULT ''`,
    `verify_status VARCHAR(16) NOT NULL DEFAULT ''`,
    `verified_at VARCHAR(40) NOT NULL DEFAULT ''`,
    `verified_by VARCHAR(64) NOT NULL DEFAULT ''`,
    `ticket_kind VARCHAR(16) NOT NULL DEFAULT 'normal'`,
    `verified_qty INT NOT NULL DEFAULT 0`,
    `passes_json TEXT`,
  ]) {
    try {
      await run(`ALTER TABLE activity_registration ADD COLUMN ${col}`)
    } catch (_) {}
  }
  for (const col of [
    `ticket_kind VARCHAR(16) NOT NULL DEFAULT 'normal'`,
    `group_min_qty INT NOT NULL DEFAULT 1`,
    `group_max_qty INT NOT NULL DEFAULT 1`,
    `sales_end_at VARCHAR(40) NOT NULL DEFAULT ''`,
  ]) {
    try {
      await run(`ALTER TABLE activity_ticket ADD COLUMN ${col}`)
    } catch (_) {}
  }
  try {
    await run(`ALTER TABLE activity_form_field ADD COLUMN ticket_ids_json TEXT`)
  } catch (_) {}
  try {
    await run(`ALTER TABLE activity_form_field ADD COLUMN show_when_json TEXT`)
  } catch (_) {}
  schemaReady = true
  try {
    await dbMod.runSync(() => {
      const cmsAuth = require('./cmsAuthService')
      const ops = cmsAuth.ensureOpsOrganization()
      if (ops && ops.id) {
        dbMod
          .open()
          .prepare(`UPDATE activity SET organization_id=? WHERE IFNULL(organization_id,0)=0`)
          .run(Number(ops.id))
      }
    })
  } catch (_) {}
}

function isOpsActor(actor) {
  try {
    return require('./cmsAuthService').isOpsAdmin(actor)
  } catch (_) {
    return !!(actor && actor.isSuper)
  }
}

function assertActivityActorAccess(row, actor) {
  if (!actor || isOpsActor(actor)) return
  if (!row) {
    const e = new Error('活动不存在')
    e.status = 404
    throw e
  }
  if (Number(row.organization_id || 0) !== Number(actor.organizationId || 0)) {
    const e = new Error('无权操作其他组织的活动')
    e.status = 403
    throw e
  }
  try {
    require('./cmsAuthService').assertCreatorAccess(row, actor, 'activities')
  } catch (e) {
    if (e && e.status === 403) throw e
  }
}

function orgScopeWhere(actor, { alias = '' } = {}) {
  if (!actor || isOpsActor(actor)) return { sql: '', args: [] }
  const col = alias ? `${alias}.organization_id` : 'organization_id'
  return { sql: `${col}=?`, args: [Number(actor.organizationId) || 0] }
}

function bendCreatorScopeWhere(actor, moduleKey, { alias = '', col = 'created_by_admin_id' } = {}) {
  try {
    return require('./cmsAuthService').creatorScopeWhere(actor, moduleKey, { alias, col })
  } catch (_) {
    return { sql: '', args: [] }
  }
}

const BADGE_NEW_DAYS = 5
const BADGE_HOT_REGS = 30

/** 列表/详情角标：报名>30「最热」优先，否则发布 5 天内「最新」；色调固定橙色 */
function computeAutoBadge(row, registerCount) {
  const regs = Number(registerCount) || 0
  if (regs > BADGE_HOT_REGS) {
    return { badge: '最热', badgeTone: 'hot' }
  }
  const created = Date.parse(row && row.created_at)
  if (Number.isFinite(created) && Date.now() - created <= BADGE_NEW_DAYS * 24 * 3600 * 1000) {
    return { badge: '最新', badgeTone: 'hot' }
  }
  return { badge: '', badgeTone: 'hot' }
}

function computeStatusLabel(row) {
  const deadline = String((row && row.register_deadline) || '')
  if (!deadline) return ''
  const t = Date.parse(deadline)
  if (Number.isFinite(t) && t - Date.now() < 3 * 24 * 3600 * 1000 && t > Date.now()) {
    return '即将截止'
  }
  return ''
}

const LIST_ORDER_SQL = `pinned DESC, sort_order ASC, created_at DESC, id DESC`

const { FORM_FIELD_TYPES } = require('./formFieldPresets')

function normalizeDetailImages(list) {
  const arr = (Array.isArray(list) ? list : [])
    .map((u) => String(u || '').trim())
    .filter(Boolean)
  return arr.slice(0, 10)
}

function syncPriceRangeFromTickets(tickets) {
  const prices = (tickets || [])
    .filter((t) => t && String(t.name || '').trim())
    .map((t) => Number(t.priceYuan ?? t.price_yuan) || 0)
  if (!prices.length) return { min: 0, max: 0 }
  return { min: Math.min(...prices), max: Math.max(...prices) }
}

/** 活动时间展示一律东八区，禁止用服务器本地 getHours（云托管 UTC 会少 8 小时） */
function weekdayCnFromChinaYmdHm(chinaYmdHm) {
  // chinaYmdHm: YYYY-MM-DD HH:mm → 按东八区瞬时算星期
  const s = String(chinaYmdHm || '').trim()
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/)
  if (!m) return ''
  const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+08:00`)
  if (!Number.isFinite(t)) return ''
  const c = new Date(t + 8 * 3600 * 1000)
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][c.getUTCDay()] || ''
}

function fmtActWallClock(startAt, endAt, sep) {
  const { formatChinaDateTime } = require('./chinaDay')
  const fmt = (x) => {
    const china = formatChinaDateTime(x) // YYYY-MM-DD HH:mm（东八区）
    if (!china) return ''
    const [ymd, hm] = china.split(' ')
    if (!ymd || !hm) return china
    const parts = ymd.split('-')
    if (parts.length < 3) return china
    const md = `${parts[1]}/${parts[2]}`
    return `${md} ${weekdayCnFromChinaYmdHm(china)} ${hm}`
  }
  const a = fmt(startAt)
  const b = fmt(endAt)
  if (!a) return ''
  if (!b) return a
  return `${a} ${sep} ${b}`
}

function fmtListDate(startAt, endAt) {
  return fmtActWallClock(startAt, endAt, '-')
}

function fmtDetailTime(startAt, endAt) {
  return fmtActWallClock(startAt, endAt, '~')
}

function ticketUnitPrice(t) {
  if (!t) return 0
  // ticketsOf → mapTicket 产出 priceYuan；原始行是 price_yuan。两处兼容，避免列表误显示「免费」
  const n = Number(t.priceYuan != null ? t.priceYuan : t.price_yuan)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** 列表/详情统一：按各票种「单价」取最低–最高。免费 / ¥199 / ¥199 - ¥559 */
function formatPriceRangeText(minRaw, maxRaw) {
  const min = Math.max(0, Number(minRaw) || 0)
  const max = Math.max(0, Number(maxRaw) || 0)
  const lo = Math.min(min, max || min)
  const hi = Math.max(min, max || min)
  if (lo <= 0 && hi <= 0) return '免费'
  if (hi <= 0) return lo <= 0 ? '免费' : `¥${lo}`
  if (lo <= 0) return `¥0 - ¥${hi}`
  if (lo === hi) return `¥${lo}`
  return `¥${lo} - ¥${hi}`
}

/** 区间一律按票种单价（普通票/团购票均存单价；总价=单价×数量） */
function priceBoundsFromTickets(row, tickets) {
  const prices = (tickets || [])
    .filter((t) => String(t.status || 'on') !== 'off')
    .map((t) => ticketUnitPrice(t))
    .filter((n) => n > 0)
  if (prices.length) {
    return { min: Math.min(...prices), max: Math.max(...prices) }
  }
  // 票种价读失败时回落活动表缓存区间（线上曾有 min/max 正确但文案仍「免费」）
  return {
    min: Number(row && row.price_min_yuan) || 0,
    max: Number(row && row.price_max_yuan) || 0,
  }
}

function computePriceDisplay(row, tickets) {
  const custom = String(row.price_display || '').trim()
  if (custom) return custom
  const { min, max } = priceBoundsFromTickets(row, tickets)
  return formatPriceRangeText(min, max)
}

/** 列表与详情同口径：有自定义展示价则用自定义，否则票种单价最低–最高 */
function listPriceLabel(row, tickets) {
  return computePriceDisplay(row, tickets)
}

/** 运营台填写的展示区间 → 写入 price_display；两端留空表示跟票种自动 */
function resolveCustomPriceDisplay(body = {}) {
  if (body.priceDisplay != null || body.price_display != null) {
    const raw = String(body.priceDisplay != null ? body.priceDisplay : body.price_display || '').trim()
    // 显式传空串 = 清除自定义，回到自动
    if (body.priceDisplay === '' || body.price_display === '') return ''
    if (raw) return raw.slice(0, 64)
  }
  const minRaw = body.displayPriceMin ?? body.display_price_min
  const maxRaw = body.displayPriceMax ?? body.display_price_max
  const minEmpty = minRaw == null || minRaw === ''
  const maxEmpty = maxRaw == null || maxRaw === ''
  if (minEmpty && maxEmpty) return ''
  // 只填一端时两端同价；两端都填则取区间
  const min = Math.max(0, Number(minEmpty ? maxRaw : minRaw) || 0)
  const max = Math.max(0, Number(maxEmpty ? minRaw : maxRaw) || 0)
  return formatPriceRangeText(min, max)
}

function parsePriceDisplayRange(raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  const m = s.match(/¥?\s*([\d.]+)\s*[-~～—–到至]\s*¥?\s*([\d.]+)/)
  if (m) {
    return { min: Math.max(0, Number(m[1]) || 0), max: Math.max(0, Number(m[2]) || 0) }
  }
  const m2 = s.match(/¥?\s*([\d.]+)/)
  if (m2) {
    const n = Math.max(0, Number(m2[1]) || 0)
    return { min: n, max: n }
  }
  return null
}

function normalizeTicketKind(raw) {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
  return s === 'group' || s === '团购' || s === '1' || s === 'true' ? 'group' : 'normal'
}

function isGroupTicketRow(row) {
  return normalizeTicketKind(row && (row.ticket_kind || row.ticketKind)) === 'group'
}

/** 票种销售截止：空=不限制；到期后 C 端不展示且下单拒绝 */
function normalizeSalesEndAt(raw) {
  return String(raw == null ? '' : raw).trim()
}

function isTicketSalesEnded(row) {
  const s = normalizeSalesEndAt(row && (row.sales_end_at != null ? row.sales_end_at : row.salesEndAt))
  if (!s) return false
  const dl = Date.parse(s)
  return Number.isFinite(dl) && Date.now() > dl
}

function isTicketOnSale(row) {
  return !isTicketSalesEnded(row)
}

function mapTicket(row) {
  if (!row) return null
  const kind = normalizeTicketKind(row.ticket_kind)
  const minQ = Math.max(1, Number(row.group_min_qty) || 1)
  const maxQ = Math.max(minQ, Number(row.group_max_qty) || minQ)
  return {
    id: row.id,
    activityId: row.activity_id,
    name: row.name || '',
    priceYuan: Number(row.price_yuan) || 0,
    needAudit: !!Number(row.need_audit),
    auditHint: Number(row.need_audit)
      ? row.audit_hint || '订购此票种需要主办方审核'
      : String(row.audit_hint || ''),
    stock: Number(row.stock) || 0,
    status: row.status || 'on',
    sortOrder: Number(row.sort_order) || 0,
    ticketKind: kind,
    isGroup: kind === 'group',
    groupMinQty: kind === 'group' ? minQ : 1,
    groupMaxQty: kind === 'group' ? maxQ : 1,
    salesEndAt: normalizeSalesEndAt(row.sales_end_at),
  }
}

function normalizeForTicketIds(raw) {
  if (!Array.isArray(raw)) return []
  // 0 = 显式「无票种需要填写」哨兵；正数为真实票种 id
  return [
    ...new Set(
      raw
        .map((x) => {
          if (x === '__none__' || x === 'none') return 0
          return Number(x)
        })
        .filter((n) => Number.isFinite(n) && n >= 0)
    ),
  ]
}

/** 空数组 = 全部票种都要填（兼容旧数据）；[0] = 不适用于任何票种 */
function fieldAppliesToTickets(field, selectedTicketIds) {
  const scope = normalizeForTicketIds(field && field.forTicketIds)
  if (!scope.length) return true
  if (scope.length === 1 && scope[0] === 0) return false
  const selected = normalizeForTicketIds(selectedTicketIds).filter((n) => n > 0)
  if (!selected.length) return true
  return scope.filter((n) => n > 0).some((id) => selected.includes(id))
}

function mapField(row) {
  if (!row) return null
  const { normalizeShowWhen } = require('./formFieldPresets')
  return {
    id: row.id,
    activityId: row.activity_id,
    key: row.field_key || '',
    label: row.label || '',
    type: FORM_FIELD_TYPES.has(String(row.field_type || '')) ? row.field_type : 'text',
    required: !!Number(row.required),
    hint: row.hint || '',
    placeholder: row.placeholder || '',
    options: parseJson(row.options_json, []) || [],
    forTicketIds: normalizeForTicketIds(parseJson(row.ticket_ids_json, []) || []),
    showWhen: normalizeShowWhen(parseJson(row.show_when_json, null) || row.show_when_json),
    sortOrder: Number(row.sort_order) || 0,
  }
}

/** 报名成功人数：已支付/免费且审核通过（或无需审核）；取消/未付/退款/待审/驳回不计 */
function regCount(activityId) {
  try {
    return Number(
      db()
        .prepare(
          `SELECT COUNT(*) AS n FROM activity_registration
           WHERE activity_id=?
             AND pay_status IN ('paid','free')
             AND IFNULL(audit_status,'none') NOT IN ('pending','rejected')`
        )
        .get(activityId).n || 0
    )
  } catch (_) {
    return 0
  }
}

/** 全部报名记录数（含未支付/已取消等），运营台删除保护用 */
function regTotalAll(activityId) {
  try {
    return Number(
      db()
        .prepare(`SELECT COUNT(*) AS n FROM activity_registration WHERE activity_id=?`)
        .get(activityId).n || 0
    )
  } catch (_) {
    return 0
  }
}

/** 主办方活动场次：同名主办方上架活动数（含本场） */
function countOrganizerActs(organizerName) {
  const name = String(organizerName || '').trim()
  if (!name) return 0
  try {
    return Number(
      db()
        .prepare(`SELECT COUNT(*) AS n FROM activity WHERE organizer_name=? AND status='on'`)
        .get(name).n || 0
    )
  } catch (_) {
    return 0
  }
}

function ticketsOf(activityId) {
  return db()
    .prepare(`SELECT * FROM activity_ticket WHERE activity_id=? ORDER BY sort_order ASC, id ASC`)
    .all(activityId)
    .map(mapTicket)
}

function fieldsOf(activityId) {
  return db()
    .prepare(`SELECT * FROM activity_form_field WHERE activity_id=? ORDER BY sort_order ASC, id ASC`)
    .all(activityId)
    .map(mapField)
}

function isFavorited(userId, activityId) {
  const uid = Number(userId)
  const aid = Number(activityId)
  if (!uid || !aid) return false
  try {
    return !!db()
      .prepare(`SELECT 1 AS n FROM activity_favorite WHERE user_id=? AND activity_id=? LIMIT 1`)
      .get(uid, aid)
  } catch (_) {
    return false
  }
}

function activityAuditOf(row) {
  const s = String((row && row.audit_status) || '').trim()
  if (s === 'pending' || s === 'approved' || s === 'rejected') return s
  return 'approved'
}

function isActivityPublic(row) {
  if (!row || row.status !== 'on') return false
  if (activityAuditOf(row) !== 'approved') return false
  if (row.is_public != null && Number(row.is_public) === 0) return false
  const oid = Number(row.organization_id) || 0
  if (oid) {
    try {
      const org = require('./cmsAuthService').getOrganizationById(oid)
      if (org && !require('./cmsAuthService').isOrganizationPublic(org)) return false
    } catch (_) {}
  }
  return true
}

/** 公域列表 SQL：上架 + 审核通过 + 公开（旧行无列视为通过/公开） */
const PUBLIC_ACTIVITY_WHERE = `status='on'
  AND (IFNULL(audit_status,'')='' OR audit_status='approved')
  AND (IFNULL(is_public,1)=1)`

function mapActivityListItem(row, { forAdmin = false } = {}) {
  const media = forAdmin ? adminMedia : clientMedia
  const tickets = ticketsOf(row.id)
  const registerCount = regCount(row.id)
  const auto = computeAutoBadge(row, registerCount)
  const audit = activityAuditOf(row)
  return {
    id: row.id,
    title: row.title || '',
    coverUrl: media(row.cover_url),
    badge: auto.badge,
    badgeTone: auto.badgeTone,
    verified: false,
    statusLabel: computeStatusLabel(row),
    dateText: fmtListDate(row.start_at, row.end_at),
    regionText: [row.province, row.city, row.district].filter(Boolean).join(' '),
    address: row.address || '',
    priceText: listPriceLabel(row, tickets),
    status: row.status || 'on',
    auditStatus: audit,
    highlight: row.highlight || '',
    pinned: !!Number(row.pinned),
    sortOrder: Number(row.sort_order) || 0,
    registerCount,
    viewCount: Number(row.view_count) || 0,
    registerDeadline: row.register_deadline || '',
    organizationId: Number(row.organization_id) || 0,
    ownerUserId: Number(row.owner_user_id) || 0,
    createdAt: row.created_at || '',
  }
}

function mapActivityDetail(row, { userId = 0, forAdmin = false } = {}) {
  const media = forAdmin ? adminMedia : clientMedia
  // 运营台保留已截止票种以便改期；C 端隐藏已过销售截止时间的票种
  const tickets = ticketsOf(row.id).filter((t) => {
    if (t.status !== 'on') return false
    if (forAdmin) return true
    return isTicketOnSale(t)
  })
  const fields = fieldsOf(row.id)
  const n = regCount(row.id)
  const auto = computeAutoBadge(row, n)
  return {
    id: row.id,
    title: row.title || '',
    coverUrl: media(row.cover_url),
    badge: auto.badge,
    badgeTone: auto.badgeTone,
    verified: false,
    statusLabel: computeStatusLabel(row),
    topicTag: '',
    startAt: row.start_at || '',
    endAt: row.end_at || '',
    timeText: fmtDetailTime(row.start_at, row.end_at),
    dateText: fmtListDate(row.start_at, row.end_at),
    province: row.province || '',
    city: row.city || '',
    district: row.district || '',
    address: row.address || '',
    regionText: [row.province, row.city, row.district, row.address].filter(Boolean).join(' '),
    priceMinYuan: Number(row.price_min_yuan) || 0,
    priceMaxYuan: Number(row.price_max_yuan) || 0,
    priceDisplay: computePriceDisplay(row, tickets),
    priceDisplayRaw: String(row.price_display || '').trim(),
    priceText: listPriceLabel(row, tickets),
    priceAuto: (() => {
      const b = priceBoundsFromTickets(row, tickets)
      return { min: b.min, max: b.max, text: formatPriceRangeText(b.min, b.max) }
    })(),
    services: parseJson(row.services_json, []),
    organizer: (() => {
      const oid = Number(row.organization_id) || 0
      let org = null
      if (oid) {
        try {
          org = require('./cmsAuthService').getOrganizationById(oid)
        } catch (_) {}
      }
      const name = (org && org.name) || row.organizer_name || ''
      const logo = (org && (org.logoUrl || org.logo)) || row.organizer_logo || ''
      const fans = (org && org.fans != null ? Number(org.fans) : Number(row.organizer_fans)) || 0
      return {
        id: oid || 0,
        name,
        logo: media(logo),
        verified: !!Number(row.organizer_verified) || !!(org && !org.isOps),
        acts: oid
          ? Number(
              (() => {
                try {
                  return db()
                    .prepare(
                      `SELECT COUNT(*) AS n FROM activity WHERE organization_id=? AND ${PUBLIC_ACTIVITY_WHERE}`
                    )
                    .get(oid).n
                } catch (_) {
                  return countOrganizerActs(name)
                }
              })()
            ) || 0
          : countOrganizerActs(name),
        fans,
        intro: (org && org.intro) || '',
        contactName: (org && org.contactName) || row.contact_name || '',
        contactPhone: (org && org.contactPhone) || '',
        contactWechat: (org && org.contactWechat) || '',
        auditStatus: (org && org.auditStatus) || 'approved',
      }
    })(),
    organizationId: Number(row.organization_id) || 0,
    ownerUserId: Number(row.owner_user_id) || 0,
    detailHtml: row.detail_html || '',
    noticeHtml: row.notice_html || '',
    detailImages: normalizeDetailImages(parseJson(row.detail_images_json, [])).map(media),
    contactQrUrl: media(row.contact_qr_url),
    contactName: row.contact_name || '',
    contactHint: row.contact_hint || '',
    ticketSelectMode: row.ticket_select_mode === 'multi' ? 'multi' : 'single',
    qtyLimit: Math.max(1, Number(row.qty_limit) || 1),
    needAudit: !!Number(row.need_audit),
    needQrVerify: row.need_qr_verify == null ? true : !!Number(row.need_qr_verify),
    registerDeadline: row.register_deadline || '',
    viewCount: Number(row.view_count) || 0,
    favCount: Number(row.fav_count) || 0,
    favorited: isFavorited(userId, row.id),
    registerCount: n,
    status: row.status || 'on',
    auditStatus: activityAuditOf(row),
    highlight: row.highlight || '',
    addressAfterReg: !!Number(row.address_after_reg),
    refundPolicy: row.refund_policy || 'none',
    invoiceMode: row.invoice_mode || 'host',
    isPublic: row.is_public == null ? true : !!Number(row.is_public),
    pinned: !!Number(row.pinned),
    sortOrder: Number(row.sort_order) || 0,
    tickets,
    formFields: fields,
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  }
}

function db() {
  ensureSchema()
  return dbMod.open()
}

function listPublic({ page = 1, pageSize = 20, organizationId = 0 } = {}) {
  ensureSchema()
  const ps = Math.min(50, Math.max(5, Number(pageSize) || 20))
  const pg = Math.max(1, Number(page) || 1)
  const oid = Number(organizationId) || 0
  const where = oid ? `${PUBLIC_ACTIVITY_WHERE} AND organization_id=?` : PUBLIC_ACTIVITY_WHERE
  const args = oid ? [oid] : []
  const total = db().prepare(`SELECT COUNT(*) AS n FROM activity WHERE ${where}`).get(...args).n
  const rows = db()
    .prepare(
      `SELECT * FROM activity WHERE ${where}
       ORDER BY ${LIST_ORDER_SQL} LIMIT ? OFFSET ?`
    )
    .all(...args, ps, (pg - 1) * ps)
  // 再滤组织未审过的（SQL 不便 join 时兼容）
  const list = rows.map(mapActivityListItem).filter((_, i) => isActivityPublic(rows[i]))
  return { total: list.length < rows.length ? list.length + (pg - 1) * ps : total, page: pg, pageSize: ps, list }
}

function userHasApprovedReg(userId, activityId) {
  const uid = Number(userId) || 0
  const aid = Number(activityId) || 0
  if (!uid || !aid) return false
  try {
    const hit = db()
      .prepare(
        `SELECT id FROM activity_registration WHERE user_id=? AND activity_id=?
         AND IFNULL(audit_status,'') NOT IN ('pending','rejected')
         AND IFNULL(pay_status,'') NOT IN ('unpaid','cancelled')
         LIMIT 1`
      )
      .get(uid, aid)
    return !!hit
  } catch (_) {
    return false
  }
}

function getPublic(id, { userId = 0 } = {}) {
  ensureSchema()
  const row = db().prepare(`SELECT * FROM activity WHERE id=?`).get(Number(id))
  if (!isActivityPublic(row)) return null
  try {
    db().prepare(`UPDATE activity SET view_count=view_count+1 WHERE id=?`).run(row.id)
    row.view_count = Number(row.view_count || 0) + 1
  } catch (_) {}
  const detail = mapActivityDetail(row, { userId })
  if (detail.addressAfterReg && !userHasApprovedReg(userId, row.id)) {
    detail.address = ''
    detail.regionText = [row.province, row.city, row.district].filter(Boolean).join(' ')
    detail.addressHidden = true
  }
  return detail
}

/** 推荐：仍在报名截止前（无截止视为可报），按截止时间倒序 */
function listRecommend(excludeId, limit = 6) {
  ensureSchema()
  const lim = Math.min(12, Math.max(1, Number(limit) || 6))
  const now = nowIso()
  const rows = db()
    .prepare(
      `SELECT * FROM activity
       WHERE ${PUBLIC_ACTIVITY_WHERE} AND id<>?
         AND (register_deadline IS NULL OR register_deadline='' OR register_deadline >= ?)
       ORDER BY
         CASE WHEN register_deadline IS NULL OR register_deadline='' THEN 1 ELSE 0 END ASC,
         register_deadline DESC,
         id DESC
       LIMIT ?`
    )
    .all(Number(excludeId) || 0, now, lim)
  return rows.filter(isActivityPublic).map((r) => mapActivityListItem(r))
}

function listAdmin({ q = '', page = 1, pageSize = 30, actor = null, organizationIds = '' } = {}) {
  ensureSchema()
  const where = []
  const args = []
  const cmsAuth = require('./cmsAuthService')
  const scope = cmsAuth.organizationFilterWhere(actor, organizationIds)
  if (scope.sql) {
    where.push(scope.sql)
    args.push(...scope.args)
  }
  const creator = bendCreatorScopeWhere(actor, 'activities')
  if (creator.sql) {
    where.push(creator.sql)
    args.push(...creator.args)
  }
  const qq = String(q || '').trim()
  if (qq) {
    where.push(`(title LIKE ? OR city LIKE ? OR organizer_name LIKE ? OR CAST(id AS CHAR) LIKE ?)`)
    const like = `%${qq}%`
    args.push(like, like, like, like)
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const ps = Math.min(100, Math.max(5, Number(pageSize) || 30))
  const pg = Math.max(1, Number(page) || 1)
  const total = db().prepare(`SELECT COUNT(*) AS n FROM activity ${w}`).get(...args).n
  const rows = db()
    .prepare(
      `SELECT * FROM activity ${w} ORDER BY ${LIST_ORDER_SQL} LIMIT ? OFFSET ?`
    )
    .all(...args, ps, (pg - 1) * ps)
  return {
    total,
    page: pg,
    pageSize: ps,
    list: rows.map((r) => {
      const regTotal = regTotalAll(r.id)
      const createdByAdminId = Number(r.created_by_admin_id) || 0
      return {
        ...mapActivityListItem(r, { forAdmin: true }),
        status: r.status,
        organizerName: r.organizer_name || '',
        organizationId: Number(r.organization_id) || 0,
        organizationName: cmsAuth.getOrganizationNameById(r.organization_id) || '',
        createdByAdminId,
        createdByAdminName: cmsAuth.getAdminLabelById(createdByAdminId) || '',
        updatedAt: r.updated_at || '',
        regTotal,
        hasRegistrations: regTotal > 0,
      }
    }),
  }
}

function getAdmin(id, actor = null) {
  ensureSchema()
  const row = db().prepare(`SELECT * FROM activity WHERE id=?`).get(Number(id))
  if (!row) return null
  assertActivityActorAccess(row, actor)
  const detail = mapActivityDetail(row, { forAdmin: true })
  // 编辑回写用存储路径，避免把代理 URL 再存一次
  detail.coverUrl = mediaUrl.clientMediaPath(row.cover_url) || row.cover_url || ''
  detail.organizer.logo = mediaUrl.clientMediaPath(row.organizer_logo) || row.organizer_logo || ''
  detail.contactQrUrl = mediaUrl.clientMediaPath(row.contact_qr_url) || row.contact_qr_url || ''
  detail.detailImages = normalizeDetailImages(parseJson(row.detail_images_json, [])).map(
    (u) => mediaUrl.clientMediaPath(u) || u
  )
  detail.organizationId = Number(row.organization_id) || 0
  detail.createdByAdminId = Number(row.created_by_admin_id) || 0
  detail.ownerUserId = Number(row.owner_user_id) || 0
  detail.auditStatus = activityAuditOf(row)
  const regs = listRegistrationsAdmin(row.id, { page: 1, pageSize: 50, actor })
  return { activity: detail, registrations: regs }
}

function toggleFavorite(userId, activityId) {
  ensureSchema()
  const uid = Number(userId)
  const aid = Number(activityId)
  if (!uid || !aid) throw new Error('参数无效')
  const act = db().prepare(`SELECT * FROM activity WHERE id=?`).get(aid)
  if (!isActivityPublic(act)) throw new Error('活动不存在或已下架')
  const hit = db()
    .prepare(`SELECT id FROM activity_favorite WHERE user_id=? AND activity_id=?`)
    .get(uid, aid)
  const now = nowIso()
  if (hit) {
    db().prepare(`DELETE FROM activity_favorite WHERE id=?`).run(hit.id)
    db()
      .prepare(`UPDATE activity SET fav_count=CASE WHEN fav_count>0 THEN fav_count-1 ELSE 0 END, updated_at=? WHERE id=?`)
      .run(now, aid)
  } else {
    db()
      .prepare(`INSERT INTO activity_favorite (activity_id, user_id, created_at) VALUES (?,?,?)`)
      .run(aid, uid, now)
    db().prepare(`UPDATE activity SET fav_count=fav_count+1, updated_at=? WHERE id=?`).run(now, aid)
  }
  const favCount = Number(db().prepare(`SELECT fav_count FROM activity WHERE id=?`).get(aid).fav_count) || 0
  return { favorited: !hit, favCount }
}

function upsertActivity(body = {}, actor = null) {
  ensureSchema()
  const id = Number(body.id) || 0
  const now = nowIso()
  if (id) {
    const existing = db().prepare(`SELECT * FROM activity WHERE id=?`).get(id)
    if (!existing) throw new Error('活动不存在')
    assertActivityActorAccess(existing, actor)
  }
  const fields = {
    title: String(body.title || '').trim(),
    cover_url: String(body.coverUrl || body.cover_url || '').trim(),
    // 角标/认证/主题标签改由服务端自动计算，后台不再手填
    badge: '',
    badge_tone: 'hot',
    verified: 0,
    status_label: '',
    topic_tag: '',
    start_at: String(body.startAt || body.start_at || '').trim(),
    end_at: String(body.endAt || body.end_at || '').trim(),
    province: String(body.province || '').trim(),
    city: String(body.city || '').trim(),
    district: String(body.district || '').trim(),
    address: String(body.address || '').trim(),
    price_min_yuan: Number(body.priceMinYuan ?? body.price_min_yuan) || 0,
    price_max_yuan: Number(body.priceMaxYuan ?? body.price_max_yuan) || 0,
    // 展示价可自定义；空则小程序按票种单价自动取最低–最高
    price_display: resolveCustomPriceDisplay(body),
    services_json: JSON.stringify(Array.isArray(body.services) ? body.services : parseJson(body.services_json, [])),
    organizer_name: '',
    organizer_logo: '',
    organizer_verified: 1,
    organizer_fans: 0,
    detail_html: String(body.detailHtml || body.detail_html || ''),
    notice_html: String(body.noticeHtml || body.notice_html || ''),
    detail_images_json: JSON.stringify(
      normalizeDetailImages(
        Array.isArray(body.detailImages) ? body.detailImages : parseJson(body.detail_images_json, [])
      )
    ),
    contact_qr_url: String(body.contactQrUrl || body.contact_qr_url || '').trim(),
    contact_name: String(body.contactName || body.contact_name || '').trim(),
    contact_hint: String(body.contactHint || body.contact_hint || '').trim(),
    ticket_select_mode: String(body.ticketSelectMode || body.ticket_select_mode || 'single') === 'multi' ? 'multi' : 'single',
    qty_limit: Math.max(1, Number(body.qtyLimit ?? body.qty_limit) || 1),
    need_audit: body.needAudit || body.need_audit ? 1 : 0,
    need_qr_verify:
      body.needQrVerify === false ||
      body.needQrVerify === 0 ||
      body.needQrVerify === '0' ||
      body.need_qr_verify === false ||
      body.need_qr_verify === 0 ||
      body.need_qr_verify === '0'
        ? 0
        : 1,
    register_deadline: String(body.registerDeadline || body.register_deadline || '').trim(),
    status: String(body.status || 'on') === 'off' ? 'off' : 'on',
    pinned: body.pinned === true || body.pinned === 1 || body.pinned === '1' ? 1 : 0,
    sort_order: Number(body.sortOrder ?? body.sort_order) || 0,
    highlight: String(body.highlight || '').trim().slice(0, 255),
    address_after_reg:
      body.addressAfterReg === true ||
      body.addressAfterReg === 1 ||
      body.address_after_reg === true ||
      body.address_after_reg === 1 ||
      body.address_after_reg === '1'
        ? 1
        : 0,
    refund_policy: normalizeRefundPolicy(body.refundPolicy || body.refund_policy),
    invoice_mode: normalizeInvoiceMode(body.invoiceMode || body.invoice_mode),
    is_public:
      body.isPublic === false ||
      body.isPublic === 0 ||
      body.is_public === false ||
      body.is_public === 0 ||
      body.is_public === '0'
        ? 0
        : 1,
    // 运营/B 端创建默认审核通过，不打断现有发品
    audit_status: 'approved',
  }
  if (!fields.title) throw new Error('请填写活动标题')
  if (!fields.cover_url) throw new Error('请上传封面图')
  if (Array.isArray(body.tickets)) {
    const named = body.tickets.filter((t) => t && String(t.name || '').trim())
    if (!named.length) throw new Error('请至少配置一个票种')
    const range = syncPriceRangeFromTickets(named)
    fields.price_min_yuan = range.min
    fields.price_max_yuan = range.max
  } else if (body.priceYuan != null || body.price_yuan != null) {
    const p = Math.max(0, Number(body.priceYuan ?? body.price_yuan) || 0)
    fields.price_min_yuan = p
    fields.price_max_yuan = p
  }
  if (Array.isArray(body.detailImages) && body.detailImages.length > 10) {
    throw new Error('详情长图最多上传 10 张')
  }

  // 主办方资料一律取自 B 端组织；创建/编辑时选定 organizationId
  let organizationId = 0
  if (actor && !isOpsActor(actor)) {
    organizationId = Number(actor.organizationId) || 0
  } else {
    organizationId =
      Number(body.organizationId || body.organization_id) ||
      Number(actor && actor.organizationId) ||
      0
  }
  if (!organizationId) throw new Error('请选择主办方（B端组织）')
  let orgRow = null
  try {
    orgRow = require('./cmsAuthService').getOrganizationById(organizationId)
  } catch (_) {}
  if (!orgRow || orgRow.status !== 'active') throw new Error('主办方组织不存在或已停用')
  fields.organization_id = organizationId
  fields.organizer_name = orgRow.name || ''
  fields.organizer_logo = orgRow.logo || ''
  fields.organizer_fans = Number(orgRow.fans) || 0
  fields.organizer_verified = 1

  let activityId = id
  if (id) {
    // 编辑时保留原 owner_user_id / audit（除非显式传 audit）
    delete fields.audit_status
    if (body.auditStatus || body.audit_status) {
      const a = String(body.auditStatus || body.audit_status).trim()
      if (['pending', 'approved', 'rejected'].includes(a)) fields.audit_status = a
    }
    const cols = Object.keys(fields)
    db()
      .prepare(
        `UPDATE activity SET ${cols.map((c) => `${c}=?`).join(',')}, updated_at=? WHERE id=?`
      )
      .run(...cols.map((c) => fields[c]), now, id)
  } else {
    fields.created_by_admin_id = Number(actor && actor.id) || 0
    fields.owner_user_id = 0
    const cols = Object.keys(fields)
    const info = db()
      .prepare(
        `INSERT INTO activity (${cols.join(',')}, created_at, updated_at)
         VALUES (${cols.map(() => '?').join(',')},?,?)`
      )
      .run(...cols.map((c) => fields[c]), now, now)
    activityId = Number(info.lastInsertRowid)
  }

  let ticketIdByDraftIndex = {}
  if (Array.isArray(body.tickets)) {
    const tr = replaceTickets(activityId, body.tickets)
    ticketIdByDraftIndex = (tr && tr.idByDraftIndex) || {}
  }
  if (Array.isArray(body.formFields)) {
    const resolved = body.formFields.map((f) => ({
      ...f,
      forTicketIds: resolveFormFieldTicketIds(f, ticketIdByDraftIndex),
    }))
    replaceFormFields(activityId, resolved)
  }

  const row = db().prepare(`SELECT * FROM activity WHERE id=?`).get(activityId)
  return mapActivityDetail(row)
}

/** 把 draft:下标 / 数字 id 解析成真实票种 id；空 = 全部票种；__none__ = 无票种 */
function resolveFormFieldTicketIds(field, idByDraftIndex = {}) {
  const raw = (field && (field.forTicketIds || field.forTickets)) || []
  if (!Array.isArray(raw) || !raw.length) return []
  if (raw.length === 1 && (raw[0] === '__none__' || raw[0] === 'none' || Number(raw[0]) === 0)) {
    return [0]
  }
  const out = []
  raw.forEach((ref) => {
    const s = String(ref == null ? '' : ref).trim()
    if (!s || s === '__none__' || s === 'none') return
    if (/^draft:/i.test(s)) {
      const idx = Number(s.slice(6))
      const id = Number(idByDraftIndex[idx])
      if (id > 0) out.push(id)
      return
    }
    const id = Number(s)
    if (Number.isFinite(id) && id > 0) out.push(id)
  })
  return normalizeForTicketIds(out)
}

function replaceTickets(activityId, tickets) {
  const now = nowIso()
  const keep = []
  const idByDraftIndex = {}
  for (let i = 0; i < tickets.length; i++) {
    const t = tickets[i] || {}
    const tid = Number(t.id) || 0
    const name = String(t.name || '').trim()
    if (!name) continue
    const price = Number(t.priceYuan ?? t.price_yuan) || 0
    const needAudit = t.needAudit || t.need_audit ? 1 : 0
    const auditHint = needAudit
      ? String(t.auditHint || t.audit_hint || '订购此票种需要主办方审核').trim() ||
        '订购此票种需要主办方审核'
      : ''
    const stock = Number(t.stock ?? 9999)
    const status = String(t.status || 'on') === 'off' ? 'off' : 'on'
    const sort = Number(t.sortOrder ?? t.sort_order ?? i) || i
    const kind = normalizeTicketKind(t.ticketKind || t.ticket_kind || (t.isGroup ? 'group' : 'normal'))
    const salesEndAt = normalizeSalesEndAt(t.salesEndAt != null ? t.salesEndAt : t.sales_end_at)
    let groupMin = Math.max(1, Number(t.groupMinQty ?? t.group_min_qty) || 1)
    let groupMax = Math.max(groupMin, Number(t.groupMaxQty ?? t.group_max_qty) || groupMin)
    if (kind !== 'group') {
      groupMin = 1
      groupMax = 1
    }
    let savedId = 0
    if (tid) {
      const exist = db().prepare(`SELECT id FROM activity_ticket WHERE id=? AND activity_id=?`).get(tid, activityId)
      if (exist) {
        try {
          db()
            .prepare(
              `UPDATE activity_ticket SET name=?, price_yuan=?, need_audit=?, audit_hint=?, stock=?, status=?, sort_order=?, ticket_kind=?, group_min_qty=?, group_max_qty=?, sales_end_at=?, updated_at=? WHERE id=?`
            )
            .run(name, price, needAudit, auditHint, stock, status, sort, kind, groupMin, groupMax, salesEndAt, now, tid)
        } catch (_) {
          try {
            db()
              .prepare(
                `UPDATE activity_ticket SET name=?, price_yuan=?, need_audit=?, audit_hint=?, stock=?, status=?, sort_order=?, ticket_kind=?, group_min_qty=?, group_max_qty=?, updated_at=? WHERE id=?`
              )
              .run(name, price, needAudit, auditHint, stock, status, sort, kind, groupMin, groupMax, now, tid)
          } catch (__) {
            db()
              .prepare(
                `UPDATE activity_ticket SET name=?, price_yuan=?, need_audit=?, audit_hint=?, stock=?, status=?, sort_order=?, updated_at=? WHERE id=?`
              )
              .run(name, price, needAudit, auditHint, stock, status, sort, now, tid)
          }
        }
        savedId = tid
        keep.push(tid)
        idByDraftIndex[i] = tid
        continue
      }
    }
    try {
      const info = db()
        .prepare(
          `INSERT INTO activity_ticket
           (activity_id, name, price_yuan, need_audit, audit_hint, stock, status, sort_order, ticket_kind, group_min_qty, group_max_qty, sales_end_at, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          activityId,
          name,
          price,
          needAudit,
          auditHint,
          stock,
          status,
          sort,
          kind,
          groupMin,
          groupMax,
          salesEndAt,
          now,
          now
        )
      savedId = Number(info.lastInsertRowid)
    } catch (_) {
      try {
        const info = db()
          .prepare(
            `INSERT INTO activity_ticket
             (activity_id, name, price_yuan, need_audit, audit_hint, stock, status, sort_order, ticket_kind, group_min_qty, group_max_qty, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
          )
          .run(activityId, name, price, needAudit, auditHint, stock, status, sort, kind, groupMin, groupMax, now, now)
        savedId = Number(info.lastInsertRowid)
      } catch (__) {
        const info = db()
          .prepare(
            `INSERT INTO activity_ticket
             (activity_id, name, price_yuan, need_audit, audit_hint, stock, status, sort_order, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?)`
          )
          .run(activityId, name, price, needAudit, auditHint, stock, status, sort, now, now)
        savedId = Number(info.lastInsertRowid)
      }
    }
    keep.push(savedId)
    idByDraftIndex[i] = savedId
  }
  const all = db().prepare(`SELECT id FROM activity_ticket WHERE activity_id=?`).all(activityId)
  for (const r of all) {
    if (!keep.includes(Number(r.id))) {
      db().prepare(`DELETE FROM activity_ticket WHERE id=?`).run(r.id)
    }
  }
  return { ids: keep, idByDraftIndex }
}

function replaceFormFields(activityId, formFields) {
  const now = nowIso()
  const keep = []
  for (let i = 0; i < formFields.length; i++) {
    const f = formFields[i] || {}
    const fid = Number(f.id) || 0
    const key = String(f.key || f.field_key || '').trim() || `f${i + 1}`
    const label = String(f.label || '').trim()
    if (!label) continue
    let fieldType = String(f.type || f.field_type || 'text').trim() || 'text'
    if (!FORM_FIELD_TYPES.has(fieldType)) fieldType = 'text'
    const required = f.required === false || f.required === 0 ? 0 : 1
    const hint = String(f.hint || '').trim()
    const placeholder = String(f.placeholder || '').trim()
    let opts = Array.isArray(f.options) ? f.options : []
    if (typeof f.options === 'string') {
      opts = String(f.options)
        .split(/[\n,，]/)
        .map((s) => s.trim())
        .filter(Boolean)
    }
    opts = opts.map((x) => String(x || '').trim()).filter(Boolean)
    if ((fieldType === 'radio' || fieldType === 'checkbox') && !opts.length) {
      throw new Error(`报名字段「${label}」为单选/多选时请配置选项`)
    }
    const options = JSON.stringify(opts)
    const ticketIdsJson = JSON.stringify(normalizeForTicketIds(f.forTicketIds || f.forTickets || []))
    const { normalizeShowWhen } = require('./formFieldPresets')
    const showWhen = normalizeShowWhen(f.showWhen || f.show_when)
    const showWhenJson = showWhen ? JSON.stringify(showWhen) : ''
    // sortOrder=0 必须保留（越小越靠前）；勿用 || i 把 0 吃掉
    const sortRaw = f.sortOrder != null ? f.sortOrder : f.sort_order != null ? f.sort_order : i
    const sortNum = Number(sortRaw)
    const sort = Number.isFinite(sortNum) ? sortNum : i
    if (fid) {
      const exist = db().prepare(`SELECT id FROM activity_form_field WHERE id=? AND activity_id=?`).get(fid, activityId)
      if (exist) {
        try {
          db()
            .prepare(
              `UPDATE activity_form_field SET field_key=?, label=?, field_type=?, required=?, hint=?, placeholder=?, options_json=?, ticket_ids_json=?, show_when_json=?, sort_order=?, updated_at=? WHERE id=?`
            )
            .run(key, label, fieldType, required, hint, placeholder, options, ticketIdsJson, showWhenJson, sort, now, fid)
        } catch (_) {
          try {
            db()
              .prepare(
                `UPDATE activity_form_field SET field_key=?, label=?, field_type=?, required=?, hint=?, placeholder=?, options_json=?, ticket_ids_json=?, sort_order=?, updated_at=? WHERE id=?`
              )
              .run(key, label, fieldType, required, hint, placeholder, options, ticketIdsJson, sort, now, fid)
          } catch (__) {
            db()
              .prepare(
                `UPDATE activity_form_field SET field_key=?, label=?, field_type=?, required=?, hint=?, placeholder=?, options_json=?, sort_order=?, updated_at=? WHERE id=?`
              )
              .run(key, label, fieldType, required, hint, placeholder, options, sort, now, fid)
          }
        }
        keep.push(fid)
        continue
      }
    }
    try {
      const info = db()
        .prepare(
          `INSERT INTO activity_form_field
           (activity_id, field_key, label, field_type, required, hint, placeholder, options_json, ticket_ids_json, show_when_json, sort_order, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          activityId,
          key,
          label,
          fieldType,
          required,
          hint,
          placeholder,
          options,
          ticketIdsJson,
          showWhenJson,
          sort,
          now,
          now
        )
      keep.push(Number(info.lastInsertRowid))
    } catch (_) {
      try {
        const info = db()
          .prepare(
            `INSERT INTO activity_form_field
             (activity_id, field_key, label, field_type, required, hint, placeholder, options_json, ticket_ids_json, sort_order, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
          )
          .run(activityId, key, label, fieldType, required, hint, placeholder, options, ticketIdsJson, sort, now, now)
        keep.push(Number(info.lastInsertRowid))
      } catch (__) {
        const info = db()
          .prepare(
            `INSERT INTO activity_form_field
             (activity_id, field_key, label, field_type, required, hint, placeholder, options_json, sort_order, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)`
          )
          .run(activityId, key, label, fieldType, required, hint, placeholder, options, sort, now, now)
        keep.push(Number(info.lastInsertRowid))
      }
    }
  }
  const all = db().prepare(`SELECT id FROM activity_form_field WHERE activity_id=?`).all(activityId)
  for (const r of all) {
    if (!keep.includes(Number(r.id))) {
      db().prepare(`DELETE FROM activity_form_field WHERE id=?`).run(r.id)
    }
  }
}

function deleteActivity(id, actor = null) {
  ensureSchema()
  const aid = Number(id)
  const row = db().prepare(`SELECT * FROM activity WHERE id=?`).get(aid)
  if (!row) throw new Error('活动不存在')
  assertActivityActorAccess(row, actor)
  const total = regTotalAll(aid)
  if (total > 0) {
    throw new Error('已有人报名，不可删除（可先下架）')
  }
  db().prepare(`DELETE FROM activity_ticket WHERE activity_id=?`).run(aid)
  db().prepare(`DELETE FROM activity_form_field WHERE activity_id=?`).run(aid)
  db().prepare(`DELETE FROM activity WHERE id=?`).run(aid)
  return { ok: true }
}

function listRegistrationsAdmin(activityId, { page = 1, pageSize = 50, q = '', actor = null } = {}) {
  ensureSchema()
  const act = db().prepare(`SELECT * FROM activity WHERE id=?`).get(Number(activityId))
  if (!act) throw new Error('活动不存在')
  assertActivityActorAccess(act, actor)
  const where = ['activity_id=?']
  const args = [Number(activityId)]
  const qq = String(q || '').trim()
  if (qq) {
    where.push(
      `(form_json LIKE ? OR ticket_names LIKE ? OR order_no LIKE ? OR CAST(user_id AS CHAR) LIKE ? OR user_id IN (SELECT id FROM user_account WHERE nick_name LIKE ?))`
    )
    const like = `%${qq}%`
    args.push(like, like, like, like, like)
  }
  const w = `WHERE ${where.join(' AND ')}`
  const ps = Math.min(100, Math.max(5, Number(pageSize) || 50))
  const pg = Math.max(1, Number(page) || 1)
  const total = db().prepare(`SELECT COUNT(*) AS n FROM activity_registration ${w}`).get(...args).n
  const rows = db()
    .prepare(
      `SELECT * FROM activity_registration ${w} ORDER BY id DESC LIMIT ? OFFSET ?`
    )
    .all(...args, ps, (pg - 1) * ps)
  const refundMap = refundMetaByOrderNos(rows.map((r) => r.order_no))
  const userMap = usersByIds(rows.map((r) => r.user_id))
  return {
    total,
    page: pg,
    pageSize: ps,
    list: rows.map((r) => mapRegistrationAdmin(r, refundMap.get(r.order_no), userMap.get(Number(r.user_id)))),
  }
}

function usersByIds(ids) {
  const uniq = [...new Set((ids || []).map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0))]
  const map = new Map()
  if (!uniq.length) return map
  try {
    const ph = uniq.map(() => '?').join(',')
    const rows = db()
      .prepare(`SELECT id, nick_name, avatar_url FROM user_account WHERE id IN (${ph})`)
      .all(...uniq)
    for (const u of rows) map.set(Number(u.id), u)
  } catch (_) {}
  return map
}

function mapRegistrationAdmin(r, refundMeta = null, user = null) {
  const refundStatus =
    (refundMeta && refundMeta.refund_status) ||
    (r.pay_status === 'refunded' ? 'success' : 'none')
  const refundCent =
    Number(refundMeta && refundMeta.refund_cent) ||
    (r.pay_status === 'refunded' ? Number(r.pay_cash_cent) || 0 : 0)
  return {
    id: r.id,
    activityId: r.activity_id,
    userId: r.user_id,
    nickName: (user && user.nick_name) || '',
    avatarUrl: adminMedia((user && user.avatar_url) || '') || '',
    orderNo: r.order_no || '',
    ticketIds: parseJson(r.ticket_ids_json, []),
    ticketNames: r.ticket_names || '',
    ticketKind: normalizeTicketKind(r.ticket_kind),
    isGroup: normalizeTicketKind(r.ticket_kind) === 'group',
    verifiedQty: Number(r.verified_qty) || 0,
    qty: Number(r.qty) || 1,
    payCashCent: Number(r.pay_cash_cent) || 0,
    payStatus: r.pay_status || 'unpaid',
    auditStatus: r.audit_status || 'none',
    refundStatus,
    refundCent,
    wxTransactionId: (refundMeta && refundMeta.wx_transaction_id) || '',
    wxRefundId: (refundMeta && refundMeta.wx_refund_id) || '',
    orderPayStatus: (refundMeta && refundMeta.pay_status) || '',
    form: parseJson(r.form_json, {}),
    createdAt: r.created_at || '',
    updatedAt: r.updated_at || '',
  }
}

function refundMetaByOrderNos(orderNos) {
  const nos = [...new Set((orderNos || []).map((x) => String(x || '').trim()).filter(Boolean))]
  const map = new Map()
  if (!nos.length) return map
  try {
    const ph = nos.map(() => '?').join(',')
    const rows = db()
      .prepare(
        `SELECT order_no, pay_status, refund_status, refund_cent, wx_refund_id, wx_transaction_id, pay_cash_cent
         FROM redeem_order WHERE order_no IN (${ph})`
      )
      .all(...nos)
    for (const row of rows) map.set(row.order_no, row)
  } catch (_) {}
  return map
}

function emptyTicketFinanceBucket(ticket) {
  return {
    ticketId: ticket ? Number(ticket.id) || 0 : 0,
    ticketName: ticket ? ticket.name || '' : '（未匹配票种）',
    priceYuan: ticket ? Number(ticket.price_yuan) || 0 : 0,
    stock: ticket && ticket.stock != null ? Number(ticket.stock) : null,
    validRegisterCount: 0,
    registerCount: 0,
    paidCount: 0,
    cancelledCount: 0,
    refundedCount: 0,
    unpaidCount: 0,
    freeCount: 0,
    paidAmountCent: 0,
    refundAmountCent: 0,
    netAmountCent: 0,
  }
}

/** 有效报名：已实付且未退款，且审核通过/无需审核 */
function isValidRegistrationRow(r, { refundOk = false } = {}) {
  const pay = String((r && r.pay_status) || 'unpaid')
  if (pay !== 'paid' || refundOk) return false
  const audit = String((r && r.audit_status) || 'none')
  if (audit === 'pending' || audit === 'rejected') return false
  return true
}

/**
 * 活动财务统计（组织账号按活动归属可见）：报名/支付/取消人数、收款与退款金额（对齐 redeem_order 微信流水）。
 */
function getActivityFinanceStats(activityId, actor = null) {
  ensureSchema()
  const aid = Number(activityId)
  const act = db().prepare(`SELECT * FROM activity WHERE id=?`).get(aid)
  if (!act) throw new Error('活动不存在')
  assertActivityActorAccess(act, actor)

  const tickets = db()
    .prepare(
      `SELECT id, name, price_yuan, stock, status FROM activity_ticket WHERE activity_id=? ORDER BY sort_order ASC, id ASC`
    )
    .all(aid)
  const regs = db().prepare(`SELECT * FROM activity_registration WHERE activity_id=?`).all(aid)
  const refundMap = refundMetaByOrderNos(regs.map((r) => r.order_no))

  const byTicket = new Map()
  for (const t of tickets) byTicket.set(Number(t.id), emptyTicketFinanceBucket(t))
  const orphan = emptyTicketFinanceBucket(null)

  const summary = {
    validRegisterCount: 0,
    registerCount: 0,
    paidCount: 0,
    cancelledCount: 0,
    refundedCount: 0,
    unpaidCount: 0,
    freeCount: 0,
    paidAmountCent: 0,
    refundAmountCent: 0,
    netAmountCent: 0,
    wxOrderMatched: 0,
    wxOrderMismatch: 0,
  }

  const bump = (bucket, fields) => {
    for (const [k, v] of Object.entries(fields)) {
      if (typeof v === 'number') bucket[k] = (Number(bucket[k]) || 0) + v
    }
  }

  for (const r of regs) {
    const pay = String(r.pay_status || 'unpaid')
    const meta = r.order_no ? refundMap.get(r.order_no) : null
    const payCent = Number(r.pay_cash_cent) || 0
    const refundOk =
      pay === 'refunded' ||
      (meta && (meta.refund_status === 'success' || meta.refund_status === 'refunded'))
    const refundCent = refundOk
      ? Number(meta && meta.refund_cent) || payCent
      : Number(meta && meta.refund_cent) || 0
    const wasPaid = pay === 'paid' || pay === 'refunded' || (meta && meta.pay_status === 'paid')
    const isCancelled = pay === 'cancelled'
    const isFree = pay === 'free' || (payCent <= 0 && !isCancelled && pay !== 'unpaid' && pay !== 'prepay')
    const isUnpaid = pay === 'unpaid' || pay === 'prepay'
    const isValid = isValidRegistrationRow(r, { refundOk })

    summary.registerCount += 1
    if (isValid) summary.validRegisterCount += 1
    if (wasPaid) {
      summary.paidCount += 1
      summary.paidAmountCent += payCent
    }
    if (isCancelled) summary.cancelledCount += 1
    if (refundOk) {
      summary.refundedCount += 1
      summary.refundAmountCent += refundCent
    }
    if (isUnpaid) summary.unpaidCount += 1
    if (isFree) summary.freeCount += 1

    if (payCent > 0 && (wasPaid || refundOk)) {
      const localPaid = wasPaid || refundOk
      const hasTx = !!(meta && meta.wx_transaction_id)
      const orderPaid = meta && (meta.pay_status === 'paid' || meta.refund_status === 'success' || meta.refund_status === 'refunded')
      if (localPaid && hasTx && orderPaid) summary.wxOrderMatched += 1
      else if (localPaid) summary.wxOrderMismatch += 1
    }

    const ids = parseJson(r.ticket_ids_json, []).map(Number).filter(Boolean)
    const targets = []
    if (!ids.length) {
      targets.push({ bucket: orphan, weight: 1 })
    } else {
      let weightSum = 0
      const parts = ids.map((tid) => {
        const t = tickets.find((x) => Number(x.id) === tid)
        const w = Math.max(0, yuanToCent(t && t.price_yuan)) || 1
        weightSum += w
        return { tid, w }
      })
      if (weightSum <= 0) weightSum = parts.length || 1
      for (const p of parts) {
        if (!byTicket.has(p.tid)) byTicket.set(p.tid, emptyTicketFinanceBucket({ id: p.tid, name: `票#${p.tid}`, price_yuan: 0 }))
        targets.push({ bucket: byTicket.get(p.tid), weight: p.w / weightSum })
      }
    }

    for (const { bucket, weight } of targets) {
      const sharePay = Math.round(payCent * weight)
      const shareRefund = Math.round(refundCent * weight)
      const fields = { registerCount: 1 }
      if (isValid) fields.validRegisterCount = 1
      if (wasPaid) {
        fields.paidCount = 1
        fields.paidAmountCent = sharePay
      }
      if (isCancelled) fields.cancelledCount = 1
      if (refundOk) {
        fields.refundedCount = 1
        fields.refundAmountCent = shareRefund
      }
      if (isUnpaid) fields.unpaidCount = 1
      if (isFree) fields.freeCount = 1
      bump(bucket, fields)
    }
  }

  summary.netAmountCent = Math.max(0, summary.paidAmountCent - summary.refundAmountCent)
  const ticketList = [...byTicket.values()]
  if (orphan.registerCount > 0) ticketList.push(orphan)
  for (const t of ticketList) {
    t.netAmountCent = Math.max(0, (Number(t.paidAmountCent) || 0) - (Number(t.refundAmountCent) || 0))
  }

  return {
    activityId: aid,
    title: act.title || '',
    summary,
    tickets: ticketList,
  }
}

/**
 * 单张报名发起微信退款（审核不通过已自动退；通过后也可手动退）。
 */
async function refundRegistrationAsync(id, { actor = null, reason = '活动报名退款' } = {}) {
  const row = await dbMod.runSync(() => {
    ensureSchema()
    const r = db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(Number(id))
    if (!r) throw new Error('报名不存在')
    const act = db().prepare(`SELECT * FROM activity WHERE id=?`).get(Number(r.activity_id))
    assertActivityActorAccess(act, actor)
    return r
  })
  const payCent = Number(row.pay_cash_cent) || 0
  if (payCent <= 0) throw new Error('免费报名无需退款')
  if (!row.order_no) throw new Error('缺少订单号，无法退款')
  if (!['paid', 'refunded'].includes(String(row.pay_status || ''))) {
    throw new Error('仅已支付报名可退款')
  }
  const meta0 = refundMetaByOrderNos([row.order_no]).get(row.order_no)
  if (meta0 && (meta0.refund_status === 'success' || meta0.refund_status === 'refunded')) {
    return {
      registration: mapRegistrationAdmin(row, meta0),
      refund: { ok: true, duplicate: true, msg: '已退款' },
    }
  }
  let refund = null
  try {
    const wxPay = require('./wxPayService')
    refund = await wxPay.createRefund({
      orderNo: row.order_no,
      reason: String(reason || '活动报名退款').slice(0, 80),
    })
    if (refund && refund.ok) {
      await dbMod.runSync(() => {
        db()
          .prepare(
            `UPDATE activity_registration SET pay_status='refunded',
             verify_status=CASE WHEN ticket_no<>'' THEN 'refunded' ELSE verify_status END,
             updated_at=? WHERE id=?`
          )
          .run(nowIso(), Number(id))
      })
    }
  } catch (e) {
    refund = { ok: false, msg: (e && e.message) || '退款失败' }
  }
  const updated = await dbMod.runSync(() =>
    db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(Number(id))
  )
  const meta = refundMetaByOrderNos([updated.order_no]).get(updated.order_no)
  return { registration: mapRegistrationAdmin(updated, meta), refund }
}

/**
 * 与微信订单核对：本地支付/退款态 vs 微信查单。
 */
async function reconcileRegistrationPayAsync(id, { actor = null } = {}) {
  const row = await dbMod.runSync(() => {
    ensureSchema()
    const r = db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(Number(id))
    if (!r) throw new Error('报名不存在')
    const act = db().prepare(`SELECT * FROM activity WHERE id=?`).get(Number(r.activity_id))
    assertActivityActorAccess(act, actor)
    return r
  })
  if (!row.order_no) throw new Error('缺少订单号')
  const wxPay = require('./wxPayService')
  if (!wxPay.isConfigured()) throw new Error('微信支付未配置')

  let wx = null
  let wxError = ''
  try {
    wx = await wxPay.queryByOutTradeNo(row.order_no)
  } catch (e) {
    wxError = (e && e.message) || '查单失败'
  }

  const meta = refundMetaByOrderNos([row.order_no]).get(row.order_no)
  const tradeState = String((wx && wx.trade_state) || '').toUpperCase()
  const wxAmount = Number(wx && wx.amount && wx.amount.total) || 0
  const localCent = Number(row.pay_cash_cent) || 0
  const actions = []

  if (tradeState === 'SUCCESS' && (row.pay_status === 'unpaid' || row.pay_status === 'prepay')) {
    try {
      const txId = (wx && wx.transaction_id) || ''
      await wxPay.markOrderPaidAsync(row.order_no, txId)
      actions.push('synced_paid')
    } catch (e) {
      actions.push(`sync_paid_fail:${(e && e.message) || ''}`)
    }
  }

  const updated = await dbMod.runSync(() =>
    db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(Number(id))
  )
  const meta2 = refundMetaByOrderNos([updated.order_no]).get(updated.order_no)
  const matched =
    !wxError &&
    ((tradeState === 'SUCCESS' &&
      (updated.pay_status === 'paid' || updated.pay_status === 'refunded') &&
      (!localCent || !wxAmount || localCent === wxAmount)) ||
      (tradeState === 'REFUND' && updated.pay_status === 'refunded') ||
      ((tradeState === 'NOTPAY' || tradeState === 'CLOSED') &&
        (updated.pay_status === 'unpaid' ||
          updated.pay_status === 'prepay' ||
          updated.pay_status === 'cancelled')) ||
      (localCent <= 0 && (updated.pay_status === 'free' || updated.pay_status === 'cancelled')))

  return {
    registration: mapRegistrationAdmin(updated, meta2 || meta),
    wx: wx
      ? {
          tradeState,
          transactionId: wx.transaction_id || '',
          amountCent: wxAmount,
          tradeStateDesc: wx.trade_state_desc || '',
        }
      : null,
    wxError: wxError || '',
    matched: !!matched,
    actions,
  }
}

function cancelUnpaidRedeemOrder(orderNo) {
  const ono = String(orderNo || '').trim()
  if (!ono) return
  try {
    db()
      .prepare(
        `UPDATE redeem_order SET status='cancelled', pay_status='cancelled', updated_at=?
         WHERE order_no=? AND IFNULL(pay_status,'') IN ('unpaid','prepay','none','')
           AND IFNULL(status,'') IN ('unpaid','pending','')`
      )
      .run(nowIso(), ono)
  } catch (_) {}
}

/**
 * 支付取消/关单时同步报名：未支付 → cancelled；已支付不改。
 */
function cancelRegistrationByOrderNo(orderNo) {
  ensureSchema()
  const ono = String(orderNo || '').trim()
  if (!ono) return { ok: false }
  const row = db().prepare(`SELECT * FROM activity_registration WHERE order_no=?`).get(ono)
  if (!row) return { ok: false, msg: '报名不存在' }
  if (row.pay_status === 'paid' || row.pay_status === 'refunded' || row.pay_status === 'free') {
    return { ok: false, msg: '已支付/免费报名不可随关单取消' }
  }
  if (row.pay_status === 'cancelled') return { ok: true, already: true }
  const now = nowIso()
  const info = db()
    .prepare(
      `UPDATE activity_registration SET pay_status='cancelled', updated_at=? WHERE id=? AND pay_status IN ('unpaid','prepay')`
    )
    .run(now, row.id)
  if (Number(info.changes) > 0) restoreTicketStock(row)
  return { ok: true }
}

function restoreTicketStock(regRow) {
  if (!regRow) return
  const ids = parseJson(regRow.ticket_ids_json, [])
  const qty = Math.max(1, Number(regRow.qty) || 1)
  const now = nowIso()
  for (const tid of ids) {
    try {
      db()
        .prepare(`UPDATE activity_ticket SET stock=stock+?, updated_at=? WHERE id=? AND stock>=0`)
        .run(qty, now, Number(tid))
    } catch (_) {}
  }
}

function setRegistrationAudit(id, auditStatus, { allowRetryReject = false, actor = null } = {}) {
  ensureSchema()
  const st = String(auditStatus || '').trim()
  if (!['pending', 'approved', 'rejected', 'none'].includes(st)) throw new Error('审核状态无效')
  const row = db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(Number(id))
  if (!row) throw new Error('报名不存在')
  const act = db().prepare(`SELECT * FROM activity WHERE id=?`).get(Number(row.activity_id))
  assertActivityActorAccess(act, actor)
  const prev = String(row.audit_status || 'none')
  if (st === 'approved' || st === 'rejected') {
    if (prev === st) {
      // 同态：仅拒绝态允许重试退款
      if (!(st === 'rejected' && allowRetryReject)) return row
    } else if (prev !== 'pending') {
      throw new Error(`当前状态为「${prev}」，仅待审核可操作`)
    }
  }
  const now = nowIso()
  // 拒绝未支付：关单 + 回库存，阻止后续支付
  if (st === 'rejected' && (row.pay_status === 'unpaid' || row.pay_status === 'prepay')) {
    cancelUnpaidRedeemOrder(row.order_no)
    restoreTicketStock(row)
    db()
      .prepare(
        `UPDATE activity_registration SET audit_status=?, pay_status='cancelled', updated_at=? WHERE id=?`
      )
      .run(st, now, Number(id))
  } else if (!(prev === st && allowRetryReject)) {
    db()
      .prepare(`UPDATE activity_registration SET audit_status=?, updated_at=? WHERE id=?`)
      .run(st, now, Number(id))
  }
  if (st === 'approved') ensureRegistrationPass(Number(id))
  if (st === 'rejected') {
    try {
      db()
        .prepare(
          `UPDATE activity_registration SET verify_status=CASE WHEN ticket_no<>'' THEN 'refunded' ELSE verify_status END, updated_at=? WHERE id=?`
        )
        .run(now, Number(id))
    } catch (_) {}
  }
  return db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(Number(id))
}

/**
 * 审核写库；拒绝且已付现金时发起微信退款，并把报名 pay_status 标为 refunded（回调成功后与订单一致）。
 */
async function setRegistrationAuditAsync(id, auditStatus, opts = {}) {
  const retryRefund = !!(opts && opts.retryRefund)
  const st = String(auditStatus || '').trim()
  const actor = opts && opts.actor
  const updated = await dbMod.runSync(() =>
    setRegistrationAudit(id, st, {
      allowRetryReject: retryRefund && st === 'rejected',
      actor,
    })
  )
  const payCent = Number(updated.pay_cash_cent) || 0
  const paid = updated.pay_status === 'paid' || updated.pay_status === 'refunded'
  let refund = null
  if (st === 'rejected' && payCent > 0 && paid && updated.order_no) {
    try {
      const wxPay = require('./wxPayService')
      refund = await wxPay.createRefund({
        orderNo: updated.order_no,
        reason: '活动报名审核未通过自动退款',
      })
      if (refund && refund.ok) {
        await dbMod.runSync(() => {
          db()
            .prepare(`UPDATE activity_registration SET pay_status='refunded', updated_at=? WHERE id=?`)
            .run(nowIso(), Number(id))
        })
        updated.pay_status = 'refunded'
      }
    } catch (e) {
      refund = { ok: false, msg: (e && e.message) || '退款失败' }
    }
  }
  const meta = refundMetaByOrderNos([updated.order_no]).get(updated.order_no)
  return {
    registration: mapRegistrationAdmin(updated, meta),
    refund,
  }
}

function setActivityStatus(id, status, actor = null) {
  ensureSchema()
  const st = String(status || '') === 'off' ? 'off' : String(status || '') === 'draft' ? 'draft' : 'on'
  const row = db().prepare(`SELECT * FROM activity WHERE id=?`).get(Number(id))
  if (!row) throw new Error('活动不存在')
  assertActivityActorAccess(row, actor)
  db()
    .prepare(`UPDATE activity SET status=?, updated_at=? WHERE id=?`)
    .run(st, nowIso(), Number(id))
  return getAdmin(Number(id), actor)
}

function normalizeRefundPolicy(v) {
  const s = String(v || 'none').trim()
  if (['none', 'platform', 'conditional', 'checkin_full'].includes(s)) return s
  return 'none'
}

function normalizeInvoiceMode(v) {
  const s = String(v || 'host').trim()
  if (['host', 'platform'].includes(s)) return s
  return 'host'
}

const MAX_ACTIVE_OWNED_ACTIVITIES = 10

function defaultOwnerFormFields() {
  return [
    { key: 'name', label: '姓名', type: 'text', required: true, placeholder: '请填写姓名' },
    { key: 'phone', label: '手机', type: 'phone', required: true, placeholder: '请填写手机号' },
    { key: 'email', label: '邮箱', type: 'text', required: false, placeholder: '选填' },
  ]
}

function countActiveOwnedActivities(userId) {
  return (
    Number(
      db()
        .prepare(
          `SELECT COUNT(*) AS n FROM activity WHERE owner_user_id=? AND status IN ('on','draft')`
        )
        .get(Number(userId)).n
    ) || 0
  )
}

function assertOwnerOrgAccess(uid, organizationId) {
  const oid = Number(organizationId) || 0
  if (!oid) throw new Error('请选择主办方')
  const org = require('./cmsAuthService').getOrganizationById(oid)
  if (!org || org.status !== 'active') throw new Error('主办方不存在或已停用')
  if (Number(org.ownerUserId) === Number(uid)) return org
  if (require('./cmsAuthService').isOrganizationPublic(org)) return org
  throw new Error('只能使用自己创建的主办方，或已审核通过的主办方')
}

/** C 端用户创建/编辑活动（提交后待运营审核） */
function upsertActivityByOwner(userId, body = {}) {
  ensureSchema()
  const uid = Number(userId) || 0
  if (!uid) throw new Error('未登录')
  const id = Number(body.id || 0)
  const now = nowIso()
  let exist = null
  if (id) {
    exist = db().prepare(`SELECT * FROM activity WHERE id=?`).get(id)
    if (!exist) throw new Error('活动不存在')
    if (Number(exist.owner_user_id) !== uid) {
      const e = new Error('无权编辑')
      e.status = 403
      throw e
    }
  } else if (countActiveOwnedActivities(uid) >= MAX_ACTIVE_OWNED_ACTIVITIES) {
    throw new Error(`同时进行中的活动最多 ${MAX_ACTIVE_OWNED_ACTIVITIES} 场`)
  }

  const title = String(body.title || '').trim()
  if (title.length < 5) throw new Error('活动标题不少于 5 个字')
  const coverUrl =
    mediaUrl.normalizeStoredMedia(String(body.coverUrl || body.cover_url || '').trim()) ||
    String(body.coverUrl || body.cover_url || '').trim()
  if (!coverUrl) throw new Error('请上传海报')

  const wantPublish = !!(body.publish || body.status === 'on')
  let status = 'draft'
  if (wantPublish) status = 'on'
  else if (body.status === 'off') status = 'off'
  else if (exist && !wantPublish && body.publish === false) status = 'draft'
  else if (exist && body.status) {
    status = body.status === 'on' ? 'on' : body.status === 'off' ? 'off' : 'draft'
  }

  const prevAudit = exist ? activityAuditOf(exist) : 'pending'
  let auditStatus = 'pending'
  if (wantPublish) {
    auditStatus = !exist || prevAudit !== 'approved' ? 'pending' : 'approved'
  } else if (exist) {
    auditStatus = prevAudit
  }

  const organizationId = Number(body.organizationId || body.organization_id) || 0
  const orgRow = assertOwnerOrgAccess(uid, organizationId)

  const startAt = String(body.startAt || body.start_at || '').trim()
  const endAt = String(body.endAt || body.end_at || '').trim()
  if (wantPublish && (!startAt || !endAt)) throw new Error('请设置活动时间')
  const province = String(body.province || '').trim()
  const city = String(body.city || '').trim()
  const address = String(body.address || '').trim()
  if (wantPublish && (!province || !city || !address)) throw new Error('请完善举办地点')

  let tickets = Array.isArray(body.tickets) ? body.tickets : null
  if (wantPublish) {
    if (!tickets || !tickets.filter((t) => t && String(t.name || '').trim()).length) {
      throw new Error('请至少配置一个票种')
    }
  }

  const fields = {
    title: title.slice(0, 120),
    cover_url: coverUrl,
    badge: '',
    badge_tone: 'hot',
    verified: 0,
    status_label: '',
    topic_tag: '',
    start_at: startAt,
    end_at: endAt,
    province,
    city,
    district: String(body.district || '').trim(),
    address,
    price_min_yuan: 0,
    price_max_yuan: 0,
    // C 端暂无展示价编辑：显式传则写；更新未传则保留运营台已设自定义
    price_display:
      body.displayPriceMin != null ||
      body.displayPriceMax != null ||
      body.display_price_min != null ||
      body.display_price_max != null ||
      body.priceDisplay != null ||
      body.price_display != null
        ? resolveCustomPriceDisplay(body)
        : exist
          ? String(exist.price_display || '')
          : '',
    services_json: JSON.stringify(Array.isArray(body.services) ? body.services : []),
    organizer_name: orgRow.name || '',
    organizer_logo: orgRow.logo || '',
    organizer_verified: orgRow.auditStatus === 'approved' ? 1 : 0,
    organizer_fans: Number(orgRow.fans) || 0,
    detail_html: String(body.detailHtml || body.detail_html || ''),
    notice_html: String(body.noticeHtml || body.notice_html || ''),
    detail_images_json: JSON.stringify(
      normalizeDetailImages(
        Array.isArray(body.detailImages) ? body.detailImages : parseJson(body.detail_images_json, [])
      )
    ),
    contact_qr_url: String(body.contactQrUrl || body.contact_qr_url || '').trim(),
    contact_name: String(body.contactName || body.contact_name || orgRow.contactName || '').trim(),
    contact_hint: String(body.contactHint || body.contact_hint || '').trim(),
    ticket_select_mode:
      String(body.ticketSelectMode || body.ticket_select_mode || 'single') === 'multi' ? 'multi' : 'single',
    qty_limit: Math.max(1, Number(body.qtyLimit ?? body.qty_limit) || 1),
    need_audit: body.needAudit || body.need_audit ? 1 : 0,
    need_qr_verify: 1,
    register_deadline: String(body.registerDeadline || body.register_deadline || endAt || '').trim(),
    status,
    pinned: 0,
    sort_order: 0,
    organization_id: organizationId,
    owner_user_id: uid,
    audit_status: auditStatus,
    highlight: String(body.highlight || '').trim().slice(0, 255),
    address_after_reg:
      body.addressAfterReg === true ||
      body.addressAfterReg === 1 ||
      body.address_after_reg === 1 ||
      body.address_after_reg === '1'
        ? 1
        : 0,
    refund_policy: normalizeRefundPolicy(body.refundPolicy || body.refund_policy),
    invoice_mode: normalizeInvoiceMode(body.invoiceMode || body.invoice_mode),
    is_public:
      body.isPublic === false || body.is_public === 0 || body.is_public === '0' ? 0 : 1,
  }

  if (tickets) {
    const named = tickets.filter((t) => t && String(t.name || '').trim())
    if (named.length) {
      const range = syncPriceRangeFromTickets(named)
      fields.price_min_yuan = range.min
      fields.price_max_yuan = range.max
    }
  }

  let activityId = id
  if (id) {
    const cols = Object.keys(fields)
    db()
      .prepare(
        `UPDATE activity SET ${cols.map((c) => `${c}=?`).join(',')}, updated_at=? WHERE id=? AND owner_user_id=?`
      )
      .run(...cols.map((c) => fields[c]), now, id, uid)
  } else {
    fields.created_by_admin_id = 0
    const cols = Object.keys(fields)
    const info = db()
      .prepare(
        `INSERT INTO activity (${cols.join(',')}, created_at, updated_at)
         VALUES (${cols.map(() => '?').join(',')},?,?)`
      )
      .run(...cols.map((c) => fields[c]), now, now)
    activityId = Number(info.lastInsertRowid)
  }

  let ticketIdByDraftIndex = {}
  if (Array.isArray(tickets)) {
    const tr = replaceTickets(activityId, tickets)
    ticketIdByDraftIndex = (tr && tr.idByDraftIndex) || {}
  }

  if (Array.isArray(body.formFields)) {
    const resolved = body.formFields.map((f) => ({
      ...f,
      forTicketIds: resolveFormFieldTicketIds(f, ticketIdByDraftIndex),
    }))
    replaceFormFields(activityId, resolved)
  } else if (!id) {
    replaceFormFields(activityId, defaultOwnerFormFields())
  }

  return getOwned(uid, activityId)
}

function listMineActivities(userId, { page = 1, pageSize = 20 } = {}) {
  ensureSchema()
  const uid = Number(userId) || 0
  const ps = Math.min(50, Math.max(5, Number(pageSize) || 20))
  const pg = Math.max(1, Number(page) || 1)
  const total = db().prepare(`SELECT COUNT(*) AS n FROM activity WHERE owner_user_id=?`).get(uid).n
  const rows = db()
    .prepare(`SELECT * FROM activity WHERE owner_user_id=? ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(uid, ps, (pg - 1) * ps)
  return {
    total,
    page: pg,
    pageSize: ps,
    list: rows.map((r) => {
      const item = mapActivityListItem(r)
      item.auditStatus = activityAuditOf(r)
      item.status = r.status || 'draft'
      if (r.status === 'draft') item.statusLabel = '草稿'
      else if (activityAuditOf(r) === 'pending') item.statusLabel = '待审核'
      else if (activityAuditOf(r) === 'rejected') item.statusLabel = '未通过'
      else if (r.status === 'on') item.statusLabel = '已通过'
      else item.statusLabel = '已下架'
      return item
    }),
  }
}

function getOwned(userId, id) {
  ensureSchema()
  const uid = Number(userId) || 0
  const aid = Number(id) || 0
  const row = db().prepare(`SELECT * FROM activity WHERE id=?`).get(aid)
  if (!row) return null
  if (Number(row.owner_user_id) !== uid) {
    const e = new Error('无权查看')
    e.status = 403
    throw e
  }
  const detail = mapActivityDetail(row, { userId: uid, forAdmin: true })
  detail.coverUrl = mediaUrl.clientMediaPath(row.cover_url) || row.cover_url || ''
  detail.auditStatus = activityAuditOf(row)
  detail.tickets = ticketsOf(aid)
  detail.formFields = fieldsOf(aid)
  return { activity: detail }
}

function setActivityAuditAdmin(id, auditStatus, actor = null) {
  ensureSchema()
  const st = String(auditStatus || '').trim()
  if (!['pending', 'approved', 'rejected'].includes(st)) throw new Error('审核状态无效')
  const row = db().prepare(`SELECT * FROM activity WHERE id=?`).get(Number(id))
  if (!row) throw new Error('活动不存在')
  assertActivityActorAccess(row, actor)
  const now = nowIso()
  if (st === 'approved') {
    db()
      .prepare(
        `UPDATE activity SET audit_status=?, status=CASE WHEN status='draft' THEN 'on' ELSE status END, updated_at=? WHERE id=?`
      )
      .run(st, now, Number(id))
  } else {
    db()
      .prepare(`UPDATE activity SET audit_status=?, updated_at=? WHERE id=?`)
      .run(st, now, Number(id))
  }
  return getAdmin(Number(id), actor)
}

function validateForm(activityId, form, selectedTicketIds = null) {
  const allFields = fieldsOf(activityId).filter((f) => fieldAppliesToTickets(f, selectedTicketIds))
  const data = form && typeof form === 'object' ? form : {}
  const { isFieldVisible } = require('./formFieldPresets')
  const fields = allFields.filter((f) => isFieldVisible(f, data, allFields))
  const out = {}
  for (const f of fields) {
    const v = data[f.key]
    if (f.type === 'checkbox') {
      const arr = Array.isArray(v)
        ? v.map((x) => String(x || '').trim()).filter(Boolean)
        : String(v == null ? '' : v)
            .split(/[,，]/)
            .map((x) => x.trim())
            .filter(Boolean)
      if (f.required && !arr.length) throw new Error(`请选择${f.label}`)
      out[f.key] = arr
      continue
    }
    if (f.type === 'date' || f.type === 'datetime' || f.type === 'datetimerange') {
      out[f.key] = require('./formFieldPresets').normalizeTemporalValue(
        f.type,
        v,
        f.label,
        !!f.required
      )
      continue
    }
    const s = v == null ? '' : String(v).trim()
    if (f.required && !s) throw new Error(f.type === 'radio' ? `请选择${f.label}` : `请填写${f.label}`)
    if (f.key === 'phone' || f.type === 'phone') {
      if (s && !/^1\d{10}$/.test(s)) throw new Error('请填写有效手机号')
    }
    if (f.type === 'number') {
      if (s && !/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`${f.label}请填写数字`)
    }
    if ((f.key === 'email' || /邮箱|email/i.test(f.label || '')) && s) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new Error('请填写有效邮箱')
    }
    if ((f.key === 'id_card' || f.type === 'idcard' || /身份证/.test(f.label || '')) && s) {
      if (!require('./formFieldPresets').isValidCnIdCard(s)) throw new Error('请填写有效的18位身份证号')
      out[f.key] = s.toUpperCase()
      continue
    }
    out[f.key] = s
  }
  return out
}

function createRegistration(userId, body = {}) {
  ensureSchema()
  const activityId = Number(body.activityId || body.id)
  const act = db().prepare(`SELECT * FROM activity WHERE id=?`).get(activityId)
  if (!isActivityPublic(act)) return { ok: false, msg: '活动不存在或审核未通过' }
  if (act.register_deadline) {
    const dl = Date.parse(act.register_deadline)
    if (Number.isFinite(dl) && Date.now() > dl) return { ok: false, msg: '报名已截止' }
  }
  const mode = act.ticket_select_mode === 'multi' ? 'multi' : 'single'
  let ticketIds = []
  if (Array.isArray(body.ticketIds)) ticketIds = body.ticketIds.map(Number).filter(Boolean)
  else if (body.ticketId) ticketIds = [Number(body.ticketId)]
  if (!ticketIds.length) return { ok: false, msg: '请选择票种' }
  if (mode === 'single' && ticketIds.length > 1) return { ok: false, msg: '本活动票种仅支持单选' }

  const tickets = []
  for (const tid of ticketIds) {
    const t = db().prepare(`SELECT * FROM activity_ticket WHERE id=? AND activity_id=?`).get(tid, activityId)
    if (!t || t.status !== 'on') return { ok: false, msg: '票种不可用' }
    if (isTicketSalesEnded(t)) return { ok: false, msg: `「${t.name || '票种'}」已停止销售` }
    tickets.push(t)
  }
  const groupTickets = tickets.filter(isGroupTicketRow)
  if (groupTickets.length && tickets.length > 1) {
    return { ok: false, msg: '团购票不可与其他票种同时购买' }
  }
  const isGroup = groupTickets.length > 0
  const qtyLimit = Math.max(1, Number(act.qty_limit) || 1)
  let qty = Math.max(1, Math.min(qtyLimit, Number(body.qty) || 1))
  if (isGroup) {
    const gt = groupTickets[0]
    const minQ = Math.max(1, Number(gt.group_min_qty) || 1)
    const maxQ = Math.max(minQ, Number(gt.group_max_qty) || minQ)
    const hardMax = Math.min(maxQ, Math.max(minQ, qtyLimit))
    const want = Number(body.qty)
    if (Number.isFinite(want) && want > 0 && want < minQ) {
      return { ok: false, msg: `团购票至少购买 ${minQ} 张` }
    }
    qty = Math.max(minQ, Math.min(hardMax, Number.isFinite(want) && want > 0 ? want : minQ))
  }
  for (const t of tickets) {
    const stock = Number(t.stock)
    if (Number.isFinite(stock) && stock >= 0 && stock < qty) {
      return { ok: false, msg: `「${t.name}」库存不足（剩 ${stock}）` }
    }
  }
  let form
  try {
    form = validateForm(activityId, body.form || body, ticketIds)
  } catch (e) {
    return { ok: false, msg: (e && e.message) || '表单校验失败' }
  }

  const unitCent = tickets.reduce((s, t) => s + yuanToCent(t.price_yuan), 0)
  const payCashCent = unitCent * qty
  const needAudit =
    !!Number(act.need_audit) || tickets.some((t) => Number(t.need_audit))
  const ticketNames = tickets.map((t) => t.name).join('、')
  const ticketKind = isGroup ? 'group' : 'normal'
  const now = nowIso()
  const ono = orderNo()

  const decStock = () => {
    for (const t of tickets) {
      const stock = Number(t.stock)
      if (!Number.isFinite(stock) || stock < 0) continue
      const r = db()
        .prepare(
          `UPDATE activity_ticket SET stock=stock-?, updated_at=? WHERE id=? AND stock>=?`
        )
        .run(qty, now, t.id, qty)
      if (!r.changes) throw new Error(`「${t.name}」库存不足`)
    }
  }

  const insertRegistration = (payStatus, auditStatus) => {
    try {
      return db()
        .prepare(
          `INSERT INTO activity_registration
           (activity_id, user_id, order_no, ticket_ids_json, ticket_names, qty, pay_cash_cent, pay_status, audit_status, form_json, ticket_kind, verified_qty, passes_json, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          activityId,
          userId,
          ono,
          JSON.stringify(ticketIds),
          ticketNames,
          qty,
          payCashCent <= 0 ? 0 : payCashCent,
          payStatus,
          auditStatus,
          JSON.stringify(form),
          ticketKind,
          0,
          '[]',
          now,
          now
        )
    } catch (_) {
      return db()
        .prepare(
          `INSERT INTO activity_registration
           (activity_id, user_id, order_no, ticket_ids_json, ticket_names, qty, pay_cash_cent, pay_status, audit_status, form_json, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          activityId,
          userId,
          ono,
          JSON.stringify(ticketIds),
          ticketNames,
          qty,
          payCashCent <= 0 ? 0 : payCashCent,
          payStatus,
          auditStatus,
          JSON.stringify(form),
          now,
          now
        )
    }
  }

  if (payCashCent <= 0) {
    let info
    const tx = db().transaction(() => {
      decStock()
      info = insertRegistration('free', needAudit ? 'pending' : 'approved')
    })
    try {
      tx()
    } catch (e) {
      return { ok: false, msg: (e && e.message) || '报名失败' }
    }
    const regId = Number(info.lastInsertRowid)
    if (!needAudit) ensureRegistrationPass(regId)
    return {
      ok: true,
      needWxPay: false,
      registrationId: regId,
      orderNo: ono,
      payCashCent: 0,
      auditStatus: needAudit ? 'pending' : 'approved',
      payStatus: 'free',
    }
  }

  const addrJson = JSON.stringify({
    entryFrom: 'activity',
    activityId,
    ticketIds,
    ticketNames,
    form,
    financeCategory: 'activity',
  })
  let info
  try {
    const tx = db().transaction(() => {
      decStock()
      try {
        db()
          .prepare(
            `INSERT INTO redeem_order (order_no,user_id,order_type,product_id,product_name,qty,pay_points,pay_cash_cent,cost_cent,status,pay_status,address_json,entry_from,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,'unpaid','unpaid',?,?,?,?)`
          )
          .run(
            ono,
            userId,
            'activity',
            `act_${activityId}`,
            `${act.title}·${ticketNames}`,
            qty,
            0,
            payCashCent,
            0,
            addrJson,
            'activity',
            now,
            now
          )
      } catch (e) {
        db()
          .prepare(
            `INSERT INTO redeem_order (order_no,user_id,order_type,product_id,product_name,qty,pay_points,pay_cash_cent,cost_cent,status,address_json,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,'unpaid',?,?,?)`
          )
          .run(
            ono,
            userId,
            'activity',
            `act_${activityId}`,
            `${act.title}·${ticketNames}`,
            qty,
            0,
            payCashCent,
            0,
            addrJson,
            now,
            now
          )
      }
      info = insertRegistration('unpaid', needAudit ? 'pending' : 'none')
    })
    tx()
  } catch (e) {
    return { ok: false, msg: (e && e.message) || '下单失败' }
  }

  const row = db().prepare(`SELECT * FROM redeem_order WHERE order_no=?`).get(ono)
  return {
    ok: true,
    needWxPay: true,
    registrationId: Number(info.lastInsertRowid),
    orderNo: ono,
    payCashCent,
    auditStatus: needAudit ? 'pending' : 'none',
    payStatus: 'unpaid',
    order: {
      id: row && row.id,
      orderNo: ono,
      orderType: 'activity',
      productId: `act_${activityId}`,
      productName: `${act.title}·${ticketNames}`,
      qty,
      payCashCent,
      payStatus: 'unpaid',
      status: 'unpaid',
      needWxPay: true,
    },
  }
}

function fulfillPaidOrder(order) {
  ensureSchema()
  if (!order || order.order_type !== 'activity') return { ok: false }
  const now = nowIso()
  const reg = db().prepare(`SELECT * FROM activity_registration WHERE order_no=?`).get(order.order_no)
  if (!reg) return { ok: false, msg: '报名不存在' }
  if (reg.pay_status === 'paid') {
    ensureRegistrationPass(reg.id)
    return { ok: true, already: true }
  }
  if (reg.audit_status === 'rejected' || reg.pay_status === 'cancelled') {
    return { ok: false, msg: '报名已取消或审核未通过，无法确认支付' }
  }
  const audit =
    reg.audit_status === 'pending' || reg.audit_status === 'none'
      ? reg.audit_status === 'pending'
        ? 'pending'
        : 'approved'
      : reg.audit_status
  const nextAudit = audit === 'none' ? 'approved' : audit
  db()
    .prepare(
      `UPDATE activity_registration SET pay_status='paid', audit_status=?, updated_at=? WHERE id=?`
    )
    .run(nextAudit, now, reg.id)
  ensureRegistrationPass(reg.id)
  return { ok: true }
}

async function fulfillPaidOrderAsync(order) {
  return dbMod.runSync(() => fulfillPaidOrder(order))
}

/** 微信退款成功后回写报名支付态（供 wxPay 回调/即时退款复用） */
function markRefundedByOrder(orderNo) {
  ensureSchema()
  const ono = String(orderNo || '').trim()
  if (!ono) return { ok: false }
  const info = db()
    .prepare(
      `UPDATE activity_registration SET pay_status='refunded', verify_status=CASE WHEN ticket_no<>'' THEN 'refunded' ELSE verify_status END, updated_at=? WHERE order_no=? AND pay_cash_cent>0`
    )
    .run(nowIso(), ono)
  return { ok: true, changes: Number(info.changes) || 0 }
}

function shanghaiDayKey(d = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d)
  } catch (_) {
    const t = new Date(d.getTime() + 8 * 3600 * 1000)
    return t.toISOString().slice(0, 10)
  }
}

function makeActTicketNo() {
  return `AT${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`
}

function makeActVerifyCode() {
  return crypto.randomBytes(8).toString('hex')
}

function registrationEligibleForPass(row) {
  if (!row) return false
  const pay = String(row.pay_status || '')
  const audit = String(row.audit_status || '')
  if (pay === 'refunded' || pay === 'cancelled') return false
  if (!(pay === 'paid' || pay === 'free')) return false
  if (audit === 'pending' || audit === 'rejected') return false
  return true
}

function activityNeedsQrVerify(actOrId) {
  let act = actOrId
  if (actOrId && typeof actOrId !== 'object') {
    act = db().prepare(`SELECT need_qr_verify FROM activity WHERE id=?`).get(Number(actOrId))
  }
  if (!act) return true
  return act.need_qr_verify == null ? true : !!Number(act.need_qr_verify)
}

function registrationTicketKind(row) {
  return normalizeTicketKind(row && row.ticket_kind)
}

function parseRegistrationPasses(row) {
  const arr = parseJson(row && row.passes_json, [])
  if (Array.isArray(arr) && arr.length) {
    return arr
      .map((p, i) => ({
        ticketNo: String((p && p.ticketNo) || '').trim(),
        verifyCode: String((p && p.verifyCode) || '').trim(),
        verifyStatus: String((p && p.verifyStatus) || 'valid'),
        verifiedAt: String((p && p.verifiedAt) || ''),
        verifiedBy: String((p && p.verifiedBy) || ''),
        index: i,
      }))
      .filter((p) => p.ticketNo && p.verifyCode)
  }
  if (row && row.ticket_no) {
    return [
      {
        ticketNo: String(row.ticket_no || '').trim(),
        verifyCode: String(row.verify_code || '').trim(),
        verifyStatus: String(row.verify_status || 'valid'),
        verifiedAt: String(row.verified_at || ''),
        verifiedBy: String(row.verified_by || ''),
        index: 0,
      },
    ].filter((p) => p.ticketNo && p.verifyCode)
  }
  return []
}

function saveRegistrationPasses(regId, passes, extra = {}) {
  const id = Number(regId)
  if (!id) return
  const list = Array.isArray(passes) ? passes : []
  const first = list[0] || {}
  const verifiedQty =
    extra.verifiedQty != null ? Number(extra.verifiedQty) || 0 : undefined
  const verifyStatus =
    extra.verifyStatus != null
      ? String(extra.verifyStatus)
      : first.verifyStatus || 'valid'
  const verifiedAt = extra.verifiedAt != null ? String(extra.verifiedAt || '') : first.verifiedAt || ''
  const verifiedBy = extra.verifiedBy != null ? String(extra.verifiedBy || '') : first.verifiedBy || ''
  const now = nowIso()
  try {
    if (verifiedQty != null) {
      db()
        .prepare(
          `UPDATE activity_registration
           SET ticket_no=?, verify_code=?, verify_status=?, verified_at=?, verified_by=?, verified_qty=?, passes_json=?, updated_at=?
           WHERE id=?`
        )
        .run(
          first.ticketNo || '',
          first.verifyCode || '',
          verifyStatus,
          verifiedAt,
          verifiedBy,
          verifiedQty,
          JSON.stringify(list),
          now,
          id
        )
    } else {
      db()
        .prepare(
          `UPDATE activity_registration
           SET ticket_no=?, verify_code=?, verify_status=?, verified_at=?, verified_by=?, passes_json=?, updated_at=?
           WHERE id=?`
        )
        .run(
          first.ticketNo || '',
          first.verifyCode || '',
          verifyStatus,
          verifiedAt,
          verifiedBy,
          JSON.stringify(list),
          now,
          id
        )
    }
  } catch (_) {
    db()
      .prepare(
        `UPDATE activity_registration
         SET ticket_no=?, verify_code=?, verify_status=?, verified_at=?, verified_by=?, updated_at=?
         WHERE id=?`
      )
      .run(
        first.ticketNo || '',
        first.verifyCode || '',
        verifyStatus,
        verifiedAt,
        verifiedBy,
        now,
        id
      )
  }
}

function ensureRegistrationPass(regId) {
  ensureSchema()
  const id = Number(regId)
  if (!id) return null
  const row = db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(id)
  if (!row) return null
  if (row.ticket_no) {
    // 旧数据补齐 passes_json
    const existing = parseRegistrationPasses(row)
    if (!existing.length) return row
    if (!String(row.passes_json || '').trim() || String(row.passes_json).trim() === '[]') {
      saveRegistrationPasses(id, existing, {
        verifiedQty: Number(row.verified_qty) || 0,
        verifyStatus: row.verify_status || 'valid',
        verifiedAt: row.verified_at || '',
        verifiedBy: row.verified_by || '',
      })
      return db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(id)
    }
    return row
  }
  if (!registrationEligibleForPass(row)) return row
  // 活动关闭二维码验票时不生成入场码
  if (!activityNeedsQrVerify(row.activity_id)) return row
  const kind = registrationTicketKind(row)
  const qty = Math.max(1, Number(row.qty) || 1)
  // 团购票：一单一码；普通票：一单多张则多码
  const passCount = kind === 'group' ? 1 : qty
  const passes = []
  for (let i = 0; i < passCount; i++) {
    passes.push({
      ticketNo: makeActTicketNo(),
      verifyCode: makeActVerifyCode(),
      verifyStatus: 'valid',
      verifiedAt: '',
      verifiedBy: '',
      index: i,
    })
  }
  saveRegistrationPasses(id, passes, {
    verifiedQty: 0,
    verifyStatus: 'valid',
    verifiedAt: '',
    verifiedBy: '',
  })
  return db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(id)
}

/** 活动时间窗：before / during / after（缺省时间视为 during） */
function activityPassWindow(act, nowMs = Date.now()) {
  if (!act) return 'during'
  const startMs = Date.parse(act.start_at || '')
  const endMs = Date.parse(act.end_at || '')
  const hasStart = Number.isFinite(startMs)
  const hasEnd = Number.isFinite(endMs)
  if (hasStart && nowMs < startMs) return 'before'
  if (hasEnd && nowMs > endMs) return 'after'
  return 'during'
}

/**
 * 票面印章：used / expired / pending / ''（进行中有效不盖章，便于扫码）
 */
function resolvePassStamp({ status, pay, window }) {
  if (pay === 'refunded' || status === 'refunded' || pay === 'cancelled') return 'expired'
  if (status === 'used') return 'used'
  if (status === 'valid') {
    if (window === 'after') return 'expired'
    if (window === 'before') return 'pending'
    return ''
  }
  return 'expired'
}

function buildQrImageUrl(payload) {
  return `https://api.qrserver.com/v1/create-qr-code/?size=280x280&margin=10&data=${encodeURIComponent(payload)}`
}

function mapPassUnit(unit, row, act, { unitIndex = 0, totalUnits = 1 } = {}) {
  if (!unit || !unit.ticketNo) return null
  const form = parseJson(row.form_json, {}) || {}
  const kind = registrationTicketKind(row)
  const qty = Math.max(1, Number(row.qty) || 1)
  const verifiedQty = Math.max(0, Math.min(qty, Number(row.verified_qty) || 0))
  const remainingQty = kind === 'group' ? Math.max(0, qty - verifiedQty) : 0
  let status = String(unit.verifyStatus || row.verify_status || 'valid')
  const pay = String(row.pay_status || '')
  const window = activityPassWindow(act)
  if (kind === 'group') {
    if (verifiedQty >= qty) status = 'used'
    else if (status !== 'refunded') status = 'valid'
  }
  if (status === 'valid' && window === 'after') status = 'expired'
  let statusLabel = '待使用'
  if (pay === 'refunded' || status === 'refunded') statusLabel = '已退款'
  else if (status === 'used') statusLabel = '已使用'
  else if (status === 'expired' || window === 'after') statusLabel = '已过期'
  else if (kind === 'group' && verifiedQty > 0 && remainingQty > 0) statusLabel = `已核验 ${verifiedQty}/${qty}`
  else if (status === 'valid' && window === 'before') statusLabel = '待使用'
  else if (status === 'valid') statusLabel = '待使用'
  const stamp = resolvePassStamp({
    status: kind === 'group' ? (verifiedQty >= qty ? 'used' : 'valid') : unit.verifyStatus || 'valid',
    pay,
    window,
  })
  const qrPayload = `ACT|${unit.ticketNo}|${unit.verifyCode}`
  return {
    ticketNo: unit.ticketNo,
    verifyCode: unit.verifyCode,
    qrPayload,
    qrImageUrl: buildQrImageUrl(qrPayload),
    orderNo: row.order_no || '',
    activityId: row.activity_id,
    activityTitle: (act && act.title) || '',
    ticketNames: row.ticket_names || '',
    ticketKind: kind,
    isGroup: kind === 'group',
    ticketTypeLabel: kind === 'group' ? '团购票' : '普通票',
    qty,
    verifiedQty: kind === 'group' ? verifiedQty : status === 'used' ? 1 : 0,
    remainingQty: kind === 'group' ? remainingQty : status === 'used' ? 0 : 1,
    unitIndex,
    unitTotal: totalUnits,
    visitor: form.name || form.姓名 || form.realName || '',
    phone: form.phone || form.mobile || form.手机 || '',
    status: status === 'expired' ? 'expired' : status,
    statusLabel,
    stamp,
    passWindow: window,
    startAt: (act && act.start_at) || '',
    endAt: (act && act.end_at) || '',
    valid: status === 'valid' && pay !== 'refunded' && pay !== 'cancelled' && window !== 'after',
    verifiedAt: unit.verifiedAt || row.verified_at || '',
    verifiedBy: unit.verifiedBy || row.verified_by || '',
  }
}

function mapPassFromReg(row, act) {
  if (!row || !row.ticket_no) return null
  const passes = parseRegistrationPasses(row)
  const units = (passes.length ? passes : [{ ticketNo: row.ticket_no, verifyCode: row.verify_code, verifyStatus: row.verify_status, verifiedAt: row.verified_at, verifiedBy: row.verified_by }])
  const primary = mapPassUnit(units[0], row, act, { unitIndex: 0, totalUnits: units.length })
  if (!primary) return null
  primary.passes = units.map((u, i) => mapPassUnit(u, row, act, { unitIndex: i, totalUnits: units.length })).filter(Boolean)
  return primary
}

function findRegistrationByPassCode(ticketNo, verifyCode) {
  let row = null
  let unitIndex = 0
  if (ticketNo && verifyCode) {
    row = db()
      .prepare(`SELECT * FROM activity_registration WHERE ticket_no=? AND verify_code=?`)
      .get(ticketNo, verifyCode)
    if (row) return { row, unitIndex: 0 }
  }
  if (verifyCode) {
    row = db().prepare(`SELECT * FROM activity_registration WHERE verify_code=?`).get(verifyCode)
    if (row && (!ticketNo || row.ticket_no === ticketNo)) return { row, unitIndex: 0 }
  }
  if (verifyCode && String(verifyCode).length >= 8) {
    const like = `%${String(verifyCode).replace(/[%_]/g, '')}%`
    const cands = db()
      .prepare(`SELECT * FROM activity_registration WHERE passes_json LIKE ? LIMIT 20`)
      .all(like)
    for (const cand of cands) {
      const passes = parseRegistrationPasses(cand)
      const idx = passes.findIndex(
        (p) => p.verifyCode === verifyCode && (!ticketNo || p.ticketNo === ticketNo)
      )
      if (idx >= 0) return { row: cand, unitIndex: idx }
    }
  }
  if (ticketNo) {
    const like = `%${String(ticketNo).replace(/[%_]/g, '')}%`
    const cands = db()
      .prepare(`SELECT * FROM activity_registration WHERE passes_json LIKE ? OR ticket_no=? LIMIT 20`)
      .all(like, ticketNo)
    for (const cand of cands) {
      const passes = parseRegistrationPasses(cand)
      const idx = passes.findIndex(
        (p) => p.ticketNo === ticketNo && (!verifyCode || p.verifyCode === verifyCode)
      )
      if (idx >= 0) return { row: cand, unitIndex: idx }
    }
  }
  return { row: null, unitIndex: 0 }
}

function parseActVerifyCode(raw) {
  const s = String(raw || '').trim()
  if (!s) return { ticketNo: '', verifyCode: '' }
  if (/^ACT\|/i.test(s)) {
    const parts = s.split('|')
    return { ticketNo: String(parts[1] || '').trim(), verifyCode: String(parts[2] || '').trim() }
  }
  if (/^FEST\|/i.test(s)) {
    return { ticketNo: '', verifyCode: '', festivalLegacy: true }
  }
  return { ticketNo: s, verifyCode: '' }
}

function listVerifierActivities(userId) {
  ensureSchema()
  const uid = Number(userId)
  if (!uid) return []
  return db()
    .prepare(
      `SELECT a.id, a.title, a.start_at, a.end_at, a.status
       FROM activity_verify_staff s
       JOIN activity a ON a.id = s.activity_id
       WHERE s.user_id=?
       ORDER BY a.pinned DESC, a.sort_order ASC, a.created_at DESC, a.id DESC`
    )
    .all(uid)
    .map((r) => ({
      id: r.id,
      title: r.title || '',
      dateText: fmtListDate(r.start_at, r.end_at),
      status: r.status || 'on',
    }))
}

function isActivityVerifier(userId, activityId) {
  ensureSchema()
  const uid = Number(userId)
  const aid = Number(activityId)
  if (!uid || !aid) return false
  const row = db()
    .prepare(`SELECT 1 AS n FROM activity_verify_staff WHERE user_id=? AND activity_id=? LIMIT 1`)
    .get(uid, aid)
  return !!row
}

function verifyAccess(userId) {
  const activities = listVerifierActivities(userId)
  return {
    allowed: activities.length > 0,
    activities,
    today: shanghaiDayKey(),
    tip: activities.length ? '可扫码验票' : '仅活动验票管理员可见入口',
  }
}

function verifyActivityPass({ activityId, code, by, invalidate, verifyQty, verifyAll } = {}) {
  ensureSchema()
  const aid = Number(activityId)
  if (!aid) return { ok: false, code: 'NO_ACTIVITY', msg: '请先选择活动' }
  const parsed = parseActVerifyCode(code)
  if (parsed.festivalLegacy) {
    return { ok: false, code: 'FESTIVAL_REMOVED', msg: '汉服节验票已下线，请核验活动报名电子票' }
  }
  if (!parsed.ticketNo && !parsed.verifyCode) {
    return { ok: false, code: 'EMPTY', msg: '请输入或扫码' }
  }
  // 防枚举：禁止仅凭票号核验；须完整 ACT|票号|核销码，或单独核销码
  const fromQr = /^ACT\|/i.test(String(code || '').trim())
  if (fromQr) {
    if (!parsed.ticketNo || !parsed.verifyCode) {
      return { ok: false, code: 'BAD_PAYLOAD', msg: '二维码不完整，请重新出示电子票' }
    }
  } else if (parsed.ticketNo && !parsed.verifyCode) {
    return {
      ok: false,
      code: 'NEED_SECRET',
      msg: '请扫码或输入完整「票号+核销码」，不可仅用票号',
    }
  }

  let found = findRegistrationByPassCode(parsed.ticketNo, parsed.verifyCode)
  let row = found.row
  let unitIndex = found.unitIndex || 0
  if (!row) return { ok: false, code: 'NOT_FOUND', msg: '票不存在或核销码错误' }
  if (Number(row.activity_id) !== aid) {
    const act = db().prepare(`SELECT title FROM activity WHERE id=?`).get(row.activity_id)
    return {
      ok: false,
      code: 'WRONG_ACTIVITY',
      msg: `该票属于「${(act && act.title) || '其他活动'}」，请切换活动后再验`,
      ticket: mapPassFromReg(row, act),
    }
  }
  const act = db().prepare(`SELECT * FROM activity WHERE id=?`).get(row.activity_id)
  if (!row.ticket_no) {
    row = ensureRegistrationPass(row.id) || row
    found = findRegistrationByPassCode(parsed.ticketNo, parsed.verifyCode)
    if (found.row) {
      row = found.row
      unitIndex = found.unitIndex || 0
    }
  }
  const passes = parseRegistrationPasses(row)
  const hitPass = passes[unitIndex]
  if (hitPass && parsed.verifyCode && hitPass.verifyCode !== parsed.verifyCode) {
    return { ok: false, code: 'BAD_CODE', msg: '核销码不匹配', ticket: mapPassFromReg(row, act) }
  }
  if (row.pay_status === 'refunded' || row.verify_status === 'refunded') {
    return { ok: false, code: 'REFUNDED', msg: '该票已退款，不可入场', ticket: mapPassFromReg(row, act) }
  }
  if (row.pay_status === 'cancelled' || row.audit_status === 'rejected') {
    return { ok: false, code: 'INVALID', msg: '报名无效，不可入场', ticket: mapPassFromReg(row, act) }
  }
  const kind = registrationTicketKind(row)
  const qty = Math.max(1, Number(row.qty) || 1)
  const verifiedQty0 = Math.max(0, Math.min(qty, Number(row.verified_qty) || 0))
  const fullyUsed =
    kind === 'group'
      ? verifiedQty0 >= qty || row.verify_status === 'used'
      : passes.length
        ? passes.every((p) => p.verifyStatus === 'used') || row.verify_status === 'used'
        : row.verify_status === 'used'
  if (!registrationEligibleForPass(row) && !fullyUsed) {
    return { ok: false, code: 'NOT_READY', msg: '报名尚未生效（待支付/待审核）', ticket: mapPassFromReg(row, act) }
  }

  const window = activityPassWindow(act)
  // 作废允许活动外操作；普通查验必须在活动进行中
  if (!invalidate) {
    if (window === 'before') {
      return {
        ok: false,
        code: 'TOO_EARLY',
        msg: `活动尚未开始（${(act && act.start_at) || '未配置开始时间'}），暂不可验票入场`,
        ticket: mapPassFromReg(row, act),
      }
    }
    if (window === 'after') {
      return {
        ok: false,
        code: 'EXPIRED',
        msg: `活动已结束（${(act && act.end_at) || '未配置结束时间'}），票已过期不可入场`,
        ticket: mapPassFromReg(row, act),
      }
    }
  }

  const who = String(by || 'staff').slice(0, 64)
  const t = nowIso()

  // —— 团购票：一码，按数量核验 ——
  if (kind === 'group') {
    if (invalidate || verifyAll || verifyQty != null) {
      const remaining = Math.max(0, qty - verifiedQty0)
      if (remaining <= 0 || row.verify_status === 'used') {
        return {
          ok: true,
          code: 'ALREADY_USED',
          msg: '团购票已全部核验',
          ticket: mapPassFromReg(row, act),
          invalidated: true,
        }
      }
      let take = remaining
      if (!invalidate && !verifyAll && verifyQty != null) {
        take = Math.floor(Number(verifyQty) || 0)
        if (take <= 0) return { ok: false, code: 'BAD_QTY', msg: '请输入本次核验张数', ticket: mapPassFromReg(row, act) }
        if (take > remaining) {
          return {
            ok: false,
            code: 'QTY_OVERFLOW',
            msg: `剩余未核验 ${remaining} 张，不能超过剩余数量`,
            ticket: mapPassFromReg(row, act),
          }
        }
      }
      const nextVerified = verifiedQty0 + take
      const done = nextVerified >= qty
      const nextPasses = (passes.length ? passes : [{ ticketNo: row.ticket_no, verifyCode: row.verify_code }]).map(
        (p, i) => ({
          ...p,
          verifyStatus: done ? 'used' : p.verifyStatus || 'valid',
          verifiedAt: i === 0 ? t : p.verifiedAt || '',
          verifiedBy: i === 0 ? who : p.verifiedBy || '',
        })
      )
      saveRegistrationPasses(row.id, nextPasses, {
        verifiedQty: nextVerified,
        verifyStatus: done ? 'used' : 'valid',
        verifiedAt: t,
        verifiedBy: who,
      })
      const updated = db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(row.id)
      const left = Math.max(0, qty - nextVerified)
      return {
        ok: true,
        code: done ? 'VOID_OK' : 'PARTIAL_OK',
        msg: done
          ? `团购票已全部核验（${qty}/${qty}）`
          : `已核验 ${take} 张，剩余 ${left} 张未核验`,
        ticket: mapPassFromReg(updated, act),
        invalidated: done,
        verifiedCount: take,
        remainingQty: left,
        today: shanghaiDayKey(),
      }
    }
    // 团购默认查验：不扣减数量，仅展示信息
    if (fullyUsed) {
      return { ok: false, code: 'USED', msg: '团购票已全部核验', ticket: mapPassFromReg(row, act) }
    }
    const updated = db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(row.id)
    return {
      ok: true,
      code: 'PASS',
      msg: `团购票查验通过（已核 ${verifiedQty0}/${qty}，剩 ${qty - verifiedQty0}）。请选择「全部核验」或输入本次核验张数`,
      ticket: mapPassFromReg(updated, act),
      reentryAllowed: true,
      needVerifyQty: true,
      remainingQty: qty - verifiedQty0,
      today: shanghaiDayKey(),
    }
  }

  // —— 普通票（可能多码）——
  if (invalidate) {
    if (fullyUsed) {
      return {
        ok: true,
        code: 'ALREADY_USED',
        msg: '已是已使用状态',
        ticket: mapPassFromReg(row, act),
        invalidated: true,
      }
    }
    const nextPasses = (passes.length ? passes : [{ ticketNo: row.ticket_no, verifyCode: row.verify_code, verifyStatus: 'valid' }]).map(
      (p, i) => {
        if (passes.length > 1) {
          if (i !== unitIndex) return p
        }
        return { ...p, verifyStatus: 'used', verifiedAt: t, verifiedBy: who }
      }
    )
    // 若只有一码或作废当前码；多码时仅作废扫到的那张。若要一次作废全部：verifyAll
    let finalPasses = nextPasses
    if (verifyAll || passes.length <= 1) {
      finalPasses = nextPasses.map((p) => ({ ...p, verifyStatus: 'used', verifiedAt: t, verifiedBy: who }))
    }
    const allUsed = finalPasses.every((p) => p.verifyStatus === 'used')
    saveRegistrationPasses(row.id, finalPasses, {
      verifiedQty: finalPasses.filter((p) => p.verifyStatus === 'used').length,
      verifyStatus: allUsed ? 'used' : 'valid',
      verifiedAt: t,
      verifiedBy: who,
    })
    const updated = db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(row.id)
    return {
      ok: true,
      code: 'VOID_OK',
      msg: allUsed ? '已标记为已使用，不可再进' : `第 ${unitIndex + 1} 张已核验，仍有未核验票`,
      ticket: mapPassFromReg(updated, act),
      invalidated: allUsed,
      today: shanghaiDayKey(),
    }
  }

  const curUnit = passes[unitIndex] || passes[0]
  if (curUnit && curUnit.verifyStatus === 'used') {
    return {
      ok: false,
      code: 'USED',
      msg: passes.length > 1 ? `第 ${unitIndex + 1} 张票已使用` : '该票已使用，不能再次入场',
      ticket: mapPassFromReg(row, act),
    }
  }
  if (fullyUsed) {
    return { ok: false, code: 'USED', msg: '该票已使用，不能再次入场', ticket: mapPassFromReg(row, act) }
  }
  // 查验通过：多码时顺带核销当前张；单码保持原「可反复查验」语义（仅更新 verified_at）
  if (passes.length > 1) {
    const nextPasses = passes.map((p, i) =>
      i === unitIndex ? { ...p, verifyStatus: 'used', verifiedAt: t, verifiedBy: who } : p
    )
    const allUsed = nextPasses.every((p) => p.verifyStatus === 'used')
    saveRegistrationPasses(row.id, nextPasses, {
      verifiedQty: nextPasses.filter((p) => p.verifyStatus === 'used').length,
      verifyStatus: allUsed ? 'used' : 'valid',
      verifiedAt: t,
      verifiedBy: who,
    })
    const updated = db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(row.id)
    const left = nextPasses.filter((p) => p.verifyStatus !== 'used').length
    return {
      ok: true,
      code: allUsed ? 'VOID_OK' : 'PARTIAL_OK',
      msg: allUsed ? '全部票已核验，可放行' : `第 ${unitIndex + 1} 张核验通过，剩余 ${left} 张未核验`,
      ticket: mapPassFromReg(updated, act),
      remainingQty: left,
      today: shanghaiDayKey(),
    }
  }
  db()
    .prepare(
      `UPDATE activity_registration SET verified_at=?, verified_by=?, updated_at=? WHERE id=? AND verify_status='valid'`
    )
    .run(t, who, t, row.id)
  const updated = db().prepare(`SELECT * FROM activity_registration WHERE id=?`).get(row.id)
  return {
    ok: true,
    code: 'PASS',
    msg: '验票通过，可放行入场（可反复查验；作废后不可再进）',
    ticket: mapPassFromReg(updated, act),
    reentryAllowed: true,
    today: shanghaiDayKey(),
  }
}

function listVerifyStaffAdmin(actor = null) {
  ensureSchema()
  const scope = orgScopeWhere(actor, { alias: 'a' })
  const sql = scope.sql
    ? `SELECT s.user_id AS user_id, s.activity_id AS activity_id, a.title AS title
       FROM activity_verify_staff s
       INNER JOIN activity a ON a.id = s.activity_id
       WHERE ${scope.sql}
       ORDER BY s.user_id ASC, s.activity_id ASC`
    : `SELECT s.user_id AS user_id, s.activity_id AS activity_id, a.title AS title
       FROM activity_verify_staff s
       LEFT JOIN activity a ON a.id = s.activity_id
       ORDER BY s.user_id ASC, s.activity_id ASC`
  const rows = db().prepare(sql).all(...scope.args)
  const byUser = new Map()
  for (const r of rows) {
    const uid = Number(r.user_id)
    if (!byUser.has(uid)) byUser.set(uid, { id: uid, activityIds: [], activities: [] })
    const item = byUser.get(uid)
    item.activityIds.push(Number(r.activity_id))
    item.activities.push({ id: Number(r.activity_id), title: r.title || `活动#${r.activity_id}` })
  }
  const list = []
  for (const item of byUser.values()) {
    let u = null
    try {
      u = db()
        .prepare(`SELECT id, nick_name, openid, avatar_url, status FROM user_account WHERE id=?`)
        .get(item.id)
    } catch (_) {}
    list.push({
      id: item.id,
      nickName: (u && u.nick_name) || `用户${item.id}`,
      openid: (u && u.openid) || '',
      avatarUrl: (u && u.avatar_url) || '',
      status: (u && u.status) || '',
      missing: !u,
      activityIds: item.activityIds,
      activities: item.activities,
    })
  }
  return list
}

function saveVerifyStaffAssignments(assignments = [], actor = null) {
  ensureSchema()
  const scope = orgScopeWhere(actor)
  let allowed = null
  if (scope.sql) {
    allowed = new Set(
      db()
        .prepare(`SELECT id FROM activity WHERE ${scope.sql}`)
        .all(...scope.args)
        .map((r) => Number(r.id))
    )
  }
  const cleaned = []
  for (const a of Array.isArray(assignments) ? assignments : []) {
    const uid = Number(a.userId ?? a.user_id ?? a.id)
    if (!Number.isFinite(uid) || uid <= 0) continue
    const aids = [
      ...new Set(
        (Array.isArray(a.activityIds) ? a.activityIds : Array.isArray(a.activity_ids) ? a.activity_ids : [])
          .map((x) => Number(x))
          .filter((n) => Number.isFinite(n) && n > 0)
          .filter((n) => !allowed || allowed.has(n))
      ),
    ]
    if (!aids.length) continue
    cleaned.push({ userId: uid, activityIds: aids })
  }
  const tx = db().transaction(() => {
    if (!allowed) {
      db().prepare(`DELETE FROM activity_verify_staff`).run()
    } else {
      for (const aid of allowed) {
        db().prepare(`DELETE FROM activity_verify_staff WHERE activity_id=?`).run(aid)
      }
    }
    const ins = db().prepare(
      `INSERT INTO activity_verify_staff (activity_id, user_id, created_at) VALUES (?,?,?)`
    )
    const now = nowIso()
    for (const row of cleaned) {
      for (const aid of row.activityIds) ins.run(aid, row.userId, now)
    }
  })
  tx()
  const list = listVerifyStaffAdmin(actor)
  return { ok: true, list, ids: list.map((x) => x.id) }
}

function getRegistration(userId, id) {
  ensureSchema()
  let row = db()
    .prepare(`SELECT * FROM activity_registration WHERE id=? AND user_id=?`)
    .get(Number(id), userId)
  if (!row) return null
  const actEarly = db().prepare(`SELECT * FROM activity WHERE id=?`).get(row.activity_id)
  const needQr = activityNeedsQrVerify(actEarly)
  if (needQr && registrationEligibleForPass(row) && !row.ticket_no) {
    row = ensureRegistrationPass(row.id) || row
  }
  const act = actEarly || db().prepare(`SELECT * FROM activity WHERE id=?`).get(row.activity_id)
  let refundStatus = row.pay_status === 'refunded' ? 'success' : 'none'
  let refundCent = 0
  try {
    const ord = db()
      .prepare(`SELECT refund_status, refund_cent, pay_status FROM redeem_order WHERE order_no=?`)
      .get(row.order_no)
    if (ord) {
      refundStatus = ord.refund_status || refundStatus
      refundCent = Number(ord.refund_cent) || 0
      if (ord.pay_status === 'refunded' || refundStatus === 'success' || refundStatus === 'refunded') {
        refundStatus = 'success'
      }
    }
  } catch (_) {}
  const audit = row.audit_status || 'none'
  const payStatus = row.pay_status || 'unpaid'
  let statusLabel = '报名成功'
  if (payStatus === 'cancelled') statusLabel = '已取消'
  else if (Number(row.pay_cash_cent) > 0 && (payStatus === 'unpaid' || payStatus === 'prepay')) {
    statusLabel = '待支付'
  } else if (audit === 'pending') statusLabel = '待审核'
  else if (audit === 'rejected') statusLabel = refundStatus === 'success' ? '未通过·已退款' : '审核未通过'
  else if (audit === 'approved' || audit === 'none') statusLabel = '报名成功'
  const pass = mapPassFromReg(row, act)
  const kind = registrationTicketKind(row)
  const qty = Math.max(1, Number(row.qty) || 1)
  const verifiedQty = Math.max(0, Math.min(qty, Number(row.verified_qty) || 0))
  const verified = !!(pass && pass.status === 'used') || (kind === 'group' && verifiedQty >= qty)
  const remainingQty =
    kind === 'group'
      ? Math.max(0, qty - verifiedQty)
      : pass && Array.isArray(pass.passes)
        ? pass.passes.filter((p) => p && p.status !== 'used').length
        : verified
          ? 0
          : qty
  const stamp = (pass && pass.stamp) || ''
  let passHint = '请向验票员出示此码'
  if (kind === 'group') {
    if (verifiedQty >= qty) passHint = '团购票已全部核验'
    else if (verifiedQty > 0) passHint = `团购票 · 剩余 ${qty - verifiedQty} 张未核验`
    else passHint = '团购票 · 请向验票员出示此码'
  } else if (stamp === 'used') passHint = '该票已使用，不能再次入场'
  else if (stamp === 'expired') passHint = '该票已过期（不可用）'
  else if (stamp === 'pending') passHint = '活动尚未开始 · 待使用（开始后方可验票入场）'
  const passes =
    needQr && pass && Array.isArray(pass.passes) && pass.passes.length
      ? pass.passes
      : needQr && pass
        ? [pass]
        : []
  return {
    id: row.id,
    activityId: row.activity_id,
    activityTitle: (act && act.title) || '',
    activityCoverUrl: act ? clientMedia(act.cover_url) : '',
    activityStatus: (act && act.status) || 'off',
    timeText: act ? fmtDetailTime(act.start_at, act.end_at) : '',
    startAt: (act && act.start_at) || '',
    endAt: (act && act.end_at) || '',
    address: act
      ? act.address || [act.province, act.city, act.district].filter(Boolean).join('')
      : '',
    orderNo: row.order_no,
    ticketNames: row.ticket_names,
    ticketKind: kind,
    isGroup: kind === 'group',
    ticketTypeLabel: kind === 'group' ? '团购票' : '普通票',
    qty,
    verifiedQty: kind === 'group' ? verifiedQty : passes.filter((p) => p && p.status === 'used').length,
    remainingQty,
    payCashCent: Number(row.pay_cash_cent) || 0,
    payStatus,
    auditStatus: audit,
    refundStatus,
    refundCent,
    needWxPay: Number(row.pay_cash_cent) > 0 && (payStatus === 'unpaid' || payStatus === 'prepay'),
    statusLabel:
      !needQr
        ? statusLabel
        : kind === 'group' && verifiedQty > 0 && verifiedQty < qty
          ? `部分核验 ${verifiedQty}/${qty}`
          : stamp === 'used' || (kind === 'group' && verifiedQty >= qty)
            ? '已使用'
            : stamp === 'expired'
              ? '已过期'
              : stamp === 'pending'
                ? '待使用'
                : statusLabel,
    form: parseJson(row.form_json, {}),
    contactQrUrl: act ? clientMedia(act.contact_qr_url) : '',
    contactName: act ? act.contact_name || '' : '',
    contactHint: act ? act.contact_hint || '' : '',
    priceText:
      Number(row.pay_cash_cent) <= 0 ? '免费' : `¥${(Number(row.pay_cash_cent) / 100).toFixed(2)}`,
    createdAt: row.created_at,
    needQrVerify: needQr,
    ticketNo: needQr && pass ? pass.ticketNo : '',
    verifyStatus: needQr && pass ? pass.status : '',
    stamp: needQr ? stamp : '',
    passWindow: needQr && pass ? pass.passWindow || 'during' : '',
    passHint: needQr ? passHint : '',
    verified: needQr ? verified : false,
    verifiedAt: needQr && pass ? pass.verifiedAt || '' : '',
    qrPayload: needQr && pass ? pass.qrPayload : '',
    qrImageUrl: needQr && pass ? pass.qrImageUrl : '',
    pass: needQr ? pass : null,
    passes,
  }
}

function listMyRegistrations(userId, { page = 1, pageSize = 30 } = {}) {
  ensureSchema()
  const uid = Number(userId)
  if (!uid) return { total: 0, page: 1, pageSize: 30, list: [] }
  const ps = Math.min(50, Math.max(5, Number(pageSize) || 30))
  const pg = Math.max(1, Number(page) || 1)
  const total = Number(
    db().prepare(`SELECT COUNT(*) AS n FROM activity_registration WHERE user_id=?`).get(uid).n || 0
  )
  const rows = db()
    .prepare(
      `SELECT * FROM activity_registration WHERE user_id=? ORDER BY id DESC LIMIT ? OFFSET ?`
    )
    .all(uid, ps, (pg - 1) * ps)
  return {
    total,
    page: pg,
    pageSize: ps,
    list: rows.map((r) => getRegistration(uid, r.id)).filter(Boolean),
  }
}

/**
 * B 端「交易订单」：活动支付/报名订单，按组织隔离（非运营组织仅本组织活动）。
 */
function listTradeOrdersAdmin({
  actor = null,
  page = 1,
  pageSize = 30,
  payStatus = '',
  orderStatus = '',
  q = '',
  organizationIds = '',
} = {}) {
  ensureSchema()
  const d = db()
  const where = [`ar.order_no <> ''`]
  const args = []
  const cmsAuth = require('./cmsAuthService')
  const scope = cmsAuth.organizationFilterWhere(actor, organizationIds, { alias: 'a' })
  if (scope.sql) {
    where.push(scope.sql)
    args.push(...scope.args)
  }
  const creator = bendCreatorScopeWhere(actor, 'tradeOrders', {
    alias: 'a',
    col: 'created_by_admin_id',
  })
  if (creator.sql) {
    where.push(creator.sql)
    args.push(...creator.args)
  }
  const psPay = String(payStatus || '').trim()
  if (psPay) {
    where.push(`IFNULL(NULLIF(r.pay_status,''), ar.pay_status)=?`)
    args.push(psPay)
  }
  const psOrder = String(orderStatus || '').trim()
  if (psOrder) {
    where.push(`IFNULL(r.status, CASE
      WHEN ar.pay_status='unpaid' OR ar.pay_status='prepay' THEN 'unpaid'
      WHEN ar.pay_status='cancelled' THEN 'cancelled'
      WHEN ar.pay_status='refunded' THEN 'refunded'
      ELSE 'pending' END)=?`)
    args.push(psOrder)
  }
  const keyword = String(q || '').trim()
  if (keyword) {
    where.push(
      `(ar.order_no LIKE ? OR a.title LIKE ? OR IFNULL(u.nick_name,'') LIKE ? OR CAST(ar.user_id AS CHAR) LIKE ?)`
    )
    const like = `%${keyword}%`
    args.push(like, like, like, like)
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const total =
    d
      .prepare(
        `SELECT COUNT(*) AS n
         FROM activity_registration ar
         JOIN activity a ON a.id=ar.activity_id
         LEFT JOIN redeem_order r ON r.order_no=ar.order_no
         LEFT JOIN user_account u ON u.id=ar.user_id
         ${w}`
      )
      .get(...args).n || 0
  const ps = Math.min(100, Math.max(1, Number(pageSize) || 30))
  const pg = Math.max(1, Number(page) || 1)
  const offset = (pg - 1) * ps
  const rows = d
    .prepare(
      `SELECT ar.id AS registration_id, ar.activity_id, ar.user_id, ar.order_no, ar.ticket_names,
              ar.qty AS reg_qty, ar.pay_cash_cent AS reg_pay_cash_cent, ar.pay_status AS reg_pay_status,
              ar.audit_status, ar.verify_status, ar.created_at AS reg_created_at,
              a.title AS activity_title, a.organization_id, a.created_by_admin_id,
              r.id AS order_id, r.status AS order_status, r.pay_status AS order_pay_status,
              r.pay_cash_cent AS order_pay_cash_cent, r.refund_status, r.refund_cent,
              r.wx_transaction_id, r.paid_at, r.created_at AS order_created_at, r.updated_at AS order_updated_at,
              r.wx_shipping_status, r.wx_shipping_msg, r.wx_shipping_at,
              u.nick_name
       FROM activity_registration ar
       JOIN activity a ON a.id=ar.activity_id
       LEFT JOIN redeem_order r ON r.order_no=ar.order_no
       LEFT JOIN user_account u ON u.id=ar.user_id
       ${w}
       ORDER BY ar.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...args, ps, offset)

  const list = (rows || []).map((row) => {
    const payCent = Number(row.order_pay_cash_cent != null ? row.order_pay_cash_cent : row.reg_pay_cash_cent) || 0
    const paySt = String(row.order_pay_status || row.reg_pay_status || (payCent > 0 ? 'unpaid' : 'free'))
    const orderSt = String(
      row.order_status ||
        (paySt === 'unpaid' || paySt === 'prepay'
          ? 'unpaid'
          : paySt === 'cancelled'
            ? 'cancelled'
            : paySt === 'refunded'
              ? 'refunded'
              : payCent > 0
                ? 'pending'
                : 'done')
    )
    const createdByAdminId = Number(row.created_by_admin_id) || 0
    const organizationId = Number(row.organization_id) || 0
    return {
      id: row.order_id || row.registration_id,
      orderId: row.order_id || null,
      registrationId: row.registration_id,
      activityId: row.activity_id,
      activityTitle: row.activity_title || '',
      organizationId,
      organizationName: cmsAuth.getOrganizationNameById(organizationId) || '',
      createdByAdminId,
      createdByAdminName: cmsAuth.getAdminLabelById(createdByAdminId) || '',
      userId: row.user_id,
      nickName: row.nick_name || '',
      orderNo: row.order_no || '',
      ticketNames: row.ticket_names || '',
      qty: Number(row.reg_qty) || 1,
      payCashCent: payCent,
      payStatus: paySt,
      orderStatus: orderSt,
      auditStatus: row.audit_status || '',
      verifyStatus: row.verify_status || '',
      refundStatus: row.refund_status || 'none',
      refundCent: Number(row.refund_cent) || 0,
      wxTransactionId: row.wx_transaction_id || '',
      wx_shipping_status: row.wx_shipping_status || 'none',
      wx_shipping_msg: row.wx_shipping_msg || '',
      wx_shipping_at: row.wx_shipping_at || '',
      paidAt: row.paid_at || '',
      createdAt: row.order_created_at || row.reg_created_at || '',
      updatedAt: row.order_updated_at || '',
    }
  })
  return { total, page: pg, pageSize: ps, list }
}

async function listTradeOrdersAdminAsync(opts = {}) {
  return dbMod.runSync(() => listTradeOrdersAdmin(opts))
}

module.exports = {
  ensureSchema,
  ensureSchemaAsync,
  listPublic,
  getPublic,
  listRecommend,
  listAdmin,
  getAdmin,
  upsertActivity,
  upsertActivityByOwner,
  listMineActivities,
  getOwned,
  setActivityAuditAdmin,
  deleteActivity,
  listRegistrationsAdmin,
  listTradeOrdersAdmin,
  listTradeOrdersAdminAsync,
  getActivityFinanceStats,
  refundRegistrationAsync,
  reconcileRegistrationPayAsync,
  setRegistrationAudit,
  setRegistrationAuditAsync,
  setActivityStatus,
  createRegistration,
  cancelRegistrationByOrderNo,
  fulfillPaidOrder,
  fulfillPaidOrderAsync,
  markRefundedByOrder,
  getRegistration,
  listMyRegistrations,
  toggleFavorite,
  ensureRegistrationPass,
  shanghaiDayKey,
  verifyAccess,
  verifyActivityPass,
  isActivityVerifier,
  listVerifierActivities,
  listVerifyStaffAdmin,
  saveVerifyStaffAssignments,
  activityAuditOf,
  isActivityPublic,
}
