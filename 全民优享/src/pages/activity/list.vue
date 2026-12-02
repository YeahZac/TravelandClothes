<template>
  <view class="page">
    <view class="nav" :style="{ paddingTop: statusBar + 'px' }">
      <text class="nav-t">活动</text>
    </view>

    <view v-if="banners.length" class="banner-wrap">
      <swiper class="banner" circular autoplay :interval="4000" indicator-dots indicator-color="rgba(255,255,255,.35)" indicator-active-color="#ffffff">
        <swiper-item v-for="item in banners" :key="item.id" @click="onBanner(item)">
          <view class="banner-card">
            <CmsImage v-if="item.imageUrl" class="banner-img" :src="item.imageUrl" mode="aspectFill" :show-placeholder="false" />
          </view>
        </swiper-item>
      </swiper>
    </view>

    <view class="tabs">
      <view class="tab" :class="{ on: sub === 'reg' }" @click="sub = 'reg'">活动报名</view>
      <view class="tab" :class="{ on: sub === 'vote' }" @click="sub = 'vote'">网络投票</view>
    </view>

    <!-- 活动报名 -->
    <view v-if="sub === 'reg'">
      <view v-if="regLoading" class="tip">加载中…</view>
      <view v-else-if="!regList.length" class="empty">暂无活动</view>
      <scroll-view v-else scroll-y class="list" :style="{ height: scrollH + 'px' }" @scrolltolower="loadMoreReg">
        <view v-for="item in regList" :key="item.id" class="row" @click="goActDetail(item.id)">
          <view class="thumb-wrap">
            <CmsImage class="thumb" :src="item.coverUrl" mode="aspectFill" :show-placeholder="true" />
          </view>
          <view class="meta">
            <view class="title-row">
              <text v-if="item.badge" class="badge hot">{{ item.badge }}</text>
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
    </view>

    <!-- 网络投票 -->
    <view v-else>
      <view class="vote-tools">
        <button class="create-btn" size="mini" @click="goCreate">创建投票</button>
        <button class="ghost-btn" size="mini" @click="goMyVotes">我创建的</button>
      </view>
      <view v-if="voteLoading" class="tip">加载中…</view>
      <view v-else-if="!voteList.length" class="empty">暂无投票活动</view>
      <scroll-view v-else scroll-y class="vote-list" :style="{ height: scrollH + 'px' }" @scrolltolower="loadMoreVote">
        <view v-for="item in voteList" :key="item.id" class="vote-card" @click="goVoteHome(item.id)">
          <CmsImage class="vote-cover" :src="item.coverUrl" mode="aspectFill" :show-placeholder="true" />
          <view class="vote-body">
            <text class="vote-title">{{ item.title }}</text>
            <view class="vote-foot">
              <text class="vote-tag">{{ item.categoryLabel || '活动评选' }}</text>
              <text class="vote-pv">{{ item.viewCount || 0 }}次浏览</text>
            </view>
          </view>
        </view>
        <view class="safe" />
      </scroll-view>
    </view>

    <RewardPopup />
    <LoginSheet />
  </view>
</template>

<script setup>
import { ref, watch } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import RewardPopup from '../../components/RewardPopup.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import CmsImage from '../../components/CmsImage.vue'
import { request } from '../../api/request.js'
import { listVotes, listActivityBanners } from '../../api/vote.js'
import { syncTabBar } from '../../utils/tabbar.js'
import { bindPullRefresh } from '../../utils/pullRefresh.js'
import { usePageShare } from '../../utils/share.js'
import { openLink } from '../../utils/navigate.js'
import { requireAuth } from '../../utils/loginGate.js'

usePageShare({ title: '活动' })

const statusBar = ref(20)
const scrollH = ref(500)
const sub = ref('reg')
const banners = ref([])

const regList = ref([])
const regLoading = ref(true)
const regPage = ref(1)
const regTotal = ref(0)
const regBusy = ref(false)

const voteList = ref([])
const voteLoading = ref(true)
const votePage = ref(1)
const voteTotal = ref(0)
const voteBusy = ref(false)

try {
  const sys = uni.getSystemInfoSync()
  statusBar.value = sys.statusBarHeight || 20
} catch (_) {}

function recalcScroll() {
  try {
    const sys = uni.getSystemInfoSync()
    const top = statusBar.value + 44 + (banners.value.length ? 160 : 0) + 52 + (sub.value === 'vote' ? 48 : 0)
    scrollH.value = Math.max(280, (sys.windowHeight || 700) - top)
  } catch (_) {}
}

async function loadBanners() {
  try {
    const data = await listActivityBanners()
    banners.value = (data && data.list) || []
  } catch (_) {
    banners.value = []
  }
  recalcScroll()
}

async function fetchReg(reset = false) {
  if (regBusy.value) return
  regBusy.value = true
  try {
    if (reset) {
      regPage.value = 1
      regLoading.value = true
    }
    const data = await request(`/api/traffic/v1/activities?page=${regPage.value}&pageSize=20`, {
      method: 'GET',
      noCache: reset,
    })
    const rows = (data && data.list) || []
    regTotal.value = Number((data && data.total) || 0)
    regList.value = reset ? rows : regList.value.concat(rows)
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  } finally {
    regLoading.value = false
    regBusy.value = false
    uni.stopPullDownRefresh && uni.stopPullDownRefresh()
  }
}

