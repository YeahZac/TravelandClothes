/**
 * 校园合伙人（运营台亦称推广用户）：绑定真实用户身份，配置推广单价 / 二级佣金。
 * 邀请关系仍走 user_account.inviter_id + invite_event；本表做身份标记、单价与佣金配置。
 *
 * 约定：
 * - 有效用户 = invite_event.status='confirmed'（受邀人已完成首签）
 * - 推广单价 unit_price_cent = 有效单价（分/人），结算参考金额 = 有效人数 × 单价
 * - 下线佣金至多两层：l1_commission_pct / l2_commission_pct（0–100）
 */
const dbMod = require('../db')
const mediaUrl = require('../mediaUrl')
const { formatChinaDateTime, chinaDayKey, shiftChinaDay } = require('./chinaDay')

let ready = false

function db() {
  return dbMod.open()
}

function now() {
  return dbMod.nowIso()
}

function clampPct(v) {
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) return 0
  if (n > 100) return 100
  return Math.round(n * 100) / 100
}

function clampCent(v) {
  const n = Math.round(Number(v))
  if (!Number.isFinite(n) || n < 0) return 0
  if (n > 100000000) return 100000000
  return n
}

function ensureSchema() {
  if (ready) return
  const d = db()
  try {
    d.exec(`
      CREATE TABLE IF NOT EXISTS user_promoter (
        user_id INTEGER PRIMARY KEY,
        real_name VARCHAR(64) NOT NULL DEFAULT '',
        school VARCHAR(128) NOT NULL DEFAULT '',
        region VARCHAR(128) NOT NULL DEFAULT '',
        campus VARCHAR(128) NOT NULL DEFAULT '',
        note VARCHAR(512) NOT NULL DEFAULT '',
        status VARCHAR(16) NOT NULL DEFAULT 'on',
        unit_price_cent INTEGER NOT NULL DEFAULT 0,
        l1_commission_pct REAL NOT NULL DEFAULT 0,
        l2_commission_pct REAL NOT NULL DEFAULT 0,
        bound_at VARCHAR(32) NOT NULL DEFAULT '',
        updated_at VARCHAR(32) NOT NULL DEFAULT ''
      )
    `)
  } catch (_) {
    try {
      d.exec(`
        CREATE TABLE IF NOT EXISTS user_promoter (
          user_id INTEGER PRIMARY KEY,
          real_name TEXT NOT NULL DEFAULT '',
          school TEXT NOT NULL DEFAULT '',
          region TEXT NOT NULL DEFAULT '',
          campus TEXT NOT NULL DEFAULT '',
          note TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'on',
          unit_price_cent INTEGER NOT NULL DEFAULT 0,
          l1_commission_pct REAL NOT NULL DEFAULT 0,
          l2_commission_pct REAL NOT NULL DEFAULT 0,
          bound_at TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL DEFAULT ''
        )
      `)
    } catch (e) {
      console.warn('[promoter] ensureSchema', e && e.message)
    }
  }
  try {
    dbMod.addColumnIfMissing(d, 'user_promoter', 'unit_price_cent', 'INT NOT NULL DEFAULT 0', 'INTEGER NOT NULL DEFAULT 0')
    dbMod.addColumnIfMissing(d, 'user_promoter', 'l1_commission_pct', 'DOUBLE NOT NULL DEFAULT 0', 'REAL NOT NULL DEFAULT 0')
    dbMod.addColumnIfMissing(d, 'user_promoter', 'l2_commission_pct', 'DOUBLE NOT NULL DEFAULT 0', 'REAL NOT NULL DEFAULT 0')
  } catch (e) {
    console.warn('[promoter] add columns', e && e.message)
  }
  ready = true
}

function mapUserBrief(u) {
  if (!u) return null
  return {
    id: u.id,
    nickName: String(u.nick_name || '').trim() || '未设置昵称',
    avatarUrl: mediaUrl.adminDisplayUrl(u.avatar_url) || '',
    inviteCode: u.invite_code || '',
    openid: u.openid || '',
    status: u.status || 'active',
    registeredAt: formatChinaDateTime(u.created_at) || u.created_at || '',
  }
}

function mapPromoterRow(row, user) {
  const brief = mapUserBrief(user) || { id: row.user_id }
  const unitPriceCent = clampCent(row.unit_price_cent)
  const l1 = clampPct(row.l1_commission_pct)
  const l2 = clampPct(row.l2_commission_pct)
  return {
    userId: Number(row.user_id),
    realName: row.real_name || '',
    school: row.school || '',
    region: row.region || '',
    campus: row.campus || '',
    note: row.note || '',
    status: row.status || 'on',
    /** 推广单价（分/有效用户）；与有效单价同值 */
    unitPriceCent,
    unitPriceYuan: Number((unitPriceCent / 100).toFixed(2)),
    /** 有效单价：结算按「有效用户 × 有效单价」参考 */
    effectiveUnitPriceCent: unitPriceCent,
    effectiveUnitPriceYuan: Number((unitPriceCent / 100).toFixed(2)),
    l1CommissionPct: l1,
    l2CommissionPct: l2,
    boundAt: formatChinaDateTime(row.bound_at) || row.bound_at || '',
    updatedAt: formatChinaDateTime(row.updated_at) || row.updated_at || '',
    user: brief,
    inviteCode: brief.inviteCode || '',
    nickName: brief.nickName || '',
    avatarUrl: brief.avatarUrl || '',
  }
}

function getByUserId(userId) {
  ensureSchema()
  const uid = Number(userId)
  if (!uid) return null
  const row = db().prepare(`SELECT * FROM user_promoter WHERE user_id=?`).get(uid)
  if (!row) return null
  const user = db().prepare(`SELECT * FROM user_account WHERE id=?`).get(uid)
  return mapPromoterRow(row, user)
}

