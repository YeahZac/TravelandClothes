/**
 * 运营台（/qmyx）账号 + 模块权限 RBAC + 组织隔离
 * 默认运营组织「海川众核」可看全部；其他组织仅本组织账号与本组织创建的数据。
 */
const crypto = require('crypto')
const dbMod = require('../db')

const TOKEN_TTL_MS = Number(process.env.CMS_ADMIN_TOKEN_TTL_MS || 7 * 24 * 60 * 60 * 1000)
const tokenCache = new Map()

/** 默认运营公司（全量数据互通） */
const OPS_ORG_CODE = 'haichuan'
const OPS_ORG_NAME = '海川众核'

const MODULES = [
  { key: 'dash', group: '经营', label: '总览' },
  { key: 'notices', group: '经营', label: '首页公告' },
  { key: 'finance', group: '经营', label: '收支统计' },
  { key: 'risk', group: '经营', label: '风控预算' },
  { key: 'channels', group: '经营', label: '渠道' },
  { key: 'users', group: '用户与履约', label: '用户' },
  { key: 'galaHosts', group: '用户与履约', label: 'B端抽奖用户' },
  { key: 'tasks', group: '用户与履约', label: '自定义任务' },
  { key: 'feedback', group: '用户与履约', label: '意见反馈' },
  { key: 'rules', group: '玩法配置', label: '签到 / 邀请' },
  { key: 'jar', group: '玩法配置', label: '能量罐 / 步数 / IAA' },
  { key: 'products', group: '兑换经营', label: '物料中心' },
  { key: 'mall', group: '兑换经营', label: '商城' },
  { key: 'gifts', group: '兑换经营', label: '兑好礼' },
  { key: 'flash', group: '兑换经营', label: '准点兑换' },
  { key: 'lottery', group: '兑换经营', label: '抽奖兑换' },
  { key: 'redeems', group: '兑换经营', label: '兑换履约' },
  { key: 'banners', group: '内容与壳层', label: 'Banner' },
  { key: 'articles', group: '内容与壳层', label: '文章 / 公告' },
  { key: 'copy', group: '内容与壳层', label: '文案合规' },
  { key: 'activities', group: 'B端功能', label: '活动管理' },
  { key: 'surveys', group: 'B端功能', label: '调查问卷' },
  { key: 'tradeOrders', group: 'B端功能', label: '交易订单' },
  { key: 'votes', group: 'B端功能', label: '投票' },
  { key: 'shell', group: '内容与壳层', label: '品牌 / Tab / 模块' },
  { key: 'icons', group: '内容与壳层', label: '图标素材' },
  { key: 'entries', group: '系统设置', label: '入口与模块' },
  { key: 'promoters', group: '系统设置', label: '校园合伙人' },
  { key: 'verifyStaff', group: '系统设置', label: '验票管理员' },
  { key: 'testlab', group: '系统设置', label: '测试账号' },
  { key: 'audit', group: '系统设置', label: '操作审计' },
  { key: 'bendStaff', group: 'B端功能', label: 'B端账号与权限' },
  { key: 'bendUsers', group: '系统设置', label: 'B端公司维护' },
  { key: 'staff', group: '系统设置', label: '账号与权限' },
]

/** B 端业务栏目：公司数据展示权限可多选的模块 */
const BEND_DATA_MODULE_KEYS = ['activities', 'surveys', 'tradeOrders', 'votes']

const ALL_MODULE_KEYS = MODULES.map((m) => m.key)

const BUILTIN_ROLES = {
  super_admin: {
    name: '超级管理员',
    modules: ALL_MODULE_KEYS,
  },
  ops: {
    name: '运营',
    modules: [
      'dash',
      'notices',
      'finance',
      'risk',
      'channels',
      'rules',
      'jar',
      'products',
      'mall',
      'gifts',
      'flash',
      'lottery',
      'redeems',
      'banners',
      'articles',
      'copy',
      'activities',
      'surveys',
      'tradeOrders',
      'votes',
      'shell',
      'icons',
      'entries',
      'bendUsers',
      'bendStaff',
      'galaHosts',
    ],
  },
  support: {
    name: '客服履约',
    modules: ['dash', 'users', 'feedback', 'redeems', 'verifyStaff', 'galaHosts'],
  },
  activity_ops: {
    name: '活动运营',
    modules: [
      'dash',
      'activities',
      'surveys',
      'tradeOrders',
      'votes',
      'articles',
      'banners',
      'verifyStaff',
      'bendUsers',
      'bendStaff',
    ],
  },
}

let schemaReady = false

function nowIso() {
  return new Date().toISOString()
}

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

function db() {
  ensureSchema()
  return dbMod.open()
}

function ensureSchema() {
  if (schemaReady) return
  if (dbMod.DIALECT === 'mysql') {
    // DDL 仅 boot / ensureSchemaAsync；热路径禁止 CREATE
    schemaReady = true
    return
  }
  const d = dbMod.open()
  d.exec(`
    CREATE TABLE IF NOT EXISTS cms_organization (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL DEFAULT '',
      is_ops INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cms_role (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL DEFAULT '',
      builtin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cms_role_perm (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_id INTEGER NOT NULL,
      module_key TEXT NOT NULL,
      UNIQUE(role_id, module_key)
    );
    CREATE TABLE IF NOT EXISTS cms_admin (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL DEFAULT '',
      role_id INTEGER NOT NULL DEFAULT 0,
      organization_id INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      is_super INTEGER NOT NULL DEFAULT 0,
      last_login_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cms_admin_token (
      token TEXT PRIMARY KEY,
      admin_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cms_admin_role ON cms_admin(role_id);
    CREATE INDEX IF NOT EXISTS idx_cms_token_admin ON cms_admin_token(admin_id);
  `)
  try {
    dbMod.addColumnIfMissing(
      d,
      'cms_admin',
      'organization_id',
      'BIGINT NOT NULL DEFAULT 0',
      'INTEGER NOT NULL DEFAULT 0'
    )
  } catch (_) {}
  try {
    dbMod.addColumnIfMissing(
      d,
      'cms_admin',
      'bend_data_scope',
      `VARCHAR(16) NOT NULL DEFAULT 'self'`,
      `TEXT NOT NULL DEFAULT 'self'`
    )
  } catch (_) {}
  try {
    dbMod.addColumnIfMissing(
      d,
      'cms_admin',
      'bend_company_modules',
      `TEXT`,
      `TEXT NOT NULL DEFAULT '[]'`
    )
  } catch (_) {}
  try {
    d.exec(`CREATE INDEX IF NOT EXISTS idx_cms_admin_org ON cms_admin(organization_id)`)
  } catch (_) {}
  const orgProfileCols = [
    ['logo', 'TEXT NOT NULL DEFAULT \'\''],
    ['intro', 'TEXT NOT NULL DEFAULT \'\''],
    ['contact_name', 'TEXT NOT NULL DEFAULT \'\''],
    ['contact_phone', 'TEXT NOT NULL DEFAULT \'\''],
    ['contact_wechat', 'TEXT NOT NULL DEFAULT \'\''],
    ['fans', 'INTEGER NOT NULL DEFAULT 0'],
    ['owner_user_id', 'INTEGER NOT NULL DEFAULT 0'],
    ['audit_status', "TEXT NOT NULL DEFAULT 'approved'"],
  ]
  for (const [col, def] of orgProfileCols) {
    try {
      const my =
        col === 'owner_user_id'
          ? 'BIGINT NOT NULL DEFAULT 0'
          : col === 'audit_status'
            ? `VARCHAR(16) NOT NULL DEFAULT 'approved'`
            : def.replace('INTEGER', 'INT').replace('TEXT', 'VARCHAR(512)')
      dbMod.addColumnIfMissing(d, 'cms_organization', col, my, def)
    } catch (_) {
      try {
        d.exec(`ALTER TABLE cms_organization ADD COLUMN ${col} ${def}`)
      } catch (_) {}
    }
  }
  schemaReady = true
  seedDefaults()
}

