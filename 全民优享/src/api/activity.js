import { request } from './request.js'

export function listActivities(params = {}) {
  const page = Number(params.page || 1)
  const pageSize = Number(params.pageSize || 20)
  const oid = Number(params.organizationId || 0)
  const qs = `page=${page}&pageSize=${pageSize}${oid ? `&organizationId=${oid}` : ''}`
  return request(`/api/traffic/v1/activities?${qs}`, {
    method: 'GET',
    noCache: !!params.noCache,
  })
}

export function getActivity(id) {
  return request(`/api/traffic/v1/activities/${id}`, { method: 'GET', noCache: true })
}

export function listMyActivityOrgs() {
  return request('/api/traffic/v1/me/activity-orgs', { method: 'GET', noCache: true })
}

export function saveMyActivityOrg(body) {
  return request('/api/traffic/v1/me/activity-orgs', { method: 'POST', data: body || {} })
}

export function listMyActivities(params = {}) {
  return request(
    `/api/traffic/v1/me/activities?page=${Number(params.page || 1)}&pageSize=${Number(params.pageSize || 20)}`,
    { method: 'GET', noCache: true }
  )
}

export function getMyActivity(id) {
  return request(`/api/traffic/v1/me/activities/${id}`, { method: 'GET', noCache: true })
}

export function saveMyActivity(body) {
  return request('/api/traffic/v1/me/activities', { method: 'POST', data: body || {} })
}