async function fetchVote(reset = false) {
  if (voteBusy.value) return
  voteBusy.value = true
  try {
    if (reset) {
      votePage.value = 1
      voteLoading.value = true
    }
    const data = await listVotes({ page: votePage.value, pageSize: 20, noCache: reset })
    const rows = (data && data.list) || []
    voteTotal.value = Number((data && data.total) || 0)
    voteList.value = reset ? rows : voteList.value.concat(rows)
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  } finally {
    voteLoading.value = false
    voteBusy.value = false
    uni.stopPullDownRefresh && uni.stopPullDownRefresh()
  }
}

function loadMoreReg() {
  if (regList.value.length >= regTotal.value) return
  regPage.value += 1
  fetchReg(false)
}

function loadMoreVote() {
  if (voteList.value.length >= voteTotal.value) return
  votePage.value += 1
  fetchVote(false)
}

function goActDetail(id) {
  uni.navigateTo({ url: `/pages/activity/detail?id=${id}` })
}

function goVoteHome(id) {
  uni.navigateTo({ url: `/pages/vote/home?id=${id}` })
}

function goCreate() {
  if (!requireAuth('/pages/vote/create', '创建投票需要先登录')) return
  uni.navigateTo({ url: '/pages/vote/create' })
}

function goMyVotes() {
  if (!requireAuth('/pages/vote/manage', '请先登录')) return
  uni.navigateTo({ url: '/pages/vote/manage' })
}

function onBanner(item) {
  if (item && item.linkKey) openLink(item.linkKey)
}

watch(sub, (v) => {
  recalcScroll()
  if (v === 'vote' && !voteList.value.length) fetchVote(true)
})

onShow(() => {
  syncTabBar()
  loadBanners()
  if (sub.value === 'reg') fetchReg(true)
  else fetchVote(true)
})
bindPullRefresh(() => {
  loadBanners()
  if (sub.value === 'reg') return fetchReg(true)
  return fetchVote(true)
})
</script>

<style scoped>
.page { min-height: 100vh; background: #f5f6f8; }
.nav { padding: 8px 16px 12px; background: #fff; }
.nav-t { font-size: 34rpx; font-weight: 700; color: #111; }
.banner-wrap { padding: 12rpx 24rpx 0; background: #fff; }
.banner { height: 280rpx; width: 100%; }
.banner-card {
  height: 280rpx; border-radius: 28rpx; overflow: hidden; background: #dfe5ee; position: relative;
}
.banner-img { position: absolute; inset: 0; width: 100%; height: 100%; }
.tabs {
  display: flex; gap: 8rpx; padding: 16rpx 24rpx; background: #fff;
  border-bottom: 1px solid #f0f0f0;
}
.tab {
  flex: 1; text-align: center; padding: 16rpx 0; font-size: 28rpx; color: #666;
  border-radius: 999rpx; background: #f3f4f6;
}
.tab.on { color: #fff; background: #2b2520; font-weight: 600; }
.tip, .empty { padding: 80rpx 32rpx; text-align: center; color: #999; font-size: 28rpx; }
.list { padding: 8rpx 24rpx 0; background: #fff; }
.row {
  display: flex; gap: 20rpx; padding: 22rpx 0;
  border-bottom: 1px solid #f2f2f2;
}
.thumb-wrap { position: relative; width: 220rpx; height: 148rpx; flex-shrink: 0; }
.thumb { width: 100%; height: 100%; border-radius: 12rpx; background: #f3f3f3; }
.meta { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.title-row { display: flex; align-items: flex-start; gap: 8rpx; }
.badge {
  flex-shrink: 0; font-size: 20rpx; padding: 2rpx 8rpx; border-radius: 6rpx;
  background: #ff6b35; color: #fff;
}
.title { font-size: 28rpx; font-weight: 600; color: #111; line-height: 1.35; }
.line { font-size: 22rpx; color: #888; margin-top: 6rpx; }
.bottom { margin-top: auto; display: flex; justify-content: space-between; align-items: center; }
.price { font-size: 26rpx; color: #e85d04; font-weight: 600; }
.status { font-size: 22rpx; color: #999; }
.vote-tools { display: flex; gap: 16rpx; padding: 16rpx 24rpx; background: #fff; }
.create-btn { background: #3b82f6; color: #fff; border: none; }
.ghost-btn { background: #fff; color: #3b82f6; border: 1px solid #3b82f6; }
.vote-list { padding: 16rpx 24rpx; }
.vote-card {
  background: #fff; border-radius: 16rpx; overflow: hidden; margin-bottom: 20rpx;
  box-shadow: 0 2rpx 12rpx rgba(0,0,0,.04);
}
.vote-cover { width: 100%; height: 320rpx; background: #eee; display: block; }
.vote-body { padding: 20rpx 22rpx 24rpx; }
.vote-title { font-size: 30rpx; font-weight: 600; color: #111; line-height: 1.4; }
.vote-foot { display: flex; justify-content: space-between; margin-top: 16rpx; }
.vote-tag { font-size: 22rpx; color: #999; }
.vote-pv { font-size: 22rpx; color: #999; }
.safe { height: 40rpx; }
</style>
