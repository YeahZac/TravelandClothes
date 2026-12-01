<template>
  <view class="page" v-if="activity">
    <view class="tabs">
      <text
        v-for="t in tabs"
        :key="t.key"
        class="tab"
        :class="{ on: tab === t.key }"
        @click="switchTab(t.key)"
      >{{ t.label }}</text>
    </view>

    <scroll-view scroll-y class="body" :scroll-into-view="scrollId" scroll-with-animation>
      <view id="sec-act">
        <image class="cover" :src="activity.coverUrl" mode="widthFix" />
        <view class="card">
          <text v-if="activity.topicTag" class="topic">{{ activity.topicTag }}</text>
          <text class="title">{{ activity.title }}</text>
          <view class="stats">
            <text>{{ activity.viewCount || 0 }} 浏览</text>
            <text class="dot">·</text>
            <text>{{ activity.favCount || 0 }} 收藏</text>
          </view>
          <view class="info">
            <text class="i">⏱ {{ activity.timeText || activity.dateText }}</text>
            <text class="i">📍 {{ activity.address || activity.regionText }}</text>
          </view>
          <text class="price">{{ activity.priceDisplay || activity.priceText }}</text>
          <view v-if="activity.services && activity.services.length" class="services">
            <text v-for="(s, i) in activity.services" :key="i" class="svc">✓ {{ s }}</text>
          </view>
        </view>

        <view class="org" v-if="activity.organizer && activity.organizer.name">
          <image class="org-logo" :src="activity.organizer.logo || '/static/tab/festival.png'" mode="aspectFill" />
          <view class="org-m">
            <view class="org-name-row">
              <text class="org-name">{{ activity.organizer.name }}</text>
              <text v-if="activity.organizer.verified" class="org-v">已认证</text>
            </view>
            <text class="org-s">{{ activity.organizer.acts || 0 }} 场活动 · {{ activity.organizer.fans || 0 }} 粉丝</text>
          </view>
        </view>

        <view class="reg-proof" v-if="activity.registerCount">
          <text>{{ activity.registerCount }} 人报名</text>
        </view>
      </view>

      <view id="sec-detail" class="sec">
        <text class="sec-h">活动详情</text>
        <rich-text v-if="activity.detailHtml" :nodes="activity.detailHtml" />
        <image
          v-for="(img, i) in (activity.detailImages || [])"
          :key="'d' + i"
          class="d-img"
          :src="img"
          mode="widthFix"
        />
        <view v-if="!activity.detailHtml && !(activity.detailImages || []).length" class="muted">暂无详情</view>
      </view>

      <view id="sec-notice" class="sec">
        <text class="sec-h">报名须知</text>
        <rich-text v-if="activity.noticeHtml" :nodes="activity.noticeHtml" />
        <view v-else class="muted">暂无须知</view>
      </view>

      <view id="sec-rec" class="sec">
        <view class="rec-h"><text class="line" /><text>为你推荐</text><text class="line" /></view>
        <view
          v-for="item in recommend"
          :key="item.id"
          class="rec-row"
          @click="goDetail(item.id)"
        >
          <image class="rec-thumb" :src="item.coverUrl" mode="aspectFill" />
          <view class="rec-m">
            <text class="rec-t">{{ item.title }}</text>
            <text class="rec-l">{{ item.dateText }}</text>
            <text class="rec-l">{{ item.regionText }}</text>
            <text class="rec-p">{{ item.priceText }}</text>
          </view>
        </view>
      </view>
      <view class="pad" />
    </scroll-view>

    <view class="dock">
      <view class="dock-i">
        <text class="dock-ico">主</text>
        <text class="dock-lab">主办方</text>
      </view>
      <view class="dock-i" @click="toastFav">
        <text class="dock-ico">♡</text>
        <text class="dock-lab">收藏</text>
      </view>
      <button class="cta" @click="goRegister">立即报名</button>
    </view>
  </view>
  <view v-else class="tip">{{ err || '加载中…' }}</view>
</template>

<script setup>
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { request } from '../../api/request.js'
import { usePageShare } from '../../utils/share.js'

const tabs = [
  { key: 'act', label: '活动' },
  { key: 'detail', label: '详情' },
  { key: 'notice', label: '须知' },
  { key: 'rec', label: '推荐' },
]
const tab = ref('act')
const scrollId = ref('')
const activity = ref(null)
const recommend = ref([])
const err = ref('')
let actId = 0

usePageShare({
  title: () => (activity.value && activity.value.title) || '活动详情',
  path: () => `/pages/activity/detail?id=${actId}`,
})

function switchTab(k) {
  tab.value = k
  scrollId.value = ''
  setTimeout(() => {
    scrollId.value = ({ act: 'sec-act', detail: 'sec-detail', notice: 'sec-notice', rec: 'sec-rec' })[k] || 'sec-act'
  }, 20)
}

