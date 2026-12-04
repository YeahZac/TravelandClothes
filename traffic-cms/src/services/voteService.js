/**
 * 网络投票：创建 / 开放报名 / 投票 / 排名 / 运营台管理
 */
const crypto = require('crypto')
const dbMod = require('../db')
const mediaUrl = require('../mediaUrl')

let schemaReady = false

const MAX_ACTIVE_OWNED = 3
const VOTE_DEDUP_MS = 3000
/** 与小程序品牌主题色一致，投票不可自定义 */
const APP_THEME_COLOR = '#D83068'

function nowIso() {
  return dbMod.nowIso()
}

function db() {
  return dbMod.open()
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

function clientMedia(url) {
  const raw = String(url || '').trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) return raw
  return mediaUrl.clientMediaPath(raw) || raw
}

function isOpsActor(actor) {
  try {
    return require('./cmsAuthService').isOpsAdmin(actor)
  } catch (_) {
    return !!(actor && actor.isSuper)
  }
}

function assertCampaignActorAccess(row, actor) {
  if (!actor || isOpsActor(actor)) return
  if (!row) {
    const e = new Error('投票活动不存在')
    e.status = 404
    throw e
  }
  if (Number(row.organization_id || 0) !== Number(actor.organizationId || 0)) {
    const e = new Error('无权操作其他组织的投票')
    e.status = 403
    throw e
  }
  try {
    require('./cmsAuthService').assertCreatorAccess(row, actor, 'votes')
  } catch (e) {
    if (e && e.status === 403) throw e
  }
}

function orgScopeWhere(actor, { alias = '' } = {}) {
  if (!actor || isOpsActor(actor)) return { sql: '', args: [] }
  const col = alias ? `${alias}.organization_id` : 'organization_id'
  return { sql: `${col}=?`, args: [Number(actor.organizationId) || 0] }
}

function bendCreatorScopeWhere(actor, { alias = '' } = {}) {
  try {
    return require('./cmsAuthService').creatorScopeWhere(actor, 'votes', {
      alias,
      col: 'created_by_admin_id',
    })
  } catch (_) {
    return { sql: '', args: [] }
  }
}

function defaultFieldsJson() {
  return {
    name: 'required',
    images: 'required',
    video: 'hidden',
    intro: 'optional',
    phone: 'hidden',
    wechat: 'hidden',
    customFields: [],
  }
}

