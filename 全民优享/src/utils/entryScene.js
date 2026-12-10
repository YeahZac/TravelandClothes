/**
 * 小程序码 / 分享 query 里的业务入口 id（活动 a=、投票等）
 */
export function entryIdFromQuery(query = {}, key = 'id') {
  const q = query || {}
  const k = String(key || 'id')
  let raw = q[k] != null ? String(q[k]) : ''
  if (!raw && q.scene != null) {
    let scene = String(q.scene)
    try {
      scene = decodeURIComponent(scene)
    } catch (_) {}
    const m = scene.match(new RegExp(`(?:^|[?&])${k}=([^&]+)`, 'i'))
    if (m) raw = m[1]
  }
  raw = String(raw || '').trim()
  if (!raw) return ''
  // 纯数字 id
  if (/^\d+$/.test(raw)) return raw
  return raw
}
