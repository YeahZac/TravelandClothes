<template>
  <view class="page">
    <view v-if="loading" class="tip">加载中…</view>
    <view v-else-if="!list.length" class="empty">暂无报名记录</view>
    <scroll-view v-else scroll-y class="list" @scrolltolower="loadMore">
      <view v-for="item in list" :key="item.id" class="row" @click="open(item)">
        <view class="thumb-wrap">
          <CmsImage class="thumb" :src="item.activityCoverUrl" mode="aspectFill" :show-placeholder="true" />
        </view>
        <view class="meta">
          <text class="title">{{ item.activityTitle }}</text>
          <text class="line">{{ item.ticketNames }} ×{{ item.qty }}</text>
          <text class="line">{{ item.timeText || item.createdAt }}</text>
          <view class="bottom">
            <text class="price">{{ item.priceText }}</text>
            <text class="st" :class="{ used: item.verified }">{{ item.statusLabel }}</text>
          </view>
        </view>
      </view>
      <view class="safe" />
    </scroll-view>
  </view>
</template>

<script setup>
import { ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { request } from '../../api/request.js'
import { requireAuth } from '../../utils/loginGate.js'
import CmsImage from '../../components/CmsImage.vue'

const list = ref([])
const loading = ref(true)
const page = ref(1)
const total = ref(0)
const busy = ref(false)

async function fetchList(reset = false) {
  if (busy.value) return
  if (!requireAuth('/pages/activity/my-regs', '请先登录查看报名')) {
    loading.value = false
    return
  }
  busy.value = true
  try {
    if (reset) {
      page.value = 1
      loading.value = true
    }
    const data = await request(
      `/api/traffic/v1/me/activity-registrations?page=${page.value}&pageSize=20`,
      { method: 'GET', noCache: true }
    )
    const rows = (data && data.list) || []
    total.value = Number((data && data.total) || 0)
    list.value = reset ? rows : list.value.concat(rows)
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  } finally {
    loading.value = false
    busy.value = false
  }
}

function loadMore() {
  if (list.value.length >= total.value) return
  page.value += 1
  fetchList(false)
}

function open(item) {
  uni.navigateTo({ url: `/pages/activity/result?id=${item.id}` })
}

onShow(() => {
  uni.setNavigationBarTitle({ title: '我报名的活动' })
  fetchList(true)
})
</script>

<style scoped>
.page { min-height: 100vh; background: #f7f8fa; }
.tip, .empty { padding: 80rpx 32rpx; text-align: center; color: #999; font-size: 28rpx; }
.list { height: 100vh; padding: 16rpx 24rpx 0; box-sizing: border-box; }
.row {
  display: flex; gap: 20rpx; padding: 22rpx; margin-bottom: 16rpx;
  background: #fff; border-radius: 16rpx;
}
.thumb-wrap { width: 180rpx; height: 120rpx; border-radius: 12rpx; overflow: hidden; background: #eee; flex-shrink: 0; }
.thumb { width: 180rpx; height: 120rpx; }
.meta { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.title {
  font-size: 28rpx; font-weight: 700; color: #1a1a1a; line-height: 1.35;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden;
}
.line { margin-top: 8rpx; font-size: 22rpx; color: #888; }
.bottom { margin-top: auto; padding-top: 10rpx; display: flex; justify-content: space-between; align-items: center; }
.price { font-size: 26rpx; font-weight: 700; color: #00b37a; }
.st { font-size: 22rpx; color: #666; }
.st.used { color: #e5484d; font-weight: 700; }
.safe { height: calc(24rpx + env(safe-area-inset-bottom)); }
</style>
