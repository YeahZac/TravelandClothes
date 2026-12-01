/**
 * 运营台（/qmyx）账号 + 模块权限 RBAC
 */
const crypto = require('crypto')
const dbMod = require('../db')

const TOKEN_TTL_MS = Number(process.env.CMS_ADMIN_TOKEN_TTL_MS || 7 * 24 * 60 * 60 * 1000)
const tokenCache = new Map()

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
  { key: 'festival', group: '内容与壳层', label: '汉服节' },
  { key: 'activities', group: '内容与壳层', label: '活动管理' },
  { key: 'shell', group: '内容与壳层', label: '品牌 / Tab / 模块' },
  { key: 'icons', group: '内容与壳层', label: '图标素材' },
  { key: 'entries', group: '系统设置', label: '入口与模块' },
  { key: 'promoters', group: '系统设置', label: '推广用户' },
  { key: 'verifyStaff', group: '系统设置', label: '验票管理员' },
  { key: 'testlab', group: '系统设置', label: '测试账号' },
  { key: 'audit', group: '系统设置', label: '操作审计' },
  { key: 'staff', group: '系统设置', label: '账号与权限' },
]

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
      'festival',
      'activities',
      'shell',
      'icons',
      'entries',
    ],
  },
  support: {
    name: '客服履约',
    modules: ['dash', 'users', 'feedback', 'redeems', 'verifyStaff', 'galaHosts'],
  },
  activity_ops: {
    name: '活动运营',
    modules: ['dash', 'activities', 'festival', 'articles', 'banners'],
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
  schemaReady = true
  seedDefaults()
}

async function ensureSchemaAsync() {
  if (dbMod.DIALECT !== 'mysql') {
    ensureSchema()
    return
  }
  const run = (sql) => dbMod.queryAsync(sql)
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
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    is_super TINYINT NOT NULL DEFAULT 0,
    last_login_at VARCHAR(40) NOT NULL DEFAULT '',
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    KEY idx_cms_admin_role (role_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS cms_admin_token (
    token VARCHAR(64) PRIMARY KEY,
    admin_id BIGINT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    expires_at VARCHAR(40) NOT NULL,
    KEY idx_cms_token_admin (admin_id)
  )`)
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

function seedDefaults() {
  const d = dbMod.open()
  const now = nowIso()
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
         (username, display_name, password_hash, role_id, status, is_super, created_at, updated_at)
         VALUES (?,?,?,?, 'active', 1, ?, ?)`
      )
      .run(username, '超级管理员', hashPassword(password), Number(superRole && superRole.id) || 0, now, now)
    console.log('[cmsAuth] seeded default admin', username, 'id=', info.lastInsertRowid)
  } else {
    // 保证默认 admin 仍是超管角色；不覆盖已改密码
    d.prepare(
      `UPDATE cms_admin SET is_super=1, role_id=?, status='active', updated_at=? WHERE id=?`
    ).run(Number(superRole && superRole.id) || admin.role_id, now, admin.id)
  }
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
  const perms =
    Number(row.is_super) || (role && role.code === 'super_admin')
      ? ALL_MODULE_KEYS.slice()
      : withPerms
        ? rolePerms(row.role_id)
        : []
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || '',
    roleId: Number(row.role_id) || 0,
    roleCode: (role && role.code) || '',
    roleName: (role && role.name) || '',
    status: row.status || 'active',
    isSuper: !!Number(row.is_super) || !!(role && role.code === 'super_admin'),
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
  if ((admin.permissions || []).includes(key)) return true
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
  if (rel.startsWith('staff') || rel.startsWith('roles') || rel.startsWith('modules')) return 'staff'
  if (rel.startsWith('activities') || rel.startsWith('activity-registrations')) return 'activities'
  if (rel.startsWith('festival/verify-staff') || rel.includes('verify-staff')) return 'verifyStaff'
  if (rel.startsWith('festival')) return 'festival'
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

function listAdmins() {
  ensureSchema()
  return db()
    .prepare(`SELECT * FROM cms_admin ORDER BY id ASC`)
    .all()
    .map((r) => mapAdmin(r, { withPerms: false }))
}

function listRoles() {
  ensureSchema()
  return db()
    .prepare(`SELECT * FROM cms_role ORDER BY builtin DESC, id ASC`)
    .all()
    .map(mapRole)
}

