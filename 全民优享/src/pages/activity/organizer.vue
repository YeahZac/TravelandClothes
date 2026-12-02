<template>
  <view class="page" v-if="org">
    <view class="hero">
      <view class="logo-wrap">
        <CmsImage class="logo" :src="org.logo" mode="aspectFill" :show-placeholder="true" />
      </view>
      <view class="hero-m">
        <view class="name-row">
          <text class="name">{{ org.name }}</text>
          <text v-if="org.verified" class="v">已认证</text>
        </view>
        <text class="stat">{{ org.acts || 0 }} 场活动 · {{ org.fans || 0 }} 粉丝</text>
      </view>
    </view>

    <view class="card" v-if="org.intro">
      <text class="h">简介</text>
      <text class="body">{{ org.intro }}</text>
    </view>

    <view class="card" v-if="org.contactName || org.contactPhone || org.contactWechat">
      <text class="h">联系方式</text>
      <text v-if="org.contactName" class="row">联系人：{{ org.contactName }}</text>
      <text v-if="org.contactPhone" class="row">电话：{{ org.contactPhone }}</text>
      <text v-if="org.contactWechat" class="row">微信：{{ org.contactWechat }}</text>
    </view>

    <view class="card">
      <text class="h">TA 的活动</text>
      <view v-if="loading" class="muted">加载中…</view>
      <view v-else-if="!list.length" class="muted">暂无活动</view>
      <view v-for="item in list" :key="item.id" class="act" @click="goDetail(item.id)">
        <CmsImage class="thumb" :src="item.coverUrl" mode="aspectFill" :show-placeholder="true" />
        <view class="am">
          <text class="at">{{ item.title }}</text>
          <text class="al">{{ item.dateText }}</text>
          <text class="ap">{{ item.priceText }}</text>
        </view>
      </view>
    </view>
  </view>
  <view v-else class="tip">{{ err || '加载中…' }}</view>
</template>

<script setup>
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { request } from '../../api/request.js'
import CmsImage from '../../components/CmsImage.vue'
import { usePageShare } from '../../utils/share.js'

const org = ref(null)
const list = ref([])
const loading = ref(true)
const err = ref('')
let orgId = 0

usePageShare({ title: '主办方' })

async function load() {
  if (!orgId) {
    err.value = '缺少主办方'
    return
  }
  try {
    const data = await request(`/api/traffic/v1/organizations/${orgId}`, { method: 'GET' })
    org.value = (data && data.organization) || null
    if (!org.value) throw new Error('主办方不存在')
    uni.setNavigationBarTitle({ title: org.value.name || '主办方' })
  } catch (e) {
    err.value = (e && e.message) || '加载失败'
    return
  }
  loading.value = true
  try {
    const data = await request(`/api/traffic/v1/activities?organizationId=${orgId}&page=1&pageSize=30`, {
      method: 'GET',
    })
    list.value = (data && data.list) || []
  } catch (_) {
    list.value = []
  } finally {
    loading.value = false
  }
}

function goDetail(id) {
  uni.navigateTo({ url: `/pages/activity/detail?id=${id}` })
}

onLoad((q) => {
  orgId = Number((q && q.id) || 0)
  load()
})
</script>

<style scoped>
.page { min-height: 100vh; background: #f5f6f8; padding-bottom: 48rpx; }
.hero {
  display: flex; gap: 24rpx; align-items: center;
  padding: 32rpx 28rpx; background: #fff; margin-bottom: 16rpx;
}
.logo-wrap { width: 112rpx; height: 112rpx; border-radius: 24rpx; overflow: hidden; background: #eee; flex-shrink: 0; }
.logo { width: 100%; height: 100%; }
.hero-m { flex: 1; min-width: 0; }
.name-row { display: flex; align-items: center; gap: 12rpx; }
.name { font-size: 34rpx; font-weight: 700; color: #111; }
.v { font-size: 20rpx; color: #2563eb; background: #eff6ff; padding: 2rpx 10rpx; border-radius: 999rpx; }
.stat { display: block; margin-top: 10rpx; font-size: 24rpx; color: #888; }
.card { background: #fff; padding: 28rpx; margin: 0 0 16rpx; }
.h { display: block; font-size: 28rpx; font-weight: 700; color: #111; margin-bottom: 16rpx; }
.body { font-size: 26rpx; color: #444; line-height: 1.65; white-space: pre-wrap; }
.row { display: block; font-size: 26rpx; color: #444; line-height: 1.7; }
.act { display: flex; gap: 20rpx; padding: 20rpx 0; border-top: 1px solid #f2f2f2; }
.act:first-of-type { border-top: 0; padding-top: 0; }
.thumb { width: 160rpx; height: 120rpx; border-radius: 12rpx; background: #eee; flex-shrink: 0; }
.am { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.at { font-size: 28rpx; font-weight: 600; color: #111; line-height: 1.35; }
.al { font-size: 22rpx; color: #888; margin-top: 8rpx; }
.ap { margin-top: auto; font-size: 26rpx; color: #e85d04; font-weight: 600; }
.muted { color: #999; font-size: 26rpx; }
.tip { padding: 120rpx 32rpx; text-align: center; color: #999; }
</style>
