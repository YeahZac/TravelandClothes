import { request, actionId, USE_REMOTE } from './request.js'

/** 个人中心入口显隐：仅服务端标记的校园合伙人 */
export async function fetchPromoterAccess() {
  if (!USE_REMOTE) return { allowed: false, isCampusPartner: false }
  return request('/api/traffic/v1/promoter/access', { timeout: 5000, cacheTtl: 60 * 1000 })
}

export async function fetchPromoterDashboard() {
  if (!USE_REMOTE) return null
  return request('/api/traffic/v1/promoter/dashboard')
}

/**
 * 已废弃：分成只读，服务端恒 403。
 * 保留调用以免旧包崩溃；勿在新 UI 使用。
 */
export async function apiSetPromoterCommission(pct) {
  return request('/api/traffic/v1/promoter/commission', {
    method: 'PUT',
    data: { downlineCommissionPct: Number(pct) },
  })
}

export async function apiPromoterWithdraw(extra = {}) {
  return request('/api/traffic/v1/promoter/withdraw', {
    method: 'POST',
    data: {
      clientRequestId: actionId('pm_wd'),
      method: 'wechat',
      ...extra,
    },
  })
}

export async function fetchPromoterWithdrawals(page = 1, pageSize = 30) {
  if (!USE_REMOTE) return { list: [] }
  return request(`/api/traffic/v1/promoter/withdrawals?page=${page}&pageSize=${pageSize}`)
}