async function ensureSchemaAsync() {
  if (dbMod.DIALECT !== 'mysql') {
    ensureSchema()
    return
  }
  const run = (sql) => dbMod.queryAsync(sql)
  await run(`CREATE TABLE IF NOT EXISTS cms_organization (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(128) NOT NULL DEFAULT '',
    is_ops TINYINT NOT NULL DEFAULT 0,
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    logo VARCHAR(512) NOT NULL DEFAULT '',
    intro TEXT,
    contact_name VARCHAR(64) NOT NULL DEFAULT '',
    contact_phone VARCHAR(32) NOT NULL DEFAULT '',
    contact_wechat VARCHAR(64) NOT NULL DEFAULT '',
    fans INT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL
  )`)
  for (const [col, def] of [
    ['logo', `VARCHAR(512) NOT NULL DEFAULT ''`],
    ['intro', `TEXT`],
    ['contact_name', `VARCHAR(64) NOT NULL DEFAULT ''`],
    ['contact_phone', `VARCHAR(32) NOT NULL DEFAULT ''`],
    ['contact_wechat', `VARCHAR(64) NOT NULL DEFAULT ''`],
    ['fans', `INT NOT NULL DEFAULT 0`],
    ['owner_user_id', `BIGINT NOT NULL DEFAULT 0`],
    ['audit_status', `VARCHAR(16) NOT NULL DEFAULT 'approved'`],
  ]) {
    try {
      await run(`ALTER TABLE cms_organization ADD COLUMN ${col} ${def}`)
    } catch (_) {}
  }
  await run(`CREATE TABLE IF NOT EXISTS cms_role (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(128) NOT NULL DEFAULT '',
    builtin TINYINT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL
  )`)
  await run(`CREATE TABLE IF NOT EXISTS cms_role_perm (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    role_id BIGINT NOT NULL,
    module_key VARCHAR(64) NOT NULL,
    UNIQUE KEY uk_role_mod (role_id, module_key),
    KEY idx_cms_perm_role (role_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS cms_admin (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(64) NOT NULL UNIQUE,
    display_name VARCHAR(128) NOT NULL DEFAULT '',
    password_hash VARCHAR(191) NOT NULL DEFAULT '',
    role_id BIGINT NOT NULL DEFAULT 0,
    organization_id BIGINT NOT NULL DEFAULT 0,
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    is_super TINYINT NOT NULL DEFAULT 0,
    last_login_at VARCHAR(40) NOT NULL DEFAULT '',
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    KEY idx_cms_admin_role (role_id),
    KEY idx_cms_admin_org (organization_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS cms_admin_token (
    token VARCHAR(64) PRIMARY KEY,
    admin_id BIGINT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    expires_at VARCHAR(40) NOT NULL,
    KEY idx_cms_token_admin (admin_id)
  )`)
  try {
    await run(`ALTER TABLE cms_admin ADD COLUMN organization_id BIGINT NOT NULL DEFAULT 0`)
  } catch (_) {}
  try {
    await run(`ALTER TABLE cms_admin ADD COLUMN bend_data_scope VARCHAR(16) NOT NULL DEFAULT 'self'`)
  } catch (_) {}
  try {
    await run(`ALTER TABLE cms_admin ADD COLUMN bend_company_modules TEXT`)
  } catch (_) {}
  schemaReady = true
  await dbMod.runSync(() => seedDefaults())
}

function setRolePerms(roleId, modules) {
  const d = dbMod.open()
  d.prepare(`DELETE FROM cms_role_perm WHERE role_id=?`).run(roleId)
  const ins = d.prepare(`INSERT INTO cms_role_perm (role_id, module_key) VALUES (?,?)`)
  const list = [...new Set((modules || []).map((m) => String(m || '').trim()).filter(Boolean))]
  for (const key of list) {
    if (!ALL_MODULE_KEYS.includes(key)) continue
    ins.run(roleId, key)
  }
}

function ensureOpsOrganization() {
  const d = dbMod.open()
  const now = nowIso()
  let org = d.prepare(`SELECT * FROM cms_organization WHERE code=?`).get(OPS_ORG_CODE)
  if (!org) {
    const byName = d.prepare(`SELECT * FROM cms_organization WHERE name=?`).get(OPS_ORG_NAME)
    if (byName) {
      d.prepare(`UPDATE cms_organization SET code=?, is_ops=1, status='active', updated_at=? WHERE id=?`).run(
        OPS_ORG_CODE,
        now,
        byName.id
      )
      org = d.prepare(`SELECT * FROM cms_organization WHERE id=?`).get(byName.id)
    } else {
      const info = d
        .prepare(
          `INSERT INTO cms_organization (code, name, is_ops, status, created_at, updated_at)
           VALUES (?,?,1,'active',?,?)`
        )
        .run(OPS_ORG_CODE, OPS_ORG_NAME, now, now)
      org = d.prepare(`SELECT * FROM cms_organization WHERE id=?`).get(Number(info.lastInsertRowid))
    }
  } else {
    // 只保证运营标记，不把已改过的公司名改回简称。
    d.prepare(
      `UPDATE cms_organization SET is_ops=1, status='active', updated_at=? WHERE id=?`
    ).run(now, org.id)
    org = d.prepare(`SELECT * FROM cms_organization WHERE id=?`).get(org.id)
  }
  // 历史账号无组织 → 归入运营公司
  d.prepare(
    `UPDATE cms_admin SET organization_id=?, updated_at=?
     WHERE IFNULL(organization_id,0)=0`
  ).run(org.id, now)
  return org
}

function seedDefaults() {
  const d = dbMod.open()
  const now = nowIso()
  const opsOrg = ensureOpsOrganization()
  for (const [code, meta] of Object.entries(BUILTIN_ROLES)) {
    let role = d.prepare(`SELECT * FROM cms_role WHERE code=?`).get(code)
    if (!role) {
      const info = d
        .prepare(
          `INSERT INTO cms_role (code, name, builtin, created_at, updated_at) VALUES (?,?,1,?,?)`
        )
        .run(code, meta.name, now, now)
      role = { id: Number(info.lastInsertRowid), code }
    } else {
      d.prepare(`UPDATE cms_role SET name=?, builtin=1, updated_at=? WHERE id=?`).run(
        meta.name,
        now,
        role.id
      )
    }
    const cnt = d.prepare(`SELECT COUNT(1) AS n FROM cms_role_perm WHERE role_id=?`).get(role.id)
    if (!Number(cnt && cnt.n)) {
      setRolePerms(role.id, meta.modules)
    } else if (code === 'super_admin') {
      // 超管始终补齐全部模块（新增 staff 等）
      setRolePerms(role.id, ALL_MODULE_KEYS)
    } else {
      // 内置角色：补齐 BUILTIN 新增模块（如 bendUsers），不删已有额外权限
      const have = new Set(rolePerms(role.id))
      let changed = false
      for (const m of meta.modules || []) {
        if (!have.has(m)) {
          have.add(m)
          changed = true
        }
      }
      if (changed) setRolePerms(role.id, [...have])
    }
  }

  const username = String(process.env.CMS_DEFAULT_ADMIN_USER || 'admin').trim() || 'admin'
  const password = String(process.env.CMS_DEFAULT_ADMIN_PASSWORD || 'admin111')
  const superRole = d.prepare(`SELECT id FROM cms_role WHERE code='super_admin'`).get()
  let admin = d.prepare(`SELECT * FROM cms_admin WHERE username=?`).get(username)
  if (!admin) {
    const info = d
      .prepare(
        `INSERT INTO cms_admin
         (username, display_name, password_hash, role_id, organization_id, status, is_super, created_at, updated_at)
         VALUES (?,?,?,?,?, 'active', 1, ?, ?)`
      )
      .run(
        username,
        '超级管理员',
        hashPassword(password),
        Number(superRole && superRole.id) || 0,
        Number(opsOrg && opsOrg.id) || 0,
        now,
        now
      )
    console.log('[cmsAuth] seeded default admin', username, 'id=', info.lastInsertRowid)
  } else {
    // 保证默认 admin 仍是超管角色；不覆盖已改密码
    d.prepare(
      `UPDATE cms_admin SET is_super=1, role_id=?, organization_id=?, status='active', updated_at=? WHERE id=?`
    ).run(
      Number(superRole && superRole.id) || admin.role_id,
      Number(admin.organization_id) || Number(opsOrg && opsOrg.id) || 0,
      now,
      admin.id
    )
  }
}

