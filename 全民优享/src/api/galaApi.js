import { request } from './request.js'

export function fetchGalaByCode(code) {
  return request(`/api/gala/v1/events/by-code/${encodeURIComponent(code)}`)
}

export function galaCheckin(eventId, profile) {
  return request(`/api/gala/v1/events/${eventId}/checkin`, {
    method: 'POST',
    data: profile || {},
  })
}

export function galaMyCheckin(eventId) {
  return request(`/api/gala/v1/events/${eventId}/my-checkin`)
}

export function galaPostDanmaku(eventId, content) {
  return request(`/api/gala/v1/events/${eventId}/danmaku`, {
    method: 'POST',
    data: { content },
  })
}

/** 解析小程序码 scene：gXXXXXX 或 code=XXXXXX */
export function parseGalaScene(sceneRaw) {
  let raw = String(sceneRaw || '').trim()
  if (!raw) return ''
  try {
    raw = decodeURIComponent(raw)
  } catch (_) {}
  const m =
    raw.match(/^g([A-Za-z0-9]{4,16})$/i) ||
    raw.match(/(?:^|[?&])code=([A-Za-z0-9]+)/i) ||
    raw.match(/^([A-Za-z0-9]{4,16})$/)
  return m ? String(m[1] || '').toUpperCase() : ''
}

export function saveGalaPending(code) {
  const c = String(code || '')
    .trim()
    .toUpperCase()
  if (!c) return
  try {
    uni.setStorageSync('qmyx_gala_code', c)
  } catch (_) {}
}

export function readGalaPending() {
  try {
    return String(uni.getStorageSync('qmyx_gala_code') || '')
      .trim()
      .toUpperCase()
  } catch (_) {
    return ''
  }
}

export function currentRouteIsGala() {
  try {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
    const cur = pages && pages.length ? pages[pages.length - 1] : null
    return !!(cur && /pages\/gala\//.test(String(cur.route || '')))
  } catch (_) {
    return false
  }
}

/** 签到墙扫码/年会页：禁止触达微信运动，避免签到被步数授权拦住 */
export function shouldSkipStepsForGala(options) {
  if (currentRouteIsGala()) return true
  const path = String((options && options.path) || '')
  if (path.indexOf('pages/gala/') >= 0) return true
  const q = (options && options.query) || {}
  let scene = String(q.scene || '')
  try {
    scene = decodeURIComponent(scene)
  } catch (_) {}
  return /^g[A-Za-z0-9]{4,16}$/i.test(scene.trim())
}
