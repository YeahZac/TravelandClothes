import { resolveLink } from '../store/appConfig.js'
import { doCheckin } from '../store/session.js'
import { isEnergyJarPlayEnabled, isEnergyJarPlayPath, isStepsWerunEnabled } from '../config/featureFlags.js'
import { requireAuth, currentPagePath } from './loginGate.js'

/** 与 pages.json tabBar 对齐；CMS 若把 tab 配成 page 也能兜底 */
const TAB_PATHS = new Set([
  '/pages/home/index',
  '/pages/mall/index',
  '/pages/activity/list',
  '/pages/festival/index',
  '/pages/energy/index',
  '/pages/mine/index',
])

/** 业务子页：进入前必须登录（浏览 Tab 不拦） */
const AUTH_PAGE_PREFIXES = [
  '/pages/lottery/',
  '/pages/gift/',
  '/pages/steps/',
  '/pages/flash/',
  '/pages/invite/',
  '/pages/ambassador/',
  '/pages/friends/',
  '/pages/order/',
  '/pages/address/',
  '/pages/cart/',
  '/pages/records/',
  '/pages/checkin/',
  '/pages/tasks/',
]

function needsAuthForPath(path) {
  const bare = normalizePath(String(path || '').split('?')[0])
  if (!bare || TAB_PATHS.has(bare)) return false
  return AUTH_PAGE_PREFIXES.some((p) => {
    const base = p.endsWith('/') ? p.slice(0, -1) : p
    return bare === base || bare.startsWith(`${base}/`)
  })
}

function withQuery(path, params) {
  if (!params || !Object.keys(params).length) return path
  const q = Object.keys(params)
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`)
    .join('&')
  return path.includes('?') ? `${path}&${q}` : `${path}?${q}`
}

function normalizePath(path) {
  if (!path) return ''
  return path.startsWith('/') ? path : `/${path}`
}

function isTabPath(path) {
  const p = normalizePath(String(path || '').split('?')[0])
  return TAB_PATHS.has(p)
}

function blockPlayIfHidden(path) {
  if (isEnergyJarPlayEnabled()) return false
  if (!isEnergyJarPlayPath(path)) return false
  uni.showToast({ title: '养成玩法下版开放', icon: 'none' })
  return true
}

function isStepsPath(path) {
  const p = String(path || '').split('?')[0]
  return p.includes('/pages/steps/')
}

function blockStepsIfHidden(path) {
  if (isStepsWerunEnabled()) return false
  if (!isStepsPath(path)) return false
  uni.showToast({ title: '步数玩法暂未开放', icon: 'none' })
  return true
}

export function openPage(path, params) {
  const url = withQuery(normalizePath(path), params)
  const bare = url.split('?')[0]
  if (blockPlayIfHidden(bare)) return
  if (blockStepsIfHidden(bare)) return
  if (isTabPath(bare)) {
    uni.switchTab({ url: bare })
    return
  }
  if (needsAuthForPath(bare) && !requireAuth(bare)) return
  uni.navigateTo({ url })
}

/** 金刚区 / 菜单里的「换步数」进档位页，不进每日任务 Tab */
export function openEntry(item) {
  if (item && typeof item === 'object') {
    const name = String(item.name || item.title || '')
    const iconKey = String(item.iconKey || '')
    const id = String(item.id || '')
    if (iconKey === 'steps' || name === '换步数' || id === 'q_steps') {
      if (!isStepsWerunEnabled()) {
        uni.showToast({ title: '步数玩法暂未开放', icon: 'none' })
        return
      }
      if (!requireAuth('/pages/steps/exchange')) return
      uni.navigateTo({ url: '/pages/steps/exchange' })
      return
    }
  }
  openLink(item && item.path ? item : (item && (item.linkKey || item.link)) || item)
}

export function openLink(linkOrKey) {
  if (
    !isEnergyJarPlayEnabled() &&
    (linkOrKey === 'friends' || (linkOrKey && linkOrKey.linkKey === 'friends'))
  ) {
    uni.showToast({ title: '养成玩法下版开放', icon: 'none' })
    return
  }
  const link = resolveLink(linkOrKey)
  if (!link || link.type === 'none') return

  if (link.type === 'action') {
    if (link.path === 'checkin') {
      if (!requireAuth(currentPagePath() || '/pages/home/index', '请先登录后再签到')) return
      doCheckin()
    }
    return
  }

  if (blockPlayIfHidden(link.path)) return
  if (blockStepsIfHidden(link.path)) return

  if (link.type === 'tab' || isTabPath(link.path)) {
    uni.switchTab({ url: normalizePath(link.path).split('?')[0] })
    return
  }

  if (link.type === 'page') {
    openPage(link.path, link.params)
    return
  }

  if (link.type === 'webview' && link.path) {
    uni.navigateTo({
      url: `/pages/content/detail?id=webview&title=${encodeURIComponent('详情')}&url=${encodeURIComponent(link.path)}`,
    })
  }
}
