/**
 * B 端调查问卷：配置对齐活动报名表单（内置字段 + 身份证号校验），
 * 生成可提交的移动端 H5 链接；运营台查看答卷与导出 CSV。
 */
const crypto = require('crypto')
const dbMod = require('../db')
const mediaUrl = require('../mediaUrl')
const {
  FORM_FIELD_PRESETS,
  FORM_FIELD_TYPES,
  isValidCnIdCard,
  normalizeTemporalValue,
  normalizeShowWhen,
  isFieldVisible,
} = require('./formFieldPresets')

let schemaReady = false

/** 与活动共用 FORM_FIELD_PRESETS */
const BUILTIN_FIELD_PRESETS = FORM_FIELD_PRESETS

function nowIso() {
  return dbMod.nowIso()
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

function adminMedia(url) {
  const raw = String(url || '').trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) return raw
  return mediaUrl.adminDisplayUrl(raw) || mediaUrl.adminProxyUrl(raw) || raw
}

function publicBaseUrl() {
  return String(process.env.PUBLIC_BASE_URL || '')
    .trim()
    .replace(/\/$/, '')
}

function makePublicToken() {
  return crypto.randomBytes(12).toString('hex')
}

function db() {
  ensureSchema()
  return dbMod.open()
}

function ensureSchema() {
  if (schemaReady) return
  if (dbMod.DIALECT === 'mysql') {
    schemaReady = true
    return
  }
  const d = dbMod.open()
  d.exec(`
    CREATE TABLE IF NOT EXISTS survey (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      public_token TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      cover_url TEXT NOT NULL DEFAULT '',
      detail_html TEXT NOT NULL DEFAULT '',
      notice_html TEXT NOT NULL DEFAULT '',
      success_html TEXT NOT NULL DEFAULT '',
      submit_deadline TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'on',
      pinned INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      organization_id INTEGER NOT NULL DEFAULT 0,
      created_by_admin_id INTEGER NOT NULL DEFAULT 0,
      view_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uk_survey_token ON survey(public_token);
    CREATE INDEX IF NOT EXISTS idx_survey_status ON survey(status, pinned, sort_order);
    CREATE INDEX IF NOT EXISTS idx_survey_org ON survey(organization_id);
    CREATE TABLE IF NOT EXISTS survey_form_field (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      survey_id INTEGER NOT NULL,
      field_key TEXT NOT NULL DEFAULT '',
      label TEXT NOT NULL DEFAULT '',
      field_type TEXT NOT NULL DEFAULT 'text',
      required INTEGER NOT NULL DEFAULT 1,
      hint TEXT NOT NULL DEFAULT '',
      placeholder TEXT NOT NULL DEFAULT '',
      options_json TEXT NOT NULL DEFAULT '[]',
      show_when_json TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_survey_field_sid ON survey_form_field(survey_id);
    CREATE TABLE IF NOT EXISTS survey_submission (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      survey_id INTEGER NOT NULL,
      form_json TEXT NOT NULL DEFAULT '{}',
      client_ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_survey_sub_sid ON survey_submission(survey_id, id);
  `)
  try {
    dbMod.addColumnIfMissing(
      d,
      'survey_form_field',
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
  await run(`CREATE TABLE IF NOT EXISTS survey (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    public_token VARCHAR(64) NOT NULL DEFAULT '',
    title VARCHAR(191) NOT NULL DEFAULT '',
    cover_url VARCHAR(512) NOT NULL DEFAULT '',
    detail_html MEDIUMTEXT,
    notice_html MEDIUMTEXT,
    success_html MEDIUMTEXT,
    submit_deadline VARCHAR(40) NOT NULL DEFAULT '',
    status VARCHAR(16) NOT NULL DEFAULT 'on',
    pinned TINYINT NOT NULL DEFAULT 0,
    sort_order INT NOT NULL DEFAULT 0,
    organization_id BIGINT NOT NULL DEFAULT 0,
    created_by_admin_id BIGINT NOT NULL DEFAULT 0,
    view_count INT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    UNIQUE KEY uk_survey_token (public_token),
    KEY idx_survey_status (status, pinned, sort_order),
    KEY idx_survey_org (organization_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS survey_form_field (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    survey_id BIGINT NOT NULL,
    field_key VARCHAR(64) NOT NULL DEFAULT '',
    label VARCHAR(64) NOT NULL DEFAULT '',
    field_type VARCHAR(24) NOT NULL DEFAULT 'text',
    required TINYINT NOT NULL DEFAULT 1,
    hint VARCHAR(255) NOT NULL DEFAULT '',
    placeholder VARCHAR(128) NOT NULL DEFAULT '',
    options_json TEXT,
    show_when_json TEXT,
    sort_order INT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    KEY idx_survey_field_sid (survey_id)
  )`)
  await run(`CREATE TABLE IF NOT EXISTS survey_submission (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    survey_id BIGINT NOT NULL,
    form_json TEXT,
    client_ip VARCHAR(64) NOT NULL DEFAULT '',
    user_agent VARCHAR(512) NOT NULL DEFAULT '',
    created_at VARCHAR(40) NOT NULL,
    KEY idx_survey_sub_sid (survey_id, id)
  )`)
  try {
    await run(`ALTER TABLE survey_form_field ADD COLUMN show_when_json TEXT`)
  } catch (_) {}
  schemaReady = true
}

function isOpsActor(actor) {
  return !!(actor && (actor.isSuper || actor.isOpsOrg))
}

function assertSurveyActorAccess(row, actor) {
  if (!actor || isOpsActor(actor)) return
  if (!row) {
    const e = new Error('问卷不存在')
    e.status = 404
    throw e
  }
  if (Number(row.organization_id || 0) !== Number(actor.organizationId || 0)) {
    const e = new Error('无权操作其他组织的问卷')
    e.status = 403
    throw e
  }
  try {
    require('./cmsAuthService').assertCreatorAccess(row, actor, 'surveys')
  } catch (e) {
    if (e && e.status === 403) throw e
  }
}

function bendCreatorScopeWhere(actor, { alias = '', col = 'created_by_admin_id' } = {}) {
  try {
    return require('./cmsAuthService').creatorScopeWhere(actor, 'surveys', { alias, col })
  } catch (_) {
    return { sql: '', args: [] }
  }
}

function submissionCount(surveyId) {
  try {
    return Number(
      db()
        .prepare(`SELECT COUNT(*) AS n FROM survey_submission WHERE survey_id=?`)
        .get(Number(surveyId)).n || 0
    )
  } catch (_) {
    return 0
  }
}

function mapField(row) {
  if (!row) return null
  const t = String(row.field_type || 'text')
  return {
    id: row.id,
    surveyId: row.survey_id,
    key: row.field_key || '',
    label: row.label || '',
    type: FORM_FIELD_TYPES.has(t) ? t : 'text',
    required: !!Number(row.required),
    hint: row.hint || '',
    placeholder: row.placeholder || '',
    options: parseJson(row.options_json, []) || [],
    showWhen: normalizeShowWhen(parseJson(row.show_when_json, null) || row.show_when_json),
    sortOrder: Number(row.sort_order) || 0,
  }
}

function fieldsOf(surveyId) {
  return db()
    .prepare(`SELECT * FROM survey_form_field WHERE survey_id=? ORDER BY sort_order ASC, id ASC`)
    .all(Number(surveyId))
    .map(mapField)
}

function publicUrlFor(token) {
  const t = String(token || '').trim()
  if (!t) return ''
  const base = publicBaseUrl()
  return base ? `${base}/s/${t}` : `/s/${t}`
}

function mapSurvey(row, { forAdmin = false, fields = null } = {}) {
  if (!row) return null
  const cmsAuth = require('./cmsAuthService')
  const cover = forAdmin ? adminMedia(row.cover_url) : clientMedia(row.cover_url)
  const formFields = fields != null ? fields : fieldsOf(row.id)
  const out = {
    id: row.id,
    publicToken: row.public_token || '',
    publicUrl: publicUrlFor(row.public_token),
    title: row.title || '',
    coverUrl: cover,
    coverUrlRaw: row.cover_url || '',
    detailHtml: row.detail_html || '',
    noticeHtml: row.notice_html || '',
    successHtml: row.success_html || '',
    submitDeadline: row.submit_deadline || '',
    status: row.status || 'on',
    pinned: !!Number(row.pinned),
    sortOrder: Number(row.sort_order) || 0,
    organizationId: Number(row.organization_id) || 0,
    organizationName: cmsAuth.getOrganizationNameById(row.organization_id) || '',
    createdByAdminId: Number(row.created_by_admin_id) || 0,
    createdByAdminName: cmsAuth.getAdminLabelById(row.created_by_admin_id) || '',
    viewCount: Number(row.view_count) || 0,
    submissionCount: submissionCount(row.id),
    formFields,
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  }
  return out
}

function replaceFormFields(surveyId, formFields) {
  const now = nowIso()
  const keep = []
  const list = Array.isArray(formFields) ? formFields : []
  for (let i = 0; i < list.length; i++) {
    const f = list[i] || {}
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
      throw new Error(`问卷字段「${label}」为单选/多选时请配置选项`)
    }
    const options = JSON.stringify(opts)
    const showWhen = normalizeShowWhen(f.showWhen || f.show_when)
    const showWhenJson = showWhen ? JSON.stringify(showWhen) : ''
    const sortRaw = f.sortOrder != null ? f.sortOrder : f.sort_order != null ? f.sort_order : i
    const sortNum = Number(sortRaw)
    const sort = Number.isFinite(sortNum) ? sortNum : i
    if (fid) {
      const exist = db()
        .prepare(`SELECT id FROM survey_form_field WHERE id=? AND survey_id=?`)
        .get(fid, surveyId)
      if (exist) {
        try {
          db()
            .prepare(
              `UPDATE survey_form_field SET field_key=?, label=?, field_type=?, required=?, hint=?, placeholder=?, options_json=?, show_when_json=?, sort_order=?, updated_at=? WHERE id=?`
            )
            .run(key, label, fieldType, required, hint, placeholder, options, showWhenJson, sort, now, fid)
        } catch (_) {
          db()
            .prepare(
              `UPDATE survey_form_field SET field_key=?, label=?, field_type=?, required=?, hint=?, placeholder=?, options_json=?, sort_order=?, updated_at=? WHERE id=?`
            )
            .run(key, label, fieldType, required, hint, placeholder, options, sort, now, fid)
        }
        keep.push(fid)
        continue
      }
    }
    try {
      const info = db()
        .prepare(
          `INSERT INTO survey_form_field
           (survey_id, field_key, label, field_type, required, hint, placeholder, options_json, show_when_json, sort_order, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(surveyId, key, label, fieldType, required, hint, placeholder, options, showWhenJson, sort, now, now)
      keep.push(Number(info.lastInsertRowid || info.insertId))
    } catch (_) {
      const info = db()
        .prepare(
          `INSERT INTO survey_form_field
           (survey_id, field_key, label, field_type, required, hint, placeholder, options_json, sort_order, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(surveyId, key, label, fieldType, required, hint, placeholder, options, sort, now, now)
      keep.push(Number(info.lastInsertRowid || info.insertId))
    }
  }
  const all = db().prepare(`SELECT id FROM survey_form_field WHERE survey_id=?`).all(surveyId)
  for (const r of all) {
    if (!keep.includes(Number(r.id))) {
      db().prepare(`DELETE FROM survey_form_field WHERE id=?`).run(r.id)
    }
  }
}

function resolveOrganizationId(body, actor) {
  let oid = Number(body.organizationId || body.organization_id) || 0
  if (!isOpsActor(actor)) {
    oid = Number(actor && actor.organizationId) || 0
  }
  if (!oid && actor) oid = Number(actor.organizationId) || 0
  return oid
}

function upsertSurvey(body = {}, actor = null) {
  ensureSchema()
  const id = Number(body.id || 0)
  const now = nowIso()
  let exist = null
  if (id) {
    exist = db().prepare(`SELECT * FROM survey WHERE id=?`).get(id)
    if (!exist) throw new Error('问卷不存在')
    assertSurveyActorAccess(exist, actor)
  }
  const title = String(body.title || '').trim()
  if (!title) throw new Error('请填写问卷标题')
  // 运营台仅维护标题 + 表单字段；其余列保留库内值 / 新建默认空
  const organizationId = resolveOrganizationId(
    exist ? { organizationId: exist.organization_id } : body,
    actor
  )
  const formFields = Array.isArray(body.formFields) ? body.formFields : body.fields || []

  let surveyId = id
  if (exist) {
    db()
      .prepare(`UPDATE survey SET title=?, organization_id=?, updated_at=? WHERE id=?`)
      .run(title.slice(0, 191), organizationId, now, id)
  } else {
    const token = makePublicToken()
    const createdBy = Number(actor && actor.id) || 0
    const info = db()
      .prepare(
        `INSERT INTO survey
         (public_token, title, cover_url, detail_html, notice_html, success_html, submit_deadline,
          status, pinned, sort_order, organization_id, created_by_admin_id, view_count, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`
      )
      .run(token, title.slice(0, 191), '', '', '', '', '', 'on', 0, 0, organizationId, createdBy, now, now)
    surveyId = Number(info.lastInsertRowid || info.insertId)
  }
  replaceFormFields(surveyId, formFields)
  return getAdmin(surveyId, actor)
}

function getAdmin(id, actor = null) {
  ensureSchema()
  const row = db().prepare(`SELECT * FROM survey WHERE id=?`).get(Number(id))
  if (!row) return null
  assertSurveyActorAccess(row, actor)
  return { survey: mapSurvey(row, { forAdmin: true }) }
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
  const creator = bendCreatorScopeWhere(actor)
  if (creator.sql) {
    where.push(creator.sql)
    args.push(...creator.args)
  }
  const qq = String(q || '').trim()
  if (qq) {
    where.push(`(title LIKE ? OR public_token LIKE ? OR CAST(id AS CHAR) LIKE ?)`)
    const like = `%${qq}%`
    args.push(like, like, like)
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const ps = Math.min(100, Math.max(5, Number(pageSize) || 30))
  const pg = Math.max(1, Number(page) || 1)
  const total = db().prepare(`SELECT COUNT(*) AS n FROM survey ${w}`).get(...args).n
  const rows = db()
    .prepare(
      `SELECT * FROM survey ${w} ORDER BY pinned DESC, sort_order ASC, created_at DESC, id DESC LIMIT ? OFFSET ?`
    )
    .all(...args, ps, (pg - 1) * ps)
  return {
    total,
    page: pg,
    pageSize: ps,
    list: rows.map((r) => mapSurvey(r, { forAdmin: true, fields: [] })),
    fieldPresets: BUILTIN_FIELD_PRESETS,
  }
}

function setSurveyStatus(id, status, actor = null) {
  ensureSchema()
  const st = String(status || '') === 'off' ? 'off' : 'on'
  const row = db().prepare(`SELECT * FROM survey WHERE id=?`).get(Number(id))
  if (!row) throw new Error('问卷不存在')
  assertSurveyActorAccess(row, actor)
  db()
    .prepare(`UPDATE survey SET status=?, updated_at=? WHERE id=?`)
    .run(st, nowIso(), Number(id))
  return getAdmin(Number(id), actor)
}

function deleteSurvey(id, actor = null) {
  ensureSchema()
  const sid = Number(id)
  const row = db().prepare(`SELECT * FROM survey WHERE id=?`).get(sid)
  if (!row) throw new Error('问卷不存在')
  assertSurveyActorAccess(row, actor)
  const n = submissionCount(sid)
  if (n > 0) throw new Error('已有答卷，不可删除（可先下架）')
  db().prepare(`DELETE FROM survey_form_field WHERE survey_id=?`).run(sid)
  db().prepare(`DELETE FROM survey WHERE id=?`).run(sid)
  return { ok: true }
}

function isSurveyOpen(row) {
  if (!row || String(row.status) !== 'on') return false
  const dl = String(row.submit_deadline || '').trim()
  if (!dl) return true
  const t = Date.parse(dl)
  if (!Number.isFinite(t)) return true
  return Date.now() <= t
}

function getPublicByToken(token, { bumpView = false } = {}) {
  ensureSchema()
  const t = String(token || '').trim()
  if (!t) return null
  const row = db().prepare(`SELECT * FROM survey WHERE public_token=?`).get(t)
  if (!row || String(row.status) !== 'on') return null
  if (bumpView) {
    try {
      db().prepare(`UPDATE survey SET view_count=view_count+1 WHERE id=?`).run(row.id)
      row.view_count = Number(row.view_count || 0) + 1
    } catch (_) {}
  }
  const survey = mapSurvey(row, { forAdmin: false })
  survey.open = isSurveyOpen(row)
  survey.closedReason = survey.open ? '' : row.submit_deadline ? '提交已截止' : '问卷已下架'
  return survey
}

function validateForm(fields, form) {
  const data = form && typeof form === 'object' ? form : {}
  const allFields = Array.isArray(fields) ? fields : []
  const visible = allFields.filter((f) => isFieldVisible(f, data, allFields))
  const out = {}
  for (const f of visible) {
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
      out[f.key] = normalizeTemporalValue(f.type, v, f.label, !!f.required)
      continue
    }
    const s = v == null ? '' : String(v).trim()
    if (f.required && !s) {
      throw new Error(f.type === 'radio' ? `请选择${f.label}` : `请填写${f.label}`)
    }
    if ((f.key === 'phone' || f.type === 'phone') && s) {
      if (!/^1\d{10}$/.test(s)) throw new Error('请填写有效手机号')
    }
    if (f.type === 'number' && s) {
      if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`${f.label}请填写数字`)
    }
    if ((f.key === 'email' || /邮箱|email/i.test(f.label || '')) && s) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new Error('请填写有效邮箱')
    }
    if (
      (f.key === 'id_card' || f.type === 'idcard' || /身份证/.test(f.label || '')) &&
      s
    ) {
      if (!isValidCnIdCard(s)) throw new Error('请填写有效的18位身份证号')
      out[f.key] = s.toUpperCase()
      continue
    }
    out[f.key] = s
  }
  return out
}

function submitByToken(token, body = {}, meta = {}) {
  ensureSchema()
  const t = String(token || '').trim()
  const row = db().prepare(`SELECT * FROM survey WHERE public_token=?`).get(t)
  if (!row || String(row.status) !== 'on') {
    const e = new Error('问卷不存在或已下架')
    e.status = 404
    throw e
  }
  if (!isSurveyOpen(row)) {
    const e = new Error('提交已截止')
    e.status = 400
    throw e
  }
  const fields = fieldsOf(row.id)
  const form = validateForm(fields, body.form || body)
  const now = nowIso()
  const info = db()
    .prepare(
      `INSERT INTO survey_submission (survey_id, form_json, client_ip, user_agent, created_at)
       VALUES (?,?,?,?,?)`
    )
    .run(
      row.id,
      JSON.stringify(form),
      String(meta.ip || '').slice(0, 64),
      String(meta.ua || '').slice(0, 512),
      now
    )
  return {
    ok: true,
    submissionId: Number(info.lastInsertRowid || info.insertId),
    successHtml: row.success_html || '',
  }
}

function mapSubmission(row) {
  if (!row) return null
  return {
    id: row.id,
    surveyId: row.survey_id,
    form: parseJson(row.form_json, {}) || {},
    clientIp: row.client_ip || '',
    userAgent: row.user_agent || '',
    createdAt: require('./chinaDay').formatChinaDateTime(row.created_at) || row.created_at || '',
  }
}

function listSubmissionsAdmin(surveyId, { page = 1, pageSize = 50, q = '', actor = null } = {}) {
  ensureSchema()
  const sid = Number(surveyId)
  const survey = db().prepare(`SELECT * FROM survey WHERE id=?`).get(sid)
  if (!survey) throw new Error('问卷不存在')
  assertSurveyActorAccess(survey, actor)
  const where = ['survey_id=?']
  const args = [sid]
  const qq = String(q || '').trim()
  if (qq) {
    where.push(`(form_json LIKE ? OR CAST(id AS CHAR) LIKE ?)`)
    const like = `%${qq}%`
    args.push(like, like)
  }
  const w = `WHERE ${where.join(' AND ')}`
  const ps = Math.min(200, Math.max(5, Number(pageSize) || 50))
  const pg = Math.max(1, Number(page) || 1)
  const total = db().prepare(`SELECT COUNT(*) AS n FROM survey_submission ${w}`).get(...args).n
  const rows = db()
    .prepare(`SELECT * FROM survey_submission ${w} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, ps, (pg - 1) * ps)
  return {
    total,
    page: pg,
    pageSize: ps,
    survey: mapSurvey(survey, { forAdmin: true }),
    list: rows.map(mapSubmission),
  }
}

function buildCsv(surveyId, { q = '', actor = null } = {}) {
  const data = listSubmissionsAdmin(surveyId, { page: 1, pageSize: 5000, q, actor })
  const fields = (data.survey && data.survey.formFields) || []
  const keys = fields.map((f) => f.key).filter(Boolean)
  ;(data.list || []).forEach((r) => {
    Object.keys(r.form || {}).forEach((k) => {
      if (!keys.includes(k)) keys.push(k)
    })
  })
  const labels = keys.map((k) => {
    const f = fields.find((x) => x.key === k)
    return (f && f.label) || k
  })
  const head = ['答卷ID', '提交时间', 'IP', ...labels]
  const escape = (c) => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`
  const lines = [head.map(escape).join(',')]
  for (const r of data.list || []) {
    const form = r.form || {}
    lines.push(
      [
        r.id,
        r.createdAt || '',
        r.clientIp || '',
        ...keys.map((k) => {
          const val = form[k]
          if (Array.isArray(val)) return val.join('/')
          if (val && typeof val === 'object' && (val.start != null || val.end != null)) {
            return `${val.start || ''} ~ ${val.end || ''}`
          }
          return val == null ? '' : val
        }),
      ]
        .map(escape)
        .join(',')
    )
  }
  return {
    filename: `survey-${surveyId}-${String((data.survey && data.survey.title) || surveyId).replace(
      /[\\/:*?"<>|]/g,
      '_'
    )}.csv`,
    csv: `\ufeff${lines.join('\n')}`,
    total: data.total,
  }
}

/** 移动端问卷页 HTML（同域 /s/:token） */
function renderPublicPageHtml(token) {
  const t = String(token || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
  if (!t) {
    return '<!DOCTYPE html><html><body>链接无效</body></html>'
  }
  const apiBase = '/api/traffic/v1'
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover"/>
<meta name="format-detection" content="telephone=no"/>
<title>调查问卷</title>
<style>
:root{--bg:#f6f1ea;--card:#fff;--ink:#2c2825;--sub:#7a736a;--line:#e8e2d8;--accent:#c45c3e;--accent2:#a84a30;--ok:#2f7d4a;--err:#b42318}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;background:linear-gradient(180deg,#fbf7f1 0%,#f0e8dc 100%);color:var(--ink);min-height:100vh}
.wrap{max-width:560px;margin:0 auto;padding:16px 16px 40px}
.hero{border-radius:16px;overflow:hidden;background:#ddd;margin-bottom:14px;aspect-ratio:16/9}
.hero img{width:100%;height:100%;object-fit:cover;display:block}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 16px;margin-bottom:12px;box-shadow:0 8px 24px rgba(60,40,20,.06)}
h1{font-size:22px;line-height:1.35;margin:0 0 8px}
.meta{font-size:12px;color:var(--sub);margin-bottom:10px}
.detail,.notice{font-size:14px;line-height:1.7;color:#3d3832;word-break:break-word}
.notice{margin-top:10px;padding-top:10px;border-top:1px dashed var(--line);color:var(--sub);font-size:13px}
.field{display:block;margin:0 0 14px}
.field .lab{display:flex;align-items:baseline;gap:4px;font-size:14px;font-weight:600;margin-bottom:6px}
.field .lab .req{color:var(--accent)}
.field .hint{font-size:12px;color:var(--sub);font-weight:400;margin:2px 0 8px}
.field .range{display:flex;flex-direction:column;gap:10px}
input[type=text],input[type=tel],input[type=number],input[type=date],input[type=datetime-local],textarea,select{
  width:100%;min-height:44px;padding:12px 14px;border:1px solid var(--line);border-radius:10px;font-size:16px;line-height:1.35;background:#fff;color:var(--ink);-webkit-appearance:none;appearance:none
}
input[type=date],input[type=datetime-local]{display:block}
select{background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath fill='%237a736a' d='M1 1l5 5 5-5'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 14px center;padding-right:36px}
textarea{min-height:88px;resize:vertical}
.opts{display:flex;flex-direction:column;gap:8px}
.opts label{display:flex;align-items:center;gap:8px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;font-size:14px;background:#faf8f5}
.opts input{width:auto;min-height:0;padding:0}
.btn{display:block;width:100%;padding:14px;border:0;border-radius:12px;background:linear-gradient(135deg,var(--accent),var(--accent2));color:#fff;font-size:16px;font-weight:700;margin-top:8px}
.btn:disabled{opacity:.55}
.msg{text-align:center;padding:28px 12px}
.msg.ok{color:var(--ok)}
.msg.err{color:var(--err)}
.toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);background:rgba(40,32,28,.92);color:#fff;padding:10px 16px;border-radius:999px;font-size:13px;max-width:86%;z-index:20;display:none}
</style>
</head>
<body>
<div class="wrap" id="app"><div class="card"><p class="meta">加载中…</p></div></div>
<div class="toast" id="toast"></div>
<script>
(function(){
  var TOKEN=${JSON.stringify(t)};
  var API=${JSON.stringify(apiBase)};
  var app=document.getElementById('app');
  var toastEl=document.getElementById('toast');
  function toast(m){toastEl.textContent=m;toastEl.style.display='block';clearTimeout(toastEl._t);toastEl._t=setTimeout(function(){toastEl.style.display='none'},2200)}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]})}
  var ALL_FIELDS=[];
  function fieldHtml(f,i){
    var req=f.required?'<span class="req">*</span>':'';
    var hint=f.hint?'<div class="hint">'+esc(f.hint)+'</div>':'';
    var ph=esc(f.placeholder||'');
    var common='data-key="'+esc(f.key)+'" data-type="'+esc(f.type)+'"';
    var ctl='';
    if(f.type==='textarea') ctl='<textarea '+common+' placeholder="'+ph+'"></textarea>';
    else if(f.type==='radio'){
      var opts=(f.options||[]).map(function(o){return '<option value="'+esc(o)+'">'+esc(o)+'</option>'}).join('');
      ctl='<select '+common+'><option value="">'+(ph||'请选择')+'</option>'+opts+'</select>';
    } else if(f.type==='checkbox'){
      ctl='<div class="opts">'+(f.options||[]).map(function(o){return '<label><input type="checkbox" value="'+esc(o)+'" '+common+'/> <span>'+esc(o)+'</span></label>'}).join('')+'</div>';
    } else if(f.type==='datetimerange'){
      ctl='<div class="range">'
        +'<input type="datetime-local" step="60" '+common+' data-range="start" aria-label="开始时间"/>'
        +'<input type="datetime-local" step="60" '+common+' data-range="end" aria-label="结束时间"/>'
        +'</div>';
    } else {
      var typ=f.type==='phone'?'tel':(f.type==='number'?'number':(f.type==='date'?'date':(f.type==='datetime'?'datetime-local':'text')));
      var inputmode=f.type==='idcard'||f.key==='id_card'?' inputmode="text" maxlength="18"':'';
      var step=f.type==='datetime'?' step="60"':'';
      ctl='<input type="'+typ+'" '+common+inputmode+step+' placeholder="'+ph+'"/>';
    }
    var sw=f.showWhen&&f.showWhen.key?(' data-sw-key="'+esc(f.showWhen.key)+'" data-sw-in="'+esc((f.showWhen.in||[]).join('\\u0001'))+'"'):'';
    return '<div class="field" data-field-wrap="'+esc(f.key)+'"'+sw+'><div class="lab">'+esc(f.label)+req+'</div>'+hint+ctl+'</div>';
  }
  function normDtLocal(v){
    var s=String(v||'').trim().replace('T',' ');
    var m=s.match(/^(\\d{4}-\\d{2}-\\d{2})[ ](\\d{2}):(\\d{2})/);
    return m ? (m[1]+' '+m[2]+':'+m[3]) : '';
  }
  function collectRaw(){
    var form={};
    app.querySelectorAll('[data-key]').forEach(function(el){
      var wrap=el.closest('[data-field-wrap]');
      if(wrap && wrap.style.display==='none') return;
      var k=el.getAttribute('data-key');
      var typ=el.getAttribute('data-type');
      if(typ==='checkbox'){
        if(el.type!=='checkbox') return;
        if(!Array.isArray(form[k])) form[k]=[];
        if(el.checked) form[k].push(el.value);
        return;
      }
      if(typ==='radio'){
        if(el.tagName==='SELECT'){ form[k]=el.value; return; }
        if(el.type==='radio' && el.checked) form[k]=el.value;
        return;
      }
      if(typ==='datetimerange'){
        if(!form[k] || typeof form[k]!=='object') form[k]={start:'',end:''};
        var side=el.getAttribute('data-range');
        if(side==='start') form[k].start=normDtLocal(el.value);
        if(side==='end') form[k].end=normDtLocal(el.value);
        return;
      }
      if(typ==='datetime'){ form[k]=normDtLocal(el.value); return; }
      form[k]=el.value;
    });
    return form;
  }
  function isVisible(f, form){
    var sw=f&&f.showWhen;
    if(!sw||!sw.key) return true;
    var parent=ALL_FIELDS.find(function(x){return x&&x.key===sw.key});
    if(parent && !isVisible(parent, form)) return false;
    if(parent && parent.type!=='radio') return false;
    var cur=form[sw.key];
    var curStr=cur==null?'':String(cur).trim();
    if(!curStr) return false;
    return (sw.in||[]).map(String).indexOf(curStr)>=0;
  }
  function syncVisibility(){
    var form=collectRaw();
    ALL_FIELDS.forEach(function(f){
      var el=app.querySelector('[data-field-wrap="'+String(f.key).replace(/"/g,'')+'"]');
      if(!el) return;
      var on=isVisible(f, form);
      el.style.display=on?'':'none';
      if(!on){
        el.querySelectorAll('input,textarea,select').forEach(function(inp){
          if(inp.type==='radio'||inp.type==='checkbox') inp.checked=false;
          else inp.value='';
        });
      }
    });
  }
  function collect(){ syncVisibility(); return collectRaw(); }
  function showDone(html){
    app.innerHTML='<div class="card msg ok"><h1>提交成功</h1>'+(html?('<div class="detail">'+html+'</div>'):'<p>感谢您的填写</p>')+'</div>';
  }
  function unwrap(j){ return (j && j.data!=null) ? j.data : j; }
  fetch(API+'/surveys/'+encodeURIComponent(TOKEN)).then(function(r){return r.json()}).then(function(j){
    var data=unwrap(j);
    var s=data && data.survey;
    if(!s || (j && j.code && j.code!==0)){ app.innerHTML='<div class="card msg err">'+(esc((j&&j.msg)||'问卷不存在或已下架'))+'</div>'; return; }
    document.title=s.title||'调查问卷';
    ALL_FIELDS=s.formFields||[];
    var cover=s.coverUrl?'<div class="hero"><img src="'+esc(s.coverUrl)+'" alt=""/></div>':'';
    var fields=ALL_FIELDS.map(fieldHtml).join('');
    var closed=!s.open;
    app.innerHTML=cover+'<div class="card"><h1>'+esc(s.title)+'</h1>'
      +(s.submitDeadline?'<div class="meta">截止：'+esc(s.submitDeadline)+'</div>':'')
      +(s.detailHtml?'<div class="detail">'+s.detailHtml+'</div>':'')
      +(s.noticeHtml?'<div class="notice">'+s.noticeHtml+'</div>':'')
      +'</div><div class="card" id="formCard">'
      +(closed?('<div class="msg err">'+(esc(s.closedReason)||'暂不可提交')+'</div>')
        :(fields+'<button class="btn" id="btnSubmit" type="button">提交</button>'))
      +'</div>';
    syncVisibility();
    app.addEventListener('change', function(ev){
      var t=ev.target;
      if(t && t.getAttribute && t.getAttribute('data-type')==='radio') syncVisibility();
    });
    var btn=document.getElementById('btnSubmit');
    if(!btn) return;
    btn.onclick=function(){
      btn.disabled=true;
      fetch(API+'/surveys/'+encodeURIComponent(TOKEN)+'/submit',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({form:collect()})
      }).then(function(r){return r.json().then(function(body){return {httpOk:r.ok,body:body}})})
      .then(function(res){
        var body=unwrap(res.body)||{};
        if(!res.httpOk || (res.body && res.body.code && res.body.code!==0)){
          btn.disabled=false;
          toast((res.body && res.body.msg)||'提交失败');
          return;
        }
        showDone(body.successHtml||'');
      }).catch(function(){ btn.disabled=false; toast('网络异常，请重试'); });
    };
  }).catch(function(){ app.innerHTML='<div class="card msg err">加载失败，请稍后重试</div>'; });
})();
</script>
</body>
</html>`
}

module.exports = {
  ensureSchema,
  ensureSchemaAsync,
  BUILTIN_FIELD_PRESETS,
  isValidCnIdCard,
  listAdmin,
  getAdmin,
  upsertSurvey,
  setSurveyStatus,
  deleteSurvey,
  getPublicByToken,
  submitByToken,
  listSubmissionsAdmin,
  buildCsv,
  renderPublicPageHtml,
  publicUrlFor,
}
