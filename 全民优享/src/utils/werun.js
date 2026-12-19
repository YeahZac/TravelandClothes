/**
 * 运动步数：
 * - 真机：申请 scope.werun → getWeRunData
 * - 未授权：明确 needSetting，禁止静默“同步成功”
 * - 开发者工具：getWeRunData 常失败，仅在明确 mock 且调用方允许时返回模拟步数
 * - 用户关闭/拒绝授权后写入本地 deferred，自动路径不再弹系统授权/设置页；仅「步数同步」强制再问
 * - STEPS_WERUN_ENABLED=false 时全部短路，不调用 authorize / getWeRunData / openSetting
 */

import { isStepsWerunEnabled } from '../config/featureFlags.js'

function stepsDisabledResult() {
  return { ok: false, skipped: 'disabled', disabled: true, msg: '步数玩法暂未开放' }
}

const WERUN_PROMPT_DEFER_KEY = 'qmyx_werun_prompt_deferred'

export function isWeRunPromptDeferred() {
  try {
    return !!uni.getStorageSync(WERUN_PROMPT_DEFER_KEY)
  } catch (_) {
    return false
  }
}

export function setWeRunPromptDeferred(deferred = true) {
  try {
    if (deferred) uni.setStorageSync(WERUN_PROMPT_DEFER_KEY, 1)
    else uni.removeStorageSync(WERUN_PROMPT_DEFER_KEY)
  } catch (_) {}
}

export function clearWeRunPromptDeferred() {
  setWeRunPromptDeferred(false)
}

function mockSteps() {
  try {
    const key = 'qmyx_mock_steps'
    let n = Number(uni.getStorageSync(key) || 0)
    if (!n || n < 1000) n = 6200
    n = Math.min(20000, n + Math.floor(Math.random() * 800))
    uni.setStorageSync(key, n)
    return n
  } catch (e) {
    return 6200
  }
}

let _hintCache = null
let _devtoolsCache = null

function platformHint() {
  if (_hintCache) return _hintCache
  try {
    // eslint-disable-next-line global-require
    const { getSafeSystemInfo } = require('./systemInfo.js')
    const info = getSafeSystemInfo() || {}
    const sys = String(info.system || info.platform || '').toLowerCase()
    if (sys.includes('ios')) {
      _hintCache = {
        isIOS: true,
        tip: 'iPhone 请在系统「健康」中允许读取步数，并打开步数同步',
      }
      return _hintCache
    }
    _hintCache = { isIOS: false, tip: '请点「步数同步」授权微信运动' }
    return _hintCache
  } catch (e) {
    _hintCache = { isIOS: false, tip: '请点「步数同步」授权微信运动' }
    return _hintCache
  }
}

function isDevtools() {
  if (_devtoolsCache != null) return _devtoolsCache
  try {
    // eslint-disable-next-line global-require
    const { getSafeSystemInfo } = require('./systemInfo.js')
    const info = getSafeSystemInfo() || {}
    const p = String(info.platform || info.environment || '').toLowerCase()
    _devtoolsCache = p === 'devtools' || p.includes('devtools')
    return _devtoolsCache
  } catch (e) {
    _devtoolsCache = false
    return _devtoolsCache
  }
}

/** 打开设置页，引导用户打开运动步数权限 */
export function openWeRunSetting() {
  if (!isStepsWerunEnabled()) {
    return Promise.resolve({ ok: false, granted: false, skipped: 'disabled' })
  }
  return new Promise((resolve) => {
    // #ifdef MP-WEIXIN
    uni.openSetting({
      success(res) {
        const granted = !!(res.authSetting && res.authSetting['scope.werun'])
        if (granted) clearWeRunPromptDeferred()
        else setWeRunPromptDeferred(true)
        resolve({ ok: granted, granted })
      },
      fail() {
        setWeRunPromptDeferred(true)
        resolve({ ok: false, granted: false })
      },
    })
    return
    // #endif
    // #ifndef MP-WEIXIN
    setWeRunPromptDeferred(true)
    resolve({ ok: false, granted: false })
    // #endif
  })
}