function createAdmin(body = {}, actor = null) {
  ensureSchema()
  if (actor) assertModule(actor, 'staff')
  const username = String(body.username || '').trim()
  const password = String(body.password || '')
  const displayName = String(body.displayName || body.display_name || username).trim()
  const roleId = Number(body.roleId || body.role_id) || 0
  if (!/^[a-zA-Z0-9_]{3,32}$/.test(username)) throw new Error('用户名须为 3–32 位字母数字下划线')
  if (password.length < 6) throw new Error('密码至少 6 位')
  const role = db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(roleId)
  if (!role) throw new Error('请选择角色')
  if (role.code === 'super_admin') throw new Error('不可创建第二个超级管理员角色账号（请用内置 admin）')
  const exists = db().prepare(`SELECT id FROM cms_admin WHERE username=?`).get(username)
  if (exists) throw new Error('用户名已存在')
  const now = nowIso()
  const info = db()
    .prepare(
      `INSERT INTO cms_admin
       (username, display_name, password_hash, role_id, status, is_super, created_at, updated_at)
       VALUES (?,?,?,?, 'active', 0, ?, ?)`
    )
    .run(username, displayName, hashPassword(password), roleId, now, now)
  return getAdminById(Number(info.lastInsertRowid))
}

function updateAdmin(id, body = {}, actor = null) {
  ensureSchema()
  if (actor) assertModule(actor, 'staff')
  const row = db().prepare(`SELECT * FROM cms_admin WHERE id=?`).get(Number(id))
  if (!row) throw new Error('账号不存在')
  const now = nowIso()
  let displayName = String(body.displayName != null ? body.displayName : row.display_name).trim()
  let roleId = body.roleId != null ? Number(body.roleId) : Number(row.role_id)
  let status = body.status != null ? String(body.status) : row.status
  if (status !== 'active' && status !== 'disabled') throw new Error('状态无效')

  if (Number(row.is_super)) {
    // 超管：不可禁用、不可改角色
    status = 'active'
    const superRole = db().prepare(`SELECT id FROM cms_role WHERE code='super_admin'`).get()
    roleId = Number(superRole && superRole.id) || roleId
  } else {
    const role = db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(roleId)
    if (!role) throw new Error('请选择角色')
    if (role.code === 'super_admin') throw new Error('不可提升为超级管理员')
  }

  db()
    .prepare(`UPDATE cms_admin SET display_name=?, role_id=?, status=?, updated_at=? WHERE id=?`)
    .run(displayName, roleId, status, now, row.id)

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
  if (actor) assertModule(actor, 'staff')
  const row = db().prepare(`SELECT * FROM cms_admin WHERE id=?`).get(Number(id))
  if (!row) throw new Error('账号不存在')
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

function createRole(body = {}, actor = null) {
  ensureSchema()
  if (actor) assertModule(actor, 'staff')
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
  setRolePerms(id, body.modules || [])
  return mapRole(db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(id))
}

function updateRole(id, body = {}, actor = null) {
  ensureSchema()
  if (actor) assertModule(actor, 'staff')
  const row = db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(Number(id))
  if (!row) throw new Error('角色不存在')
  const now = nowIso()
  const name = String(body.name != null ? body.name : row.name).trim() || row.name
  if (row.code === 'super_admin') {
    setRolePerms(row.id, ALL_MODULE_KEYS)
    db().prepare(`UPDATE cms_role SET name=?, updated_at=? WHERE id=?`).run(name, now, row.id)
    return mapRole(db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(row.id))
  }
  db().prepare(`UPDATE cms_role SET name=?, updated_at=? WHERE id=?`).run(name, now, row.id)
  if (Array.isArray(body.modules)) {
    const mods = body.modules.filter((k) => k !== 'staff' || false)
    // 非超管角色不允许授予 staff（避免越权建超管通道）；若需要可再放开
    const cleaned = mods.filter((k) => ALL_MODULE_KEYS.includes(k) && k !== 'staff')
    setRolePerms(row.id, cleaned)
  }
  return mapRole(db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(row.id))
}

function deleteRole(id, actor = null) {
  ensureSchema()
  if (actor) assertModule(actor, 'staff')
  const row = db().prepare(`SELECT * FROM cms_role WHERE id=?`).get(Number(id))
  if (!row) throw new Error('角色不存在')
  if (Number(row.builtin)) throw new Error('内置角色不可删除')
  const used = db().prepare(`SELECT COUNT(1) AS n FROM cms_admin WHERE role_id=?`).get(row.id)
  if (Number(used && used.n) > 0) throw new Error('仍有账号使用该角色，无法删除')
  db().prepare(`DELETE FROM cms_role_perm WHERE role_id=?`).run(row.id)
  db().prepare(`DELETE FROM cms_role WHERE id=?`).run(row.id)
  return { ok: true }
}

module.exports = {
  MODULES,
  ALL_MODULE_KEYS,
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
  createAdmin,
  updateAdmin,
  deleteAdmin,
  changeOwnPassword,
  createRole,
  updateRole,
  deleteRole,
  getAdminById,
}