function listPromoters({ status = '', q = '', page = 1, pageSize = 50 } = {}) {
  ensureSchema()
  const d = db()
  const where = []
  const args = []
  if (status === 'on' || status === 'off') {
    where.push(`p.status=?`)
    args.push(status)
  }
  if (q) {
    const like = `%${String(q).trim()}%`
    where.push(
      `(u.nick_name LIKE ? OR u.invite_code LIKE ? OR u.openid LIKE ? OR p.real_name LIKE ? OR p.school LIKE ? OR p.region LIKE ? OR CAST(p.user_id AS CHAR) LIKE ?)`
    )
    args.push(like, like, like, like, like, like, like)
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const ps = Math.min(100, Math.max(5, Number(pageSize) || 50))
  const pg = Math.max(1, Number(page) || 1)
  const total = d
    .prepare(
      `SELECT COUNT(*) AS n FROM user_promoter p
       LEFT JOIN user_account u ON u.id=p.user_id ${w}`
    )
    .get(...args).n
  const rows = d
    .prepare(
      `SELECT p.*, u.nick_name, u.avatar_url, u.invite_code, u.openid, u.status AS user_status, u.created_at
       FROM user_promoter p
       LEFT JOIN user_account u ON u.id=p.user_id
       ${w}
       ORDER BY p.updated_at DESC, p.user_id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...args, ps, (pg - 1) * ps)
  const list = rows.map((r) =>
    mapPromoterRow(r, {
      id: r.user_id,
      nick_name: r.nick_name,
      avatar_url: r.avatar_url,
      invite_code: r.invite_code,
      openid: r.openid,
      status: r.user_status,
      created_at: r.created_at,
    })
  )
  // 附带邀请人数
  list.forEach((item) => {
    try {
      item.inviteCount = d
        .prepare(`SELECT COUNT(*) AS n FROM user_account WHERE inviter_id=?`)
        .get(item.userId).n
      item.validInviteCount = d
        .prepare(
          `SELECT COUNT(*) AS n FROM invite_event WHERE inviter_id=? AND status='confirmed'`
        )
        .get(item.userId).n
    } catch (_) {
      item.inviteCount = 0
      item.validInviteCount = 0
    }
  })
  return { total, page: pg, pageSize: ps, list }
}

function searchUsers(q = '', limit = 30) {
  ensureSchema()
  const d = db()
  const lim = Math.min(50, Math.max(5, Number(limit) || 30))
  const qq = String(q || '').trim()
  let rows
  if (!qq) {
    rows = d
      .prepare(
        `SELECT id, nick_name, avatar_url, invite_code, openid, status, created_at
         FROM user_account
         WHERE IFNULL(openid,'') NOT LIKE 'demo_%' AND IFNULL(openid,'') NOT LIKE 'dev_%' AND IFNULL(openid,'')<>''
         ORDER BY id DESC LIMIT ?`
      )
      .all(lim)
  } else if (/^\d+$/.test(qq)) {
    rows = d
      .prepare(
        `SELECT id, nick_name, avatar_url, invite_code, openid, status, created_at
         FROM user_account
         WHERE id=? OR nick_name LIKE ? OR invite_code LIKE ? OR openid LIKE ?
         ORDER BY id DESC LIMIT ?`
      )
      .all(Number(qq), `%${qq}%`, `%${qq}%`, `%${qq}%`, lim)
  } else {
    const like = `%${qq}%`
    rows = d
      .prepare(
        `SELECT id, nick_name, avatar_url, invite_code, openid, status, created_at
         FROM user_account
         WHERE nick_name LIKE ? OR invite_code LIKE ? OR openid LIKE ?
         ORDER BY id DESC LIMIT ?`
      )
      .all(like, like, like, lim)
  }
  const bound = new Set(
    d.prepare(`SELECT user_id FROM user_promoter`).all().map((r) => Number(r.user_id))
  )
  return rows.map((u) => ({
    ...mapUserBrief(u),
    isPromoter: bound.has(Number(u.id)),
  }))
}

function parseUnitPriceCent(body = {}) {
  if (body.unitPriceCent != null || body.unit_price_cent != null) {
    return clampCent(body.unitPriceCent != null ? body.unitPriceCent : body.unit_price_cent)
  }
  if (body.effectiveUnitPriceCent != null || body.effective_unit_price_cent != null) {
    return clampCent(
      body.effectiveUnitPriceCent != null ? body.effectiveUnitPriceCent : body.effective_unit_price_cent
    )
  }
  if (body.unitPriceYuan != null || body.unit_price_yuan != null) {
    return clampCent(
      Number(body.unitPriceYuan != null ? body.unitPriceYuan : body.unit_price_yuan) * 100
    )
  }
  if (body.effectiveUnitPriceYuan != null || body.effective_unit_price_yuan != null) {
    return clampCent(
      Number(
        body.effectiveUnitPriceYuan != null
          ? body.effectiveUnitPriceYuan
          : body.effective_unit_price_yuan
      ) * 100
    )
  }
  return null
}

function upsertPromoter(body = {}) {
  ensureSchema()
  const uid = Number(body.userId || body.user_id || 0)
  if (!uid) return { ok: false, msg: '缺少用户 ID' }
  const d = db()
  const user = d.prepare(`SELECT * FROM user_account WHERE id=?`).get(uid)
  if (!user) return { ok: false, msg: '用户不存在' }
  const t = now()
  const realName = String(body.realName || body.real_name || '').trim().slice(0, 64)
  const school = String(body.school || '').trim().slice(0, 128)
  const region = String(body.region || '').trim().slice(0, 128)
  const campus = String(body.campus || '').trim().slice(0, 128)
  const note = String(body.note || '').trim().slice(0, 512)
  const status = body.status === 'off' ? 'off' : 'on'
  const parsedUnit = parseUnitPriceCent(body)
  const hasL1 =
    body.l1CommissionPct != null ||
    body.l1_commission_pct != null ||
    body.commissionL1Pct != null
  const hasL2 =
    body.l2CommissionPct != null ||
    body.l2_commission_pct != null ||
    body.commissionL2Pct != null
  const l1 = hasL1
    ? clampPct(
        body.l1CommissionPct != null
          ? body.l1CommissionPct
          : body.l1_commission_pct != null
            ? body.l1_commission_pct
            : body.commissionL1Pct
      )
    : null
  const l2 = hasL2
    ? clampPct(
        body.l2CommissionPct != null
          ? body.l2CommissionPct
          : body.l2_commission_pct != null
            ? body.l2_commission_pct
            : body.commissionL2Pct
      )
    : null
  if (l1 != null && l2 != null && l1 + l2 > 100) {
    return { ok: false, msg: '一级+二级佣金比例合计不能超过 100%' }
  }
  const exists = d.prepare(`SELECT * FROM user_promoter WHERE user_id=?`).get(uid)
  const unitPriceCent = parsedUnit != null ? parsedUnit : clampCent(exists && exists.unit_price_cent)
  const l1Pct = l1 != null ? l1 : clampPct(exists && exists.l1_commission_pct)
  const l2Pct = l2 != null ? l2 : clampPct(exists && exists.l2_commission_pct)
  if (l1Pct + l2Pct > 100) {
    return { ok: false, msg: '一级+二级佣金比例合计不能超过 100%' }
  }
  if (exists) {
    d.prepare(
      `UPDATE user_promoter
       SET real_name=?, school=?, region=?, campus=?, note=?, status=?,
           unit_price_cent=?, l1_commission_pct=?, l2_commission_pct=?, updated_at=?
       WHERE user_id=?`
    ).run(realName, school, region, campus, note, status, unitPriceCent, l1Pct, l2Pct, t, uid)
  } else {
    d.prepare(
      `INSERT INTO user_promoter
       (user_id, real_name, school, region, campus, note, status,
        unit_price_cent, l1_commission_pct, l2_commission_pct, bound_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(uid, realName, school, region, campus, note, status, unitPriceCent, l1Pct, l2Pct, t, t)
  }
  return { ok: true, item: getByUserId(uid) }
}

function unbindPromoter(userId) {
  ensureSchema()
  const uid = Number(userId)
  if (!uid) return { ok: false, msg: '缺少用户 ID' }
  const info = db().prepare(`DELETE FROM user_promoter WHERE user_id=?`).run(uid)
  return { ok: true, removed: Number(info.changes || 0) }
}

/** 邀请下级明细（含头像，供用户详情） */
function listInvitees(userId, { page = 1, pageSize = 20 } = {}) {
  // 与小程序有效邀请同源：invite_event 为准，并回写 inviter_id
  try {
    return require('./inviteService').listInviteesAdmin(userId, { page, pageSize })
  } catch (_) {
    ensureSchema()
    const uid = Number(userId)
    const d = db()
    const ps = Math.min(50, Math.max(5, Number(pageSize) || 20))
    const pg = Math.max(1, Number(page) || 1)
    const total = d.prepare(`SELECT COUNT(*) AS n FROM user_account WHERE inviter_id=?`).get(uid).n
    let validInviteCount = 0
    try {
      validInviteCount = d
        .prepare(`SELECT COUNT(*) AS n FROM invite_event WHERE inviter_id=? AND status='confirmed'`)
        .get(uid).n
    } catch (__) {}
    const list = d
      .prepare(
        `SELECT id, nick_name, avatar_url, invite_code, channel, created_at, last_active_at, status, openid
         FROM user_account WHERE inviter_id=? ORDER BY id DESC LIMIT ? OFFSET ?`
      )
      .all(uid, ps, (pg - 1) * ps)
      .map((x) => ({
        id: x.id,
        nickName: String(x.nick_name || '').trim() || '未设置昵称',
        avatarUrl: mediaUrl.adminDisplayUrl(x.avatar_url) || '',
        inviteCode: x.invite_code || '',
        channel: x.channel || '',
        openid: x.openid || '',
        inviteStatus: 'bound',
        inviteStatusLabel: '已绑定',
        registeredAt: formatChinaDateTime(x.created_at) || x.created_at || '',
        lastActiveAt: formatChinaDateTime(x.last_active_at) || x.last_active_at || '',
        status: x.status || 'active',
      }))
    return {
      total,
      page: pg,
      pageSize: ps,
      validInviteCount,
      inviteCount: total,
      list,
    }
  }
}

/**
 * 有效用户按日统计（confirmed 日，优先 confirmed_at，否则 day_key）。
 * days: 回溯天数，默认 30。
 */
function listValidInviteDaily(userId, { days = 30 } = {}) {
  ensureSchema()
  const uid = Number(userId)
  if (!uid) return { userId: 0, totalValid: 0, days: [], list: [] }
  const d = db()
  const span = Math.min(90, Math.max(1, Number(days) || 30))
  let totalValid = 0
  try {
    totalValid = d
      .prepare(`SELECT COUNT(*) AS n FROM invite_event WHERE inviter_id=? AND status='confirmed'`)
      .get(uid).n
  } catch (_) {}
  const rows = []
  try {
    // day_key 在绑定时写入；确认日用 confirmed_at 转东八区日历日
    const raw = d
      .prepare(
        `SELECT id, day_key, confirmed_at, created_at
         FROM invite_event
         WHERE inviter_id=? AND status='confirmed'
         ORDER BY id DESC`
      )
      .all(uid)
    const countByDay = new Map()
    raw.forEach((r) => {
      let dk = ''
      if (r.confirmed_at) {
        try {
          dk = chinaDayKey(r.confirmed_at)
        } catch (_) {}
      }
      if (!dk) dk = String(r.day_key || '').slice(0, 10)
      if (!dk) return
      countByDay.set(dk, (countByDay.get(dk) || 0) + 1)
    })
    const today = chinaDayKey()
    for (let i = 0; i < span; i++) {
      const dk = shiftChinaDay(today, -i)
      rows.push({ dayKey: dk, count: Number(countByDay.get(dk) || 0) })
    }
  } catch (_) {}
  return {
    userId: uid,
    totalValid: Number(totalValid || 0),
    days: span,
    list: rows,
  }
}

/** 一级 / 二级合伙人下线（邀请链上亦为校园合伙人的用户） */
function listPartnerDownlines(userId) {
  ensureSchema()
  const uid = Number(userId)
  if (!uid) return { l1: [], l2: [], l1Count: 0, l2Count: 0 }
  const d = db()
  let l1Ids = []
  try {
    l1Ids = d
      .prepare(
        `SELECT u.id
         FROM user_account u
         INNER JOIN user_promoter p ON p.user_id=u.id
         WHERE u.inviter_id=?
         ORDER BY u.id DESC`
      )
      .all(uid)
      .map((r) => Number(r.id))
  } catch (_) {
    l1Ids = []
  }
  const l1 = l1Ids.map((id) => getByUserId(id)).filter(Boolean)
  let l2 = []
  if (l1Ids.length) {
    try {
      const placeholders = l1Ids.map(() => '?').join(',')
      const l2Rows = d
        .prepare(
          `SELECT u.id
           FROM user_account u
           INNER JOIN user_promoter p ON p.user_id=u.id
           WHERE u.inviter_id IN (${placeholders})
           ORDER BY u.id DESC`
        )
        .all(...l1Ids)
      l2 = l2Rows.map((r) => getByUserId(r.id)).filter(Boolean)
    } catch (_) {
      l2 = []
    }
  }
  return {
    l1,
    l2,
    l1Count: l1.length,
    l2Count: l2.length,
  }
}

/** 合伙人运营摘要：有效用户列表摘要 + 日统计 + 下线合伙人 */
function partnerOpsSummary(userId, { invitePage = 1, invitePageSize = 20, dailyDays = 30 } = {}) {
  ensureSchema()
  const uid = Number(userId)
  const promoter = getByUserId(uid)
  const invitees = listInvitees(uid, { page: invitePage, pageSize: invitePageSize })
  const daily = listValidInviteDaily(uid, { days: dailyDays })
  const downlines = listPartnerDownlines(uid)
  const unit = promoter ? Number(promoter.unitPriceCent || 0) : 0
  const validN = Number(invitees.validInviteCount || daily.totalValid || 0)
  return {
    promoter,
    isCampusPartner: !!(promoter && promoter.status === 'on'),
    validInviteCount: validN,
    inviteCount: Number(invitees.inviteCount != null ? invitees.inviteCount : invitees.total || 0),
    suggestedSettleCent: unit * validN,
    suggestedSettleYuan: Number(((unit * validN) / 100).toFixed(2)),
    invitees,
    daily,
    downlines,
  }
}

/** —— 推广结算申请 / 记录 —— */
function ensureSettlementSchema() {
  ensureSchema()
  const d = db()
  try {
    d.exec(`
      CREATE TABLE IF NOT EXISTS promoter_settlement (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        amount_cent INTEGER NOT NULL DEFAULT 0,
        method VARCHAR(32) NOT NULL DEFAULT 'wechat',
        status VARCHAR(16) NOT NULL DEFAULT 'pending',
        apply_at VARCHAR(40) NOT NULL DEFAULT '',
        settle_at VARCHAR(40) NOT NULL DEFAULT '',
        period_from VARCHAR(16) NOT NULL DEFAULT '',
        period_to VARCHAR(16) NOT NULL DEFAULT '',
        invite_count_snapshot INTEGER NOT NULL DEFAULT 0,
        valid_invite_snapshot INTEGER NOT NULL DEFAULT 0,
        unit_price_cent INTEGER NOT NULL DEFAULT 0,
        note VARCHAR(512) NOT NULL DEFAULT '',
        reject_reason VARCHAR(256) NOT NULL DEFAULT '',
        operator VARCHAR(64) NOT NULL DEFAULT '',
        finance_id INTEGER NOT NULL DEFAULT 0,
        created_at VARCHAR(40) NOT NULL DEFAULT '',
        updated_at VARCHAR(40) NOT NULL DEFAULT ''
      )
    `)
  } catch (_) {
    try {
      d.exec(`
        CREATE TABLE IF NOT EXISTS promoter_settlement (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          amount_cent INTEGER NOT NULL DEFAULT 0,
          method TEXT NOT NULL DEFAULT 'wechat',
          status TEXT NOT NULL DEFAULT 'pending',
          apply_at TEXT NOT NULL DEFAULT '',
          settle_at TEXT NOT NULL DEFAULT '',
          period_from TEXT NOT NULL DEFAULT '',
          period_to TEXT NOT NULL DEFAULT '',
          invite_count_snapshot INTEGER NOT NULL DEFAULT 0,
          valid_invite_snapshot INTEGER NOT NULL DEFAULT 0,
          unit_price_cent INTEGER NOT NULL DEFAULT 0,
          note TEXT NOT NULL DEFAULT '',
          reject_reason TEXT NOT NULL DEFAULT '',
          operator TEXT NOT NULL DEFAULT '',
          finance_id INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL DEFAULT ''
        )
      `)
    } catch (e) {
      console.warn('[promoter] settlement schema', e && e.message)
    }
  }
  try {
    d.exec(`CREATE INDEX IF NOT EXISTS idx_promoter_settle_user ON promoter_settlement(user_id, status)`)
  } catch (_) {}
  try {
    dbMod.addColumnIfMissing(
      d,
      'promoter_settlement',
      'client_request_id',
      "VARCHAR(64) NOT NULL DEFAULT ''",
      "TEXT NOT NULL DEFAULT ''"
    )
    dbMod.addColumnIfMissing(
      d,
      'promoter_settlement',
      'source',
      "VARCHAR(16) NOT NULL DEFAULT 'admin'",
      "TEXT NOT NULL DEFAULT 'admin'"
    )
  } catch (e) {
    console.warn('[promoter] settlement cols', e && e.message)
  }
  // 不建 (user_id, client_request_id) 全局唯一：admin 行 client_request_id 为空会撞车。
  // C 端幂等靠申请前查询 + INSERT 失败回读。
}

const METHOD_LABEL = {
  wechat: '微信转账',
  alipay: '支付宝',
  bank: '银行卡',
  cash: '现金',
  other: '其他',
}

const SETTLE_STATUS_LABEL = {
  pending: '待审核',
  approved: '已通过待打款',
  paid: '已结算',
  rejected: '已驳回',
}

/** C 端大使：下级分成仅一层，上限 15% */
const C_END_COMMISSION_MAX_PCT = 15
/** 可提现余额须 ≥ 10 元（1000 分）方可申请 */
const WITHDRAW_MIN_CENT = 1000

function mapSettlement(row, user) {
  if (!row) return null
  const brief = user ? mapUserBrief(user) : null
  const status = row.status || 'pending'
  const settled = status === 'paid'
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    amountCent: Number(row.amount_cent || 0),
    amountYuan: Number(((Number(row.amount_cent || 0) || 0) / 100).toFixed(2)),
    method: row.method || 'wechat',
    methodLabel: METHOD_LABEL[row.method] || row.method || '—',
    status,
    statusLabel: SETTLE_STATUS_LABEL[status] || status || '—',
    /** 已结算标记：status=paid 且有结算时间 */
    settled,
    settledLabel: settled ? '已结算' : '未结算',
    applyAt: formatChinaDateTime(row.apply_at) || row.apply_at || '',
    settleAt: formatChinaDateTime(row.settle_at) || row.settle_at || '',
    settleDate: settled
      ? String(formatChinaDateTime(row.settle_at) || row.settle_at || '').slice(0, 10)
      : '',
    periodFrom: row.period_from || '',
    periodTo: row.period_to || '',
    inviteCountSnapshot: Number(row.invite_count_snapshot || 0),
    validInviteSnapshot: Number(row.valid_invite_snapshot || 0),
    unitPriceCent: Number(row.unit_price_cent || 0),
    note: row.note || '',
    rejectReason: row.reject_reason || '',
    operator: row.operator || '',
    financeId: Number(row.finance_id || 0),
    clientRequestId: row.client_request_id || '',
    source: row.source || 'admin',
    createdAt: formatChinaDateTime(row.created_at) || row.created_at || '',
    updatedAt: formatChinaDateTime(row.updated_at) || row.updated_at || '',
    user: brief,
    nickName: (brief && brief.nickName) || '',
    avatarUrl: (brief && brief.avatarUrl) || '',
  }
}

function requireActivePartner(userId) {
  ensureSchema()
  const uid = Number(userId)
  if (!uid) return { ok: false, msg: '未登录', code: 401 }
  const row = db().prepare(`SELECT * FROM user_promoter WHERE user_id=?`).get(uid)
  if (!row || row.status !== 'on') {
    return { ok: false, msg: '仅校园合伙人可访问', code: 403 }
  }
  return { ok: true, uid, row, item: getByUserId(uid) }
}

function isCampusPartner(userId) {
  const r = requireActivePartner(userId)
  return !!r.ok
}

function accessForUser(userId) {
  const r = requireActivePartner(userId)
  return {
    allowed: !!r.ok,
    isCampusPartner: !!r.ok,
    msg: r.ok ? '' : r.msg || '',
  }
}

function countValidInvites(userId) {
  const uid = Number(userId)
  try {
    return Number(
      db()
        .prepare(`SELECT COUNT(*) AS n FROM invite_event WHERE inviter_id=? AND status='confirmed'`)
        .get(uid).n || 0
    )
  } catch (_) {
    return 0
  }
}

function todayValidStats(userId) {
  const daily = listValidInviteDaily(userId, { days: 1 })
  const today = (daily.list && daily.list[0]) || { dayKey: chinaDayKey(), count: 0 }
  const n = Number(today.count || 0)
  // 邀请有效激活：一条 confirmed 事件 = 1 次激活 = 1 人
  return {
    dayKey: today.dayKey || chinaDayKey(),
    todayValidActivationCount: n,
    todayValidPeopleCount: n,
  }
}

function walletSnapshot(userId) {
  ensureSettlementSchema()
  const uid = Number(userId)
  const promoter = getByUserId(uid)
  const unit = promoter ? Number(promoter.unitPriceCent || 0) : 0
  const validN = countValidInvites(uid)
  const earnedCent = unit * validN
  const d = db()
  let withdrawnCent = 0
  let pendingCent = 0
  try {
    withdrawnCent = Number(
      d
        .prepare(
          `SELECT COALESCE(SUM(amount_cent),0) AS s FROM promoter_settlement WHERE user_id=? AND status='paid'`
        )
        .get(uid).s || 0
    )
    pendingCent = Number(
      d
        .prepare(
          `SELECT COALESCE(SUM(amount_cent),0) AS s FROM promoter_settlement WHERE user_id=? AND status IN ('pending','approved')`
        )
        .get(uid).s || 0
    )
  } catch (_) {}
  const availableCent = Math.max(0, earnedCent - withdrawnCent - pendingCent)
  return {
    unitPriceCent: unit,
    unitPriceYuan: Number((unit / 100).toFixed(2)),
    validInviteCount: validN,
    earnedCent,
    earnedYuan: Number((earnedCent / 100).toFixed(2)),
    withdrawnCent,
    withdrawnYuan: Number((withdrawnCent / 100).toFixed(2)),
    pendingCent,
    pendingYuan: Number((pendingCent / 100).toFixed(2)),
    availableCent,
    availableYuan: Number((availableCent / 100).toFixed(2)),
    withdrawMinCent: WITHDRAW_MIN_CENT,
    withdrawMinYuan: Number((WITHDRAW_MIN_CENT / 100).toFixed(2)),
    canWithdraw: availableCent >= WITHDRAW_MIN_CENT,
  }
}

/** C 端大使看板（须为启用中的校园合伙人） */
function clientDashboard(userId) {
  const gate = requireActivePartner(userId)
  if (!gate.ok) return gate
  const uid = gate.uid
  const promoter = gate.item
  const today = todayValidStats(uid)
  const wallet = walletSnapshot(uid)
  const settlements = listSettlements({ userId: uid, page: 1, pageSize: 30 })
  const paidList = (settlements.list || []).filter((x) => x.settled || x.status === 'paid')
  return {
    ok: true,
    isCampusPartner: true,
    promoter: {
      userId: promoter.userId,
      realName: promoter.realName,
      school: promoter.school,
      region: promoter.region,
      campus: promoter.campus,
      unitPriceCent: promoter.unitPriceCent,
      unitPriceYuan: promoter.unitPriceYuan,
      effectiveUnitPriceCent: promoter.effectiveUnitPriceCent,
      effectiveUnitPriceYuan: promoter.effectiveUnitPriceYuan,
      /** C 端可配的下一级分成（一层） */
      downlineCommissionPct: Number(promoter.l1CommissionPct || 0),
      l1CommissionPct: Number(promoter.l1CommissionPct || 0),
      /** 运营可配的二层（C 端只读展示，不可改） */
      l2CommissionPct: Number(promoter.l2CommissionPct || 0),
      status: promoter.status,
    },
    today,
    wallet,
    commissionRules: {
      clientMaxLayers: 1,
      clientMaxPct: C_END_COMMISSION_MAX_PCT,
      adminMaxLayers: 2,
      withdrawMinYuan: Number((WITHDRAW_MIN_CENT / 100).toFixed(2)),
      withdrawThresholdRule: 'gte_10_yuan',
    },
    withdrawals: paidList,
    settlements: settlements.list || [],
  }
}

/**
 * C 端设置下级分成：仅一层（写入 l1_commission_pct），≤15%。
 * 不可改 l2；运营台仍可配两层。
 */
function clientSetDownlineCommission(userId, pct) {
  const gate = requireActivePartner(userId)
  if (!gate.ok) return gate
  const n = clampPct(pct)
  if (n > C_END_COMMISSION_MAX_PCT) {
    return { ok: false, msg: `下级分成最多 ${C_END_COMMISSION_MAX_PCT}%`, code: 400 }
  }
  const t = now()
  db()
    .prepare(`UPDATE user_promoter SET l1_commission_pct=?, updated_at=? WHERE user_id=? AND status='on'`)
    .run(n, t, gate.uid)
  const item = getByUserId(gate.uid)
  return {
    ok: true,
    downlineCommissionPct: Number(item.l1CommissionPct || 0),
    item,
  }
}

/**
 * C 端申请提现。金额由服务端按可提现余额计算；不信任客户端金额。
 * 门槛：availableCent ≥ 1000（≥10 元）。
 * idempotent：同一 userId + clientRequestId 返回原单。
 */
function clientApplyWithdraw(userId, body = {}) {
  const gate = requireActivePartner(userId)
  if (!gate.ok) return gate
  const uid = gate.uid
  ensureSettlementSchema()

  const reqId = String(body.clientRequestId || body.requestId || body.actionId || '')
    .trim()
    .slice(0, 64)
  if (!reqId) return { ok: false, msg: '缺少 requestId', code: 400 }

  const d = db()
  const existed = d
    .prepare(`SELECT * FROM promoter_settlement WHERE user_id=? AND client_request_id=?`)
    .get(uid, reqId)
  if (existed) {
    return { ok: true, already: true, item: getSettlement(existed.id) }
  }

  // 禁止并发多笔待审
  const open = d
    .prepare(
      `SELECT id FROM promoter_settlement WHERE user_id=? AND status IN ('pending','approved') LIMIT 1`
    )
    .get(uid)
  if (open) {
    return { ok: false, msg: '已有待处理提现，请等待结算后再申请', code: 400 }
  }

  let risk = null
  try {
    risk = require('./riskService').scoreUser(uid)
  } catch (_) {}
  if (risk && risk.level === 'high') {
    return { ok: false, msg: '账号风险较高，暂不可提现', code: 403, risk }
  }

  const wallet = walletSnapshot(uid)
  if (wallet.availableCent < WITHDRAW_MIN_CENT) {
    return {
      ok: false,
      msg: `可提现余额须满 ${wallet.withdrawMinYuan} 元（当前 ¥${wallet.availableYuan}）`,
      code: 400,
      wallet,
    }
  }

  // 整笔提出可提现余额；忽略客户端 amount（防篡改）
  const amountCent = wallet.availableCent
  const t = now()
  const method = ['wechat', 'alipay', 'bank', 'cash', 'other'].includes(body.method)
    ? body.method
    : 'wechat'
  try {
    const info = d
      .prepare(
        `INSERT INTO promoter_settlement
         (user_id, amount_cent, method, status, apply_at, settle_at, period_from, period_to,
          invite_count_snapshot, valid_invite_snapshot, unit_price_cent, note, reject_reason,
          operator, finance_id, created_at, updated_at, client_request_id, source)
         VALUES (?,?,?,'pending',?,'','','',?,?,?,?,'','user',0,?,?,?, 'client')`
      )
      .run(
        uid,
        amountCent,
        method,
        t,
        wallet.validInviteCount,
        wallet.validInviteCount,
        wallet.unitPriceCent,
        'C端大使申请提现',
        t,
        t,
        reqId
      )
    const id = Number(info.lastInsertRowid)
    return { ok: true, item: getSettlement(id), wallet: walletSnapshot(uid) }
  } catch (e) {
    // 并发同 requestId
    const again = d
      .prepare(`SELECT * FROM promoter_settlement WHERE user_id=? AND client_request_id=?`)
      .get(uid, reqId)
    if (again) return { ok: true, already: true, item: getSettlement(again.id) }
    return { ok: false, msg: (e && e.message) || '提现申请失败', code: 500 }
  }
}

function applySettlement(body = {}) {
  ensureSettlementSchema()
  const uid = Number(body.userId || body.user_id || 0)
  if (!uid) return { ok: false, msg: '缺少用户 ID' }
  const d = db()
  const user = d.prepare(`SELECT * FROM user_account WHERE id=?`).get(uid)
  if (!user) return { ok: false, msg: '用户不存在' }
  const promoter = d.prepare(`SELECT * FROM user_promoter WHERE user_id=?`).get(uid)
  if (!promoter) return { ok: false, msg: '请先将该用户绑定为推广用户' }
  if (promoter.status === 'off') return { ok: false, msg: '推广用户已停用，不可申请结算' }

  let risk = null
  try {
    risk = require('./riskService').scoreUser(uid)
  } catch (_) {}
  if (risk && risk.level === 'high') {
    return {
      ok: false,
      msg: `该用户风险等级为「高风险」，禁止结算申请。命中：${(risk.factors || [])
        .map((f) => f.title)
        .slice(0, 3)
        .join('、')}`,
      risk,
    }
  }

  const amountCent = Math.round(Number(body.amountCent != null ? body.amountCent : Number(body.amountYuan || 0) * 100))
  if (!Number.isFinite(amountCent) || amountCent <= 0) return { ok: false, msg: '结算金额须大于 0' }
  if (amountCent > 50000000) return { ok: false, msg: '单笔金额过大，请拆分' }

  const method = ['wechat', 'alipay', 'bank', 'cash', 'other'].includes(body.method)
    ? body.method
    : 'wechat'
  const t = now()
  let inviteCount = 0
  let validInvite = 0
  try {
    inviteCount = d.prepare(`SELECT COUNT(*) AS n FROM user_account WHERE inviter_id=?`).get(uid).n
    validInvite = d
      .prepare(`SELECT COUNT(*) AS n FROM invite_event WHERE inviter_id=? AND status='confirmed'`)
      .get(uid).n
  } catch (_) {}
  let unitPriceCent = 0
  const parsedUnit = parseUnitPriceCent(body)
  if (parsedUnit != null && parsedUnit > 0) {
    unitPriceCent = parsedUnit
  } else {
    unitPriceCent = clampCent(promoter.unit_price_cent)
  }
  const info = d
    .prepare(
      `INSERT INTO promoter_settlement
       (user_id, amount_cent, method, status, apply_at, settle_at, period_from, period_to,
        invite_count_snapshot, valid_invite_snapshot, unit_price_cent, note, reject_reason,
        operator, finance_id, created_at, updated_at, client_request_id, source)
       VALUES (?,?,?,'pending',?,'',?,?,?,?,?,?,'',?,0,?,?, '', 'admin')`
    )
    .run(
      uid,
      amountCent,
      method,
      t,
      String(body.periodFrom || body.period_from || '').slice(0, 16),
      String(body.periodTo || body.period_to || '').slice(0, 16),
      inviteCount,
      validInvite,
      unitPriceCent,
      String(body.note || '').trim().slice(0, 512),
      String(body.operator || 'admin').slice(0, 64),
      t,
      t
    )
  const id = Number(info.lastInsertRowid)
  return { ok: true, item: getSettlement(id), risk }
}

function getSettlement(id) {
  ensureSettlementSchema()
  const row = db().prepare(`SELECT * FROM promoter_settlement WHERE id=?`).get(Number(id))
  if (!row) return null
  const user = db().prepare(`SELECT * FROM user_account WHERE id=?`).get(row.user_id)
  return mapSettlement(row, user)
}

function listSettlements({
  userId = '',
  status = '',
  q = '',
  page = 1,
  pageSize = 30,
} = {}) {
  ensureSettlementSchema()
  const d = db()
  const where = []
  const args = []
  if (userId) {
    where.push(`s.user_id=?`)
    args.push(Number(userId))
  }
  if (status) {
    where.push(`s.status=?`)
    args.push(status)
  }
  if (q) {
    const like = `%${String(q).trim()}%`
    where.push(
      `(u.nick_name LIKE ? OR p.real_name LIKE ? OR CAST(s.user_id AS CHAR) LIKE ? OR CAST(s.id AS CHAR) LIKE ?)`
    )
    args.push(like, like, like, like)
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const ps = Math.min(100, Math.max(5, Number(pageSize) || 30))
  const pg = Math.max(1, Number(page) || 1)
  const total = d
    .prepare(
      `SELECT COUNT(*) AS n FROM promoter_settlement s
       LEFT JOIN user_account u ON u.id=s.user_id
       LEFT JOIN user_promoter p ON p.user_id=s.user_id
       ${w}`
    )
    .get(...args).n
  const rows = d
    .prepare(
      `SELECT s.*, u.nick_name, u.avatar_url, u.invite_code, u.openid, u.status AS user_status, u.created_at AS user_created
       FROM promoter_settlement s
       LEFT JOIN user_account u ON u.id=s.user_id
       LEFT JOIN user_promoter p ON p.user_id=s.user_id
       ${w}
       ORDER BY s.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...args, ps, (pg - 1) * ps)
  const list = rows.map((r) =>
    mapSettlement(r, {
      id: r.user_id,
      nick_name: r.nick_name,
      avatar_url: r.avatar_url,
      invite_code: r.invite_code,
      openid: r.openid,
      status: r.user_status,
      created_at: r.user_created,
    })
  )
  let paidSumCent = 0
  let pendingSumCent = 0
  try {
    paidSumCent = d
      .prepare(`SELECT COALESCE(SUM(amount_cent),0) AS s FROM promoter_settlement WHERE status='paid'`)
      .get().s
    pendingSumCent = d
      .prepare(
        `SELECT COALESCE(SUM(amount_cent),0) AS s FROM promoter_settlement WHERE status IN ('pending','approved')`
      )
      .get().s
  } catch (_) {}
  return {
    total,
    page: pg,
    pageSize: ps,
    list,
    paidSumCent: Number(paidSumCent || 0),
    pendingSumCent: Number(pendingSumCent || 0),
    paidSumYuan: Number((Number(paidSumCent || 0) / 100).toFixed(2)),
    pendingSumYuan: Number((Number(pendingSumCent || 0) / 100).toFixed(2)),
  }
}

function updateSettlementStatus(id, { status, rejectReason = '', operator = 'admin', settleAt = '' } = {}) {
  ensureSettlementSchema()
  const sid = Number(id)
  const row = db().prepare(`SELECT * FROM promoter_settlement WHERE id=?`).get(sid)
  if (!row) return { ok: false, msg: '结算单不存在' }
  const next = String(status || '').trim()
  if (!['pending', 'approved', 'paid', 'rejected'].includes(next)) {
    return { ok: false, msg: '非法状态' }
  }
  if (row.status === 'paid' && next !== 'paid') {
    return { ok: false, msg: '已入账结算单不可回退，请走冲正流程' }
  }
  if (next === 'paid') {
    return markSettlementPaid(sid, { operator, settleAt })
  }
  const t = now()
  db()
    .prepare(
      `UPDATE promoter_settlement
       SET status=?, reject_reason=?, operator=?, updated_at=?
       WHERE id=?`
    )
    .run(
      next,
      next === 'rejected' ? String(rejectReason || '').trim().slice(0, 256) : '',
      String(operator || 'admin').slice(0, 64),
      t,
      sid
    )
  return { ok: true, item: getSettlement(sid) }
}

function markSettlementPaid(id, { operator = 'admin', settleAt = '' } = {}) {
  ensureSettlementSchema()
  const sid = Number(id)
  const d = db()
  const row = d.prepare(`SELECT * FROM promoter_settlement WHERE id=?`).get(sid)
  if (!row) return { ok: false, msg: '结算单不存在' }
  if (row.status === 'paid' && Number(row.finance_id || 0) > 0) {
    return { ok: true, item: getSettlement(sid), already: true }
  }
  if (row.status === 'rejected') return { ok: false, msg: '已驳回单据不可打款' }

  // 打款前再拦一次高风险
  try {
    const risk = require('./riskService').scoreUser(row.user_id)
    if (risk && risk.level === 'high') {
      return { ok: false, msg: '用户当前为高风险，禁止打款入账', risk }
    }
  } catch (_) {}

  const t = settleAt ? String(settleAt) : now()
  let financeId = Number(row.finance_id || 0)
  if (!financeId) {
    try {
      const { chinaDayKey } = require('./chinaDay')
      const dayKey = chinaDayKey(t)
      financeId =
        require('./adminService').addFinance({
          entryType: 'cost',
          category: 'promoter_payout',
          amountCent: Number(row.amount_cent || 0),
          refType: 'promoter_settlement',
          refId: String(sid),
          note: `推广结算#${sid} 用户${row.user_id} ${METHOD_LABEL[row.method] || row.method}`,
          day: dayKey,
          createdAt: t,
        }) || 0
    } catch (e) {
      return { ok: false, msg: `财务入账失败：${(e && e.message) || e}` }
    }
  }
  d.prepare(
    `UPDATE promoter_settlement
     SET status='paid', settle_at=?, operator=?, finance_id=?, updated_at=?
     WHERE id=?`
  ).run(t, String(operator || 'admin').slice(0, 64), Number(financeId || 0), now(), sid)
  return { ok: true, item: getSettlement(sid), financeId: Number(financeId || 0) }
}

module.exports = {
  ensureSchema,
  ensureSettlementSchema,
  getByUserId,
  listPromoters,
  searchUsers,
  upsertPromoter,
  unbindPromoter,
  listInvitees,
  listValidInviteDaily,
  listPartnerDownlines,
  partnerOpsSummary,
  isCampusPartner,
  accessForUser,
  clientDashboard,
  clientSetDownlineCommission,
  clientApplyWithdraw,
  walletSnapshot,
  applySettlement,
  getSettlement,
  listSettlements,
  updateSettlementStatus,
  markSettlementPaid,
  METHOD_LABEL,
  SETTLE_STATUS_LABEL,
  C_END_COMMISSION_MAX_PCT,
  WITHDRAW_MIN_CENT,
}