function normalizeImageList(list) {
  const arr = Array.isArray(list) ? list : []
  return arr
    .map((u) => mediaUrl.normalizeStoredMedia(String(u || '').trim()) || String(u || '').trim())
    .filter(Boolean)
    .slice(0, 9)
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

function ensureSchema() {
  if (schemaReady) return
  if (dbMod.DIALECT === 'mysql') {
    schemaReady = true
    return
  }
  const d = db()
  d.exec(`
    CREATE TABLE IF NOT EXISTS vote_campaign (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL DEFAULT '',
      cover_url TEXT NOT NULL DEFAULT '',
      theme_color TEXT NOT NULL DEFAULT '#3B82F6',
      intro_html TEXT NOT NULL DEFAULT '',
      announcement TEXT NOT NULL DEFAULT '',
      vote_start_at TEXT NOT NULL DEFAULT '',
      vote_end_at TEXT NOT NULL DEFAULT '',
      reg_enabled INTEGER NOT NULL DEFAULT 1,
      reg_start_at TEXT NOT NULL DEFAULT '',
      reg_end_at TEXT NOT NULL DEFAULT '',
      group_enabled INTEGER NOT NULL DEFAULT 0,
      fields_json TEXT NOT NULL DEFAULT '{}',
      vote_period TEXT NOT NULL DEFAULT 'daily',
      vote_limit INTEGER NOT NULL DEFAULT 3,
      multi_select INTEGER NOT NULL DEFAULT 0,
      anti_cheat INTEGER NOT NULL DEFAULT 1,
      region_limit TEXT NOT NULL DEFAULT '全国',
      default_sort TEXT NOT NULL DEFAULT 'latest',
      hide_votes INTEGER NOT NULL DEFAULT 0,
      hide_rank INTEGER NOT NULL DEFAULT 0,
      vote_btn_text TEXT NOT NULL DEFAULT '投票',
      vote_unit TEXT NOT NULL DEFAULT '票',
      status TEXT NOT NULL DEFAULT 'draft',
      view_count INTEGER NOT NULL DEFAULT 0,
      owner_user_id INTEGER NOT NULL DEFAULT 0,
      organization_id INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vote_group (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vote_entry (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL,
      group_id INTEGER NOT NULL DEFAULT 0,
      user_id INTEGER NOT NULL DEFAULT 0,
      entry_no INTEGER NOT NULL DEFAULT 0,
      name TEXT NOT NULL DEFAULT '',
      intro TEXT NOT NULL DEFAULT '',
      cover_url TEXT NOT NULL DEFAULT '',
      images_json TEXT NOT NULL DEFAULT '[]',
      video_url TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      wechat TEXT NOT NULL DEFAULT '',
      private_json TEXT NOT NULL DEFAULT '{}',
      vote_count INTEGER NOT NULL DEFAULT 0,
      audit_status TEXT NOT NULL DEFAULT 'pending',
      status TEXT NOT NULL DEFAULT 'on',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vote_ballot (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL,
      entry_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      day_key TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vote_quota (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      day_key TEXT NOT NULL DEFAULT '',
      used_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(campaign_id, user_id, day_key)
    );
    CREATE INDEX IF NOT EXISTS idx_vote_camp_status ON vote_campaign(status);
    CREATE INDEX IF NOT EXISTS idx_vote_entry_camp ON vote_entry(campaign_id, audit_status, status);
    CREATE INDEX IF NOT EXISTS idx_vote_ballot_user ON vote_ballot(campaign_id, user_id, day_key);
  `)
  // 存量活动默认已审通过；用户新建发布 → pending
  dbMod.addColumnIfMissing(
    d,
    'vote_campaign',
    'audit_status',
    `VARCHAR(16) NOT NULL DEFAULT 'approved'`,
    `TEXT NOT NULL DEFAULT 'approved'`
  )
  dbMod.addColumnIfMissing(
    d,
    'vote_campaign',
    'created_by_admin_id',
    `BIGINT NOT NULL DEFAULT 0`,
    `INTEGER NOT NULL DEFAULT 0`
  )
  schemaReady = true
}

async function ensureSchemaAsync() {
  if (dbMod.DIALECT !== 'mysql') {
    ensureSchema()
    return
  }
  const run = (sql) => dbMod.queryAsync(sql)
  await run(`CREATE TABLE IF NOT EXISTS vote_campaign (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(200) NOT NULL DEFAULT '',
    cover_url VARCHAR(512) NOT NULL DEFAULT '',
    theme_color VARCHAR(32) NOT NULL DEFAULT '#3B82F6',
    intro_html MEDIUMTEXT,
    announcement VARCHAR(200) NOT NULL DEFAULT '',
    vote_start_at VARCHAR(40) NOT NULL DEFAULT '',
    vote_end_at VARCHAR(40) NOT NULL DEFAULT '',
    reg_enabled TINYINT NOT NULL DEFAULT 1,
    reg_start_at VARCHAR(40) NOT NULL DEFAULT '',
    reg_end_at VARCHAR(40) NOT NULL DEFAULT '',
    group_enabled TINYINT NOT NULL DEFAULT 0,
    fields_json TEXT,
    vote_period VARCHAR(16) NOT NULL DEFAULT 'daily',
    vote_limit INT NOT NULL DEFAULT 3,
    multi_select TINYINT NOT NULL DEFAULT 0,
    anti_cheat TINYINT NOT NULL DEFAULT 1,
    region_limit VARCHAR(64) NOT NULL DEFAULT '全国',
    default_sort VARCHAR(16) NOT NULL DEFAULT 'latest',
    hide_votes TINYINT NOT NULL DEFAULT 0,
    hide_rank TINYINT NOT NULL DEFAULT 0,
    vote_btn_text VARCHAR(32) NOT NULL DEFAULT '投票',
    vote_unit VARCHAR(16) NOT NULL DEFAULT '票',
    status VARCHAR(16) NOT NULL DEFAULT 'draft',
    view_count INT NOT NULL DEFAULT 0,
    owner_user_id BIGINT NOT NULL DEFAULT 0,
    organization_id BIGINT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    KEY idx_vote_camp_status (status),
    KEY idx_vote_camp_owner (owner_user_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS vote_group (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    campaign_id BIGINT NOT NULL,
    name VARCHAR(64) NOT NULL DEFAULT '',
    sort_order INT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    KEY idx_vote_group_camp (campaign_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS vote_entry (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    campaign_id BIGINT NOT NULL,
    group_id BIGINT NOT NULL DEFAULT 0,
    user_id BIGINT NOT NULL DEFAULT 0,
    entry_no INT NOT NULL DEFAULT 0,
    name VARCHAR(128) NOT NULL DEFAULT '',
    intro TEXT,
    cover_url VARCHAR(512) NOT NULL DEFAULT '',
    images_json TEXT,
    video_url VARCHAR(512) NOT NULL DEFAULT '',
    phone VARCHAR(32) NOT NULL DEFAULT '',
    wechat VARCHAR(64) NOT NULL DEFAULT '',
    private_json TEXT,
    vote_count INT NOT NULL DEFAULT 0,
    audit_status VARCHAR(16) NOT NULL DEFAULT 'pending',
    status VARCHAR(16) NOT NULL DEFAULT 'on',
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    KEY idx_vote_entry_camp (campaign_id, audit_status, status),
    KEY idx_vote_entry_no (campaign_id, entry_no)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS vote_ballot (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    campaign_id BIGINT NOT NULL,
    entry_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    day_key VARCHAR(16) NOT NULL DEFAULT '',
    created_at VARCHAR(40) NOT NULL,
    KEY idx_vote_ballot_user (campaign_id, user_id, day_key),
    KEY idx_vote_ballot_entry (entry_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS vote_quota (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    campaign_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    day_key VARCHAR(16) NOT NULL DEFAULT '',
    used_count INT NOT NULL DEFAULT 0,
    updated_at VARCHAR(40) NOT NULL,
    UNIQUE KEY uk_vote_quota (campaign_id, user_id, day_key)
  )`)
  try {
    await run(
      `ALTER TABLE vote_campaign ADD COLUMN audit_status VARCHAR(16) NOT NULL DEFAULT 'approved'`
    )
  } catch (_) {}
  try {
    await run(`ALTER TABLE vote_campaign ADD COLUMN created_by_admin_id BIGINT NOT NULL DEFAULT 0`)
  } catch (_) {}
  schemaReady = true
}

/** 活动级审核：缺省视为 approved（兼容旧数据） */
function campaignAuditOf(row) {
  const s = String((row && row.audit_status) || '').trim()
  if (s === 'pending' || s === 'approved' || s === 'rejected') return s
  return 'approved'
}

function isCampaignPublic(row) {
  return !!(row && row.status === 'on' && campaignAuditOf(row) === 'approved')
}

function auditPhaseText(audit) {
  if (audit === 'pending') return '待运营审核'
  if (audit === 'rejected') return '审核未通过'
  return ''
}

function campaignStats(campaignId) {
  const aid = Number(campaignId)
  const entryN = db()
    .prepare(
      `SELECT COUNT(*) AS n FROM vote_entry WHERE campaign_id=? AND audit_status='approved' AND status='on'`
    )
    .get(aid).n
  const voteN =
    db().prepare(`SELECT IFNULL(SUM(vote_count),0) AS n FROM vote_entry WHERE campaign_id=?`).get(aid).n || 0
  const pendingN = db()
    .prepare(`SELECT COUNT(*) AS n FROM vote_entry WHERE campaign_id=? AND audit_status='pending'`)
    .get(aid).n
  return {
    entryCount: Number(entryN) || 0,
    voteCount: Number(voteN) || 0,
    pendingCount: Number(pendingN) || 0,
  }
}

function mapCampaignPublic(row, { includeOwner = false } = {}) {
  if (!row) return null
  const stats = campaignStats(row.id)
  const now = Date.now()
  const vs = Date.parse(row.vote_start_at)
  const ve = Date.parse(row.vote_end_at)
  let phase = 'upcoming'
  if (Number.isFinite(vs) && Number.isFinite(ve)) {
    if (now < vs) phase = 'upcoming'
    else if (now > ve) phase = 'ended'
    else phase = 'voting'
  } else if (row.status === 'on') phase = 'voting'
  const out = {
    id: row.id,
    title: row.title || '',
    coverUrl: clientMedia(row.cover_url),
    themeColor: APP_THEME_COLOR,
    introHtml: row.intro_html || '',
    announcement: row.announcement || '',
    voteStartAt: row.vote_start_at || '',
    voteEndAt: row.vote_end_at || '',
    regEnabled: !!Number(row.reg_enabled),
    regStartAt: row.reg_start_at || '',
    regEndAt: row.reg_end_at || '',
    groupEnabled: !!Number(row.group_enabled),
    fields: parseJson(row.fields_json, defaultFieldsJson()),
    votePeriod: row.vote_period || 'daily',
    voteLimit: Number(row.vote_limit) || 3,
    multiSelect: !!Number(row.multi_select),
    antiCheat: !!Number(row.anti_cheat),
    regionLimit: row.region_limit || '全国',
    defaultSort: row.default_sort || 'latest',
    hideVotes: !!Number(row.hide_votes),
    hideRank: !!Number(row.hide_rank),
    voteBtnText: row.vote_btn_text || '投票',
    voteUnit: row.vote_unit || '票',
    status: row.status || 'draft',
    auditStatus: campaignAuditOf(row),
    viewCount: Number(row.view_count) || 0,
    phase,
    phaseText: (() => {
      const auditTip = auditPhaseText(campaignAuditOf(row))
      if (auditTip) return auditTip
      return phase === 'ended' ? '投票时间已经结束' : phase === 'upcoming' ? '投票未开始' : '投票进行中'
    })(),
    entryCount: stats.entryCount,
    voteCount: stats.voteCount,
    categoryLabel: '活动评选',
    createdAt: row.created_at || '',
  }
  if (includeOwner) {
    out.ownerUserId = Number(row.owner_user_id) || 0
    out.organizationId = Number(row.organization_id) || 0
    out.pendingCount = stats.pendingCount
  }
  return out
}

function mapCampaignAdmin(row) {
  const pub = mapCampaignPublic(row, { includeOwner: true })
  const createdByAdminId = Number(row.created_by_admin_id) || 0
  const organizationId = Number(row.organization_id) || 0
  let organizationName = ''
  let createdByAdminName = ''
  try {
    const cmsAuth = require('./cmsAuthService')
    organizationName = cmsAuth.getOrganizationNameById(organizationId) || ''
    createdByAdminName = cmsAuth.getAdminLabelById(createdByAdminId) || ''
  } catch (_) {}
  return {
    ...pub,
    coverUrl: mediaUrl.adminDisplayUrl(row.cover_url) || pub.coverUrl || '',
    coverUrlRaw: mediaUrl.clientMediaPath(row.cover_url) || row.cover_url || '',
    fields: parseJson(row.fields_json, defaultFieldsJson()),
    organizationId,
    organizationName,
    createdByAdminId,
    createdByAdminName,
  }
}

function listGroups(campaignId) {
  return db()
    .prepare(`SELECT * FROM vote_group WHERE campaign_id=? ORDER BY sort_order ASC, id ASC`)
    .all(Number(campaignId))
    .map((g) => ({ id: g.id, name: g.name || '', sortOrder: Number(g.sort_order) || 0 }))
}

function replaceGroups(campaignId, groups) {
  db().prepare(`DELETE FROM vote_group WHERE campaign_id=?`).run(Number(campaignId))
  const now = nowIso()
  const list = Array.isArray(groups) ? groups : []
  list.forEach((g, i) => {
    const name = String((g && g.name) || '').trim()
    if (!name) return
    db()
      .prepare(`INSERT INTO vote_group (campaign_id, name, sort_order, created_at) VALUES (?,?,?,?)`)
      .run(Number(campaignId), name.slice(0, 64), Number((g && g.sortOrder) != null ? g.sortOrder : i), now)
  })
}

function mapEntryPublic(row, campaign, { privateOk = false, forAdmin = false } = {}) {
  if (!row) return null
  const hideVotes = campaign && campaign.hideVotes
  const rawImages = parseJson(row.images_json, [])
  const images = (forAdmin
    ? rawImages.map((u) => mediaUrl.adminDisplayUrl(u) || clientMedia(u))
    : rawImages.map(clientMedia)
  ).filter(Boolean)
  const coverRaw = row.cover_url || rawImages[0] || ''
  const coverUrl = forAdmin
    ? mediaUrl.adminDisplayUrl(coverRaw) || clientMedia(coverRaw)
    : clientMedia(coverRaw)
  const out = {
    id: row.id,
    campaignId: row.campaign_id,
    groupId: Number(row.group_id) || 0,
    entryNo: Number(row.entry_no) || 0,
    name: row.name || '',
    intro: row.intro || '',
    coverUrl,
    images,
    videoUrl: '',
    voteCount: hideVotes ? null : Number(row.vote_count) || 0,
    auditStatus: row.audit_status || 'pending',
    status: row.status || 'on',
    createdAt: row.created_at || '',
  }
  if (privateOk) {
    out.phone = row.phone || ''
    out.wechat = row.wechat || ''
    out.private = parseJson(row.private_json, {})
    out.userId = Number(row.user_id) || 0
  }
  if (forAdmin) {
    out.coverUrlRaw = mediaUrl.clientMediaPath(row.cover_url || rawImages[0] || '') || ''
    out.imagesRaw = rawImages
      .map((u) => mediaUrl.clientMediaPath(u) || String(u || '').trim())
      .filter(Boolean)
  }
  return out
}

function listPublic({ page = 1, pageSize = 20, q = '' } = {}) {
  ensureSchema()
  // 仅上架且审核通过；无 audit_status 列的旧行视为已通过
  const where = [
    `status='on'`,
    `(IFNULL(audit_status,'')='' OR audit_status='approved')`,
  ]
  const args = []
  const qq = String(q || '').trim()
  if (qq) {
    where.push(`title LIKE ?`)
    args.push(`%${qq}%`)
  }
  const w = `WHERE ${where.join(' AND ')}`
  const ps = Math.min(50, Math.max(5, Number(pageSize) || 20))
  const pg = Math.max(1, Number(page) || 1)
  const total = db().prepare(`SELECT COUNT(*) AS n FROM vote_campaign ${w}`).get(...args).n
  const rows = db()
    .prepare(`SELECT * FROM vote_campaign ${w} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, ps, (pg - 1) * ps)
  return {
    total,
    page: pg,
    pageSize: ps,
    list: rows.map((r) => mapCampaignPublic(r)),
  }
}

function getPublic(id, { bumpView = false } = {}) {
  ensureSchema()
  const row = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(id))
  if (!isCampaignPublic(row)) return null
  if (bumpView) {
    try {
      db()
        .prepare(`UPDATE vote_campaign SET view_count=view_count+1, updated_at=? WHERE id=?`)
        .run(nowIso(), Number(id))
      row.view_count = (Number(row.view_count) || 0) + 1
    } catch (_) {}
  }
  const campaign = mapCampaignPublic(row, { includeOwner: true })
  return {
    campaign,
    groups: listGroups(row.id),
  }
}

function countActiveOwned(userId) {
  return db()
    .prepare(
      `SELECT COUNT(*) AS n FROM vote_campaign WHERE owner_user_id=? AND status IN ('on','draft')`
    )
    .get(Number(userId)).n
}

function normalizeFields(input) {
  const base = defaultFieldsJson()
  const src = input && typeof input === 'object' ? input : {}
  const modes = ['required', 'optional', 'hidden']
  for (const k of ['name', 'images', 'video', 'intro', 'phone', 'wechat']) {
    const v = String(src[k] || base[k] || 'optional')
    base[k] = modes.includes(v) ? v : base[k]
  }
  base.name = 'required'
  base.video = 'hidden'
  base.customFields = Array.isArray(src.customFields)
    ? src.customFields
        .map((f, i) => ({
          key: String((f && f.key) || `c${i}`).slice(0, 32),
          label: String((f && f.label) || '').slice(0, 32),
          required: !!(f && f.required),
          private: true,
        }))
        .filter((f) => f.label)
    : []
  return base
}

function upsertCampaignByOwner(userId, body = {}) {
  ensureSchema()
  const uid = Number(userId)
  if (!uid) throw new Error('未登录')
  const id = Number(body.id || 0)
  const now = nowIso()
  let organizationId = Number(body.organizationId || 0) || 0

  let exist = null
  if (!id) {
    if (countActiveOwned(uid) >= MAX_ACTIVE_OWNED) {
      throw new Error(`同时进行中的投票最多 ${MAX_ACTIVE_OWNED} 场`)
    }
  } else {
    exist = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(id)
    if (!exist) throw new Error('投票活动不存在')
    if (Number(exist.owner_user_id) !== uid) throw new Error('无权编辑')
    organizationId = Number(exist.organization_id) || organizationId
  }

  const title = String(body.title || '').trim()
  if (!title) throw new Error('请填写活动标题')
  const coverUrl =
    mediaUrl.normalizeStoredMedia(String(body.coverUrl || '').trim()) || String(body.coverUrl || '').trim()
  if (!coverUrl) throw new Error('请上传封面图（建议 750×420，与活动列表一致）')
  const fields = normalizeFields(body.fields)
  const wantPublish = !!(body.publish || body.status === 'on')
  const status = wantPublish ? 'on' : body.status === 'off' ? 'off' : 'draft'
  if (status === 'on' && (!body.voteStartAt || !body.voteEndAt)) {
    throw new Error('发布前请设置投票起止时间')
  }

  // 用户侧新建/被拒后重提 → pending；已通过的再次保存保持通过
  const prevAudit = exist ? campaignAuditOf(exist) : 'pending'
  let auditStatus = 'pending'
  if (wantPublish) {
    auditStatus = !exist || prevAudit !== 'approved' ? 'pending' : 'approved'
  } else if (exist) {
    auditStatus = prevAudit
  }

  const payload = {
    title: title.slice(0, 120),
    cover_url: coverUrl,
    theme_color: APP_THEME_COLOR,
    intro_html: String(body.introHtml || '').slice(0, 1000),
    announcement: String(body.announcement || '').slice(0, 100),
    vote_start_at: String(body.voteStartAt || ''),
    vote_end_at: String(body.voteEndAt || ''),
    reg_enabled: body.regEnabled === false || body.regEnabled === 0 ? 0 : 1,
    reg_start_at: String(body.regStartAt || body.voteStartAt || ''),
    reg_end_at: String(body.regEndAt || body.voteEndAt || ''),
    group_enabled: body.groupEnabled ? 1 : 0,
    fields_json: JSON.stringify(fields),
    vote_period: body.votePeriod === 'total' ? 'total' : 'daily',
    vote_limit: Math.max(1, Math.min(100, Number(body.voteLimit) || 3)),
    multi_select: body.multiSelect ? 1 : 0,
    anti_cheat: body.antiCheat === false || body.antiCheat === 0 ? 0 : 1,
    region_limit: String(body.regionLimit || '全国').slice(0, 64),
    default_sort: ['latest', 'votes', 'no'].includes(body.defaultSort) ? body.defaultSort : 'latest',
    hide_votes: body.hideVotes ? 1 : 0,
    hide_rank: body.hideRank ? 1 : 0,
    vote_btn_text: String(body.voteBtnText || '投票').slice(0, 16),
    vote_unit: String(body.voteUnit || '票').slice(0, 8),
    status: status === 'on' || status === 'off' ? status : 'draft',
    audit_status: auditStatus,
  }

  let campaignId = id
  if (!id) {
    const info = db()
      .prepare(
        `INSERT INTO vote_campaign (
          title, cover_url, theme_color, intro_html, announcement,
          vote_start_at, vote_end_at, reg_enabled, reg_start_at, reg_end_at,
          group_enabled, fields_json, vote_period, vote_limit, multi_select,
          anti_cheat, region_limit, default_sort, hide_votes, hide_rank,
          vote_btn_text, vote_unit, status, audit_status, view_count, owner_user_id, organization_id,
          created_at, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?)`
      )
      .run(
        payload.title,
        payload.cover_url,
        payload.theme_color,
        payload.intro_html,
        payload.announcement,
        payload.vote_start_at,
        payload.vote_end_at,
        payload.reg_enabled,
        payload.reg_start_at,
        payload.reg_end_at,
        payload.group_enabled,
        payload.fields_json,
        payload.vote_period,
        payload.vote_limit,
        payload.multi_select,
        payload.anti_cheat,
        payload.region_limit,
        payload.default_sort,
        payload.hide_votes,
        payload.hide_rank,
        payload.vote_btn_text,
        payload.vote_unit,
        payload.status,
        payload.audit_status,
        uid,
        organizationId,
        now,
        now
      )
    campaignId = Number(info.lastInsertRowid)
  } else {
    db()
      .prepare(
        `UPDATE vote_campaign SET
          title=?, cover_url=?, theme_color=?, intro_html=?, announcement=?,
          vote_start_at=?, vote_end_at=?, reg_enabled=?, reg_start_at=?, reg_end_at=?,
          group_enabled=?, fields_json=?, vote_period=?, vote_limit=?, multi_select=?,
          anti_cheat=?, region_limit=?, default_sort=?, hide_votes=?, hide_rank=?,
          vote_btn_text=?, vote_unit=?, status=?, audit_status=?, updated_at=?
         WHERE id=? AND owner_user_id=?`
      )
      .run(
        payload.title,
        payload.cover_url,
        payload.theme_color,
        payload.intro_html,
        payload.announcement,
        payload.vote_start_at,
        payload.vote_end_at,
        payload.reg_enabled,
        payload.reg_start_at,
        payload.reg_end_at,
        payload.group_enabled,
        payload.fields_json,
        payload.vote_period,
        payload.vote_limit,
        payload.multi_select,
        payload.anti_cheat,
        payload.region_limit,
        payload.default_sort,
        payload.hide_votes,
        payload.hide_rank,
        payload.vote_btn_text,
        payload.vote_unit,
        payload.status,
        payload.audit_status,
        now,
        campaignId,
        uid
      )
  }

  if (payload.group_enabled && Array.isArray(body.groups)) {
    replaceGroups(campaignId, body.groups)
  } else if (!payload.group_enabled) {
    replaceGroups(campaignId, [])
  }

  const row = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(campaignId)
  return {
    campaign: mapCampaignPublic(row, { includeOwner: true }),
    groups: listGroups(campaignId),
  }
}

function getOwned(userId, id) {
  ensureSchema()
  const row = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(id))
  if (!row) return null
  if (Number(row.owner_user_id) !== Number(userId)) {
    const e = new Error('无权查看')
    e.status = 403
    throw e
  }
  const campaign = mapCampaignPublic(row, { includeOwner: true })
  campaign.coverUrlRaw = mediaUrl.clientMediaPath(row.cover_url) || row.cover_url || ''
  return {
    campaign,
    groups: listGroups(row.id),
  }
}

function listMine(userId, { page = 1, pageSize = 20 } = {}) {
  ensureSchema()
  const uid = Number(userId)
  const ps = Math.min(50, Math.max(5, Number(pageSize) || 20))
  const pg = Math.max(1, Number(page) || 1)
  const total = db().prepare(`SELECT COUNT(*) AS n FROM vote_campaign WHERE owner_user_id=?`).get(uid).n
  const rows = db()
    .prepare(`SELECT * FROM vote_campaign WHERE owner_user_id=? ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(uid, ps, (pg - 1) * ps)
  return {
    total,
    page: pg,
    pageSize: ps,
    list: rows.map((r) => mapCampaignPublic(r, { includeOwner: true })),
  }
}

function listEntriesPublic(campaignId, { q = '', groupId = 0, sort = '', page = 1, pageSize = 20 } = {}) {
  ensureSchema()
  const camp = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(campaignId))
  if (!isCampaignPublic(camp)) throw new Error('投票活动不存在或审核未通过')
  const campaign = mapCampaignPublic(camp)
  const where = [`campaign_id=?`, `audit_status='approved'`, `status='on'`]
  const args = [Number(campaignId)]
  if (Number(groupId) > 0) {
    where.push(`group_id=?`)
    args.push(Number(groupId))
  }
  const qq = String(q || '').trim()
  if (qq) {
    if (/^\d+$/.test(qq)) {
      where.push(`(entry_no=? OR name LIKE ?)`)
      args.push(Number(qq), `%${qq}%`)
    } else {
      where.push(`name LIKE ?`)
      args.push(`%${qq}%`)
    }
  }
  const sortKey = sort || campaign.defaultSort || 'latest'
  let order = `id DESC`
  if (sortKey === 'votes') order = `vote_count DESC, entry_no ASC`
  else if (sortKey === 'no') order = `entry_no ASC`
  else order = `id DESC`

  const w = `WHERE ${where.join(' AND ')}`
  const ps = Math.min(50, Math.max(5, Number(pageSize) || 20))
  const pg = Math.max(1, Number(page) || 1)
  const total = db().prepare(`SELECT COUNT(*) AS n FROM vote_entry ${w}`).get(...args).n
  const rows = db()
    .prepare(`SELECT * FROM vote_entry ${w} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...args, ps, (pg - 1) * ps)
  return {
    total,
    page: pg,
    pageSize: ps,
    campaign,
    list: rows.map((r) => mapEntryPublic(r, campaign)),
  }
}

function rankEntries(campaignId, { groupId = 0, limit = 50 } = {}) {
  ensureSchema()
  const camp = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(campaignId))
  if (!isCampaignPublic(camp)) throw new Error('投票活动不存在或审核未通过')
  const campaign = mapCampaignPublic(camp)
  if (campaign.hideRank) {
    return { campaign, list: [], top3: [], hidden: true }
  }
  const where = [`campaign_id=?`, `audit_status='approved'`, `status='on'`]
  const args = [Number(campaignId)]
  if (Number(groupId) > 0) {
    where.push(`group_id=?`)
    args.push(Number(groupId))
  }
  const lim = Math.min(100, Math.max(10, Number(limit) || 50))
  const rows = db()
    .prepare(
      `SELECT * FROM vote_entry WHERE ${where.join(' AND ')} ORDER BY vote_count DESC, entry_no ASC LIMIT ?`
    )
    .all(...args, lim)
  const list = rows.map((r, i) => ({
    ...mapEntryPublic(r, campaign),
    rank: i + 1,
  }))
  return {
    campaign,
    list,
    top3: list.slice(0, 3),
    hidden: false,
  }
}

function nextEntryNo(campaignId) {
  const row = db()
    .prepare(`SELECT IFNULL(MAX(entry_no),0) AS n FROM vote_entry WHERE campaign_id=?`)
    .get(Number(campaignId))
  return (Number(row && row.n) || 0) + 1
}

function submitEntry(userId, campaignId, body = {}) {
  ensureSchema()
  const uid = Number(userId)
  const camp = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(campaignId))
  if (!isCampaignPublic(camp)) throw new Error('投票活动不存在或审核未通过')
  if (!Number(camp.reg_enabled)) throw new Error('本活动未开放报名')
  const now = Date.now()
  const rs = Date.parse(camp.reg_start_at)
  const re = Date.parse(camp.reg_end_at)
  if (Number.isFinite(rs) && now < rs) throw new Error('报名尚未开始')
  if (Number.isFinite(re) && now > re) throw new Error('报名已结束')

  const fields = parseJson(camp.fields_json, defaultFieldsJson())
  const name = String(body.name || '').trim()
  if (fields.name === 'required' && !name) throw new Error('请填写名称')
  const images = normalizeImageList(body.images)
  if (fields.images === 'required' && !images.length) throw new Error('请上传图片')
  const videoUrl = ''
  const intro = String(body.intro || '').trim()
  if (fields.intro === 'required' && !intro) throw new Error('请填写简介')
  const phone = fields.phone === 'hidden' ? '' : String(body.phone || '').trim()
  const wechat = fields.wechat === 'hidden' ? '' : String(body.wechat || '').trim()
  if (fields.phone === 'required' && !phone) throw new Error('请填写手机号')
  if (fields.wechat === 'required' && !wechat) throw new Error('请填写微信号')
  if (phone && !/^1\d{10}$/.test(phone)) throw new Error('手机号格式不正确')

  const privateObj = {}
  for (const f of fields.customFields || []) {
    const v = body.private && body.private[f.key] != null ? body.private[f.key] : body[f.key]
    const s = v == null ? '' : String(v).trim()
    if (f.required && !s) throw new Error(`请填写${f.label}`)
    if (s) privateObj[f.key] = s
  }

  let groupId = Number(body.groupId || 0) || 0
  if (Number(camp.group_enabled) && groupId) {
    const g = db()
      .prepare(`SELECT id FROM vote_group WHERE id=? AND campaign_id=?`)
      .get(groupId, Number(campaignId))
    if (!g) throw new Error('分组无效')
  } else {
    groupId = 0
  }

  const exist = db()
    .prepare(
      `SELECT id FROM vote_entry WHERE campaign_id=? AND user_id=? AND audit_status IN ('pending','approved')`
    )
    .get(Number(campaignId), uid)
  if (exist) throw new Error('你已提交过报名，请勿重复提交')

  const t = nowIso()
  const entryNo = nextEntryNo(campaignId)
  const cover = images[0] || ''
  const info = db()
    .prepare(
      `INSERT INTO vote_entry (
        campaign_id, group_id, user_id, entry_no, name, intro, cover_url, images_json, video_url,
        phone, wechat, private_json, vote_count, audit_status, status, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,'pending','on',?,?)`
    )
    .run(
      Number(campaignId),
      groupId,
      uid,
      entryNo,
      name.slice(0, 64),
      intro.slice(0, 500),
      cover,
      JSON.stringify(images),
      videoUrl.slice(0, 512),
      phone.slice(0, 32),
      wechat.slice(0, 64),
      JSON.stringify(privateObj),
      t,
      t
    )
  const row = db().prepare(`SELECT * FROM vote_entry WHERE id=?`).get(Number(info.lastInsertRowid))
  return {
    entry: mapEntryPublic(row, mapCampaignPublic(camp), { privateOk: true }),
    msg: '已提交，等待主办方审核',
  }
}

function listEntriesForOwner(userId, campaignId, { auditStatus = '', page = 1, pageSize = 50 } = {}) {
  ensureSchema()
  const camp = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(campaignId))
  if (!camp) throw new Error('投票活动不存在')
  if (Number(camp.owner_user_id) !== Number(userId)) {
    const e = new Error('无权管理')
    e.status = 403
    throw e
  }
  const where = [`campaign_id=?`]
  const args = [Number(campaignId)]
  if (auditStatus) {
    where.push(`audit_status=?`)
    args.push(String(auditStatus))
  }
  const w = `WHERE ${where.join(' AND ')}`
  const ps = Math.min(100, Math.max(5, Number(pageSize) || 50))
  const pg = Math.max(1, Number(page) || 1)
  const total = db().prepare(`SELECT COUNT(*) AS n FROM vote_entry ${w}`).get(...args).n
  const rows = db()
    .prepare(`SELECT * FROM vote_entry ${w} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, ps, (pg - 1) * ps)
  const campaign = mapCampaignPublic(camp)
  return {
    total,
    page: pg,
    pageSize: ps,
    list: rows.map((r) => mapEntryPublic(r, campaign, { privateOk: true })),
  }
}

function setEntryAudit(userId, entryId, auditStatus, { actor = null } = {}) {
  ensureSchema()
  const st = String(auditStatus || '').trim()
  if (!['pending', 'approved', 'rejected'].includes(st)) throw new Error('审核状态无效')
  const row = db().prepare(`SELECT * FROM vote_entry WHERE id=?`).get(Number(entryId))
  if (!row) throw new Error('报名不存在')
  const camp = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(row.campaign_id))
  if (!camp) throw new Error('投票活动不存在')
  const isOwner = userId && Number(camp.owner_user_id) === Number(userId)
  if (!isOwner) {
    if (!actor) {
      const e = new Error('无权审核')
      e.status = 403
      throw e
    }
    assertCampaignActorAccess(camp, actor)
  }
  db()
    .prepare(`UPDATE vote_entry SET audit_status=?, updated_at=? WHERE id=?`)
    .run(st, nowIso(), Number(entryId))
  const updated = db().prepare(`SELECT * FROM vote_entry WHERE id=?`).get(Number(entryId))
  return mapEntryPublic(updated, mapCampaignPublic(camp), { privateOk: true, forAdmin: !!actor })
}