async function load() {
  try {
    const data = await request(`/api/traffic/v1/activities/${actId}`, { method: 'GET', noCache: true })
    activity.value = data.activity
    recommend.value = data.recommend || []
    uni.setNavigationBarTitle({ title: (data.activity && data.activity.title) || '活动详情' })
  } catch (e) {
    const msg = (e && e.message) || '加载失败'
    err.value = /下架|不存在/.test(msg) ? '活动不存在或已下架' : msg
  }
}

function goDetail(id) {
  uni.redirectTo({ url: `/pages/activity/detail?id=${id}` })
}
function goRegister() {
  uni.navigateTo({ url: `/pages/activity/tickets?id=${actId}` })
}
function toastFav() {
  uni.showToast({ title: '收藏功能即将开放', icon: 'none' })
}

onLoad((q) => {
  actId = Number((q && q.id) || 0)
  if (!actId) err.value = '缺少活动 id'
  else load()
})
</script>

<style scoped>
.page { min-height: 100vh; background: #f7f8fa; padding-bottom: calc(120rpx + env(safe-area-inset-bottom)); }
.tabs {
  display: flex; justify-content: space-around; background: #fff;
  border-bottom: 1px solid #eee; position: sticky; top: 0; z-index: 10;
}
.tab { padding: 22rpx 8rpx; font-size: 28rpx; color: #666; }
.tab.on { color: #00b37a; font-weight: 700; border-bottom: 4rpx solid #00b37a; }
.body { height: calc(100vh - 88rpx); }
.cover { width: 100%; display: block; background: #eee; }
.card { background: #fff; padding: 24rpx 28rpx 28rpx; }
.topic {
  display: inline-block; font-size: 22rpx; color: #00b37a; background: rgba(0,179,122,.1);
  padding: 4rpx 12rpx; border-radius: 8rpx; margin-bottom: 12rpx;
}
.title { display: block; font-size: 36rpx; font-weight: 750; color: #111; line-height: 1.35; }
.stats { margin-top: 12rpx; font-size: 22rpx; color: #999; display: flex; gap: 8rpx; }
.info { margin-top: 18rpx; display: grid; gap: 10rpx; }
.i { font-size: 26rpx; color: #444; }
.price { display: block; margin-top: 18rpx; font-size: 40rpx; font-weight: 750; color: #00b37a; }
.services { margin-top: 14rpx; display: flex; flex-wrap: wrap; gap: 12rpx 18rpx; }
.svc { font-size: 22rpx; color: #00b37a; }
.org {
  margin: 16rpx 24rpx; padding: 20rpx; border-radius: 16rpx; background: #1f2430;
  display: flex; gap: 16rpx; align-items: center; color: #fff;
}
.org-logo { width: 72rpx; height: 72rpx; border-radius: 12rpx; background: #333; }
.org-m { flex: 1; min-width: 0; }
.org-name-row { display: flex; align-items: center; gap: 8rpx; }
.org-name { font-size: 28rpx; font-weight: 700; }
.org-v { font-size: 18rpx; background: #2f6fe8; padding: 2rpx 8rpx; border-radius: 6rpx; }
.org-s { margin-top: 6rpx; font-size: 22rpx; color: rgba(255,255,255,.65); }
.reg-proof { padding: 8rpx 28rpx 18rpx; font-size: 24rpx; color: #666; background: #fff; }
.sec { margin-top: 16rpx; background: #fff; padding: 24rpx 28rpx; }
.sec-h { display: block; font-size: 32rpx; font-weight: 750; margin-bottom: 16rpx; }
.d-img { width: 100%; margin-top: 12rpx; border-radius: 12rpx; }
.muted { color: #999; font-size: 26rpx; }
.rec-h { display: flex; align-items: center; gap: 16rpx; justify-content: center; color: #999; font-size: 24rpx; margin-bottom: 16rpx; }
.rec-h .line { flex: 1; height: 1px; background: #eee; }
.rec-row { display: flex; gap: 16rpx; padding: 16rpx 0; border-bottom: 1px solid #f2f2f2; }
.rec-thumb { width: 180rpx; height: 120rpx; border-radius: 10rpx; background: #eee; flex-shrink: 0; }
.rec-m { flex: 1; min-width: 0; }
.rec-t { font-size: 28rpx; font-weight: 650; color: #222; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.rec-l { display: block; margin-top: 6rpx; font-size: 22rpx; color: #888; }
.rec-p { display: block; margin-top: 8rpx; color: #00b37a; font-weight: 700; font-size: 26rpx; }
.pad { height: 40rpx; }
.dock {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 20;
  display: flex; align-items: center; gap: 8rpx;
  padding: 12rpx 20rpx calc(12rpx + env(safe-area-inset-bottom));
  background: #fff; border-top: 1px solid #eee;
}
.dock-i { width: 88rpx; text-align: center; }
.dock-ico { display: block; font-size: 28rpx; color: #333; }
.dock-lab { font-size: 20rpx; color: #666; }
.cta {
  flex: 1; height: 84rpx; line-height: 84rpx; border-radius: 999rpx;
  background: #00b37a; color: #fff; font-size: 30rpx; font-weight: 700; border: none;
}
.tip { padding: 80rpx; text-align: center; color: #999; }
</style>
