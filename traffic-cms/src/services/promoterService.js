/**
 * 校园合伙人（运营台亦称推广用户）：绑定真实用户身份，配置推广单价 / 二级佣金。
 * 邀请关系仍走 user_account.inviter_id + invite_event；本表做身份标记、单价与佣金配置。
 *
 * 约定：
 * - 有效用户 = invite_event.status='confirmed'（受邀人已完成首签）
 * - 【仅合伙人参与分佣】只有 user_promoter 且 status='on' 的节点可计佣；
 *   纯邀请关系不计钱。非合伙人邀请再多也是 ¥0（不可提现、不可申请结算）。
 * - 计佣基数：该合伙人作为 inviter 的 confirmed 有效用户数 × 其有效单价
 *   （不把非合伙人下级的邀请「上翻」给上级；上级只拿自己直邀有效用户）
 * - 下线佣金比例 l1/l2：运营配置；当前入账仍按「有效人数×单价」
 * - 归因深度硬顶 2 层（PARTNER_ATTR_MAX_DEPTH）：
 *   相对根合伙人 A：A→B = L1，B→C = L2；C 再往下不计为 A 的下线（无 L3+）
 * - partner_tier='l1'（一级合伙人标记）：对邀请人侧不按「二级」计，且打断上级 L2 链
 * - C 端小程序合伙人数据门户默认关闭；计佣/下线仅运营台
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
        partner_tier VARCHAR(16) NOT NULL DEFAULT '',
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
          partner_tier TEXT NOT NULL DEFAULT '',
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
    dbMod.addColumnIfMissing(d, 'user_promoter', 'partner_tier', "VARCHAR(16) NOT NULL DEFAULT ''", "TEXT NOT NULL DEFAULT ''")
  } catch (e) {
    console.warn('[promoter] add columns', e && e.message)
  }
  ready = true
}

function normalizePartnerTier(v) {
  const s = String(v || '')
    .trim()
    .toLowerCase()
  if (s === 'l1' || s === '1' || s === '一级' || s === '一级合伙人') return 'l1'
  return ''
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
    partnerTier: normalizePartnerTier(row.partner_tier),
    isL1Partner: normalizePartnerTier(row.partner_tier) === 'l1',
    partnerTierLabel: normalizePartnerTier(row.partner_tier) === 'l1' ? '一级合伙人' : '校园合伙人',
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
  const hasTier =
    body.partnerTier != null ||
    body.partner_tier != null ||
    body.isL1Partner != null ||
    body.is_l1_partner != null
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
  let tierIn = null
  if (hasTier) {
    if (body.isL1Partner === true || body.isL1Partner === 1 || body.isL1Partner === '1' || body.is_l1_partner) {
      tierIn = 'l1'
    } else if (body.isL1Partner === false || body.isL1Partner === 0 || body.isL1Partner === '0') {
      tierIn = ''
    } else {
      tierIn = normalizePartnerTier(body.partnerTier != null ? body.partnerTier : body.partner_tier)
    }
  }
  const exists = d.prepare(`SELECT * FROM user_promoter WHERE user_id=?`).get(uid)
  const unitPriceCent = parsedUnit != null ? parsedUnit : clampCent(exists && exists.unit_price_cent)
  const l1Pct = l1 != null ? l1 : clampPct(exists && exists.l1_commission_pct)
  const l2Pct = l2 != null ? l2 : clampPct(exists && exists.l2_commission_pct)
  const partnerTier = tierIn != null ? tierIn : normalizePartnerTier(exists && exists.partner_tier)
  if (l1Pct + l2Pct > 100) {
    return { ok: false, msg: '一级+二级佣金比例合计不能超过 100%' }
  }
  // 允许已被邀请的用户标记为一级合伙人；不改 inviter_id，只改归因层
  if (exists) {
    d.prepare(
      `UPDATE user_promoter
       SET real_name=?, school=?, region=?, campus=?, note=?, status=?,
           unit_price_cent=?, l1_commission_pct=?, l2_commission_pct=?, partner_tier=?, updated_at=?
       WHERE user_id=?`
    ).run(realName, school, region, campus, note, status, unitPriceCent, l1Pct, l2Pct, partnerTier, t, uid)
  } else {
    d.prepare(
      `INSERT INTO user_promoter
       (user_id, real_name, school, region, campus, note, status,
        unit_price_cent, l1_commission_pct, l2_commission_pct, partner_tier, bound_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(uid, realName, school, region, campus, note, status, unitPriceCent, l1Pct, l2Pct, partnerTier, t, t)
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

/**
 * 一级 / 二级合伙人下线（邀请链上亦为启用中校园合伙人）。
 * 深度定义（相对根用户，硬顶 PARTNER_ATTR_MAX_DEPTH=2）：
 * - L1：根直邀的合伙人（A→B）
 * - L2：L1 直邀的合伙人（B→C），且仅当该 L1 未标 partner_tier=一级合伙人
 * - 不存在 L3：即使 C 再邀 D（合伙人），也不计入根的下线名单
 * 一级合伙人标记（partner_tier）：该节点对邀请人不按二级计，并打断上级 L2 展开。
 */