function quotaDayKey(camp) {
  return camp.vote_period === 'total' ? 'total' : shanghaiDayKey()
}

function getQuota(userId, campaignId) {
  ensureSchema()
  const camp = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(campaignId))
  if (!camp) throw new Error('投票活动不存在')
  const dayKey = quotaDayKey(camp)
  const row = db()
    .prepare(`SELECT * FROM vote_quota WHERE campaign_id=? AND user_id=? AND day_key=?`)
    .get(Number(campaignId), Number(userId), dayKey)
  const limit = Number(camp.vote_limit) || 3
  const used = Number(row && row.used_count) || 0
  return {
    period: camp.vote_period || 'daily',
    limit,
    used,
    remain: Math.max(0, limit - used),
    dayKey,
  }
}

function castVote(userId, campaignId, entryId) {
  ensureSchema()
  const uid = Number(userId)
  const camp = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(campaignId))
  if (!isCampaignPublic(camp)) throw new Error('投票活动不存在或审核未通过')
  const now = Date.now()
  const vs = Date.parse(camp.vote_start_at)
  const ve = Date.parse(camp.vote_end_at)
  if (Number.isFinite(vs) && now < vs) throw new Error('投票尚未开始')
  if (Number.isFinite(ve) && now > ve) throw new Error('投票时间已经结束')

  const entry = db().prepare(`SELECT * FROM vote_entry WHERE id=? AND campaign_id=?`).get(Number(entryId), Number(campaignId))
  if (!entry || entry.audit_status !== 'approved' || entry.status !== 'on') {
    throw new Error('选手不可投票')
  }

  const dayKey = quotaDayKey(camp)
  const quota = getQuota(uid, campaignId)
  if (quota.remain <= 0) throw new Error(camp.vote_period === 'total' ? '投票次数已用完' : '今日投票次数已用完')

  if (Number(camp.anti_cheat)) {
    const last = db()
      .prepare(
        `SELECT created_at FROM vote_ballot WHERE campaign_id=? AND user_id=? AND entry_id=? ORDER BY id DESC LIMIT 1`
      )
      .get(Number(campaignId), uid, Number(entryId))
    if (last && last.created_at) {
      const t = Date.parse(last.created_at)
      if (Number.isFinite(t) && now - t < VOTE_DEDUP_MS) {
        throw new Error('操作太快，请稍后再试')
      }
    }
  }

  const t = nowIso()
  const tx = db().transaction(() => {
    const q = db()
      .prepare(`SELECT * FROM vote_quota WHERE campaign_id=? AND user_id=? AND day_key=?`)
      .get(Number(campaignId), uid, dayKey)
    const used = Number(q && q.used_count) || 0
    const limit = Number(camp.vote_limit) || 3
    if (used >= limit) throw new Error('投票次数已用完')
    if (q) {
      db()
        .prepare(`UPDATE vote_quota SET used_count=used_count+1, updated_at=? WHERE id=?`)
        .run(t, q.id)
    } else {
      db()
        .prepare(
          `INSERT INTO vote_quota (campaign_id, user_id, day_key, used_count, updated_at) VALUES (?,?,?,1,?)`
        )
        .run(Number(campaignId), uid, dayKey, t)
    }
    db()
      .prepare(`UPDATE vote_entry SET vote_count=vote_count+1, updated_at=? WHERE id=?`)
      .run(t, Number(entryId))
    db()
      .prepare(
        `INSERT INTO vote_ballot (campaign_id, entry_id, user_id, day_key, created_at) VALUES (?,?,?,?,?)`
      )
      .run(Number(campaignId), Number(entryId), uid, dayKey, t)
  })
  tx()

  const updated = db().prepare(`SELECT * FROM vote_entry WHERE id=?`).get(Number(entryId))
  const campaign = mapCampaignPublic(camp)
  return {
    ok: true,
    entry: mapEntryPublic(updated, campaign),
    quota: getQuota(uid, campaignId),
  }
}

