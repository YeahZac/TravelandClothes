import { request, actionId, USE_REMOTE } from './request.js'
import { isCampusPartnerCendPortalEnabled } from '../config/featureFlags.js'

/** 个人中心：身份角标仍可拉 access；数据门户入口已关 */
export async function fetchPromoterAccess() {
  if (!USE_REMOTE) return { allowed: false, isCampusPartner: false, cendPortalEnabled: false }
  return request('/api/traffic/v1/promoter/access', { timeout: 5000, cacheTtl: 60 * 1000 })
}

export async function fetchPromoterDashboard() {
  // C 端门户关闭：不请求看板，避免展示任何合伙人数据表
  if (!isCampusPartnerCendPortalEnabled()) {
    return { ok: false, isCampusPartner: false, portalClosed: true }
  }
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