/** 只读：是否已授权 scope.werun（不弹窗） */
export function isWeRunGranted() {
  if (!isStepsWerunEnabled()) return Promise.resolve(false)
  return new Promise((resolve) => {
    // #ifdef MP-WEIXIN
    uni.getSetting({
      success(setting) {
        resolve(!!(setting.authSetting && setting.authSetting['scope.werun'] === true))
      },
      fail() {
        resolve(false)
      },
    })
    return
    // #endif
    // #ifndef MP-WEIXIN
    resolve(false)
    // #endif
  })
}

/**
 * 申请运动步数权限（首次弹系统授权）
 * @param {{ force?: boolean }} [opts] force=true 时忽略 deferred，用于「步数同步」显式点击
 */
export function authorizeWeRun(opts = {}) {
  if (!isStepsWerunEnabled()) {
    return Promise.resolve({ ...stepsDisabledResult(), needSetting: false })
  }
  const force = !!opts.force
  return new Promise((resolve) => {
    // #ifdef MP-WEIXIN
    if (!force && isWeRunPromptDeferred()) {
      resolve({
        ok: false,
        needSetting: true,
        deferred: true,
        msg: '未开启运动步数权限',
        ...platformHint(),
      })
      return
    }
    uni.getSetting({
      success(setting) {
        const auth = setting.authSetting || {}
        if (auth['scope.werun'] === true) {
          clearWeRunPromptDeferred()
          resolve({ ok: true, authorized: true, ...platformHint() })
          return
        }
        if (auth['scope.werun'] === false) {
          // 曾拒绝：authorize 不会再弹，需 openSetting；自动路径勿循环进设置
          setWeRunPromptDeferred(true)
          resolve({
            ok: false,
            needSetting: true,
            msg: '未开启运动步数权限',
            ...platformHint(),
          })
          return
        }
        if (!force && isWeRunPromptDeferred()) {
          resolve({
            ok: false,
            needSetting: true,
            deferred: true,
            msg: '未开启运动步数权限',
            ...platformHint(),
          })
          return
        }
        // 未询问过：主动弹授权（仅 force 或尚未 deferred）
        uni.authorize({
          scope: 'scope.werun',
          success() {
            clearWeRunPromptDeferred()
            resolve({ ok: true, authorized: true, ...platformHint() })
          },
          fail() {
            setWeRunPromptDeferred(true)
            resolve({
              ok: false,
              needSetting: true,
              msg: '需要运动步数权限才能同步步数',
              ...platformHint(),
            })
          },
        })
      },
      fail() {
        if (!force && isWeRunPromptDeferred()) {
          resolve({
            ok: false,
            needSetting: true,
            deferred: true,
            ...platformHint(),
          })
          return
        }
        uni.authorize({
          scope: 'scope.werun',
          success() {
            clearWeRunPromptDeferred()
            resolve({ ok: true, authorized: true, ...platformHint() })
          },
          fail() {
            setWeRunPromptDeferred(true)
            resolve({ ok: false, needSetting: true, ...platformHint() })
          },
        })
      },
    })
    return
    // #endif
    // #ifndef MP-WEIXIN
    resolve({ ok: false, needSetting: true, ...platformHint() })
    // #endif
  })
}

/** 仅把明确的授权拒绝当成 needSetting，避免 auth 子串误伤 */
function isAuthDeniedMsg(msg) {
  const s = String(msg || '')
  return /auth\s*deny|authorize\s*deny|scope\.werun|no\s*permission|privacy\s*permission|用户拒绝|未授权|没有权限/i.test(
    s
  )
}