function orgAuditOf(row) {
  const s = String((row && (row.audit_status || row.auditStatus)) || '').trim()
  if (s === 'pending' || s === 'approved' || s === 'rejected') return s
  return 'approved'
}

function isOrganizationPublic(orgOrRow) {
  if (!orgOrRow) return false
  const status = orgOrRow.status || 'active'
  if (status !== 'active') return false
  return orgAuditOf(orgOrRow) === 'approved'
}

function mapOrganization(row) {
  if (!row) return null
  const mediaUrl = (() => {
    try {
      return require('../mediaUrl')
    } catch (_) {
      return null
    }
  })()
  const logoRaw = row.logo || ''
  const audit = orgAuditOf(row)
  return {
    id: Number(row.id),
    code: row.code || '',
    name: row.name || '',
    isOps: !!Number(row.is_ops),
    status: row.status || 'active',
    auditStatus: audit,
    ownerUserId: Number(row.owner_user_id) || 0,
    logo: logoRaw,
    logoUrl: mediaUrl && mediaUrl.clientMediaPath ? mediaUrl.clientMediaPath(logoRaw) || logoRaw : logoRaw,
    intro: row.intro || '',
    contactName: row.contact_name || '',
    contactPhone: row.contact_phone || '',
    contactWechat: row.contact_wechat || '',
    fans: Number(row.fans) || 0,
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  }
}

function getOrganizationById(id) {
  const oid = Number(id) || 0
  if (!oid) return null
  return mapOrganization(db().prepare(`SELECT * FROM cms_organization WHERE id=?`).get(oid))
}

function updateOrganization(id, body = {}, actor = null) {
  ensureSchema()
  assertStaffActor(actor)
  const row = db().prepare(`SELECT * FROM cms_organization WHERE id=?`).get(Number(id))
  if (!row) throw new Error('组织不存在')
  if (!isOpsAdmin(actor) && Number(actor.organizationId) !== Number(row.id)) {
    const e = new Error('只能编辑本公司资料')
    e.status = 403
    throw e
  }
  const now = nowIso()
  const name = body.name != null ? String(body.name || '').trim() : row.name
  if (!name) throw new Error('请填写公司名称')
  const logo = body.logo != null ? String(body.logo || '').trim() : row.logo || ''
  const intro = body.intro != null ? String(body.intro || '') : row.intro || ''
  const contactName =
    body.contactName != null || body.contact_name != null
      ? String(body.contactName != null ? body.contactName : body.contact_name || '').trim()
      : row.contact_name || ''
  const contactPhone =
    body.contactPhone != null || body.contact_phone != null
      ? String(body.contactPhone != null ? body.contactPhone : body.contact_phone || '').trim()
      : row.contact_phone || ''
  const contactWechat =
    body.contactWechat != null || body.contact_wechat != null
      ? String(body.contactWechat != null ? body.contactWechat : body.contact_wechat || '').trim()
      : row.contact_wechat || ''
  const fans =
    body.fans != null ? Math.max(0, Number(body.fans) || 0) : Number(row.fans) || 0
  db()
    .prepare(
      `UPDATE cms_organization SET name=?, logo=?, intro=?, contact_name=?, contact_phone=?, contact_wechat=?, fans=?, updated_at=? WHERE id=?`
    )
    .run(name, logo, intro, contactName, contactPhone, contactWechat, fans, now, row.id)
  return getOrganizationById(row.id)
}

/** C 端主办方主页 */
function getOrganizationPublic(id) {
  ensureSchema()
  const org = getOrganizationById(id)
  // 运营公司也可以作为活动主办方被打开，不能因为 is_ops 显示成「不存在」。
  if (!org || !isOrganizationPublic(org)) return null
  let acts = 0
  try {
    acts =
      Number(
        db()
          .prepare(
            `SELECT COUNT(*) AS n FROM activity WHERE organization_id=? AND status='on'
             AND (IFNULL(audit_status,'')='' OR audit_status='approved')`
          )
          .get(org.id).n
      ) || 0
  } catch (_) {
    try {
      acts =
        Number(
          db()
            .prepare(`SELECT COUNT(*) AS n FROM activity WHERE organization_id=? AND status='on'`)
            .get(org.id).n
        ) || 0
    } catch (_) {}
  }
  return {
    id: org.id,
    name: org.name,
    logo: org.logoUrl || org.logo,
    intro: org.intro || '',
    contactName: org.contactName || '',
    contactPhone: org.contactPhone || '',
    contactWechat: org.contactWechat || '',
    fans: org.fans || 0,
    acts,
    verified: org.auditStatus === 'approved',
    auditStatus: org.auditStatus,
  }
}

/** C 端用户创建/更新主办方公司（对齐 B 端公司资料字段，需运营审核） */
function upsertOrganizationByOwner(userId, body = {}) {
  ensureSchema()
  const uid = Number(userId) || 0
  if (!uid) throw new Error('未登录')
  const id = Number(body.id || 0)
  const now = nowIso()
  const name = String(body.name || '').trim()
  if (!name) throw new Error('请填写主办方名称')
  if (name === OPS_ORG_NAME) throw new Error('该名称不可用')
  const logo = String(body.logo || '').trim()
  const intro = String(body.intro || '')
  const contactName = String(body.contactName || body.contact_name || '').trim()
  const contactPhone = String(body.contactPhone || body.contact_phone || '').trim()
  const contactWechat = String(body.contactWechat || body.contact_wechat || '').trim()

  if (id) {
    const row = db().prepare(`SELECT * FROM cms_organization WHERE id=?`).get(id)
    if (!row) throw new Error('主办方不存在')
    if (Number(row.owner_user_id) !== uid) {
      const e = new Error('无权编辑该主办方')
      e.status = 403
      throw e
    }
    const prevAudit = orgAuditOf(row)
    const auditStatus = prevAudit === 'approved' ? 'approved' : 'pending'
    db()
      .prepare(
        `UPDATE cms_organization SET name=?, logo=?, intro=?, contact_name=?, contact_phone=?, contact_wechat=?, audit_status=?, updated_at=? WHERE id=?`
      )
      .run(name, logo, intro, contactName, contactPhone, contactWechat, auditStatus, now, id)
    return getOrganizationById(id)
  }

  const exists = db()
    .prepare(`SELECT * FROM cms_organization WHERE owner_user_id=? AND name=?`)
    .get(uid, name)
  if (exists) {
    db()
      .prepare(
        `UPDATE cms_organization SET logo=?, intro=?, contact_name=?, contact_phone=?, contact_wechat=?, audit_status='pending', updated_at=? WHERE id=?`
      )
      .run(logo, intro, contactName, contactPhone, contactWechat, now, exists.id)
    return getOrganizationById(exists.id)
  }

  let code = `uorg_${uid}_${Date.now().toString(36)}`
  const clash = db().prepare(`SELECT id FROM cms_organization WHERE code=?`).get(code)
  if (clash) code = `${code}_${Math.random().toString(36).slice(2, 5)}`
  const info = db()
    .prepare(
      `INSERT INTO cms_organization (code, name, is_ops, status, logo, intro, contact_name, contact_phone, contact_wechat, fans, owner_user_id, audit_status, created_at, updated_at)
       VALUES (?,?,0,'active',?,?,?,?,?,0,?,'pending',?,?)`
    )
    .run(code, name, logo, intro, contactName, contactPhone, contactWechat, uid, now, now)
  return getOrganizationById(Number(info.lastInsertRowid))
}

