<template>
  <view class="page">
    <view class="nav" :style="{ paddingTop: statusBar + 'px' }">
      <text class="nav-t">活动</text>
    </view>
    <view v-if="loading" class="tip">加载中…</view>
    <view v-else-if="!list.length" class="empty">暂无活动</view>
    <scroll-view v-else scroll-y class="list" :style="{ height: scrollH + 'px' }" @scrolltolower="loadMore">
      <view
        v-for="item in list"
        :key="item.id"
        class="row"
        @click="goDetail(item.id)"
      >
        <view class="thumb-wrap">
          <image class="thumb" :src="item.coverUrl" mode="aspectFill" />
          <text v-if="item.verified" class="verified">已认证</text>
        </view>
        <view class="meta">
          <view class="title-row">
            <text v-if="item.badge" class="badge" :class="item.badgeTone === 'new' ? 'new' : 'hot'">{{ item.badge }}</text>
            <text class="title">{{ item.title }}</text>
          </view>
          <text class="line">{{ item.dateText }}</text>
          <text class="line">{{ item.regionText }}</text>
          <view class="bottom">
            <text class="price">{{ item.priceText }}</text>
            <text v-if="item.statusLabel" class="status">{{ item.statusLabel }}</text>
          </view>
        </view>
      </view>
      <view class="safe" />
    </scroll-view>
    <RewardPopup />
    <LoginSheet />
  </view>
</template>

<script setup>
import { ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import RewardPopup from '../../components/RewardPopup.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import { request } from '../../api/request.js'
import { syncTabBar } from '../../utils/tabbar.js'
import { bindPullRefresh } from '../../utils/pullRefresh.js'
import { usePageShare } from '../../utils/share.js'

usePageShare({ title: '活动' })

const statusBar = ref(20)
const scrollH = ref(600)
const list = ref([])
const loading = ref(true)
const page = ref(1)
const total = ref(0)
const busy = ref(false)

try {
  const sys = uni.getSystemInfoSync()
  statusBar.value = sys.statusBarHeight || 20
  scrollH.value = (sys.windowHeight || 700) - statusBar.value - 44
} catch (_) {}

async function fetchList(reset = false) {
  if (busy.value) return
  busy.value = true
  try {
    if (reset) {
      page.value = 1
      loading.value = true
    }
    const data = await request(`/api/traffic/v1/activities?page=${page.value}&pageSize=20`, {
      method: 'GET',
      noCache: reset,
    })
    const rows = (data && data.list) || []
    total.value = Number((data && data.total) || 0)
    list.value = reset ? rows : list.value.concat(rows)
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  } finally {
    loading.value = false
    busy.value = false
    uni.stopPullDownRefresh && uni.stopPullDownRefresh()
  }
}

function loadMore() {
  if (list.value.length >= total.value) return
  page.value += 1
  fetchList(false)
}

function goDetail(id) {
  uni.navigateTo({ url: `/pages/activity/detail?id=${id}` })
}

onShow(() => {
  syncTabBar()
  fetchList(true)
})
bindPullRefresh(() => fetchList(true))
</script>

<style scoped>
.page { min-height: 100vh; background: #fff; }
.nav { padding: 8px 16px 12px; }
.nav-t { font-size: 34rpx; font-weight: 700; color: #111; }
.tip, .empty { padding: 80rpx 32rpx; text-align: center; color: #999; font-size: 28rpx; }
.list { padding: 8rpx 24rpx 0; }
.row {
  display: flex; gap: 20rpx; padding: 22rpx 0;
  border-bottom: 1px solid #f2f2f2;
}
.thumb-wrap { position: relative; width: 220rpx; height: 148rpx; flex-shrink: 0; }
.thumb { width: 100%; height: 100%; border-radius: 12rpx; background: #f3f3f3; }
.verified {
  position: absolute; right: 0; bottom: 0;
  background: rgba(47, 111, 232, 0.92); color: #fff;
  font-size: 18rpx; padding: 4rpx 10rpx; border-radius: 8rpx 0 12rpx 0;
}
.meta { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.title-row { display: flex; align-items: flex-start; gap: 8rpx; }
.badge {
  flex-shrink: 0; margin-top: 4rpx; font-size: 18rpx; color: #fff;
  padding: 2rpx 8rpx; border-radius: 6rpx; font-weight: 600;
}
.badge.hot { background: #ff6a3d; }
.badge.new { background: #12b886; }
.title {
  flex: 1; font-size: 30rpx; font-weight: 700; color: #1a1a1a; line-height: 1.35;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden;
}
.line { margin-top: 8rpx; font-size: 24rpx; color: #666; }
.bottom { margin-top: auto; padding-top: 10rpx; display: flex; justify-content: space-between; align-items: center; }
.price { font-size: 28rpx; font-weight: 700; color: #00b37a; }
.status { font-size: 22rpx; color: #b08900; }
.safe { height: calc(24rpx + env(safe-area-inset-bottom)); }
</style>
