/**
 * 头像昵称完善度判断（登录 / 我的 / 半屏授权共用）
 */
import { chinaDayKey } from './chinaTime.js'

const PROMPT_KEY = 'qmyx_profile_prompt_day'

const PLACEHOLDER_NICKS = new Set([
  '',
  '微信用户',
  '优享用户',
  '本地用户',
  '游客',
  '点击登录',
  '点击授权',
  '未设置昵称',
  '授权头像昵称',
])

export function isPlaceholderNick(nick) {
  const s = String(nick || '').trim()
  if (!s) return true
  if (PLACEHOLDER_NICKS.has(s)) return true
  if (/^wxid_/i.test(s)) return true
  return false
}

/** 已登录但仍缺可用昵称或头像 */
export function needsProfileComplete(user = {}) {
  const nick = user && user.nickName
  const avatar = String((user && user.avatarUrl) || '').trim()
  if (isPlaceholderNick(nick)) return true
  if (!avatar) return true
  return false
}

export function wasProfilePromptedToday(dayKey) {
  const day = dayKey || chinaDayKey()
  try {
    return String(uni.getStorageSync(PROMPT_KEY) || '') === String(day)
  } catch (_) {
    return false
  }
}

export function markProfilePromptedToday(dayKey) {
  const day = dayKey || chinaDayKey()
  try {
    uni.setStorageSync(PROMPT_KEY, String(day))
  } catch (_) {}
}
