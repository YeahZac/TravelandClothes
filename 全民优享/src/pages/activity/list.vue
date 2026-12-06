<template>
  <view class="page">
    <view class="top" :style="{ paddingTop: statusBar + 'px' }">
      <view v-if="banners.length" class="banner-wrap">
        <swiper
          class="banner"
          circular
          autoplay
          :interval="4000"
          indicator-dots
          indicator-color="rgba(255,255,255,.35)"
          indicator-active-color="#ffffff"
        >
          <swiper-item v-for="item in banners" :key="item.id" @click="onBanner(item)">
            <view class="banner-card">
              <CmsImage
                v-if="item.imageUrl"
                class="banner-img"
                :src="item.imageUrl"
                mode="aspectFill"
                :show-placeholder="false"
              />
            </view>
          </swiper-item>
        </swiper>
      </view>

      <view class="nav">
        <view class="seg">
          <view
            v-for="(t, i) in tabs"
            :key="t.key"
            class="seg-item"
            :class="{ on: subIndex === i }"
            @click="switchTab(i)"
          >
            <text class="seg-txt">{{ t.label }}</text>
            <view v-if="subIndex === i" class="seg-line" />
          </view>
        </view>
      </view>
    </view>

    <swiper class="pane-swiper" :current="subIndex" :style="{ height: scrollH + 'px' }" @change="onPaneChange">
      <!-- 活动报名 -->
      <swiper-item>
        <scroll-view scroll-y class="list" :style="{ height: scrollH + 'px' }" @scrolltolower="loadMoreReg">
          <view v-if="regLoading" class="tip">加载中…</view>
          <EmptyState
            v-else-if="regErr && !regList.length"
            :scene="regNet ? 'network' : 'error'"
            :desc="regErr"
            @action="fetchReg(true)"
          />
          <EmptyState v-else-if="!regList.length" scene="activity" />
          <view v-for="item in regList" :key="item.id" class="row" @click="goActDetail(item.id)">
            <view class="thumb-wrap">
              <CmsImage class="thumb" :src="item.coverUrl" mode="aspectFill" :show-placeholder="true" />
              <text v-if="item.badge" class="badge-corner">{{ item.badge }}</text>
            </view>
            <view class="meta">
              <text class="title">{{ item.title }}</text>
              <text class="line time">{{ item.dateText }}</text>
              <text class="line loc">{{ item.regionText }}</text>
              <view class="bottom">
                <text class="price">{{ item.priceText }}</text>
                <view class="bottom-r">
                  <text class="pv">{{ item.viewCount || 0 }}次浏览</text>
                  <text v-if="item.statusLabel" class="status">{{ item.statusLabel }}</text>
                </view>
              </view>
            </view>
          </view>
          <view class="safe" />
        </scroll-view>
      </swiper-item>

      <!-- 投票 -->
      <swiper-item>
        <scroll-view scroll-y class="vote-list" :style="{ height: scrollH + 'px' }" @scrolltolower="loadMoreVote">
          <view v-if="voteLoading" class="tip">加载中…</view>
          <EmptyState
            v-else-if="voteErr && !voteList.length"
            :scene="voteNet ? 'network' : 'error'"
            :desc="voteErr"
            @action="fetchVote(true)"
          />
          <EmptyState v-else-if="!voteList.length" scene="vote" />
          <view v-for="item in voteList" :key="item.id" class="vote-card" @click="goVoteHome(item.id)">
            <CmsImage class="vote-cover" :src="item.coverUrl" mode="widthFix" :show-placeholder="true" />
            <view class="vote-body">
              <text class="vote-title">{{ item.title }}</text>
              <view class="vote-foot">
                <text class="vote-tag">{{ item.categoryLabel || '活动评选' }}</text>
                <text class="vote-pv">{{ item.viewCount || 0 }}次浏览</text>
              </view>
            </view>
          </view>
          <view class="vote-end" />
        </scroll-view>
      </swiper-item>
    </swiper>

    <view v-if="subIndex === 0" class="vote-fab act-fab" @click="goCreateAct">
      <view class="vote-fab-ico">
        <text class="vote-fab-plus">+</text>
      </view>
      <view class="vote-fab-lab">发布活动</view>
    </view>
    <view v-if="subIndex === 1" class="vote-fab" @click="goCreate">
      <view class="vote-fab-ico">
        <text class="vote-fab-plus">+</text>
      </view>
      <view class="vote-fab-lab">创建投票</view>
    </view>

    <RewardPopup />
    <LoginSheet />
  </view>
</template>

