import { request } from './request.js'

export function listVotes(params = {}) {
  const q = encodeURIComponent(String(params.q || '').trim())
  const page = Number(params.page || 1)
  const pageSize = Number(params.pageSize || 20)
  return request(`/api/traffic/v1/votes?q=${q}&page=${page}&pageSize=${pageSize}`, {
    method: 'GET',
    noCache: !!params.noCache,
  })
}

export function getVote(id, { bumpView = true } = {}) {
  return request(`/api/traffic/v1/votes/${id}?bumpView=${bumpView ? 1 : 0}`, {
    method: 'GET',
    noCache: true,
  })
}

export function listVoteEntries(id, params = {}) {
  const q = encodeURIComponent(String(params.q || '').trim())
  const groupId = Number(params.groupId || 0)
  const sort = encodeURIComponent(String(params.sort || ''))
  const page = Number(params.page || 1)
  const pageSize = Number(params.pageSize || 20)
  return request(
    `/api/traffic/v1/votes/${id}/entries?q=${q}&groupId=${groupId}&sort=${sort}&page=${page}&pageSize=${pageSize}`,
    { method: 'GET', noCache: !!params.noCache }
  )
}

export function rankVote(id, params = {}) {
  const groupId = Number(params.groupId || 0)
  return request(`/api/traffic/v1/votes/${id}/rank?groupId=${groupId}&limit=${Number(params.limit || 50)}`, {
    method: 'GET',
    noCache: true,
  })
}

export function getVoteQuota(id) {
  return request(`/api/traffic/v1/votes/${id}/quota`, { method: 'GET', noCache: true })
}

export function castVote(id, entryId) {
  return request(`/api/traffic/v1/votes/${id}/vote`, {
    method: 'POST',
    data: { entryId },
  })
}

export function submitVoteEntry(id, body) {
  return request(`/api/traffic/v1/votes/${id}/entries`, { method: 'POST', data: body || {} })
}

export function saveMyVote(body) {
  return request('/api/traffic/v1/me/votes', { method: 'POST', data: body || {} })
}

export function listMyVotes(params = {}) {
  return request(
    `/api/traffic/v1/me/votes?page=${Number(params.page || 1)}&pageSize=${Number(params.pageSize || 20)}`,
    { method: 'GET', noCache: true }
  )
}

export function getMyVote(id) {
  return request(`/api/traffic/v1/me/votes/${id}`, { method: 'GET', noCache: true })
}

export function listMyVoteEntries(id, params = {}) {
  const audit = encodeURIComponent(String(params.auditStatus || ''))
  return request(
    `/api/traffic/v1/me/votes/${id}/entries?auditStatus=${audit}&page=${Number(params.page || 1)}&pageSize=${Number(params.pageSize || 50)}`,
    { method: 'GET', noCache: true }
  )
}

export function auditVoteEntry(entryId, auditStatus) {
  return request(`/api/traffic/v1/me/vote-entries/${entryId}`, {
    method: 'PATCH',
    data: { auditStatus },
  })
}

/** @deprecated 请用 api/banners.listBanners('activity') */
export function listActivityBanners() {
  return request('/api/traffic/v1/banners?pageKey=activity', { method: 'GET', noCache: true })
}