function listPartnerDownlines(userId) {
  ensureSchema()
  const uid = Number(userId)
  const maxDepth = PARTNER_ATTR_MAX_DEPTH
  if (!uid) {
    return {
      l1: [],
      l2: [],
      l1Count: 0,
      l2Count: 0,
      chainBreakL1Ids: [],
      maxDepth,
      depthDefinition: { L1: 'A→B 直属合伙人', L2: 'B→C（经未打断的 L1）', L3plus: '不计' },
    }
  }
  const d = db()
  let l1Ids = []
  try {
    l1Ids = d
      .prepare(
        `SELECT u.id
         FROM user_account u
         INNER JOIN user_promoter p ON p.user_id=u.id
         WHERE u.inviter_id=? AND IFNULL(p.status,'on')='on'
         ORDER BY u.id DESC`
      )
      .all(uid)
      .map((r) => Number(r.id))
  } catch (_) {
    l1Ids = []
  }
  const l1 = l1Ids
    .map((id) => {
      const item = getByUserId(id)
      if (!item) return null
      const depth = resolvePartnerAttributionDepth(uid, id)
      if (depth !== 1) return null
      return {
        ...item,
        attributionDepth: 1,
        attributionLayer: 'L1',
        attributionNote: item.isL1Partner
          ? 'L1·一级合伙人标记（不向邀请人计二级；下线不对上级计 L2）'
          : 'L1·直属合伙人下线（A→B）',
      }
    })
    .filter(Boolean)

  // 深度硬顶 2：只有未标「一级合伙人」的 L1 才展开一层为 L2；绝不继续下钻 L3
  const expandIds =
    maxDepth >= 2 ? l1.filter((x) => !x.isL1Partner).map((x) => Number(x.userId)) : []
  const chainBreakL1Ids = l1.filter((x) => x.isL1Partner).map((x) => Number(x.userId))
  let l2 = []
  if (expandIds.length && maxDepth >= 2) {
    try {
      const placeholders = expandIds.map(() => '?').join(',')
      const l2Rows = d
        .prepare(
          `SELECT u.id
           FROM user_account u
           INNER JOIN user_promoter p ON p.user_id=u.id
           WHERE u.inviter_id IN (${placeholders}) AND IFNULL(p.status,'on')='on'
           ORDER BY u.id DESC`
        )
        .all(...expandIds)
      l2 = l2Rows
        .map((r) => {
          const item = getByUserId(r.id)
          if (!item) return null
          const depth = resolvePartnerAttributionDepth(uid, r.id)
          // 超深或链断：丢弃（无 L3+）
          if (depth !== 2) return null
          // 对被标一级的节点：从本根的「二级名单」剔除（不按二级计）
          if (item.isL1Partner) {
            return null
          }
          return {
            ...item,
            attributionDepth: 2,
            attributionLayer: 'L2',
            attributionNote: 'L2·二级合伙人下线（B→C）；链止于此，无 L3',
          }
        })
        .filter(Boolean)
    } catch (_) {
      l2 = []
    }
  }
  return {
    l1,
    l2,
    l1Count: l1.length,
    l2Count: l2.length,
    chainBreakL1Ids,
    maxDepth,
    depthDefinition: {
      L1: '根→直属合伙人（A→B）',
      L2: '经未打断 L1 → 其直属合伙人（B→C）',
      L3plus: '不计（硬顶 2 层）',
    },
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
  const wallet = walletSnapshot(uid)
  const validN = Number(invitees.validInviteCount || daily.totalValid || 0)
  return {
    promoter,
    isCampusPartner: !!(promoter && promoter.status === 'on'),
    validInviteCount: validN,
    billableValidInviteCount: Number(wallet.billableValidInviteCount || 0),
    inviteCount: Number(invitees.inviteCount != null ? invitees.inviteCount : invitees.total || 0),
    /** 建议结算仅按「可计佣」钱包，非合伙人 / 停用 → 0 */
    suggestedSettleCent: Number(wallet.availableCent || 0),
    suggestedSettleYuan: Number(wallet.availableYuan || 0),
    partnerOnlyPay: true,
    wallet,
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

/** 历史常量：C 端曾可自改一层 ≤15%；现已只读，仅运营台可配 */
const C_END_COMMISSION_MAX_PCT = 15
/** 可提现余额须 ≥ 10 元（1000 分）方可申请 */
const WITHDRAW_MIN_CENT = 1000
/**
 * 合伙人下线归因最大深度（相对根节点的邀请跳数，仅计启用中合伙人节点）。
 * A→B = 1（L1），B→C = 2（L2）；禁止 L3+。
 */
const PARTNER_ATTR_MAX_DEPTH = 2

/**
 * 相对 rootUserId，计算 targetUserId 在「启用中合伙人」邀请链上的深度。
 * @returns {0|1|2|null} 0=自己；1=L1；2=L2；null=非链上 / 超深 / 非合伙人
 */
function resolvePartnerAttributionDepth(rootUserId, targetUserId) {
  ensureSchema()
  const root = Number(rootUserId)
  const target = Number(targetUserId)
  if (!root || !target) return null
  if (root === target) return 0
  if (!isBillablePartner(target)) return null
  const d = db()
  let cur = target
  let depth = 0
  const seen = new Set()
  while (cur && cur !== root && depth < PARTNER_ATTR_MAX_DEPTH + 2) {
    if (seen.has(cur)) return null
    seen.add(cur)
    let inviterId = 0
    try {
      const row = d.prepare(`SELECT inviter_id FROM user_account WHERE id=?`).get(cur)
      inviterId = Number((row && row.inviter_id) || 0)
    } catch (_) {
      return null
    }
    if (!inviterId) return null
    depth += 1
    if (inviterId === root) {
      return depth <= PARTNER_ATTR_MAX_DEPTH ? depth : null
    }
    // 中间节点必须是启用合伙人，否则链在归因意义上断开（不上翻）
    if (!isBillablePartner(inviterId) && inviterId !== root) return null
    cur = inviterId
  }
  return null
}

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
  const user = db().prepare(`SELECT id, status FROM user_account WHERE id=?`).get(uid)
  if (!user) return { ok: false, msg: '用户不存在', code: 401 }
  if (String(user.status || '') === 'banned') {
    return { ok: false, msg: '账号已封禁', code: 403 }
  }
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

/** 轻量身份快照：供 /me 角标等只读展示（不抛错） */
function partnerIdentity(userId) {
  ensureSchema()
  const uid = Number(userId)
  if (!uid) {
    return { isCampusPartner: false, isL1Partner: false, partnerTier: '', partnerTierLabel: '' }
  }
  try {
    const user = db().prepare(`SELECT status FROM user_account WHERE id=?`).get(uid)
    if (!user || String(user.status || '') === 'banned') {
      return { isCampusPartner: false, isL1Partner: false, partnerTier: '', partnerTierLabel: '' }
    }
    const row = db().prepare(`SELECT status, partner_tier FROM user_promoter WHERE user_id=?`).get(uid)
    if (!row || row.status !== 'on') {
      return { isCampusPartner: false, isL1Partner: false, partnerTier: '', partnerTierLabel: '' }
    }
    const tier = normalizePartnerTier(row.partner_tier)
    return {
      isCampusPartner: true,
      isL1Partner: tier === 'l1',
      partnerTier: tier,
      partnerTierLabel: tier === 'l1' ? '一级合伙人' : '校园合伙人',
    }
  } catch (_) {
    return { isCampusPartner: false, isL1Partner: false, partnerTier: '', partnerTierLabel: '' }
  }
}

function accessForUser(userId) {
  const r = requireActivePartner(userId)
  const id = partnerIdentity(userId)
  return {
    allowed: !!r.ok,
    isCampusPartner: !!r.ok,
    isL1Partner: !!id.isL1Partner,
    partnerTier: id.partnerTier || '',
    partnerTierLabel: r.ok ? id.partnerTierLabel || '校园合伙人' : '',
    /** C 端数据门户由小程序开关关闭；身份角标仍可用 */
    cendPortalEnabled: false,
    attrMaxDepth: PARTNER_ATTR_MAX_DEPTH,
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

/**
 * 是否可计佣的校园合伙人：必须绑定且启用。邀请 alone → false → ¥0。
 */
function isBillablePartner(userIdOrPromoter) {
  if (userIdOrPromoter && typeof userIdOrPromoter === 'object') {
    return !!(userIdOrPromoter.status === 'on' && Number(userIdOrPromoter.userId || userIdOrPromoter.user_id || 0))
  }
  const p = getByUserId(userIdOrPromoter)
  return !!(p && p.status === 'on')
}

/**
 * 合伙人应计佣金（分）。非合伙人恒为 0。
 * 公式：启用中合伙人 × 其作为 inviter 的 confirmed 数 × 其 unit_price_cent。
 * 不把非合伙人节点的下级邀请上翻给上级。
 */
function computePartnerEarnedCent(userId) {
  ensureSchema()
  const uid = Number(userId)
  if (!uid) {
    return {
      eligible: false,
      reason: 'no_user',
      unitPriceCent: 0,
      rawValidInviteCount: 0,
      billableValidInviteCount: 0,
      earnedCent: 0,
    }
  }
  const promoter = getByUserId(uid)
  const rawValidInviteCount = countValidInvites(uid)
  if (!promoter || promoter.status !== 'on') {
    return {
      eligible: false,
      reason: !promoter ? 'not_campus_partner' : 'partner_disabled',
      unitPriceCent: 0,
      rawValidInviteCount,
      billableValidInviteCount: 0,
      earnedCent: 0,
      partner: promoter || null,
    }
  }
  const unit = Number(promoter.unitPriceCent || 0)
  const billableValidInviteCount = rawValidInviteCount
  const earnedCent = Math.max(0, unit * billableValidInviteCount)
  return {
    eligible: true,
    reason: '',
    unitPriceCent: unit,
    rawValidInviteCount,
    billableValidInviteCount,
    earnedCent,
    partner: promoter,
  }
}

/**
 * A–E 链归因说明（产品核对用，不写库）。
 * 例：A(partner)→B→C,D；D→E；B/C/D 非合伙人 → B/C/D 全 ¥0；
 * 仅 A 可就其「直邀且 confirmed」的节点拿单价（如 B 首签）；C/D/E 的邀请人不付费。
 */
function explainChainAttributionExample() {
  return {
    chain: 'A(partner) → B → C,D; D → E',
    rule: 'only_campus_partner_earns',
    nodes: [
      {
        id: 'A',
        isCampusPartner: true,
        earnsWhen: 'B（或 A 直邀的其他人）confirmed；金额 = A.unit_price × A 的 confirmed 直邀数',
        earnsForCDOrE: false,
        note: '不因 B 非合伙而上翻拿 C/D；也不拿 E',
      },
      {
        id: 'B',
        isCampusPartner: false,
        earnedCent: 0,
        note: '即使邀请了 C/D 且他们 confirmed，未绑定合伙人 → ¥0',
      },
      {
        id: 'C',
        isCampusPartner: false,
        earnedCent: 0,
        note: '非合伙人 → ¥0',
      },
      {
        id: 'D',
        isCampusPartner: false,
        earnedCent: 0,
        note: '即使邀请了 E 且 confirmed，非合伙人 → ¥0',
      },
      {
        id: 'E',
        isCampusPartner: false,
        earnedCent: 0,
        note: '受邀人本身不因被邀请而获佣',
      },
    ],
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
  const accrual = computePartnerEarnedCent(uid)
  const unit = accrual.eligible ? Number(accrual.unitPriceCent || 0) : 0
  const validN = accrual.eligible ? Number(accrual.billableValidInviteCount || 0) : 0
  // 硬闸：非启用合伙人 earned 恒 0（客户端无法靠邀请数伪造可提现）
  const earnedCent = accrual.eligible ? Number(accrual.earnedCent || 0) : 0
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
  // 非合伙人：即便历史上误开过结算单，也不再产生「可提现」应计；available 按 0 应计钳制
  const availableCent = accrual.eligible
    ? Math.max(0, earnedCent - withdrawnCent - pendingCent)
    : 0
  return {
    eligible: !!accrual.eligible,
    eligibilityReason: accrual.reason || '',
    unitPriceCent: unit,
    unitPriceYuan: Number((unit / 100).toFixed(2)),
    /** 原始邀请 confirmed 数（展示用）；非合伙人仍可见邀请成绩但不计佣 */
    rawValidInviteCount: Number(accrual.rawValidInviteCount || 0),
    /** 计入佣金的有效用户数：仅启用合伙人 = raw，否则 0 */
    validInviteCount: validN,
    billableValidInviteCount: validN,
    earnedCent,
    earnedYuan: Number((earnedCent / 100).toFixed(2)),
    withdrawnCent: accrual.eligible ? withdrawnCent : Number(withdrawnCent || 0),
    withdrawnYuan: Number(((accrual.eligible ? withdrawnCent : withdrawnCent) / 100).toFixed(2)),
    pendingCent: accrual.eligible ? pendingCent : Number(pendingCent || 0),
    pendingYuan: Number(((accrual.eligible ? pendingCent : pendingCent) / 100).toFixed(2)),
    availableCent,
    availableYuan: Number((availableCent / 100).toFixed(2)),
    withdrawMinCent: WITHDRAW_MIN_CENT,
    withdrawMinYuan: Number((WITHDRAW_MIN_CENT / 100).toFixed(2)),
    canWithdraw: !!accrual.eligible && availableCent >= WITHDRAW_MIN_CENT,
    partnerOnlyPay: true,
  }
}

/** C 端大使看板（须为启用中的校园合伙人）；分成与规则只读 */
function clientDashboard(userId, { invitePage = 1, invitePageSize = 20, dailyDays = 30 } = {}) {
  const gate = requireActivePartner(userId)
  if (!gate.ok) return gate
  const uid = gate.uid
  const promoter = gate.item
  const today = todayValidStats(uid)
  const wallet = walletSnapshot(uid)
  const down = listPartnerDownlines(uid)
  const invitees = listInvitees(uid, { page: invitePage, pageSize: invitePageSize })
  const daily = listValidInviteDaily(uid, { days: dailyDays })
  const settlements = listSettlements({ userId: uid, page: 1, pageSize: 30 })
  const paidList = (settlements.list || []).filter((x) => x.settled || x.status === 'paid')
  const validList = Array.isArray(invitees.list)
    ? invitees.list.map((row) => ({
        userId: Number(row.id || row.userId || 0),
        nickName: row.nickName || '',
        avatarUrl: row.avatarUrl || '',
        inviteCode: row.inviteCode || '',
        inviteStatus: row.inviteStatus || row.status || '',
        inviteStatusLabel: row.inviteStatusLabel || '',
        confirmed: String(row.inviteStatus || row.status || '') === 'confirmed',
        boundAt: row.boundAt || row.registeredAt || '',
        confirmedAt: row.confirmedAt || '',
        channel: row.channel || '',
      }))
    : []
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
      partnerTier: promoter.partnerTier,
      isL1Partner: !!promoter.isL1Partner,
      partnerTierLabel: promoter.partnerTierLabel,
      /** 分成只读：对应运营配置的 L1 */
      downlineCommissionPct: Number(promoter.l1CommissionPct || 0),
      l1CommissionPct: Number(promoter.l1CommissionPct || 0),
      l2CommissionPct: Number(promoter.l2CommissionPct || 0),
      commissionEditable: false,
      status: promoter.status,
    },
    today,
    wallet,
    commissionRules: {
      editable: false,
      clientWritable: false,
      adminMaxLayers: PARTNER_ATTR_MAX_DEPTH,
      attrMaxDepth: PARTNER_ATTR_MAX_DEPTH,
      attrDepthHint: 'A→B=L1，B→C=L2；无 L3+',
      unitPriceCent: promoter.unitPriceCent,
      unitPriceYuan: promoter.unitPriceYuan,
      l1CommissionPct: Number(promoter.l1CommissionPct || 0),
      l2CommissionPct: Number(promoter.l2CommissionPct || 0),
      accrualHint:
        '仅校园合伙人计佣：有效用户数（你作为邀请人且已首签）× 有效单价。未绑定合伙人或已停用 → ¥0；邀请 alone 不产生可提现。',
      partnerOnlyPay: true,
      partnerOnlyPayHint: '邀请链上的非合伙节点（如仅被 A 邀请的 B/C/D）永远 ¥0，不会因为发展了下级而分佣。',
      l1PartnerHint:
        '被标为「一级合伙人」的用户：对其邀请人不按二级计，其下线也不计入邀请人的二级归因。',
      withdrawMinYuan: Number((WITHDRAW_MIN_CENT / 100).toFixed(2)),
      withdrawThresholdRule: 'gte_10_yuan',
      /** 兼容旧客户端字段 */
      clientMaxLayers: 1,
      clientMaxPct: C_END_COMMISSION_MAX_PCT,
    },
    validUsers: {
      total: Number(invitees.validInviteCount != null ? invitees.validInviteCount : 0),
      inviteCount: Number(invitees.total != null ? invitees.total : invitees.inviteCount || 0),
      page: Number(invitees.page || invitePage),
      pageSize: Number(invitees.pageSize || invitePageSize),
      list: validList,
    },
    dailyStats: {
      days: Number(daily.days || dailyDays),
      totalValid: Number(daily.totalValid || 0),
      list: Array.isArray(daily.list) ? daily.list : [],
    },
    downlines: {
      l1Count: down.l1Count,
      l2Count: down.l2Count,
      chainBreakL1Ids: down.chainBreakL1Ids || [],
      l1: (down.l1 || []).map((x) => ({
        userId: x.userId,
        nickName: x.nickName,
        avatarUrl: x.avatarUrl,
        inviteCode: x.inviteCode,
        realName: x.realName,
        isL1Partner: !!x.isL1Partner,
        partnerTierLabel: x.partnerTierLabel,
        attributionLayer: x.attributionLayer,
        attributionNote: x.attributionNote,
        unitPriceYuan: x.unitPriceYuan,
        status: x.status,
      })),
      l2: (down.l2 || []).map((x) => ({
        userId: x.userId,
        nickName: x.nickName,
        avatarUrl: x.avatarUrl,
        inviteCode: x.inviteCode,
        realName: x.realName,
        isL1Partner: !!x.isL1Partner,
        partnerTierLabel: x.partnerTierLabel,
        attributionLayer: x.attributionLayer,
        attributionNote: x.attributionNote,
        unitPriceYuan: x.unitPriceYuan,
        status: x.status,
      })),
    },
    withdrawals: paidList,
    settlements: settlements.list || [],
  }
}

/**
 * C 端分成已改为只读：比例仅运营台可配。
 * 保留函数供旧客户端调用时统一 403。
 */
function clientSetDownlineCommission(/* userId, pct */) {
  return {
    ok: false,
    code: 403,
    msg: '分成比例仅运营台可配置，推广大使页为只读',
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
  if (!wallet.eligible) {
    return {
      ok: false,
      msg: '仅校园合伙人可提现；未绑定不计佣',
      code: 403,
      wallet,
    }
  }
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
  if (!promoter) return { ok: false, msg: '请先将该用户绑定为校园合伙人（未绑定不计佣）' }
  if (promoter.status === 'off') return { ok: false, msg: '校园合伙人已停用，不可申请结算' }
  // 双闸：钱包层也会把非合伙人应计打成 0
  const gateWallet = walletSnapshot(uid)
  if (!gateWallet.eligible) {
    return { ok: false, msg: '仅启用中的校园合伙人可结算；纯邀请关系不计佣', wallet: gateWallet }
  }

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

  // 防超发：不得超过当前可提现余额（应计 − 已付 − 待审）；沿用上方 gateWallet
  const wallet = gateWallet
  if (amountCent > Number(wallet.availableCent || 0)) {
    return {
      ok: false,
      msg: `结算金额不可超过可提现余额 ¥${wallet.availableYuan}（应计−已付−待审）`,
      wallet,
    }
  }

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
  if (row.status === 'paid') {
    return { ok: true, item: getSettlement(sid), already: true }
  }
  if (row.status === 'rejected') return { ok: false, msg: '已驳回单据不可打款' }
  if (!['pending', 'approved'].includes(String(row.status || ''))) {
    return { ok: false, msg: '当前状态不可打款' }
  }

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
  // 条件更新：并发二次确认打款时仅一笔成功，避免双记财务
  const info = d
    .prepare(
      `UPDATE promoter_settlement
       SET status='paid', settle_at=?, operator=?, finance_id=?, updated_at=?
       WHERE id=? AND status IN ('pending','approved')`
    )
    .run(t, String(operator || 'admin').slice(0, 64), Number(financeId || 0), now(), sid)
  if (!Number(info.changes || 0)) {
    const again = d.prepare(`SELECT * FROM promoter_settlement WHERE id=?`).get(sid)
    if (again && again.status === 'paid') {
      return { ok: true, item: getSettlement(sid), already: true }
    }
    return { ok: false, msg: '打款状态冲突，请刷新后重试' }
  }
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
  isBillablePartner,
  partnerIdentity,
  accessForUser,
  computePartnerEarnedCent,
  explainChainAttributionExample,
  resolvePartnerAttributionDepth,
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
  PARTNER_ATTR_MAX_DEPTH,
}