<script setup>
import { getCurrentInstance, nextTick, ref, watch } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import RewardPopup from '../../components/RewardPopup.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import CmsImage from '../../components/CmsImage.vue'
import EmptyState from '../../components/EmptyState.vue'
import { request } from '../../api/request.js'
import { listVotes } from '../../api/vote.js'
import { listBanners } from '../../api/banners.js'
import { syncTabBar } from '../../utils/tabbar.js'
import { bindPullRefresh } from '../../utils/pullRefresh.js'
import { usePageShare } from '../../utils/share.js'
import { openLink } from '../../utils/navigate.js'
import { requireAuth } from '../../utils/loginGate.js'

usePageShare({ title: '活动' })

const tabs = [
  { key: 'reg', label: '活动报名' },
  { key: 'vote', label: '投票' },
]

const statusBar = ref(20)
const scrollH = ref(500)
const subIndex = ref(0)
const banners = ref([])

const regList = ref([])
const regLoading = ref(true)
const regPage = ref(1)
const regTotal = ref(0)
const regBusy = ref(false)
const regErr = ref('')
const regNet = ref(false)

const voteList = ref([])
const voteLoading = ref(true)
const votePage = ref(1)
const voteTotal = ref(0)
const voteBusy = ref(false)
const voteErr = ref('')
const voteNet = ref(false)

function isNetworkErr(e) {
  const m = String((e && e.message) || e || '')
  return /network|超时|timeout|fail|连接|断网|502|503|云托管|繁忙|request:fail/i.test(m)
}

try {
  const sys = uni.getSystemInfoSync()
  statusBar.value = sys.statusBarHeight || 20
} catch (_) {}

const pageProxy = getCurrentInstance()

function recalcScroll() {
  nextTick(() => {
    try {
      const sys = uni.getSystemInfoSync()
      const win = Number(sys.windowHeight) || 700
      const q = uni.createSelectorQuery()
      if (pageProxy && pageProxy.proxy) q.in(pageProxy.proxy)
      q.select('.top')
        .boundingClientRect((rect) => {
          const top = rect && rect.height ? Number(rect.height) : 0
          if (top > 0) {
            scrollH.value = Math.max(280, Math.floor(win - top))
            return
          }
          const rpx = (Number(sys.windowWidth) || 375) / 750
          const bannerH = banners.value.length ? Math.ceil(304 * rpx) : 0
          const navH = Math.ceil(88 * rpx)
          scrollH.value = Math.max(280, Math.floor(win - (statusBar.value || 0) - bannerH - navH))
        })
        .exec()
    } catch (_) {}
  })
}

function switchTab(i) {
  subIndex.value = Number(i) || 0
}

function onPaneChange(e) {
  const i = Number(e && e.detail && e.detail.current)
  if (Number.isFinite(i)) subIndex.value = i
}

function usableBannerImage(url) {
  const u = String(url || '').trim()
  return !!u && !u.startsWith('/static/')
}

