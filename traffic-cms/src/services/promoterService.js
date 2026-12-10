/**
 * 校园合伙人（推广用户）：运营台绑定真实用户，配置推广单价与二级分佣。
 * 邀请关系仍走 user_account.inviter_id + invite_event（首签 confirmed = 有效用户）；
 * 本表做身份标记、单价/分佣与结算；earn_ledger 幂等记账每天应得 / 累计应付。
 *
 * 树深度（佣金归因，相对合伙人）：
 *   depth1 = 合伙人直邀；depth2 = L1 再邀；depth3 = L2 再邀（末端用户，不可再向下计佣）。
 */
const dbMod = require('../db')
const mediaUrl = require('../mediaUrl')
const { formatChinaDateTime, chinaDayKey } = require('./chinaDay')

let ready = false
let earnReady = false

function db() {
  return dbMod.open()
}

function now() {
  return dbMod.nowIso()
}

function clampBp(v, fallback = 0) {
  const n = Math.round(Number(v))
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.min(10000, n))
}

function clampCent(v, fallback = 0) {
  const n = Math.round(Number(v))
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.min(100000000, n))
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
        l1_commission_bp INTEGER NOT NULL DEFAULT 0,
        l2_commission_bp INTEGER NOT NULL DEFAULT 0,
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
          l1_commission_bp INTEGER NOT NULL DEFAULT 0,
          l2_commission_bp INTEGER NOT NULL DEFAULT 0,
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
    dbMod.addColumnIfMissing(d, 'user_promoter', 'l1_commission_bp', 'INT NOT NULL DEFAULT 0', 'INTEGER NOT NULL DEFAULT 0')
    dbMod.addColumnIfMissing(d, 'user_promoter', 'l2_commission_bp', 'INT NOT NULL DEFAULT 0', 'INTEGER NOT NULL DEFAULT 0')
  } catch (e) {
    console.warn('[promoter] addCols', e && e.message)
  }
  ready = true
}

