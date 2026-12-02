import { request } from './request.js'

/** C 端 Banner 列表：pageKey = home | mall | activity */
export function listBanners(pageKey = 'home') {
  const key = encodeURIComponent(String(pageKey || 'home').trim() || 'home')
  return request(`/api/traffic/v1/banners?pageKey=${key}`, { method: 'GET', noCache: true })
}