function readWeRunData(hint) {
  return new Promise((resolve) => {
    // getWeRunData 走隐私协议/用户授权；勿写入 requiredPrivateInfos（该字段仅允许定位类 API）
    const getWeRun = typeof wx !== 'undefined' ? wx.getWeRunData : null
    if (typeof getWeRun !== 'function') {
      resolve({
        ok: false,
        needSetting: true,
        msg: '当前环境不支持运动步数',
        tip: hint.tip,
        isIOS: hint.isIOS,
      })
      return
    }
    getWeRun({
      success(res) {
        if (!res || !res.encryptedData || !res.iv) {
          // 已授权但无密文：常见于 iOS 健康未开 / 微信运动无数据，不当作「去开小程序权限」
          resolve({
            ok: false,
            needSetting: false,
            emptyData: true,
            msg: hint.isIOS
              ? '未读到步数，请在「健康」中允许微信读取步数并打开同步'
              : '未读到运动步数数据，请打开微信运动后再进小程序',
            tip: hint.tip,
            isIOS: hint.isIOS,
          })
          return
        }
        resolve({
          ok: true,
          encryptedData: res.encryptedData,
          iv: res.iv,
          source: hint.isIOS ? 'werun_health' : 'werun',
          tip: hint.tip,
          isIOS: hint.isIOS,
        })
      },
      fail(err) {
        const msg = String((err && err.errMsg) || '')
        const denied = isAuthDeniedMsg(msg)
        resolve({
          ok: false,
          needSetting: denied,
          err,
          msg: denied ? '需要运动步数权限才能同步步数' : msg || '读取运动步数失败',
          tip: hint.tip,
          isIOS: hint.isIOS,
        })
      },
    })
  })
}

/**
 * 读取今日步数载荷
 * @param {{ allowMock?: boolean, skipAuthorize?: boolean, forceAuthorize?: boolean }} opts
 *   skipAuthorize：自动同步路径只读已授权，不弹系统授权框
 *   forceAuthorize：显式「步数同步」时强制再申请授权（忽略 deferred）
 */
export async function getWeRunPayload(opts = {}) {
  if (!isStepsWerunEnabled()) return stepsDisabledResult()
  const hint = platformHint()
  const allowMock = opts.allowMock === true || (opts.allowMock !== false && isDevtools())

  // #ifdef MP-WEIXIN
  // 自动路径：用户曾关闭/拒绝后不再触达 getWeRunData（部分机型会再弹「开启微信运动」）
  if (opts.skipAuthorize && !opts.forceAuthorize && isWeRunPromptDeferred()) {
    return {
      ok: false,
      needSetting: true,
      deferred: true,
      msg: '未开启运动步数权限',
      tip: hint.tip,
      isIOS: hint.isIOS,
    }
  }

  let auth
  if (opts.skipAuthorize && !opts.forceAuthorize) {
    const granted = await isWeRunGranted()
    auth = granted
      ? { ok: true, authorized: true, ...hint }
      : { ok: false, needSetting: true, msg: '未开启运动步数权限', ...hint }
  } else {
    auth = await authorizeWeRun({ force: !!opts.forceAuthorize })
  }
  if (!auth.ok) {
    if (allowMock && isDevtools()) {
      return {
        ok: false,
        needSetting: false,
        mock: true,
        steps: mockSteps(),
        source: 'werun_mock',
        msg: '模拟器无法读取真实步数，已用测试步数',
        tip: '真机请授权运动步数',
        isIOS: !!auth.isIOS,
      }
    }
    return {
      ok: false,
      needSetting: true,
      deferred: !!auth.deferred,
      msg: auth.msg || '请开启运动步数权限',
      tip: auth.tip || hint.tip,
      isIOS: !!auth.isIOS,
    }
  }

  const data = await readWeRunData(hint)
  if (data.ok) {
    clearWeRunPromptDeferred()
    return data
  }

  if (allowMock && isDevtools()) {
    return {
      ok: false,
      mock: true,
      steps: mockSteps(),
      source: 'werun_mock',
      msg: '模拟器无法读取真实步数，已用测试步数',
      tip: '真机请授权运动步数',
      isIOS: hint.isIOS,
    }
  }

  if (data.needSetting) setWeRunPromptDeferred(true)

  return {
    ok: false,
    needSetting: !!data.needSetting,
    emptyData: !!data.emptyData,
    msg: data.msg || '读取运动步数失败',
    tip: data.tip || hint.tip,
    isIOS: hint.isIOS,
  }
  // #endif

  // #ifndef MP-WEIXIN
  return {
    ok: false,
    needSetting: true,
    msg: '请在小程序内同步步数',
    tip: hint.tip,
    isIOS: hint.isIOS,
  }
  // #endif
}

export { platformHint, mockSteps, isDevtools }