function listOrganizationsByOwner(userId) {
  ensureSchema()
  const uid = Number(userId) || 0
  if (!uid) return []
  return db()
    .prepare(
      `SELECT * FROM cms_organization WHERE owner_user_id=? AND IFNULL(is_ops,0)=0 ORDER BY id DESC`
    )
    .all(uid)
    .map(mapOrganization)
}

function getOwnedOrganization(userId, id) {
  ensureSchema()
  const uid = Number(userId) || 0
  const oid = Number(id) || 0
  if (!uid || !oid) return null
  const row = db().prepare(`SELECT * FROM cms_organization WHERE id=?`).get(oid)
  if (!row || Number(row.owner_user_id) !== uid) return null
  return mapOrganization(row)
}

function setOrganizationAuditAdmin(id, auditStatus, actor = null) {
  ensureSchema()
  if (actor) assertStaffActor(actor)
  if (actor && !isOpsAdmin(actor)) {
    const e = new Error('仅运营可审核公司')
    e.status = 403
    throw e
  }
  const st = String(auditStatus || '').trim()
  if (!['pending', 'approved', 'rejected'].includes(st)) throw new Error('审核状态无效')
  const row = db().prepare(`SELECT * FROM cms_organization WHERE id=?`).get(Number(id))
  if (!row) throw new Error('组织不存在')
  db()
    .prepare(`UPDATE cms_organization SET audit_status=?, updated_at=? WHERE id=?`)
    .run(st, nowIso(), Number(id))
  return getOrganizationById(Number(id))
}

function actorPermissions(admin) {
  if (!admin) return []
  if (admin.isSuper) return ALL_MODULE_KEYS.slice()
  return Array.isArray(admin.permissions) ? admin.permissions.slice() : []
}

/** 候选权限必须是操作者权限的真子集（严格更小） */
function isStrictSubsetModules(candidate, actorMods) {
  const cand = [...new Set((candidate || []).map((k) => String(k || '').trim()).filter(Boolean))]
  const actor = new Set(actorMods || [])
  if (!cand.length) return actor.size > 0
  for (const k of cand) {
    if (!actor.has(k)) return false
  }
  return cand.length < actor.size
}

function isOpsAdmin(admin) {
  if (!admin) return false
  if (admin.isSuper) return true
  return !!admin.isOpsOrg
}

function parseBendCompanyModules(raw) {
  if (Array.isArray(raw)) {
    return [...new Set(raw.map((k) => String(k || '').trim()).filter((k) => BEND_DATA_MODULE_KEYS.includes(k)))]
  }
  const s = String(raw || '').trim()
  if (!s) return []
  try {
    const parsed = JSON.parse(s)
    if (Array.isArray(parsed)) {
      return [...new Set(parsed.map((k) => String(k || '').trim()).filter((k) => BEND_DATA_MODULE_KEYS.includes(k)))]
    }
  } catch (_) {}
  return []
}

/**
 * 公司数据展示权限：
 * - self：仅自己创建的数据（与栏目多选互斥）
 * - company + modules：勾选栏目可看本公司对应数据
 */
function normalizeBendDataFromBody(body = {}, { required = false } = {}) {
  const explicitSelf =
    String(body.bendDataScope || body.bend_data_scope || '').trim() === 'self' ||
    body.bendDataSelf === true ||
    body.bend_data_self === true
  let modules = parseBendCompanyModules(body.bendCompanyModules || body.bend_company_modules)
  if (explicitSelf) {
    modules = []
  }
  let scope = modules.length > 0 ? 'company' : 'self'
  if (!explicitSelf && String(body.bendDataScope || body.bend_data_scope || '').trim() === 'company') {
    scope = 'company'
    if (!modules.length && required) {
      throw new Error('请勾选可访问公司数据的 B 端栏目，或选择「仅自己创建的数据」')
    }
    if (!modules.length) scope = 'self'
  }
  if (required && scope === 'self' && !explicitSelf && !modules.length) {
    // 允许默认「仅自己」——前端会显式传 bendDataScope=self
  }
  return {
    bendDataScope: scope === 'company' && modules.length ? 'company' : 'self',
    bendCompanyModules: scope === 'company' ? modules : [],
  }
}

function bendDataFromRow(row) {
  const modules = parseBendCompanyModules(row && row.bend_company_modules)
  const rawScope = String((row && row.bend_data_scope) || '').trim()
  const scope = rawScope === 'company' && modules.length ? 'company' : modules.length ? 'company' : 'self'
  return {
    bendDataScope: scope,
    bendCompanyModules: scope === 'company' ? modules : [],
  }
}

/** 某 B 端栏目是否可看本公司全量（否则仅自己创建） */
function canViewCompanyModuleData(actor, moduleKey) {
  if (!actor) return false
  if (isOpsAdmin(actor)) return true
  const key = String(moduleKey || '').trim()
  if (!BEND_DATA_MODULE_KEYS.includes(key)) return false
  if (String(actor.bendDataScope || '') !== 'company') return false
  return (actor.bendCompanyModules || []).includes(key)
}

/**
 * 在组织隔离之外，追加「仅自己创建」条件。
 * 运营公司 / 已授权公司栏目 → 不加创建人过滤。
 */
function creatorScopeWhere(actor, moduleKey, { alias = '', col = 'created_by_admin_id' } = {}) {
  if (!actor || isOpsAdmin(actor)) return { sql: '', args: [] }
  if (canViewCompanyModuleData(actor, moduleKey)) return { sql: '', args: [] }
  const c = alias ? `${alias}.${col}` : col
  return { sql: `(${c}=? OR IFNULL(${c},0)=0)`, args: [Number(actor.id) || 0] }
}

function assertCreatorAccess(row, actor, moduleKey, { col = 'created_by_admin_id' } = {}) {
  if (!actor || isOpsAdmin(actor)) return
  if (canViewCompanyModuleData(actor, moduleKey)) return
  const creator = Number(row && row[col] != null ? row[col] : row && row.createdByAdminId) || 0
  if (creator && creator !== Number(actor.id || 0)) {
    const e = new Error('仅可查看或操作自己创建的数据')
    e.status = 403
    throw e
  }
}

function isOpsOrganizationId(organizationId) {
  const org = getOrganizationById(organizationId)
  return !!(org && org.isOps)
}

/** 解析 organizationIds=1,2,3 / [1,2] */
function parseIdList(raw) {
  if (Array.isArray(raw)) {
    return [...new Set(raw.map((n) => Number(n) || 0).filter((n) => n > 0))]
  }
  const s = String(raw == null ? '' : raw).trim()
  if (!s) return []
  return [
    ...new Set(
      s
        .split(/[,，\s]+/)
        .map((x) => Number(x) || 0)
        .filter((n) => n > 0)
    ),
  ]
}

/**
 * B 端组织筛选：运营公司可多选（空=全部）；非运营强制本公司。
 * 返回用于 SQL 的 { sql, args }；空 sql 表示不加组织过滤。
 */
function organizationFilterWhere(actor, organizationIds, { alias = '' } = {}) {
  const col = alias ? `${alias}.organization_id` : 'organization_id'
  let ids = parseIdList(organizationIds)
  if (!actor || isOpsAdmin(actor)) {
    if (!ids.length) return { sql: '', args: [] }
  } else {
    const self = Number(actor.organizationId) || 0
    if (!self) return { sql: `${col}=0`, args: [] }
    ids = ids.length ? ids.filter((id) => id === self) : [self]
    if (!ids.length) ids = [self]
  }
  if (ids.length === 1) return { sql: `${col}=?`, args: ids }
  return { sql: `${col} IN (${ids.map(() => '?').join(',')})`, args: ids }
}