/* —— Admin —— */
function listAdmin({ q = '', page = 1, pageSize = 30, actor = null, organizationIds = '' } = {}) {
  ensureSchema()
  const where = []
  const args = []
  const scope = require('./cmsAuthService').organizationFilterWhere(actor, organizationIds)
  if (scope.sql) {
    where.push(scope.sql)
    args.push(...scope.args)
  }
  const creator = bendCreatorScopeWhere(actor)
  if (creator.sql) {
    where.push(creator.sql)
    args.push(...creator.args)
  }
  const qq = String(q || '').trim()
  if (qq) {
    where.push(`(title LIKE ? OR CAST(id AS CHAR) LIKE ?)`)
    args.push(`%${qq}%`, `%${qq}%`)
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const ps = Math.min(100, Math.max(5, Number(pageSize) || 30))
  const pg = Math.max(1, Number(page) || 1)
  const total = db().prepare(`SELECT COUNT(*) AS n FROM vote_campaign ${w}`).get(...args).n
  const rows = db()
    .prepare(`SELECT * FROM vote_campaign ${w} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, ps, (pg - 1) * ps)
  return {
    total,
    page: pg,
    pageSize: ps,
    list: rows.map((r) => mapCampaignAdmin(r)),
  }
}

function getAdmin(id, actor = null) {
  ensureSchema()
  const row = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(id))
  if (!row) return null
  assertCampaignActorAccess(row, actor)
  return {
    campaign: mapCampaignAdmin(row),
    groups: listGroups(row.id),
    stats: campaignStats(row.id),
  }
}

/** 删除整场投票，同时清掉分组、选手、选票和配额。 */
function deleteCampaignAdmin(id, actor = null) {
  ensureSchema()
  const aid = Number(id)
  if (!Number.isFinite(aid) || aid <= 0) throw new Error('无效的投票 ID')
  const row = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(aid)
  if (!row) throw new Error('投票活动不存在')
  assertCampaignActorAccess(row, actor)
  // 与活动删除一致：顺序删子表，避免部分环境下 transaction 同步包装异常
  db().prepare(`DELETE FROM vote_ballot WHERE campaign_id=?`).run(aid)
  db().prepare(`DELETE FROM vote_quota WHERE campaign_id=?`).run(aid)
  db().prepare(`DELETE FROM vote_entry WHERE campaign_id=?`).run(aid)
  db().prepare(`DELETE FROM vote_group WHERE campaign_id=?`).run(aid)
  db().prepare(`DELETE FROM vote_campaign WHERE id=?`).run(aid)
  return { ok: true, id: aid }
}

function setCampaignStatusAdmin(id, status, actor = null) {
  ensureSchema()
  const st = String(status || '') === 'on' ? 'on' : 'off'
  const row = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(id))
  if (!row) throw new Error('投票活动不存在')
  assertCampaignActorAccess(row, actor)
  // 运营台上架未审活动时一并视为审核通过，避免「上架了但公网仍不可见」
  if (st === 'on' && campaignAuditOf(row) !== 'approved') {
    db()
      .prepare(`UPDATE vote_campaign SET status=?, audit_status='approved', updated_at=? WHERE id=?`)
      .run(st, nowIso(), Number(id))
  } else {
    db()
      .prepare(`UPDATE vote_campaign SET status=?, updated_at=? WHERE id=?`)
      .run(st, nowIso(), Number(id))
  }
  return mapCampaignAdmin(db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(id)))
}

/** 运营审核用户创建的投票活动 */
function setCampaignAuditAdmin(id, auditStatus, actor = null) {
  ensureSchema()
  const st = String(auditStatus || '').trim()
  if (!['pending', 'approved', 'rejected'].includes(st)) throw new Error('审核状态无效')
  const row = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(id))
  if (!row) throw new Error('投票活动不存在')
  assertCampaignActorAccess(row, actor)
  const now = nowIso()
  if (st === 'approved') {
    db()
      .prepare(
        `UPDATE vote_campaign SET audit_status=?, status=CASE WHEN status='draft' THEN 'on' ELSE status END, updated_at=? WHERE id=?`
      )
      .run(st, now, Number(id))
  } else {
    db()
      .prepare(`UPDATE vote_campaign SET audit_status=?, updated_at=? WHERE id=?`)
      .run(st, now, Number(id))
  }
  return mapCampaignAdmin(db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(id)))
}

/** 运营台创建/编辑投票（归属当前或指定组织） */
function upsertCampaignAdmin(body = {}, actor = null) {
  ensureSchema()
  if (!actor) throw new Error('未登录')
  const id = Number(body.id || 0)
  const now = nowIso()
  let organizationId = 0
  const isOps = !!(actor.isOpsOrg || actor.isSuper || actor.isOps)
  if (!isOps) {
    organizationId = Number(actor.organizationId) || 0
  } else {
    organizationId = Number(body.organizationId || body.organization_id || actor.organizationId) || 0
  }
  if (!organizationId) throw new Error('请选择所属组织')

  if (id) {
    const exist = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(id)
    if (!exist) throw new Error('投票活动不存在')
    assertCampaignActorAccess(exist, actor)
    organizationId = Number(exist.organization_id) || organizationId
  }

  const title = String(body.title || '').trim()
  if (!title) throw new Error('请填写投票标题')
  const coverUrl =
    mediaUrl.normalizeStoredMedia(String(body.coverUrl || '').trim()) || String(body.coverUrl || '').trim()
  if (!coverUrl) throw new Error('请上传封面图（建议 750×420，与活动列表一致）')
  const fields = normalizeFields(body.fields || defaultFieldsJson())
  const status = body.publish || body.status === 'on' ? 'on' : body.status === 'off' ? 'off' : 'draft'
  if (status === 'on' && (!body.voteStartAt || !body.voteEndAt)) {
    throw new Error('上架前请设置投票起止时间')
  }

  const payload = {
    title: title.slice(0, 120),
    cover_url: coverUrl,
    theme_color: APP_THEME_COLOR,
    intro_html: String(body.introHtml || '').slice(0, 1000),
    announcement: String(body.announcement || '').slice(0, 100),
    vote_start_at: String(body.voteStartAt || ''),
    vote_end_at: String(body.voteEndAt || ''),
    reg_enabled: body.regEnabled === false || body.regEnabled === 0 ? 0 : 1,
    reg_start_at: String(body.regStartAt || body.voteStartAt || ''),
    reg_end_at: String(body.regEndAt || body.voteEndAt || ''),
    group_enabled: body.groupEnabled ? 1 : 0,
    fields_json: JSON.stringify(fields),
    vote_period: body.votePeriod === 'total' ? 'total' : 'daily',
    vote_limit: Math.max(1, Math.min(100, Number(body.voteLimit) || 3)),
    multi_select: body.multiSelect ? 1 : 0,
    anti_cheat: body.antiCheat === false || body.antiCheat === 0 ? 0 : 1,
    region_limit: String(body.regionLimit || '全国').slice(0, 64),
    default_sort: ['latest', 'votes', 'no'].includes(body.defaultSort) ? body.defaultSort : 'latest',
    hide_votes: body.hideVotes ? 1 : 0,
    hide_rank: body.hideRank ? 1 : 0,
    vote_btn_text: String(body.voteBtnText || '投票').slice(0, 16),
    vote_unit: String(body.voteUnit || '票').slice(0, 8),
    status: status === 'on' || status === 'off' ? status : 'draft',
    // 运营台创建/保存视为已审
    audit_status: 'approved',
    organization_id: organizationId,
  }

  let campaignId = id
  if (!id) {
    const createdByAdminId = Number(actor && actor.id) || 0
    const info = db()
      .prepare(
        `INSERT INTO vote_campaign (
          title, cover_url, theme_color, intro_html, announcement,
          vote_start_at, vote_end_at, reg_enabled, reg_start_at, reg_end_at,
          group_enabled, fields_json, vote_period, vote_limit, multi_select,
          anti_cheat, region_limit, default_sort, hide_votes, hide_rank,
          vote_btn_text, vote_unit, status, audit_status, view_count, owner_user_id, organization_id,
          created_by_admin_id, created_at, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,0,?,?,?,?)`
      )
      .run(
        payload.title,
        payload.cover_url,
        payload.theme_color,
        payload.intro_html,
        payload.announcement,
        payload.vote_start_at,
        payload.vote_end_at,
        payload.reg_enabled,
        payload.reg_start_at,
        payload.reg_end_at,
        payload.group_enabled,
        payload.fields_json,
        payload.vote_period,
        payload.vote_limit,
        payload.multi_select,
        payload.anti_cheat,
        payload.region_limit,
        payload.default_sort,
        payload.hide_votes,
        payload.hide_rank,
        payload.vote_btn_text,
        payload.vote_unit,
        payload.status,
        payload.audit_status,
        payload.organization_id,
        createdByAdminId,
        now,
        now
      )
    campaignId = Number(info.lastInsertRowid)
  } else {
    db()
      .prepare(
        `UPDATE vote_campaign SET
          title=?, cover_url=?, theme_color=?, intro_html=?, announcement=?,
          vote_start_at=?, vote_end_at=?, reg_enabled=?, reg_start_at=?, reg_end_at=?,
          group_enabled=?, fields_json=?, vote_period=?, vote_limit=?, multi_select=?,
          anti_cheat=?, region_limit=?, default_sort=?, hide_votes=?, hide_rank=?,
          vote_btn_text=?, vote_unit=?, status=?, audit_status=?, organization_id=?, updated_at=?
         WHERE id=?`
      )
      .run(
        payload.title,
        payload.cover_url,
        payload.theme_color,
        payload.intro_html,
        payload.announcement,
        payload.vote_start_at,
        payload.vote_end_at,
        payload.reg_enabled,
        payload.reg_start_at,
        payload.reg_end_at,
        payload.group_enabled,
        payload.fields_json,
        payload.vote_period,
        payload.vote_limit,
        payload.multi_select,
        payload.anti_cheat,
        payload.region_limit,
        payload.default_sort,
        payload.hide_votes,
        payload.hide_rank,
        payload.vote_btn_text,
        payload.vote_unit,
        payload.status,
        payload.audit_status,
        payload.organization_id,
        now,
        campaignId
      )
  }

  if (payload.group_enabled && Array.isArray(body.groups)) {
    replaceGroups(campaignId, body.groups)
  } else if (!payload.group_enabled) {
    replaceGroups(campaignId, [])
  }

  return getAdmin(campaignId, actor)
}

function listEntriesAdmin(campaignId, { auditStatus = '', page = 1, pageSize = 50, actor = null } = {}) {
  ensureSchema()
  const camp = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(campaignId))
  if (!camp) throw new Error('投票活动不存在')
  assertCampaignActorAccess(camp, actor)
  const where = [`campaign_id=?`]
  const args = [Number(campaignId)]
  if (auditStatus) {
    where.push(`audit_status=?`)
    args.push(String(auditStatus))
  }
  const w = `WHERE ${where.join(' AND ')}`
  const ps = Math.min(100, Math.max(5, Number(pageSize) || 50))
  const pg = Math.max(1, Number(page) || 1)
  const total = db().prepare(`SELECT COUNT(*) AS n FROM vote_entry ${w}`).get(...args).n
  const rows = db()
    .prepare(`SELECT * FROM vote_entry ${w} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, ps, (pg - 1) * ps)
  const campaign = mapCampaignPublic(camp)
  return {
    total,
    page: pg,
    pageSize: ps,
    list: rows.map((r) => mapEntryPublic(r, campaign, { privateOk: true, forAdmin: true })),
  }
}

/**
 * 运营台添加 / 编辑选手（字段对齐 C 端报名：名称、图片、介绍）
 */
function upsertEntryAdmin(campaignId, body = {}, { actor = null } = {}) {
  ensureSchema()
  const camp = db().prepare(`SELECT * FROM vote_campaign WHERE id=?`).get(Number(campaignId))
  if (!camp) throw new Error('投票活动不存在')
  assertCampaignActorAccess(camp, actor)

  const entryId = Number(body.id || body.entryId || 0) || 0
  const name = String(body.name || '').trim()
  if (!name) throw new Error('请填写名称')
  const images = normalizeImageList(body.images)
  if (!images.length && body.coverUrl) {
    const one = mediaUrl.normalizeStoredMedia(String(body.coverUrl || '').trim()) || String(body.coverUrl || '').trim()
    if (one) images.push(one)
  }
  const intro = String(body.intro || '').trim().slice(0, 500)
  const phone = String(body.phone || '').trim().slice(0, 32)
  const wechat = String(body.wechat || '').trim().slice(0, 64)
  if (phone && !/^1\d{10}$/.test(phone)) throw new Error('手机号格式不正确')
  let groupId = Number(body.groupId || 0) || 0
  if (groupId) {
    const g = db()
      .prepare(`SELECT id FROM vote_group WHERE id=? AND campaign_id=?`)
      .get(groupId, Number(campaignId))
    if (!g) throw new Error('分组无效')
  }
  const auditStatus = ['pending', 'approved', 'rejected'].includes(String(body.auditStatus || ''))
    ? String(body.auditStatus)
    : 'approved'
  const cover = images[0] || ''
  const t = nowIso()
  const campaign = mapCampaignPublic(camp)

  if (entryId) {
    const row = db().prepare(`SELECT * FROM vote_entry WHERE id=? AND campaign_id=?`).get(entryId, Number(campaignId))
    if (!row) throw new Error('选手不存在')
    db()
      .prepare(
        `UPDATE vote_entry SET group_id=?, name=?, intro=?, cover_url=?, images_json=?, video_url='',
         phone=?, wechat=?, audit_status=?, updated_at=? WHERE id=?`
      )
      .run(
        groupId,
        name.slice(0, 64),
        intro,
        cover,
        JSON.stringify(images),
        phone,
        wechat,
        auditStatus,
        t,
        entryId
      )
    const updated = db().prepare(`SELECT * FROM vote_entry WHERE id=?`).get(entryId)
    return mapEntryPublic(updated, campaign, { privateOk: true, forAdmin: true })
  }

  const entryNo = nextEntryNo(campaignId)
  const info = db()
    .prepare(
      `INSERT INTO vote_entry (
        campaign_id, group_id, user_id, entry_no, name, intro, cover_url, images_json, video_url,
        phone, wechat, private_json, vote_count, audit_status, status, created_at, updated_at
      ) VALUES (?,?,0,?,?,?,?,?,'',?,?, '{}',0,?,'on',?,?)`
    )
    .run(
      Number(campaignId),
      groupId,
      entryNo,
      name.slice(0, 64),
      intro,
      cover,
      JSON.stringify(images),
      phone,
      wechat,
      auditStatus,
      t,
      t
    )
  const created = db().prepare(`SELECT * FROM vote_entry WHERE id=?`).get(Number(info.lastInsertRowid))
  return mapEntryPublic(created, campaign, { privateOk: true, forAdmin: true })
}

module.exports = {
  ensureSchema,
  ensureSchemaAsync,
  listPublic,
  getPublic,
  upsertCampaignByOwner,
  getOwned,
  listMine,
  listEntriesPublic,
  rankEntries,
  submitEntry,
  listEntriesForOwner,
  setEntryAudit,
  getQuota,
  castVote,
  listAdmin,
  getAdmin,
  deleteCampaignAdmin,
  setCampaignStatusAdmin,
  setCampaignAuditAdmin,
  upsertCampaignAdmin,
  listEntriesAdmin,
  upsertEntryAdmin,
  defaultFieldsJson,
  APP_THEME_COLOR,
}
