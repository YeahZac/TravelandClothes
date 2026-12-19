<template>
  <!-- 兜底页：无半屏挂载时跳转至此，自动打开同一套 LoginSheet。底页始终有文案，避免授权半屏未挂上时白屏。 -->
  <view class="page">
    <view class="fallback">
      <text class="fallback-t">微信授权</text>
      <text class="fallback-s">登录后即可继续使用签到、任务与兑礼</text>
      <button class="fallback-btn" @click="reopen">打开授权</button>
    </view>
    <LoginSheet />
  </view>
</template>

<script setup>
import { onLoad } from '@dcloudio/uni-app'
import LoginSheet from '../../components/LoginSheet.vue'
import { openLoginSheet } from '../../store/loginSheet.js'
import { session } from '../../store/session.js'
import { needsProfileComplete } from '../../utils/profileFields.js'
import { usePageShare } from '../../utils/share.js'
usePageShare({ channel: 'share_home' })

const TAB_ROOTS = [
  '/pages/home/index',
  '/pages/mall/index',
  '/pages/activity/list',
  '/pages/festival/index',
  '/pages/energy/index',
  '/pages/mine/index',
]

let pendingRedirect = ''

onLoad((q) => {
  try {
    pendingRedirect = (q && q.redirect) || ''
    // 已登录且资料齐全才直接跳转；缺头像昵称仍打开授权半屏
    if (session.user && session.user.loggedIn && !needsProfileComplete(session.user)) {
      goRedirect(pendingRedirect)
      return
    }
    openLoginSheet(pendingRedirect)
  } catch (e) {
    console.warn('[login] onLoad', e && e.message)
    openLoginSheet(pendingRedirect)
  }
})

function reopen() {
  openLoginSheet(pendingRedirect)
}

function goRedirect(redirect) {
  try {
    if (redirect) {
      const raw = decodeURIComponent(redirect)
      const pathOnly = String(raw).split('?')[0]
      const isTab = TAB_ROOTS.some((t) => pathOnly === t || pathOnly.endsWith(t))
      if (isTab) {
        uni.switchTab({ url: pathOnly, fail: () => uni.switchTab({ url: '/pages/home/index' }) })
        return
      }
      uni.redirectTo({
        url: raw.startsWith('/') ? raw : `/${raw}`,
        fail: () => uni.switchTab({ url: '/pages/home/index' }),
      })
      return
    }
    uni.switchTab({ url: '/pages/mine/index', fail: () => uni.switchTab({ url: '/pages/home/index' }) })
  } catch (_) {
    uni.switchTab({ url: '/pages/home/index', fail() {} })
  }
}
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #fbf8f4;
}
.fallback {
  min-height: 100vh;
  padding: 160rpx 48rpx 80rpx;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.fallback-t {
  font-size: 40rpx;
  font-weight: 800;
  color: #1c1a17;
}
.fallback-s {
  margin-top: 16rpx;
  font-size: 26rpx;
  color: #8a948c;
  text-align: center;
  line-height: 1.5;
}
.fallback-btn {
  margin-top: 48rpx;
  width: 420rpx;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 999rpx;
  background: #2f6bff;
  color: #fff;
  font-size: 30rpx;
  font-weight: 700;
  border: none;
}
.fallback-btn::after {
  border: none;
}
</style>
