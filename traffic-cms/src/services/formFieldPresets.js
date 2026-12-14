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

const FORM_FIELD_TYPES = new Set([
  'text',
  'phone',
  'number',
  'textarea',
  'radio',
  'checkbox',
  'date',
  'idcard',
])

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

module.exports = {
  FORM_FIELD_PRESETS,
  FORM_FIELD_TYPES,
  isValidCnIdCard,
}