function getAdminLabelById(adminId) {
  const id = Number(adminId) || 0
  if (!id) return ''
  try {
    ensureSchema()
    const row = db().prepare(`SELECT display_name, username FROM cms_admin WHERE id=?`).get(id)
    if (!row) return ''
    return String(row.display_name || row.username || '').trim()
  } catch (_) {
    return ''
  }
}

function getOrganizationNameById(organizationId) {
  const org = getOrganizationById(organizationId)
  return (org && org.name) || ''
}

function assertStaffActor(actor) {
  if (!actor) return
  if (actor.isSuper) return
  const perms = actor.permissions || []
  if (perms.includes('staff') || perms.includes('bendStaff')) return
  assertModule(actor, 'staff')
}

function assertCanManageAdmin(actor, targetRow) {
  if (!actor) return
  assertStaffActor(actor)
  if (isOpsAdmin(actor)) return
  if (Number(targetRow.organization_id) !== Number(actor.organizationId)) {
    const e = new Error('只能管理本组织账号')
    e.status = 403
    throw e
  }
}

function assertAssignableRole(actor, roleId) {
  const role = db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(Number(roleId))
  if (!role) throw new Error('请选择角色')
  if (role.code === 'super_admin') throw new Error('不可分配超级管理员角色')
  if (!actor) return role
  if (actor.isSuper) return role
  const mods = rolePerms(role.id)
  if (!isStrictSubsetModules(mods, actorPermissions(actor))) {
    throw new Error('只能分配比当前账号权限更小的角色')
  }
  return role
}

function resolveOrganizationIdForCreate(body, actor) {
  const ops = ensureOpsOrganization()
  if (!actor || isOpsAdmin(actor)) {
    const newName = String(body.organizationName || body.organization_name || '').trim()
    if (newName) {
      if (newName === OPS_ORG_NAME) return Number(ops.id)
      const created = createOrganization({ name: newName }, actor)
      return Number(created.id)
    }
    const oid = Number(body.organizationId || body.organization_id) || 0
    if (oid) {
      const org = getOrganizationById(oid)
      if (!org || org.status !== 'active') throw new Error('组织不存在或已停用')
      return org.id
    }
    return Number(ops.id)
  }
  // 普通组织：强制本组织，禁止指定其它组织
  const self = Number(actor.organizationId) || 0
  if (!self) throw new Error('当前账号未绑定组织')
  return self
}

function listModulesCatalog() {
  return MODULES.slice()
}

function rolePerms(roleId) {
  const rows = db()
    .prepare(`SELECT module_key FROM cms_role_perm WHERE role_id=?`)
    .all(Number(roleId) || 0)
  return rows.map((r) => r.module_key).filter((k) => ALL_MODULE_KEYS.includes(k))
}

function mapRole(row) {
  if (!row) return null
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    builtin: !!Number(row.builtin),
    modules: rolePerms(row.id),
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  }
}

function mapAdmin(row, { withPerms = true } = {}) {
  if (!row) return null
  const role = db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(Number(row.role_id) || 0)
  const org = getOrganizationById(row.organization_id)
  const isSuper = !!Number(row.is_super) || !!(role && role.code === 'super_admin')
  const perms = isSuper
    ? ALL_MODULE_KEYS.slice()
    : withPerms
      ? rolePerms(row.role_id)
      : []
  const isOpsOrg = !!(org && org.isOps) || isSuper
  const bend = bendDataFromRow(row)
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || '',
    roleId: Number(row.role_id) || 0,
    roleCode: (role && role.code) || '',
    roleName: (role && role.name) || '',
    organizationId: Number(row.organization_id) || 0,
    organizationName: (org && org.name) || '',
    organizationCode: (org && org.code) || '',
    isOpsOrg,
    bendDataScope: bend.bendDataScope,
    bendCompanyModules: bend.bendCompanyModules,
    status: row.status || 'active',
    isSuper,
    permissions: perms,
    lastLoginAt: row.last_login_at || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  }
}

function issueToken(adminId) {
  const token = crypto.randomBytes(24).toString('hex')
  const created = nowIso()
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS).toISOString()
  db()
    .prepare(`INSERT INTO cms_admin_token (token, admin_id, created_at, expires_at) VALUES (?,?,?,?)`)
    .run(token, adminId, created, expiresAt)
  tokenCache.set(token, { adminId, expiresAt: Date.now() + TOKEN_TTL_MS })
  return token
}

function revokeToken(token) {
  const t = String(token || '').trim()
  if (!t) return
  tokenCache.delete(t)
  try {
    db().prepare(`DELETE FROM cms_admin_token WHERE token=?`).run(t)
  } catch (_) {}
}

function revokeAdminTokens(adminId) {
  const id = Number(adminId) || 0
  if (!id) return
  for (const [tok, meta] of [...tokenCache.entries()]) {
    if (meta.adminId === id) tokenCache.delete(tok)
  }
  db().prepare(`DELETE FROM cms_admin_token WHERE admin_id=?`).run(id)
}

function adminIdFromToken(token) {
  const t = String(token || '').trim()
  if (!t) return null
  const mem = tokenCache.get(t)
  if (mem) {
    if (Date.now() > mem.expiresAt) {
      tokenCache.delete(t)
      return null
    }
    return mem.adminId
  }
  ensureSchema()
  const row = db().prepare(`SELECT admin_id, expires_at FROM cms_admin_token WHERE token=?`).get(t)
  if (!row) return null
  const exp = Date.parse(row.expires_at) || 0
  if (exp && Date.now() > exp) {
    try {
      db().prepare(`DELETE FROM cms_admin_token WHERE token=?`).run(t)
    } catch (_) {}
    return null
  }
  tokenCache.set(t, { adminId: row.admin_id, expiresAt: exp || Date.now() + TOKEN_TTL_MS })
  return row.admin_id
}

function getAdminById(id) {
  ensureSchema()
  const row = db().prepare(`SELECT * FROM cms_admin WHERE id=?`).get(Number(id))
  return mapAdmin(row)
}

function login({ username = '', password = '' } = {}) {
  ensureSchema()
  seedDefaults()
  const u = String(username || '').trim()
  const p = String(password || '')
  if (!u || !p) throw new Error('请输入账号和密码')
  const row = db().prepare(`SELECT * FROM cms_admin WHERE username=?`).get(u)
  if (!row || !verifyPassword(p, row.password_hash)) throw new Error('账号或密码错误')
  if (String(row.status || '') !== 'active') throw new Error('账号已禁用')
  const now = nowIso()
  db().prepare(`UPDATE cms_admin SET last_login_at=?, updated_at=? WHERE id=?`).run(now, now, row.id)
  const token = issueToken(row.id)
  return { token, admin: getAdminById(row.id) }
}

function logout(token) {
  revokeToken(token)
  return { ok: true }
}

function me(token) {
  const id = adminIdFromToken(token)
  if (!id) return null
  const admin = getAdminById(id)
  if (!admin || admin.status !== 'active') return null
  return admin
}

function assertModule(admin, moduleKey) {
  if (!admin) {
    const e = new Error('未登录')
    e.status = 401
    throw e
  }
  if (admin.isSuper) return true
  const key = String(moduleKey || '').trim()
  if (!key) return true
  const perms = admin.permissions || []
  if (perms.includes(key)) return true
  // B 端账号管理复用 staff / roles / organizations API
  if (key === 'staff' && perms.includes('bendStaff')) return true
  const e = new Error('无权限访问该模块')
  e.status = 403
  throw e
}

function extractBearer(req) {
  const h = (req && (req.get ? req.get('authorization') : req.headers && req.headers.authorization)) || ''
  if (String(h).startsWith('Bearer ')) return String(h).slice(7).trim()
  if (req && req.query && req.query.cmsToken) return String(req.query.cmsToken)
  return ''
}

