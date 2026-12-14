/**
 * 活动报名 / 调查问卷共用的内置表单字段预设（单一数据源）。
 * 运营台 ACT_FIELD_PRESETS 须与本列表保持一致。
 */
const FORM_FIELD_PRESETS = [
  { key: 'name', label: '姓名', type: 'text' },
  { key: 'age', label: '年龄', type: 'number' },
  { key: 'phone', label: '电话', type: 'phone' },
  { key: 'gender', label: '性别', type: 'radio', options: ['男', '女'] },
  { key: 'major', label: '专业', type: 'text' },
  { key: 'birthday', label: '生日', type: 'date' },
  { key: 'school', label: '学校', type: 'text' },
  { key: 'wechat', label: '微信', type: 'text' },
  { key: 'email', label: '邮箱', type: 'text' },
  { key: 'company', label: '公司', type: 'text' },
  { key: 'position', label: '职务', type: 'text' },
  { key: 'id_card', label: '身份证号', type: 'idcard' },
]

/** 表单字段类型（活动报名 + 调查问卷共用） */
const FORM_FIELD_TYPES = new Set([
  'text',
  'phone',
  'number',
  'textarea',
  'radio',
  'checkbox',
  'date', // 日期：日精度 YYYY-MM-DD
  'datetime', // 时间：到分钟 YYYY-MM-DD HH:mm
  'datetimerange', // 时间范围：{ start, end } 均为到分钟
  'idcard',
])

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/

/**
 * 中国大陆 18 位身份证号校验（含校验位）。
 * 规则：17 位数字 + 1 位校验码（0-9/X）；加权因子与 GB 11643-1999 一致。
 */
function isValidCnIdCard(raw) {
  const s = String(raw || '')
    .trim()
    .toUpperCase()
  if (!/^\d{17}[\dX]$/.test(s)) return false
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
  const checks = '10X98765432'
  let sum = 0
  for (let i = 0; i < 17; i++) sum += Number(s[i]) * weights[i]
  if (checks[sum % 11] !== s[17]) return false
  const y = Number(s.slice(6, 10))
  const m = Number(s.slice(10, 12))
  const d = Number(s.slice(12, 14))
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) return false
  return true
}

function isValidDateDay(raw) {
  const s = String(raw || '').trim()
  if (!DATE_RE.test(s)) return false
  const y = Number(s.slice(0, 4))
  const m = Number(s.slice(5, 7))
  const d = Number(s.slice(8, 10))
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d
}

