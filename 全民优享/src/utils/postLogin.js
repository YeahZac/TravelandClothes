/**
 * 登录成功后的副作用：购物车同步、签到补拉。
 * 不放进 auth.js，避免与 cart 循环依赖，也不用动态 import（小程序编译会炸）。
 * 本版关闭步数：登录后不再触达微信运动。
 */
import { syncCartFromServer } from '../store/cart.js'
import { maybeAutoSyncSteps } from './stepsAutoSync.js'
import { USE_REMOTE, getToken } from '../api/request.js'
import { isLoggedIn, syncCheckinAfterAuth } from '../api/auth.js'
import { currentRouteIsGala } from '../api/galaApi.js'
import { isStepsWerunEnabled } from '../config/featureFlags.js'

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

/** 登录后静默同步今日步数；步数关闭时直接跳过 */
export async function syncStepsAfterAuth() {
  if (!isStepsWerunEnabled()) return { skipped: 'disabled' }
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
  if (isStepsWerunEnabled()) {
    setTimeout(() => {
      syncStepsAfterAuth().catch((e) => console.warn('[postLogin] steps deferred', e && e.message))
    }, 1200)
  }
  return { deferredSteps: isStepsWerunEnabled() }
}