function requireCmsAdmin(req) {
  ensureSchema()
  const token = extractBearer(req)
  const admin = me(token)
  if (!admin) {
    const e = new Error('未登录或登录已过期')
    e.status = 401
    throw e
  }
  req.cmsAdmin = admin
  req.cmsToken = token
  return admin
}

/** 路径 → 模块；null 表示仅需登录 */
function moduleForAdminPath(pathname) {
  const p = String(pathname || '')
  const rel = p.replace(/^\/api\/traffic\/v1\/admin\/?/, '')
  if (!rel || rel === 'auth/login') return null
  if (rel.startsWith('auth/')) return null
  if (
    rel.startsWith('staff') ||
    rel.startsWith('roles') ||
    rel.startsWith('modules') ||
    rel.startsWith('organizations')
  ) {
    return 'staff'
  }
  if (rel.startsWith('activities') || rel.startsWith('activity-registrations')) return 'activities'
  if (rel.startsWith('surveys')) return 'surveys'
  if (rel.startsWith('trade-orders')) return 'tradeOrders'
  // trade-orders/wx-shipping/resync 等同交易订单模块
  if (rel.startsWith('votes') || rel.startsWith('vote-entries')) return 'votes'
  if (
    rel.startsWith('activity-verify-staff') ||
    rel.startsWith('festival/verify-staff') ||
    rel.includes('verify-staff') ||
    rel === 'activity/verify'
  ) {
    return 'verifyStaff'
  }
  if (rel.startsWith('articles')) return 'articles'
  if (rel.startsWith('banners')) return 'banners'
  if (rel.startsWith('copy')) return 'copy'
  if (rel.startsWith('gifts')) return 'gifts'
  if (rel.startsWith('flash')) return 'flash'
  if (rel.startsWith('lottery')) return 'lottery'
  if (rel.startsWith('redeems') || rel.startsWith('wx/')) return 'redeems'
  if (rel.startsWith('finance')) return 'finance'
  if (rel.startsWith('risk')) return 'risk'
  if (rel.startsWith('channels')) return 'channels'
  if (rel.startsWith('users')) return 'users'
  if (rel.startsWith('gala-hosts')) return 'galaHosts'
  if (rel.startsWith('bend-users')) return 'bendUsers'
  if (rel.startsWith('bend-staff')) return 'bendStaff'
  if (rel.startsWith('tasks') || rel.startsWith('task-')) return 'tasks'
  if (rel.startsWith('feedback')) return 'feedback'
  if (rel.startsWith('products') || rel.startsWith('skus') || rel.startsWith('listings')) return 'products'
  if (rel.startsWith('icons')) return 'icons'
  if (rel.startsWith('promoters') || rel.startsWith('promoter-')) return 'promoters'
  if (rel.startsWith('test-accounts')) return 'testlab'
  if (rel.startsWith('audit')) return 'audit'
  // config / publish / upload / stats / health / subscribe / home-popup / tree-defaults / cos-probe
  return null
}

function listAdmins(actor = null, { kind = 'all' } = {}) {
  ensureSchema()
  ensureOpsOrganization()
  const ops = ensureOpsOrganization()
  const opsId = Number(ops && ops.id) || 0
  let rows
  if (!actor || isOpsAdmin(actor)) {
    rows = db().prepare(`SELECT * FROM cms_admin ORDER BY id ASC`).all()
  } else {
    rows = db()
      .prepare(`SELECT * FROM cms_admin WHERE organization_id=? ORDER BY id ASC`)
      .all(Number(actor.organizationId) || 0)
  }
  const k = String(kind || 'all').trim().toLowerCase()
  if (k === 'ops') {
    rows = rows.filter((r) => Number(r.organization_id) === opsId || Number(r.is_super) === 1)
  } else if (k === 'bend') {
    rows = rows.filter((r) => Number(r.organization_id) !== opsId && Number(r.is_super) !== 1)
  }
  return rows.map((r) => mapAdmin(r, { withPerms: false }))
}

function listRoles(actor = null) {
  ensureSchema()
  const roles = db()
    .prepare(`SELECT * FROM cms_role ORDER BY builtin DESC, id ASC`)
    .all()
    .map(mapRole)
  if (!actor || actor.isSuper) return roles
  if (isOpsAdmin(actor)) {
    // 运营公司非超管：可管理除超管外全部角色
    return roles.filter((r) => r.code !== 'super_admin')
  }
  // 其它组织：仅可见/可分配「权限严格更小」的角色
  return roles.filter((r) => {
    if (r.code === 'super_admin') return false
    return isStrictSubsetModules(r.modules || [], actorPermissions(actor))
  })
}

function listOrganizations(actor = null) {
  ensureSchema()
  ensureOpsOrganization()
  if (!actor) return []
  // 运营：全量组织。B 端创建活动只需本公司，不能要求 staff（否则下拉为空、保存被前端校验拦住）
  if (isOpsAdmin(actor)) {
    return db()
      .prepare(`SELECT * FROM cms_organization ORDER BY is_ops DESC, id ASC`)
      .all()
      .map(mapOrganization)
  }
  const can =
    (actor.permissions || []).includes('activities') ||
    (actor.permissions || []).includes('votes') ||
    (actor.permissions || []).includes('bendUsers') ||
    (actor.permissions || []).includes('bendStaff') ||
    (actor.permissions || []).includes('staff')
  if (!can) {
    const e = new Error('无权限访问该模块')
    e.status = 403
    throw e
  }
  const org = getOrganizationById(actor.organizationId)
  return org ? [org] : []
}

