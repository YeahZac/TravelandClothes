/**
 * 登录成功后的副作用：购物车同步、签到补拉、微信运动步数静默上报。
 * 不放进 auth.js，避免与 cart 循环依赖，也不用动态 import（小程序编译会炸）。
 * 不在登录后自动弹微信运动授权/设置页；拒绝后由「步数同步」显式再问。
 */
import { syncCartFromServer } from '../store/cart.js'
import { maybeAutoSyncSteps } from './stepsAutoSync.js'
import { USE_REMOTE, getToken } from '../api/request.js'
import { isLoggedIn, syncCheckinAfterAuth } from '../api/auth.js'
import { currentRouteIsGala } from '../api/galaApi.js'

export async function syncCartAfterAuth() {
  try {
    await syncCartFromServer()
  } catch (e) {
    console.warn('[postLogin] cart', e && e.message)
  }
}

/**
 * @deprecated 保留导出兼容旧调用；已改为不主动弹授权
 */
export async function requestProductPermissions() {
  return { ok: false, skipped: true, deferred: true }
}

/** 登录后静默同步今日步数（已授权才读；不弹 authorize / openSetting） */
export async function syncStepsAfterAuth() {
  if (!(USE_REMOTE && getToken() && isLoggedIn())) return null
  if (currentRouteIsGala()) return { skipped: 'gala' }
  return maybeAutoSyncSteps({
    force: true,
    silent: true,
    minIntervalMs: 0,
    requestAuth: false,
    allowMock: false,
  })
}

/**
 * @param {{ needCheckinSync?: boolean }} [opts]
 */
export async function runPostLoginSideEffects(opts = {}) {
  const needCheckin = !!opts.needCheckinSync
  await Promise.all([
    syncCartAfterAuth(),
    needCheckin
      ? syncCheckinAfterAuth().catch((e) => console.warn('[postLogin] checkin', e && e.message))
      : Promise.resolve(),
  ])
  // 延后静默同步：不申请权限，避免关授权后各页循环弹窗
  setTimeout(() => {
    syncStepsAfterAuth().catch((e) => console.warn('[postLogin] steps deferred', e && e.message))
  }, 1200)
  return { deferredSteps: true }
}
