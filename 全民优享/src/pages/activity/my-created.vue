<template>
  <view class="page">
    <view class="head">
      <button class="create-btn" hover-class="none" @tap="goCreate">创建活动</button>
    </view>
    <view v-if="loading" class="tip">加载中…</view>
    <EmptyState v-else-if="!list.length" scene="activity" desc="还没有创建活动，点上方开始发布" />
    <view v-for="item in list" :key="item.id" class="card" @tap="goEdit(item.id)">
      <CmsImage class="cover" :src="item.coverUrl" mode="aspectFill" :show-placeholder="true" />
      <view class="meta">
        <text class="title">{{ item.title }}</text>
        <text class="sub">{{ item.dateText || '' }}</text>
        <view class="foot">
          <text class="badge" :class="badgeClass(item)">{{ item.statusLabel || '—' }}</text>
          <text class="edit">编辑 ›</text>
        </view>
      </view>
    </view>
    <LoginSheet />
  </view>
</template>

<script setup>
import { ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import CmsImage from '../../components/CmsImage.vue'
import EmptyState from '../../components/EmptyState.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import { listMyActivities } from '../../api/activity.js'
import { requireAuth } from '../../utils/loginGate.js'
import { bindPullRefresh } from '../../utils/pullRefresh.js'

const list = ref([])
const loading = ref(true)

function badgeClass(item) {
  const a = item.auditStatus || ''
  if (item.status === 'draft') return 'draft'
  if (a === 'pending') return 'pending'
  if (a === 'rejected') return 'rej'
  if (item.status === 'on') return 'ok'
  return ''
}

function goCreate() {
  if (!requireAuth('/pages/activity/create')) return
  uni.navigateTo({ url: '/pages/activity/create' })
}

function goEdit(id) {
  uni.navigateTo({ url: `/pages/activity/create?id=${id}` })
}

async function fetchList() {
  if (!requireAuth('/pages/activity/my-created')) return
  loading.value = true
  try {
    const data = await listMyActivities({ page: 1, pageSize: 50 })
    list.value = (data && data.list) || []
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  } finally {
    loading.value = false
    uni.stopPullDownRefresh && uni.stopPullDownRefresh()
  }
}

onShow(fetchList)
bindPullRefresh(fetchList)
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #f5f6f8;
  padding: 24rpx;
}
.head {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 16rpx;
}
.create-btn {
  margin: 0;
  padding: 0 32rpx;
  height: 64rpx;
  line-height: 64rpx;
  border-radius: 32rpx;
  background: #12b886;
  color: #fff;
  font-size: 26rpx;
  font-weight: 600;
  border: none;
}
.tip {
  text-align: center;
  color: #9aa3b2;
  padding: 80rpx 0;
}
.card {
  display: flex;
  gap: 20rpx;
  background: #fff;
  border-radius: 20rpx;
  padding: 20rpx;
  margin-bottom: 16rpx;
}
.cover {
  width: 180rpx;
  height: 120rpx;
  border-radius: 12rpx;
  background: #eef1f5;
  flex-shrink: 0;
}
.meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.title {
  font-size: 28rpx;
  font-weight: 650;
  color: #1a1a1a;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sub {
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #9aa3b2;
}
.foot {
  margin-top: auto;
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.badge {
  font-size: 22rpx;
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
  background: #f0f2f5;
  color: #666;
}
.badge.ok {
  background: #eefbf5;
  color: #0a7;
}
.badge.pending {
  background: #fff7e8;
  color: #c27803;
}
.badge.rej {
  background: #fff0f0;
  color: #c0392b;
}
.badge.draft {
  background: #eef1f5;
  color: #666;
}
.edit {
  font-size: 24rpx;
  color: #12b886;
}
</style>