function createOrganization(body = {}, actor = null) {
  ensureSchema()
  if (actor && !isOpsAdmin(actor)) {
    const e = new Error('仅运营公司可新建组织')
    e.status = 403
    throw e
  }
  if (actor) assertStaffActor(actor)
  const name = String(body.name || '').trim()
  if (!name) throw new Error('请填写组织名称')
  if (name === OPS_ORG_NAME) return mapOrganization(ensureOpsOrganization())
  const exists = db().prepare(`SELECT * FROM cms_organization WHERE name=?`).get(name)
  if (exists) return mapOrganization(exists)
  const now = nowIso()
  let code = String(body.code || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
  if (!code) code = `org_${Date.now().toString(36)}`
  if (code === OPS_ORG_CODE) code = `org_${Date.now().toString(36)}`
  const clash = db().prepare(`SELECT id FROM cms_organization WHERE code=?`).get(code)
  if (clash) code = `${code}_${Math.random().toString(36).slice(2, 6)}`
  const info = db()
    .prepare(
      `INSERT INTO cms_organization (code, name, is_ops, status, owner_user_id, audit_status, created_at, updated_at)
       VALUES (?,?,0,'active',0,'approved',?,?)`
    )
    .run(code, name, now, now)
  return mapOrganization(db().prepare(`SELECT * FROM cms_organization WHERE id=?`).get(Number(info.lastInsertRowid)))
}

function createAdmin(body = {}, actor = null) {
  ensureSchema()
  ensureOpsOrganization()
  // bendStaff 与 staff 均可建号
  if (actor) {
    const can =
      (actor.permissions || []).includes('staff') ||
      (actor.permissions || []).includes('bendStaff') ||
      actor.isSuper
    if (!can) {
      const e = new Error('无权限访问该模块')
      e.status = 403
      throw e
    }
  }
  const username = String(body.username || '').trim()
  const password = String(body.password || '')
  const displayName = String(body.displayName || body.display_name || username).trim()
  const roleId = Number(body.roleId || body.role_id) || 0
  if (!/^[a-zA-Z0-9_]{3,32}$/.test(username)) throw new Error('用户名须为 3–32 位字母数字下划线')
  if (password.length < 6) throw new Error('密码至少 6 位')
  assertAssignableRole(actor, roleId)
  const organizationId = resolveOrganizationIdForCreate(body, actor)
  if (!isOpsAdmin(actor) && Number(organizationId) !== Number(actor.organizationId)) {
    const e = new Error('只能在本组织下新建管理员')
    e.status = 403
    throw e
  }
  const targetIsOps = isOpsOrganizationId(organizationId)
  const bend = targetIsOps
    ? { bendDataScope: 'self', bendCompanyModules: [] }
    : normalizeBendDataFromBody(body, { required: true })
  if (!targetIsOps && !bend.bendDataScope) {
    throw new Error('请选择公司数据展示权限')
  }
  const exists = db().prepare(`SELECT id FROM cms_admin WHERE username=?`).get(username)
  if (exists) throw new Error('用户名已存在')
  const now = nowIso()
  const info = db()
    .prepare(
      `INSERT INTO cms_admin
       (username, display_name, password_hash, role_id, organization_id, status, is_super,
        bend_data_scope, bend_company_modules, created_at, updated_at)
       VALUES (?,?,?,?,?, 'active', 0, ?, ?, ?, ?)`
    )
    .run(
      username,
      displayName,
      hashPassword(password),
      roleId,
      organizationId,
      bend.bendDataScope,
      JSON.stringify(bend.bendCompanyModules || []),
      now,
      now
    )
  return getAdminById(Number(info.lastInsertRowid))
}

function updateAdmin(id, body = {}, actor = null) {
  ensureSchema()
  ensureOpsOrganization()
  const row = db().prepare(`SELECT * FROM cms_admin WHERE id=?`).get(Number(id))
  if (!row) throw new Error('账号不存在')
  assertCanManageAdmin(actor, row)
  const now = nowIso()
  let displayName = String(body.displayName != null ? body.displayName : row.display_name).trim()
  let roleId = body.roleId != null ? Number(body.roleId) : Number(row.role_id)
  let status = body.status != null ? String(body.status) : row.status
  let organizationId = Number(row.organization_id) || 0
  if (status !== 'active' && status !== 'disabled') throw new Error('状态无效')

  if (Number(row.is_super)) {
    // 超管：不可禁用、不可改角色/组织
    status = 'active'
    const superRole = db().prepare(`SELECT id FROM cms_role WHERE code='super_admin'`).get()
    roleId = Number(superRole && superRole.id) || roleId
    organizationId = Number(ensureOpsOrganization().id)
  } else if (Number(roleId) !== Number(row.role_id)) {
    assertAssignableRole(actor, roleId)
  } else {
    const role = db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(roleId)
    if (!role) throw new Error('请选择角色')
    if (role.code === 'super_admin') throw new Error('不可提升为超级管理员')
  }
  if (!Number(row.is_super)) {
    if (isOpsAdmin(actor) && (body.organizationId != null || body.organization_id != null)) {
      const oid = Number(body.organizationId != null ? body.organizationId : body.organization_id) || 0
      const org = getOrganizationById(oid)
      if (!org || org.status !== 'active') throw new Error('组织不存在或已停用')
      organizationId = org.id
    } else if (!isOpsAdmin(actor)) {
      organizationId = Number(actor.organizationId) || organizationId
    }
  }

  const targetIsOps = Number(row.is_super) ? true : isOpsOrganizationId(organizationId)
  let bendScope = String(row.bend_data_scope || 'self')
  let bendModulesJson = String(row.bend_company_modules || '[]')
  if (!Number(row.is_super)) {
    if (
      body.bendDataScope != null ||
      body.bend_data_scope != null ||
      body.bendCompanyModules != null ||
      body.bend_company_modules != null ||
      body.bendDataSelf != null
    ) {
      const bend = targetIsOps
        ? { bendDataScope: 'self', bendCompanyModules: [] }
        : normalizeBendDataFromBody(body, { required: !targetIsOps })
      bendScope = bend.bendDataScope
      bendModulesJson = JSON.stringify(bend.bendCompanyModules || [])
    } else if (targetIsOps) {
      bendScope = 'self'
      bendModulesJson = '[]'
    }
  }

  db()
    .prepare(
      `UPDATE cms_admin SET display_name=?, role_id=?, organization_id=?, status=?,
       bend_data_scope=?, bend_company_modules=?, updated_at=? WHERE id=?`
    )
    .run(displayName, roleId, organizationId, status, bendScope, bendModulesJson, now, row.id)

  if (status === 'disabled') revokeAdminTokens(row.id)

  if (body.password) {
    const pwd = String(body.password)
    if (pwd.length < 6) throw new Error('密码至少 6 位')
    db()
      .prepare(`UPDATE cms_admin SET password_hash=?, updated_at=? WHERE id=?`)
      .run(hashPassword(pwd), now, row.id)
    revokeAdminTokens(row.id)
  }
  return getAdminById(row.id)
}

function deleteAdmin(id, actor = null) {
  ensureSchema()
  const row = db().prepare(`SELECT * FROM cms_admin WHERE id=?`).get(Number(id))
  if (!row) throw new Error('账号不存在')
  assertCanManageAdmin(actor, row)
  if (Number(row.is_super)) throw new Error('不可删除超级管理员')
  if (actor && Number(actor.id) === Number(row.id)) throw new Error('不可删除自己')
  revokeAdminTokens(row.id)
  db().prepare(`DELETE FROM cms_admin WHERE id=?`).run(row.id)
  return { ok: true }
}

function changeOwnPassword(adminId, { oldPassword = '', newPassword = '' } = {}) {
  ensureSchema()
  const row = db().prepare(`SELECT * FROM cms_admin WHERE id=?`).get(Number(adminId))
  if (!row) throw new Error('账号不存在')
  if (!verifyPassword(oldPassword, row.password_hash)) throw new Error('原密码错误')
  if (String(newPassword).length < 6) throw new Error('新密码至少 6 位')
  const now = nowIso()
  db()
    .prepare(`UPDATE cms_admin SET password_hash=?, updated_at=? WHERE id=?`)
    .run(hashPassword(newPassword), now, row.id)
  revokeAdminTokens(row.id)
  const token = issueToken(row.id)
  return { token, admin: getAdminById(row.id) }
}

function sanitizeRoleModules(modules, actor) {
  let cleaned = [...new Set((modules || []).map((k) => String(k || '').trim()).filter(Boolean))]
    .filter((k) => ALL_MODULE_KEYS.includes(k) && k !== 'staff')
  if (actor && !actor.isSuper) {
    const allowed = new Set(actorPermissions(actor).filter((k) => k !== 'staff'))
    cleaned = cleaned.filter((k) => allowed.has(k))
    if (!isStrictSubsetModules(cleaned, actorPermissions(actor))) {
      throw new Error('角色权限必须比当前账号更小')
    }
  }
  return cleaned
}

function createRole(body = {}, actor = null) {
  ensureSchema()
  assertStaffActor(actor)
  const name = String(body.name || '').trim()
  if (!name) throw new Error('请填写角色名称')
  let code = String(body.code || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
  if (!code) code = `role_${Date.now().toString(36)}`
  if (BUILTIN_ROLES[code] || code === 'super_admin') throw new Error('角色编码与内置角色冲突')
  const exists = db().prepare(`SELECT id FROM cms_role WHERE code=?`).get(code)
  if (exists) throw new Error('角色编码已存在')
  const now = nowIso()
  const info = db()
    .prepare(`INSERT INTO cms_role (code, name, builtin, created_at, updated_at) VALUES (?,?,0,?,?)`)
    .run(code, name, now, now)
  const id = Number(info.lastInsertRowid)
  setRolePerms(id, sanitizeRoleModules(body.modules || [], actor))
  return mapRole(db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(id))
}

function updateRole(id, body = {}, actor = null) {
  ensureSchema()
  assertStaffActor(actor)
  const row = db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(Number(id))
  if (!row) throw new Error('角色不存在')
  const now = nowIso()
  const name = String(body.name != null ? body.name : row.name).trim() || row.name
  if (row.code === 'super_admin') {
    if (actor && !actor.isSuper) throw new Error('不可编辑超级管理员角色')
    setRolePerms(row.id, ALL_MODULE_KEYS)
    db().prepare(`UPDATE cms_role SET name=?, updated_at=? WHERE id=?`).run(name, now, row.id)
    return mapRole(db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(row.id))
  }
  if (Number(row.builtin) && actor && !isOpsAdmin(actor)) {
    throw new Error('普通组织不可修改内置角色，请新建自定义角色')
  }
  db().prepare(`UPDATE cms_role SET name=?, updated_at=? WHERE id=?`).run(name, now, row.id)
  if (Array.isArray(body.modules)) {
    setRolePerms(row.id, sanitizeRoleModules(body.modules, actor))
  }
  return mapRole(db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(row.id))
}

function deleteRole(id, actor = null) {
  ensureSchema()
  assertStaffActor(actor)
  const row = db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(Number(id))
  if (!row) throw new Error('角色不存在')
  if (Number(row.builtin)) throw new Error('内置角色不可删除')
  if (actor && !isOpsAdmin(actor)) {
    // 非运营：仅当该角色权限仍属「更小」且未被其它组织占用时允许删——简化为：仅可删未被任何人使用的自定义角色
  }
  const used = db().prepare(`SELECT COUNT(1) AS n FROM cms_admin WHERE role_id=?`).get(row.id)
  if (Number(used && used.n) > 0) throw new Error('仍有账号使用该角色，无法删除')
  db().prepare(`DELETE FROM cms_role_perm WHERE role_id=?`).run(row.id)
  db().prepare(`DELETE FROM cms_role WHERE id=?`).run(row.id)
  return { ok: true }
}

/**
 * B端用户：非运营组织 + 其 /qmyx 登录账号；可创建活动并仅看本组织活动。
 * 与抽奖台 gala_account 通过 company / organization_id 对齐。
 */
function listBendUsers(actor = null) {
  ensureSchema()
  ensureOpsOrganization()
  assertStaffActor(actor)
  let orgs
  if (!isOpsAdmin(actor)) {
    // B端：仅看本公司，用于编辑主办方资料
    const self = getOrganizationById(actor.organizationId)
    orgs = self && !self.isOps ? [self] : []
  } else {
    orgs = db()
      .prepare(`SELECT * FROM cms_organization WHERE is_ops=0 ORDER BY id DESC`)
      .all()
      .map(mapOrganization)
  }
  let activityCountByOrg = new Map()
  try {
    const rows = db()
      .prepare(
        `SELECT organization_id AS oid, COUNT(*) AS n FROM activity
         WHERE organization_id>0 GROUP BY organization_id`
      )
      .all()
    activityCountByOrg = new Map(rows.map((r) => [Number(r.oid), Number(r.n) || 0]))
  } catch (_) {}
  let gala = null
  try {
    gala = require('./galaService')
  } catch (_) {}
  return orgs.map((org) => {
    const staff = db()
      .prepare(`SELECT * FROM cms_admin WHERE organization_id=? ORDER BY id ASC`)
      .all(Number(org.id))
      .map((r) => mapAdmin(r, { withPerms: false }))
    const galaHosts = gala && gala.listHostsByOrganizationId ? gala.listHostsByOrganizationId(org.id) : []
    return {
      organization: org,
      staff,
      galaHosts,
      activityCount: activityCountByOrg.get(Number(org.id)) || 0,
    }
  })
}

function createBendUser(body = {}, actor = null) {
  ensureSchema()
  ensureOpsOrganization()
  assertStaffActor(actor)
  if (!isOpsAdmin(actor)) {
    const e = new Error('仅运营公司可新建 B 端用户')
    e.status = 403
    throw e
  }
  const orgName = String(body.organizationName || body.company || body.orgName || '').trim()
  if (!orgName) throw new Error('请填写公司 / 组织名称')
  const org = createOrganization({ name: orgName, code: body.orgCode || body.code || '' }, actor)
  const role =
    db().prepare(`SELECT * FROM cms_role WHERE code='activity_ops'`).get() ||
    db().prepare(`SELECT * FROM cms_role WHERE code='ops'`).get()
  if (!role) throw new Error('缺少活动运营角色，请先初始化角色')
  const admin = createAdmin(
    {
      username: body.username,
      password: body.password,
      displayName: body.displayName || body.display_name || '',
      roleId: Number(body.roleId || role.id),
      organizationId: org.id,
      // 开通公司首号默认：可看本公司全部 B 端栏目数据
      bendDataScope: 'company',
      bendCompanyModules: BEND_DATA_MODULE_KEYS.slice(),
    },
    actor
  )
  return { organization: org, admin }
}

/**
 * 删除 B 端组织（非运营）：清后台账号与登录态，活动解除组织绑定，抽奖主办解除关联。
 */
function deleteOrganization(id, actor = null) {
  ensureSchema()
  assertStaffActor(actor)
  if (!isOpsAdmin(actor)) {
    const e = new Error('仅运营公司可删除组织')
    e.status = 403
    throw e
  }
  const oid = Number(id) || 0
  if (!oid) throw new Error('缺少组织 id')
  const row = db().prepare(`SELECT * FROM cms_organization WHERE id=?`).get(oid)
  if (!row) throw new Error('组织不存在')
  if (Number(row.is_ops) === 1 || row.code === OPS_ORG_CODE || row.name === OPS_ORG_NAME) {
    throw new Error('运营公司不可删除')
  }
  const admins = db().prepare(`SELECT id FROM cms_admin WHERE organization_id=?`).all(oid)
  const adminIds = (admins || []).map((a) => Number(a.id)).filter(Boolean)
  const tx = db().transaction(() => {
    if (adminIds.length) {
      const placeholders = adminIds.map(() => '?').join(',')
      try {
        db()
          .prepare(`DELETE FROM cms_admin_token WHERE admin_id IN (${placeholders})`)
          .run(...adminIds)
      } catch (_) {}
      db()
        .prepare(`DELETE FROM cms_admin WHERE id IN (${placeholders})`)
        .run(...adminIds)
    }
    try {
      db().prepare(`UPDATE activity SET organization_id=0, updated_at=? WHERE organization_id=?`).run(nowIso(), oid)
    } catch (_) {}
    try {
      // 抽奖台主办若按组织绑定则解除
      db().prepare(`UPDATE gala_account SET organization_id=0 WHERE organization_id=?`).run(oid)
    } catch (_) {}
    try {
      db().prepare(`UPDATE vote_campaign SET organization_id=0 WHERE organization_id=?`).run(oid)
    } catch (_) {}
    db().prepare(`DELETE FROM cms_organization WHERE id=?`).run(oid)
  })
  tx()
  return { ok: true, id: oid, deletedAdmins: adminIds.length }
}

module.exports = {
  MODULES,
  ALL_MODULE_KEYS,
  BEND_DATA_MODULE_KEYS,
  OPS_ORG_CODE,
  OPS_ORG_NAME,
  ensureSchema,
  ensureSchemaAsync,
  listModulesCatalog,
  login,
  logout,
  me,
  requireCmsAdmin,
  assertModule,
  extractBearer,
  moduleForAdminPath,
  listAdmins,
  listRoles,
  listOrganizations,
  createOrganization,
  updateOrganization,
  deleteOrganization,
  getOrganizationPublic,
  upsertOrganizationByOwner,
  listOrganizationsByOwner,
  getOwnedOrganization,
  setOrganizationAuditAdmin,
  orgAuditOf,
  isOrganizationPublic,
  listBendUsers,
  createBendUser,
  createAdmin,
  updateAdmin,
  deleteAdmin,
  changeOwnPassword,
  createRole,
  updateRole,
  deleteRole,
  getAdminById,
  isOpsAdmin,
  ensureOpsOrganization,
  getOrganizationById,
  canViewCompanyModuleData,
  creatorScopeWhere,
  assertCreatorAccess,
  parseBendCompanyModules,
  parseIdList,
  organizationFilterWhere,
  getAdminLabelById,
  getOrganizationNameById,
}