/** 规范为 YYYY-MM-DD HH:mm（接受 T 分隔、可带秒） */
function normalizeDateTimeMinute(raw) {
  const s = String(raw || '')
    .trim()
    .replace('T', ' ')
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ ](\d{2}):(\d{2})(?::\d{2})?$/)
  if (!m) return ''
  if (!isValidDateDay(m[1])) return ''
  const hh = Number(m[2])
  const mm = Number(m[3])
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return ''
  return `${m[1]} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

function parseDateTimeRange(raw) {
  if (raw == null || raw === '') return { start: '', end: '' }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return {
      start: normalizeDateTimeMinute(raw.start || raw.from || raw.begin || ''),
      end: normalizeDateTimeMinute(raw.end || raw.to || raw.until || ''),
    }
  }
  const s = String(raw).trim()
  const parts = s.split(/\s*[~～\-–—]\s*|\s+至\s+/)
  if (parts.length >= 2) {
    return {
      start: normalizeDateTimeMinute(parts[0]),
      end: normalizeDateTimeMinute(parts.slice(1).join(' ')),
    }
  }
  return { start: '', end: '' }
}

function dateTimeToSortKey(s) {
  const n = normalizeDateTimeMinute(s)
  return n ? n.replace(' ', 'T') : ''
}

/**
 * 校验并规范化时间类字段值。
 * @returns 规范化后的值（date/datetime 为字符串；datetimerange 为 {start,end}）
 */
function normalizeTemporalValue(type, raw, label, required) {
  const lab = String(label || '该项')
  if (type === 'date') {
    const s = String(raw == null ? '' : raw).trim()
    if (!s) {
      if (required) throw new Error(`请选择${lab}`)
      return ''
    }
    if (!isValidDateDay(s)) throw new Error(`${lab}请选择有效日期`)
    return s
  }
  if (type === 'datetime') {
    const s = normalizeDateTimeMinute(raw)
    if (!s) {
      if (required || String(raw == null ? '' : raw).trim()) {
        if (!String(raw == null ? '' : raw).trim() && required) throw new Error(`请选择${lab}`)
        if (String(raw == null ? '' : raw).trim()) throw new Error(`${lab}请选择到分钟的时间`)
      }
      return ''
    }
    return s
  }
  if (type === 'datetimerange') {
    const range = parseDateTimeRange(raw)
    if (!range.start && !range.end) {
      if (required) throw new Error(`请选择${lab}`)
      return { start: '', end: '' }
    }
    if (!range.start || !range.end) throw new Error(`${lab}请完整选择开始与结束时间`)
    if (dateTimeToSortKey(range.start) > dateTimeToSortKey(range.end)) {
      throw new Error(`${lab}开始时间不能晚于结束时间`)
    }
    return range
  }
  return raw
}

/**
 * 条件显隐：依赖「某单选字段」选中选项后才显示。
 * 规范形态：null | { key: string, in: string[] }
 * - 无 key 或 in 为空 → 始终显示
 * - 支持链式：父字段自身也受 showWhen 控制时，子字段一并隐藏
 */
function normalizeShowWhen(raw) {
  if (raw == null || raw === '' || raw === false) return null
  let obj = raw
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw)
    } catch (_) {
      return null
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  const key = String(obj.key || obj.fieldKey || obj.field_key || '').trim()
  if (!key) return null
  let list = []
  if (Array.isArray(obj.in)) list = obj.in
  else if (Array.isArray(obj.values)) list = obj.values
  else if (obj.equals != null && obj.equals !== '') list = [obj.equals]
  else if (obj.value != null && obj.value !== '') list = [obj.value]
  list = [...new Set(list.map((x) => String(x == null ? '' : x).trim()).filter(Boolean))]
  if (!list.length) return null
  return { key, in: list }
}

function isFieldVisible(field, formValues, allFields, visiting = null) {
  const sw = normalizeShowWhen(field && (field.showWhen || field.show_when))
  if (!sw) return true
  const seen = visiting || new Set()
  const selfKey = String((field && field.key) || '')
  if (selfKey) {
    if (seen.has(selfKey)) return true
    seen.add(selfKey)
  }
  const fields = Array.isArray(allFields) ? allFields : []
  const parent = fields.find((f) => f && String(f.key || '') === sw.key)
  if (parent && parent.key !== selfKey && !isFieldVisible(parent, formValues, fields, seen)) {
    return false
  }
  if (parent && String(parent.type || '') !== 'radio') {
    // 仅允许依赖单选；配置错误时视为始终隐藏以免误校验
    return false
  }
  const data = formValues && typeof formValues === 'object' ? formValues : {}
  const cur = data[sw.key]
  const curStr = cur == null ? '' : String(cur).trim()
  if (!curStr) return false
  return sw.in.map(String).includes(curStr)
}

/** 过滤当前可见字段（保留原顺序） */
function visibleFields(fields, formValues) {
  const list = Array.isArray(fields) ? fields : []
  return list.filter((f) => isFieldVisible(f, formValues, list))
}

module.exports = {
  FORM_FIELD_PRESETS,
  FORM_FIELD_TYPES,
  isValidCnIdCard,
  isValidDateDay,
  normalizeDateTimeMinute,
  parseDateTimeRange,
  normalizeTemporalValue,
  normalizeShowWhen,
  isFieldVisible,
  visibleFields,
}