function ensureEarnSchema() {
  ensureSchema()
  if (earnReady) return
  const d = db()
  try {
    d.exec(`
      CREATE TABLE IF NOT EXISTS promoter_earn_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        partner_user_id INTEGER NOT NULL,
        invitee_id INTEGER NOT NULL,
        depth INTEGER NOT NULL DEFAULT 1,
        recruiter_id INTEGER NOT NULL DEFAULT 0,
        l1_user_id INTEGER NOT NULL DEFAULT 0,
        l2_user_id INTEGER NOT NULL DEFAULT 0,
        day_key VARCHAR(16) NOT NULL DEFAULT '',
        unit_price_cent INTEGER NOT NULL DEFAULT 0,
        partner_earn_cent INTEGER NOT NULL DEFAULT 0,
        l1_earn_cent INTEGER NOT NULL DEFAULT 0,
        l2_earn_cent INTEGER NOT NULL DEFAULT 0,
        confirmed_at VARCHAR(40) NOT NULL DEFAULT '',
        created_at VARCHAR(40) NOT NULL DEFAULT '',
        UNIQUE (partner_user_id, invitee_id)
      )
    `)
  } catch (_) {
    try {
      d.exec(`
        CREATE TABLE IF NOT EXISTS promoter_earn_ledger (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          partner_user_id INTEGER NOT NULL,
          invitee_id INTEGER NOT NULL,
          depth INTEGER NOT NULL DEFAULT 1,
          recruiter_id INTEGER NOT NULL DEFAULT 0,
          l1_user_id INTEGER NOT NULL DEFAULT 0,
          l2_user_id INTEGER NOT NULL DEFAULT 0,
          day_key TEXT NOT NULL DEFAULT '',
          unit_price_cent INTEGER NOT NULL DEFAULT 0,
          partner_earn_cent INTEGER NOT NULL DEFAULT 0,
          l1_earn_cent INTEGER NOT NULL DEFAULT 0,
          l2_earn_cent INTEGER NOT NULL DEFAULT 0,
          confirmed_at TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT '',
          UNIQUE (partner_user_id, invitee_id)
        )
      `)
    } catch (e) {
      console.warn('[promoter] earn schema', e && e.message)
    }
  }
  try {
    d.exec(`CREATE INDEX IF NOT EXISTS idx_promoter_earn_partner_day ON promoter_earn_ledger(partner_user_id, day_key)`)
    d.exec(`CREATE INDEX IF NOT EXISTS idx_promoter_earn_invitee ON promoter_earn_ledger(invitee_id)`)
  } catch (_) {}
  earnReady = true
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

function mapPromoterRow(row, user, stats) {
  const brief = mapUserBrief(user) || { id: row.user_id }
  const unitPriceCent = clampCent(row.unit_price_cent, 0)
  const l1Bp = clampBp(row.l1_commission_bp, 0)
  const l2Bp = clampBp(row.l2_commission_bp, 0)
  const base = {
    userId: Number(row.user_id),
    realName: row.real_name || '',
    school: row.school || '',
    region: row.region || '',
    campus: row.campus || '',
    note: row.note || '',
    status: row.status || 'on',
    unitPriceCent,
    unitPriceYuan: Number((unitPriceCent / 100).toFixed(2)),
    l1CommissionBp: l1Bp,
    l2CommissionBp: l2Bp,
    l1CommissionPercent: Number((l1Bp / 100).toFixed(2)),
    l2CommissionPercent: Number((l2Bp / 100).toFixed(2)),
    boundAt: formatChinaDateTime(row.bound_at) || row.bound_at || '',
    updatedAt: formatChinaDateTime(row.updated_at) || row.updated_at || '',
    user: brief,
    inviteCode: brief.inviteCode || '',
    nickName: brief.nickName || '',
    avatarUrl: brief.avatarUrl || '',
  }
  if (stats) Object.assign(base, stats)
  return base
}

/** 解析被邀请人相对某校园合伙人的佣金深度；无归属则 null */
function resolvePartnerAttribution(inviteeId) {
  ensureSchema()
  const uid = Number(inviteeId)
  if (!uid) return null
  const d = db()
  const invitee = d.prepare(`SELECT id, inviter_id FROM user_account WHERE id=?`).get(uid)
  if (!invitee || !Number(invitee.inviter_id || 0)) return null

  const inviterId = Number(invitee.inviter_id)
  const p1 = d.prepare(`SELECT user_id, status FROM user_promoter WHERE user_id=?`).get(inviterId)
  if (p1 && p1.status !== 'off') {
    return {
      partnerUserId: inviterId,
      depth: 1,
      recruiterId: inviterId,
      l1UserId: 0,
      l2UserId: 0,
    }
  }

  const l1 = d.prepare(`SELECT id, inviter_id FROM user_account WHERE id=?`).get(inviterId)
  if (!l1 || !Number(l1.inviter_id || 0)) return null
  const grandId = Number(l1.inviter_id)
  const p2 = d.prepare(`SELECT user_id, status FROM user_promoter WHERE user_id=?`).get(grandId)
  if (p2 && p2.status !== 'off') {
    return {
      partnerUserId: grandId,
      depth: 2,
      recruiterId: inviterId,
      l1UserId: inviterId,
      l2UserId: 0,
    }
  }

  const mid = d.prepare(`SELECT id, inviter_id FROM user_account WHERE id=?`).get(grandId)
  if (!mid || !Number(mid.inviter_id || 0)) return null
  const rootId = Number(mid.inviter_id)
  const p3 = d.prepare(`SELECT user_id, status FROM user_promoter WHERE user_id=?`).get(rootId)
  if (p3 && p3.status !== 'off') {
    // L2 再邀的末端用户：计有效用户与分佣，但其下级不再归因
    return {
      partnerUserId: rootId,
      depth: 3,
      recruiterId: inviterId,
      l1UserId: grandId,
      l2UserId: inviterId,
    }
  }
  return null
}

function splitEarnCents(unitPriceCent, depth, l1Bp, l2Bp) {
  const unit = clampCent(unitPriceCent, 0)
  let l1 = 0
  let l2 = 0
  if (depth === 2) {
    l1 = Math.floor((unit * clampBp(l1Bp)) / 10000)
  } else if (depth >= 3) {
    l2 = Math.floor((unit * clampBp(l2Bp)) / 10000)
    l1 = Math.floor((unit * clampBp(l1Bp)) / 10000)
    if (l1 + l2 > unit) {
      // 优先保证二级分佣，再压缩一级
      l1 = Math.max(0, unit - l2)
    }
  }
  const partner = Math.max(0, unit - l1 - l2)
  return { unitPriceCent: unit, partnerEarnCent: partner, l1EarnCent: l1, l2EarnCent: l2 }
}

/**
 * 首签确认后幂等记账。可对历史 confirmed 事件补跑。
 * @returns {{ ok:boolean, skipped?:boolean, item?:object, msg?:string }}
 */
function recordEarnForInvitee(inviteeId, { confirmedAt = '', dayKey = '' } = {}) {
  ensureEarnSchema()
  const uid = Number(inviteeId)
  if (!uid) return { ok: false, msg: '缺少用户' }
  const d = db()
  const attr = resolvePartnerAttribution(uid)
  if (!attr) return { ok: false, skipped: true, msg: '不在合伙人权树内' }

  const exists = d
    .prepare(`SELECT id FROM promoter_earn_ledger WHERE partner_user_id=? AND invitee_id=?`)
    .get(attr.partnerUserId, uid)
  if (exists) return { ok: true, skipped: true, already: true }

  const partner = d.prepare(`SELECT * FROM user_promoter WHERE user_id=?`).get(attr.partnerUserId)
  if (!partner || partner.status === 'off') return { ok: false, skipped: true, msg: '合伙人已停用' }

  const ev = d.prepare(`SELECT * FROM invite_event WHERE invitee_id=?`).get(uid)
  if (ev && String(ev.status) !== 'confirmed') {
    return { ok: false, skipped: true, msg: '邀请尚未有效（待首签）' }
  }

  const confAt = String(confirmedAt || (ev && ev.confirmed_at) || now())
  const dk = String(dayKey || (ev && ev.confirmed_at && chinaDayKey(ev.confirmed_at)) || chinaDayKey(confAt) || chinaDayKey())
  const split = splitEarnCents(
    partner.unit_price_cent,
    attr.depth,
    partner.l1_commission_bp,
    partner.l2_commission_bp
  )
  const t = now()
  try {
    const info = d
      .prepare(
        `INSERT OR IGNORE INTO promoter_earn_ledger
         (partner_user_id, invitee_id, depth, recruiter_id, l1_user_id, l2_user_id, day_key,
          unit_price_cent, partner_earn_cent, l1_earn_cent, l2_earn_cent, confirmed_at, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        attr.partnerUserId,
        uid,
        attr.depth,
        attr.recruiterId,
        attr.l1UserId,
        attr.l2UserId,
        dk,
        split.unitPriceCent,
        split.partnerEarnCent,
        split.l1EarnCent,
        split.l2EarnCent,
        confAt,
        t
      )
    if (!info.changes) return { ok: true, skipped: true, already: true }
  } catch (e) {
    return { ok: false, msg: (e && e.message) || '记账失败' }
  }
  return {
    ok: true,
    item: {
      partnerUserId: attr.partnerUserId,
      inviteeId: uid,
      depth: attr.depth,
      dayKey: dk,
      ...split,
    },
  }
}

/** 合伙人维度补齐历史有效用户记账 */
function backfillPartnerEarns(partnerUserId) {
  ensureEarnSchema()
  const pid = Number(partnerUserId)
  if (!pid) return { ok: false, msg: '缺少合伙人' }
  const d = db()
  // 直邀 L1
  const l1Ids = d
    .prepare(`SELECT id FROM user_account WHERE inviter_id=?`)
    .all(pid)
    .map((r) => Number(r.id))
  const l2Ids = []
  l1Ids.forEach((l1) => {
    d.prepare(`SELECT id FROM user_account WHERE inviter_id=?`)
      .all(l1)
      .forEach((r) => l2Ids.push(Number(r.id)))
  })
  const l3Ids = []
  l2Ids.forEach((l2) => {
    d.prepare(`SELECT id FROM user_account WHERE inviter_id=?`)
      .all(l2)
      .forEach((r) => l3Ids.push(Number(r.id)))
  })
  const candidates = [...new Set([...l1Ids, ...l2Ids, ...l3Ids])]
  let inserted = 0
  let skipped = 0
  candidates.forEach((id) => {
    const ev = d.prepare(`SELECT status, confirmed_at FROM invite_event WHERE invitee_id=?`).get(id)
    if (!ev || String(ev.status) !== 'confirmed') {
      skipped += 1
      return
    }
    const r = recordEarnForInvitee(id, { confirmedAt: ev.confirmed_at || '' })
    if (r.ok && !r.skipped && !r.already) inserted += 1
    else skipped += 1
  })
  return { ok: true, candidates: candidates.length, inserted, skipped }
}

function getPartnerFinanceStats(partnerUserId, { dayKey = '' } = {}) {
  ensureEarnSchema()
  const pid = Number(partnerUserId)
  const d = db()
  const dk = String(dayKey || chinaDayKey())
  let validUserCount = 0
  let lifetimeEarnedCent = 0
  let todayEarnCent = 0
  let grossLifetimeCent = 0
  try {
    const row = d
      .prepare(
        `SELECT COUNT(*) AS n,
                COALESCE(SUM(partner_earn_cent),0) AS earned,
                COALESCE(SUM(unit_price_cent),0) AS gross
         FROM promoter_earn_ledger WHERE partner_user_id=?`
      )
      .get(pid)
    validUserCount = Number((row && row.n) || 0)
    lifetimeEarnedCent = Number((row && row.earned) || 0)
    grossLifetimeCent = Number((row && row.gross) || 0)
    todayEarnCent = Number(
      d
        .prepare(
          `SELECT COALESCE(SUM(partner_earn_cent),0) AS s FROM promoter_earn_ledger
           WHERE partner_user_id=? AND day_key=?`
        )
        .get(pid, dk).s || 0
    )
  } catch (_) {}

  let settledCent = 0
  let pendingSettleCent = 0
  try {
    settledCent = Number(
      d
        .prepare(
          `SELECT COALESCE(SUM(amount_cent),0) AS s FROM promoter_settlement
           WHERE user_id=? AND status='paid'`
        )
        .get(pid).s || 0
    )
    pendingSettleCent = Number(
      d
        .prepare(
          `SELECT COALESCE(SUM(amount_cent),0) AS s FROM promoter_settlement
           WHERE user_id=? AND status IN ('pending','approved')`
        )
        .get(pid).s || 0
    )
  } catch (_) {}

  const unpaidCent = Math.max(0, lifetimeEarnedCent - settledCent)
  return {
    validUserCount,
    todayDayKey: dk,
    todayEarnCent,
    todayEarnYuan: Number((todayEarnCent / 100).toFixed(2)),
    lifetimeEarnedCent,
    lifetimeEarnedYuan: Number((lifetimeEarnedCent / 100).toFixed(2)),
    grossLifetimeCent,
    grossLifetimeYuan: Number((grossLifetimeCent / 100).toFixed(2)),
    settledCent,
    settledYuan: Number((settledCent / 100).toFixed(2)),
    pendingSettleCent,
    pendingSettleYuan: Number((pendingSettleCent / 100).toFixed(2)),
    unpaidCent,
    unpaidYuan: Number((unpaidCent / 100).toFixed(2)),
  }
}

function listDailyEarns(partnerUserId, { days = 14 } = {}) {
  ensureEarnSchema()
  const pid = Number(partnerUserId)
  const n = Math.min(60, Math.max(1, Number(days) || 14))
  const rows = db()
    .prepare(
      `SELECT day_key,
              COUNT(*) AS valid_users,
              COALESCE(SUM(partner_earn_cent),0) AS partner_earn_cent,
              COALESCE(SUM(unit_price_cent),0) AS gross_cent
       FROM promoter_earn_ledger
       WHERE partner_user_id=?
       GROUP BY day_key
       ORDER BY day_key DESC
       LIMIT ?`
    )
    .all(pid, n)
  return rows.map((r) => ({
    dayKey: r.day_key,
    validUsers: Number(r.valid_users || 0),
    partnerEarnCent: Number(r.partner_earn_cent || 0),
    partnerEarnYuan: Number((Number(r.partner_earn_cent || 0) / 100).toFixed(2)),
    grossCent: Number(r.gross_cent || 0),
    grossYuan: Number((Number(r.gross_cent || 0) / 100).toFixed(2)),
  }))
}

function getByUserId(userId, { withStats = true } = {}) {
  ensureSchema()
  const uid = Number(userId)
  if (!uid) return null
  const row = db().prepare(`SELECT * FROM user_promoter WHERE user_id=?`).get(uid)
  if (!row) return null
  const user = db().prepare(`SELECT * FROM user_account WHERE id=?`).get(uid)
  let stats = null
  if (withStats) {
    try {
      backfillPartnerEarns(uid)
    } catch (_) {}
    stats = getPartnerFinanceStats(uid)
  }
  return mapPromoterRow(row, user, stats)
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
  // 附带邀请人数 + 分佣应付（懒补齐记账）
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
    try {
      backfillPartnerEarns(item.userId)
      const fin = getPartnerFinanceStats(item.userId)
      Object.assign(item, fin)
    } catch (_) {}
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

function normalizeCommissionPair(body = {}, prev = null) {
  const hasL1 =
    body.l1CommissionBp != null ||
    body.l1_commission_bp != null ||
    body.l1CommissionPercent != null ||
    body.l1_commission_percent != null
  const hasL2 =
    body.l2CommissionBp != null ||
    body.l2_commission_bp != null ||
    body.l2CommissionPercent != null ||
    body.l2_commission_percent != null
  let l1Bp = prev ? clampBp(prev.l1_commission_bp, 0) : 0
  let l2Bp = prev ? clampBp(prev.l2_commission_bp, 0) : 0
  if (hasL1) {
    if (body.l1CommissionBp != null || body.l1_commission_bp != null) {
      l1Bp = clampBp(body.l1CommissionBp != null ? body.l1CommissionBp : body.l1_commission_bp, 0)
    } else {
      l1Bp = clampBp(
        Number(body.l1CommissionPercent != null ? body.l1CommissionPercent : body.l1_commission_percent) *
          100,
        0
      )
    }
  }
  if (hasL2) {
    if (body.l2CommissionBp != null || body.l2_commission_bp != null) {
      l2Bp = clampBp(body.l2CommissionBp != null ? body.l2CommissionBp : body.l2_commission_bp, 0)
    } else {
      l2Bp = clampBp(
        Number(body.l2CommissionPercent != null ? body.l2CommissionPercent : body.l2_commission_percent) *
          100,
        0
      )
    }
  }
  if (l1Bp + l2Bp > 10000) {
    return { ok: false, msg: '一级+二级分佣比例合计不能超过 100%' }
  }
  return { ok: true, l1Bp, l2Bp }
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
  const exists = d.prepare(`SELECT * FROM user_promoter WHERE user_id=?`).get(uid)

  let unitPriceCent = exists ? clampCent(exists.unit_price_cent, 0) : 0
  if (
    body.unitPriceCent != null ||
    body.unit_price_cent != null ||
    body.unitPriceYuan != null ||
    body.unit_price_yuan != null
  ) {
    if (body.unitPriceCent != null || body.unit_price_cent != null) {
      unitPriceCent = clampCent(
        body.unitPriceCent != null ? body.unitPriceCent : body.unit_price_cent,
        0
      )
    } else {
      unitPriceCent = clampCent(
        Number(body.unitPriceYuan != null ? body.unitPriceYuan : body.unit_price_yuan) * 100,
        0
      )
    }
  }
  const pair = normalizeCommissionPair(body, exists)
  if (!pair.ok) return pair

  if (exists) {
    d.prepare(
      `UPDATE user_promoter
       SET real_name=?, school=?, region=?, campus=?, note=?, status=?,
           unit_price_cent=?, l1_commission_bp=?, l2_commission_bp=?, updated_at=?
       WHERE user_id=?`
    ).run(
      realName,
      school,
      region,
      campus,
      note,
      status,
      unitPriceCent,
      pair.l1Bp,
      pair.l2Bp,
      t,
      uid
    )
  } else {
    d.prepare(
      `INSERT INTO user_promoter
       (user_id, real_name, school, region, campus, note, status,
        unit_price_cent, l1_commission_bp, l2_commission_bp, bound_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      uid,
      realName,
      school,
      region,
      campus,
      note,
      status,
      unitPriceCent,
      pair.l1Bp,
      pair.l2Bp,
      t,
      t
    )
  }
  return { ok: true, item: getByUserId(uid) }
}

/** C 端 / 运营台：仅更新分佣比例 */
function updateCommissionRates(userId, body = {}) {
  ensureSchema()
  const uid = Number(userId)
  if (!uid) return { ok: false, msg: '缺少用户 ID' }
  const d = db()
  const row = d.prepare(`SELECT * FROM user_promoter WHERE user_id=?`).get(uid)
  if (!row) return { ok: false, msg: '你还不是校园合伙人' }
  if (row.status === 'off') return { ok: false, msg: '校园合伙人已停用' }
  const pair = normalizeCommissionPair(body, row)
  if (!pair.ok) return pair
  d.prepare(
    `UPDATE user_promoter SET l1_commission_bp=?, l2_commission_bp=?, updated_at=? WHERE user_id=?`
  ).run(pair.l1Bp, pair.l2Bp, now(), uid)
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

function mapSettlement(row, user) {
  if (!row) return null
  const brief = user ? mapUserBrief(user) : null
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    amountCent: Number(row.amount_cent || 0),
    amountYuan: Number(((Number(row.amount_cent || 0) || 0) / 100).toFixed(2)),
    method: row.method || 'wechat',
    methodLabel: METHOD_LABEL[row.method] || row.method || '—',
    status: row.status || 'pending',
    statusLabel: SETTLE_STATUS_LABEL[row.status] || row.status || '—',
    applyAt: formatChinaDateTime(row.apply_at) || row.apply_at || '',
    settleAt: formatChinaDateTime(row.settle_at) || row.settle_at || '',
    periodFrom: row.period_from || '',
    periodTo: row.period_to || '',
    inviteCountSnapshot: Number(row.invite_count_snapshot || 0),
    validInviteSnapshot: Number(row.valid_invite_snapshot || 0),
    unitPriceCent: Number(row.unit_price_cent || 0),
    note: row.note || '',
    rejectReason: row.reject_reason || '',
    operator: row.operator || '',
    financeId: Number(row.finance_id || 0),
    createdAt: formatChinaDateTime(row.created_at) || row.created_at || '',
    updatedAt: formatChinaDateTime(row.updated_at) || row.updated_at || '',
    user: brief,
    nickName: (brief && brief.nickName) || '',
    avatarUrl: (brief && brief.avatarUrl) || '',
  }
}

function applySettlement(body = {}) {
  ensureSettlementSchema()
  ensureEarnSchema()
  const uid = Number(body.userId || body.user_id || 0)
  if (!uid) return { ok: false, msg: '缺少用户 ID' }
  const d = db()
  const user = d.prepare(`SELECT * FROM user_account WHERE id=?`).get(uid)
  if (!user) return { ok: false, msg: '用户不存在' }
  const promoter = d.prepare(`SELECT * FROM user_promoter WHERE user_id=?`).get(uid)
  if (!promoter) return { ok: false, msg: '请先将该用户绑定为校园合伙人' }
  if (promoter.status === 'off') return { ok: false, msg: '校园合伙人已停用，不可结算' }

  let risk = null
  try {
    risk = require('./riskService').scoreUser(uid)
  } catch (_) {}
  if (risk && risk.level === 'high') {
    return {
      ok: false,
      msg: `该用户风险等级为「高风险」，禁止结算。命中：${(risk.factors || [])
        .map((f) => f.title)
        .slice(0, 3)
        .join('、')}`,
      risk,
    }
  }

  const amountCent = Math.round(
    Number(body.amountCent != null ? body.amountCent : Number(body.amountYuan || 0) * 100)
  )
  if (!Number.isFinite(amountCent) || amountCent <= 0) return { ok: false, msg: '结算金额须大于 0' }
  if (amountCent > 50000000) return { ok: false, msg: '单笔金额过大，请拆分' }

  const method = ['wechat', 'alipay', 'bank', 'cash', 'other'].includes(body.method)
    ? body.method
    : 'wechat'
  const t = now()
  try {
    backfillPartnerEarns(uid)
  } catch (_) {}
  const fin = getPartnerFinanceStats(uid)
  let inviteCount = 0
  try {
    inviteCount = d.prepare(`SELECT COUNT(*) AS n FROM user_account WHERE inviter_id=?`).get(uid).n
  } catch (_) {}
  const validInvite = Number(fin.validUserCount || 0)
  const unitPriceCent =
    body.unitPriceCent != null || body.unit_price_cent != null
      ? clampCent(body.unitPriceCent != null ? body.unitPriceCent : body.unit_price_cent, 0)
      : clampCent(promoter.unit_price_cent, 0)

  // markPaid=true / status=paid：运营手工录入已结算（非自动打款）
  const wantPaid =
    body.markPaid === true ||
    body.mark_paid === true ||
    String(body.status || '').toLowerCase() === 'paid' ||
    String(body.entryMode || body.entry_mode || '') === 'manual_paid'
  const settleAtRaw = String(body.settleAt || body.settle_at || '').trim()
  const applyAt = settleAtRaw || t

  const info = d
    .prepare(
      `INSERT INTO promoter_settlement
       (user_id, amount_cent, method, status, apply_at, settle_at, period_from, period_to,
        invite_count_snapshot, valid_invite_snapshot, unit_price_cent, note, reject_reason,
        operator, finance_id, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'',?,0,?,?)`
    )
    .run(
      uid,
      amountCent,
      method,
      wantPaid ? 'approved' : 'pending',
      applyAt,
      '',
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
  if (wantPaid) {
    const paid = markSettlementPaid(id, {
      operator: body.operator || 'admin',
      settleAt: settleAtRaw || t,
    })
    if (!paid.ok) return paid
    return { ok: true, item: paid.item, risk, finance: fin }
  }
  return { ok: true, item: getSettlement(id), risk, finance: fin }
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

/** 合伙人下级树（最多两级招募人 + 其末端有效用户统计） */
function listDownlines(partnerUserId, { page = 1, pageSize = 50 } = {}) {
  ensureEarnSchema()
  const pid = Number(partnerUserId)
  const d = db()
  const ps = Math.min(100, Math.max(5, Number(pageSize) || 50))
  const pg = Math.max(1, Number(page) || 1)
  const l1rows = d
    .prepare(
      `SELECT u.id, u.nick_name, u.avatar_url, u.invite_code, u.openid, u.status, u.created_at,
              ie.status AS invite_status, ie.confirmed_at
       FROM user_account u
       LEFT JOIN invite_event ie ON ie.invitee_id=u.id
       WHERE u.inviter_id=?
       ORDER BY u.id DESC`
    )
    .all(pid)
  const total = l1rows.length
  const slice = l1rows.slice((pg - 1) * ps, pg * ps)
  const list = slice.map((l1) => {
    const l2rows = d
      .prepare(
        `SELECT u.id, u.nick_name, u.avatar_url, u.invite_code, u.status, u.created_at,
                ie.status AS invite_status, ie.confirmed_at
         FROM user_account u
         LEFT JOIN invite_event ie ON ie.invitee_id=u.id
         WHERE u.inviter_id=?
         ORDER BY u.id DESC
         LIMIT 50`
      )
      .all(l1.id)
    const l2Valid = l2rows.filter((x) => String(x.invite_status) === 'confirmed').length
    let tipValid = 0
    l2rows.forEach((l2) => {
      tipValid += d
        .prepare(
          `SELECT COUNT(*) AS n FROM invite_event WHERE inviter_id=? AND status='confirmed'`
        )
        .get(l2.id).n
    })
    return {
      level: 1,
      userId: Number(l1.id),
      nickName: String(l1.nick_name || '').trim() || '未设置昵称',
      avatarUrl: mediaUrl.adminDisplayUrl(l1.avatar_url) || '',
      inviteCode: l1.invite_code || '',
      status: l1.status || 'active',
      inviteStatus: l1.invite_status || '',
      inviteStatusLabel: l1.invite_status === 'confirmed' ? '有效' : '待首签',
      registeredAt: formatChinaDateTime(l1.created_at) || l1.created_at || '',
      confirmedAt: formatChinaDateTime(l1.confirmed_at) || l1.confirmed_at || '',
      l2Count: l2rows.length,
      l2ValidCount: l2Valid,
      tipValidCount: tipValid,
      children: l2rows.map((l2) => ({
        level: 2,
        userId: Number(l2.id),
        nickName: String(l2.nick_name || '').trim() || '未设置昵称',
        avatarUrl: mediaUrl.adminDisplayUrl(l2.avatar_url) || '',
        inviteCode: l2.invite_code || '',
        status: l2.status || 'active',
        inviteStatus: l2.invite_status || '',
        inviteStatusLabel: l2.invite_status === 'confirmed' ? '有效' : '待首签',
        registeredAt: formatChinaDateTime(l2.created_at) || l2.created_at || '',
        confirmedAt: formatChinaDateTime(l2.confirmed_at) || l2.confirmed_at || '',
      })),
    }
  })
  return { total, page: pg, pageSize: ps, list }
}

function listEarnLedger(partnerUserId, { page = 1, pageSize = 30, dayKey = '' } = {}) {
  ensureEarnSchema()
  const pid = Number(partnerUserId)
  const d = db()
  const where = [`partner_user_id=?`]
  const args = [pid]
  if (dayKey) {
    where.push(`day_key=?`)
    args.push(String(dayKey))
  }
  const w = `WHERE ${where.join(' AND ')}`
  const ps = Math.min(100, Math.max(5, Number(pageSize) || 30))
  const pg = Math.max(1, Number(page) || 1)
  const total = d.prepare(`SELECT COUNT(*) AS n FROM promoter_earn_ledger ${w}`).get(...args).n
  const rows = d
    .prepare(
      `SELECT e.*, u.nick_name, u.avatar_url, u.invite_code
       FROM promoter_earn_ledger e
       LEFT JOIN user_account u ON u.id=e.invitee_id
       ${w}
       ORDER BY e.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...args, ps, (pg - 1) * ps)
  return {
    total,
    page: pg,
    pageSize: ps,
    list: rows.map((r) => ({
      id: Number(r.id),
      partnerUserId: Number(r.partner_user_id),
      inviteeId: Number(r.invitee_id),
      nickName: String(r.nick_name || '').trim() || '未设置昵称',
      avatarUrl: mediaUrl.adminDisplayUrl(r.avatar_url) || '',
      inviteCode: r.invite_code || '',
      depth: Number(r.depth || 1),
      depthLabel: Number(r.depth) === 1 ? '直邀' : Number(r.depth) === 2 ? '一级下级拉新' : '二级下级拉新',
      recruiterId: Number(r.recruiter_id || 0),
      l1UserId: Number(r.l1_user_id || 0),
      l2UserId: Number(r.l2_user_id || 0),
      dayKey: r.day_key || '',
      unitPriceCent: Number(r.unit_price_cent || 0),
      partnerEarnCent: Number(r.partner_earn_cent || 0),
      partnerEarnYuan: Number((Number(r.partner_earn_cent || 0) / 100).toFixed(2)),
      l1EarnCent: Number(r.l1_earn_cent || 0),
      l2EarnCent: Number(r.l2_earn_cent || 0),
      confirmedAt: formatChinaDateTime(r.confirmed_at) || r.confirmed_at || '',
      createdAt: formatChinaDateTime(r.created_at) || r.created_at || '',
    })),
  }
}

/** C 端校园合伙人看板 */
function clientSummary(userId) {
  ensureSchema()
  const uid = Number(userId)
  const row = db().prepare(`SELECT * FROM user_promoter WHERE user_id=?`).get(uid)
  if (!row || row.status === 'off') {
    return { isPartner: false, enabled: false }
  }
  try {
    backfillPartnerEarns(uid)
  } catch (_) {}
  const item = getByUserId(uid)
  const daily = listDailyEarns(uid, { days: 7 })
  const downlines = listDownlines(uid, { page: 1, pageSize: 20 })
  return {
    isPartner: true,
    enabled: true,
    partner: item,
    daily,
    downlineTotal: downlines.total,
    downlines: downlines.list,
  }
}

module.exports = {
  ensureSchema,
  ensureSettlementSchema,
  ensureEarnSchema,
  getByUserId,
  listPromoters,
  searchUsers,
  upsertPromoter,
  updateCommissionRates,
  unbindPromoter,
  listInvitees,
  listDownlines,
  listEarnLedger,
  listDailyEarns,
  getPartnerFinanceStats,
  resolvePartnerAttribution,
  recordEarnForInvitee,
  backfillPartnerEarns,
  clientSummary,
  applySettlement,
  getSettlement,
  listSettlements,
  updateSettlementStatus,
  markSettlementPaid,
  METHOD_LABEL,
  SETTLE_STATUS_LABEL,
}