async function loadBanners() {
  try {
    const data = await listBanners('activity')
    banners.value = ((data && data.list) || []).filter((b) => usableBannerImage(b && b.imageUrl))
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
    regErr.value = ''
    regNet.value = false
  } catch (e) {
    regErr.value = (e && e.message) || '加载失败'
    regNet.value = isNetworkErr(e)
    if (regList.value.length) uni.showToast({ title: regErr.value, icon: 'none' })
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
    voteErr.value = ''
    voteNet.value = false
  } catch (e) {
    voteErr.value = (e && e.message) || '加载失败'
    voteNet.value = isNetworkErr(e)
    if (voteList.value.length) uni.showToast({ title: voteErr.value, icon: 'none' })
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

function goCreateAct() {
  if (!requireAuth('/pages/activity/create', '发布活动需要先登录')) return
  uni.navigateTo({ url: '/pages/activity/create' })
}

function onBanner(item) {
  if (item && item.linkKey) openLink(item.linkKey)
}

watch(subIndex, (v) => {
  if (v === 1 && !voteList.value.length) fetchVote(true)
})

onShow(() => {
  syncTabBar()
  loadBanners()
  try {
    const want = uni.getStorageSync('qmyx_activity_tab')
    if (want === 'vote') {
      subIndex.value = 1
      uni.removeStorageSync('qmyx_activity_tab')
    }
  } catch (_) {}
  if (subIndex.value === 0) fetchReg(true)
  else fetchVote(true)
})
bindPullRefresh(() => {
  loadBanners()
  if (subIndex.value === 0) return fetchReg(true)
  return fetchVote(true)
})
</script>

<style scoped>
.page { min-height: 100vh; background: #f5f6f8; }
.top { background: #fff; }
.nav { background: #fff; padding: 0 24rpx 0; border-bottom: 1px solid #f0f0f0; }
.seg {
  display: flex; align-items: flex-end; justify-content: center; gap: 56rpx;
  height: 88rpx; padding-bottom: 0;
}
.seg-item {
  position: relative; display: flex; flex-direction: column; align-items: center;
  justify-content: center; height: 88rpx; min-width: 120rpx;
}
.seg-txt { font-size: 32rpx; color: #8a8a8a; font-weight: 500; line-height: 1.2; }
.seg-item.on .seg-txt { color: #111; font-weight: 700; font-size: 34rpx; }
.seg-line {
  position: absolute; bottom: 10rpx; width: 36rpx; height: 6rpx; border-radius: 999rpx;
  background: #e11d48;
}
.banner-wrap { padding: 16rpx 24rpx 8rpx; background: #fff; }
.banner { height: 280rpx; width: 100%; }
.banner-card {
  height: 280rpx; border-radius: 28rpx; overflow: hidden; background: #dfe5ee; position: relative;
}
.banner-img { position: absolute; inset: 0; width: 100%; height: 100%; }
.pane-swiper { width: 100%; background: #fff; }
.tip, .empty { padding: 80rpx 32rpx; text-align: center; color: #999; font-size: 28rpx; }
.list { padding: 8rpx 24rpx 0; background: #fff; box-sizing: border-box; }
.row {
  display: flex; gap: 22rpx; padding: 28rpx 0;
  border-bottom: 1px solid #f2f2f2;
  min-height: 220rpx;
}
.thumb-wrap {
  position: relative; width: 240rpx; height: 200rpx; flex-shrink: 0;
  border-radius: 16rpx; overflow: hidden; background: #f3f3f3;
}
.thumb { width: 100%; height: 100%; border-radius: 16rpx; background: #f3f3f3; }
.badge-corner {
  position: absolute; top: 0; left: 0; z-index: 2;
  font-size: 20rpx; line-height: 1; padding: 8rpx 12rpx;
  border-radius: 16rpx 0 12rpx 0; background: #ff6b35; color: #fff; font-weight: 600;
}
.meta { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 2rpx 0; }
.title {
  font-size: 30rpx; font-weight: 600; color: #111; line-height: 1.4;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.line { font-size: 22rpx; color: #888; margin-top: 8rpx; line-height: 1.45; }
.line.time { color: #666; font-size: 22rpx; }
.line.loc {
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  color: #888; max-width: 100%;
}
.bottom { margin-top: auto; display: flex; justify-content: space-between; align-items: center; padding-top: 12rpx; gap: 12rpx; }
.price { font-size: 28rpx; color: #e85d04; font-weight: 600; }
.bottom-r { display: flex; flex-direction: column; align-items: flex-end; gap: 4rpx; }
.pv { font-size: 20rpx; color: #a3a3a3; }
.status { font-size: 22rpx; color: #999; }
.vote-list { padding: 16rpx 24rpx 0; box-sizing: border-box; background: #f5f6f8; }
.vote-card {
  background: #fff; border-radius: 16rpx; overflow: hidden; margin-bottom: 20rpx;
  box-shadow: 0 2rpx 12rpx rgba(0,0,0,.04);
}
.vote-cover { width: 100%; height: auto; background: #eee; display: block; }
.vote-cover.cms-img,
.vote-cover :deep(.cms-img) { width: 100%; height: auto; display: block; }
.vote-end { height: calc(280rpx + env(safe-area-inset-bottom)); }
.vote-body { padding: 20rpx 22rpx 24rpx; }
.vote-title { font-size: 30rpx; font-weight: 600; color: #111; line-height: 1.4; }
.vote-foot { display: flex; justify-content: space-between; margin-top: 16rpx; }
.vote-tag { font-size: 22rpx; color: #999; }
.vote-pv { font-size: 22rpx; color: #999; }
.safe { height: calc(24rpx + env(safe-area-inset-bottom)); }
.vote-fab {
  position: fixed;
  right: 28rpx;
  bottom: calc(140rpx + env(safe-area-inset-bottom));
  z-index: 30;
  width: 128rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.vote-fab-ico {
  width: 104rpx;
  height: 104rpx;
  border-radius: 50%;
  background: var(--accent, #d83068);
  box-shadow: 0 12rpx 28rpx rgba(216, 48, 104, 0.32);
  display: flex;
  align-items: center;
  justify-content: center;
  border: 6rpx solid #fff;
}
.vote-fab-plus {
  color: #fff;
  font-size: 64rpx;
  line-height: 1;
  font-weight: 300;
  margin-top: -4rpx;
}
.vote-fab-lab {
  margin-top: -18rpx;
  padding: 8rpx 18rpx;
  background: #fff;
  border-radius: 999rpx;
  font-size: 22rpx;
  color: var(--ink, #2b2520);
  font-weight: 600;
  box-shadow: 0 8rpx 20rpx rgba(43, 37, 32, 0.12);
  white-space: nowrap;
}
.act-fab .vote-fab-ico {
  background: #12b886;
  box-shadow: 0 12rpx 28rpx rgba(18, 184, 134, 0.32);
}
</style>
