<template>
  <view class="page" v-if="activity">
    <view class="tabs">
      <text
        v-for="t in visibleTabs"
        :key="t.key"
        class="tab"
        :class="{ on: tab === t.key }"
        @click="switchTab(t.key)"
      >{{ t.label }}</text>
    </view>

    <scroll-view scroll-y class="body" :scroll-into-view="scrollId" scroll-with-animation>
      <view id="sec-act">
        <view class="cover-wrap">
          <CmsImage class="cover" :src="activity.coverUrl" mode="widthFix" :show-placeholder="true" />
        </view>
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
          <text class="price">{{ priceRangeText }}</text>
          <view v-if="activity.services && activity.services.length" class="services">
            <text v-for="(s, i) in activity.services" :key="i" class="svc">✓ {{ s }}</text>
          </view>
        </view>

        <view class="org" v-if="activity.organizer && activity.organizer.name" @click="goOrganizer">
          <view class="org-logo-wrap">
            <CmsImage
              class="org-logo"
              :src="activity.organizer.logo"
              mode="aspectFill"
              :show-placeholder="true"
            />
          </view>
          <view class="org-m">
            <view class="org-name-row">
              <text class="org-name">{{ activity.organizer.name }}</text>
              <text v-if="activity.organizer.verified" class="org-v">已认证</text>
            </view>
            <text class="org-s">{{ activity.organizer.acts || 0 }} 场活动 · {{ activity.organizer.fans || 0 }} 粉丝</text>
          </view>
          <text class="org-more">详情</text>
        </view>

        <view class="reg-proof" v-if="activity.registerCount">
          <text>{{ activity.registerCount }} 人报名</text>
        </view>
      </view>

      <view v-if="hasDetail" id="sec-detail" class="sec sec-detail">
        <text class="sec-h">活动详情</text>
        <rich-text v-if="activity.detailHtml" class="detail-html" :nodes="activity.detailHtml" />
        <view v-if="activity.detailImages && activity.detailImages.length" class="d-imgs">
          <view v-for="(img, i) in activity.detailImages" :key="'d' + i" class="d-img-wrap">
            <CmsImage class="d-img" :src="img" mode="widthFix" :show-placeholder="false" />
          </view>
        </view>
      </view>

      <view v-if="hasNotice" id="sec-notice" class="sec">
        <text class="sec-h">报名须知</text>
        <rich-text :nodes="activity.noticeHtml" />
      </view>

      <view id="sec-rec" class="sec">
        <view class="rec-h"><text class="line" /><text>为你推荐</text><text class="line" /></view>
        <view v-if="!recommend.length" class="muted">暂无推荐</view>
        <view
          v-for="item in recommend"
          :key="item.id"
          class="rec-row"
          @click="goDetail(item.id)"
        >
          <view class="rec-thumb-wrap">
            <CmsImage class="rec-thumb" :src="item.coverUrl" mode="aspectFill" :show-placeholder="true" />
          </view>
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
      <view class="dock-i" @click="goOrganizer">
        <view class="dock-ico-wrap">
          <CmsImage
            v-if="organizerLogo"
            class="dock-org-logo"
            :src="organizerLogo"
            mode="aspectFill"
            :show-placeholder="false"
          />
          <VIcon v-else name="home" :size="40" color="#9AA3B2" />
        </view>
        <text class="dock-lab">主办方</text>
      </view>
      <view class="dock-i" @click="toggleFav">
        <text class="dock-ico" :class="{ on: favorited }">{{ favorited ? '♥' : '♡' }}</text>
        <text class="dock-lab">{{ favorited ? '已收藏' : '收藏' }}</text>
      </view>
      <button class="cta" @click="goRegister">立即报名</button>
    </view>
  </view>
  <view v-else class="tip">{{ err || '加载中…' }}</view>
  <LoginSheet />
</template>

<script setup>
import { computed, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { request } from '../../api/request.js'
import { requireAuth } from '../../utils/loginGate.js'
import { usePageShare, buildInviteQuery } from '../../utils/share.js'
import CmsImage from '../../components/CmsImage.vue'
import VIcon from '../../components/VIcon.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import { entryIdFromQuery } from '../../utils/entryScene.js'

const tab = ref('act')
const scrollId = ref('')
const activity = ref(null)
const recommend = ref([])
const favorited = ref(false)
const favBusy = ref(false)
const err = ref('')
let actId = 0

const hasDetail = computed(() => {
  const a = activity.value
  if (!a) return false
  return !!(String(a.detailHtml || '').trim() || (a.detailImages && a.detailImages.length))
})
const hasNotice = computed(() => !!(activity.value && String(activity.value.noticeHtml || '').trim()))
/** 详情价区：优先运营台自定义展示区间，否则票种单价最低–最高 */
const priceRangeText = computed(() => {
  const a = activity.value
  if (!a) return ''
  return a.priceDisplay || a.priceText || ''
})
const organizerLogo = computed(() => {
  const org = activity.value && activity.value.organizer
  const logo = org && (org.logo || org.logoUrl)
  return logo ? String(logo).trim() : ''
})
const visibleTabs = computed(() => {
  const tabs = [{ key: 'act', label: '活动' }]
  if (hasDetail.value) tabs.push({ key: 'detail', label: '详情' })
  if (hasNotice.value) tabs.push({ key: 'notice', label: '须知' })
  tabs.push({ key: 'rec', label: '推荐' })
  return tabs
})

/** 好友：path 直达详情；朋友圈：当前页 + query 带 id（微信限制不能自定义 path） */
usePageShare(() => {
  const a = activity.value || {}
  const id = actId || a.id || ''
  const title = String(a.title || '').trim() || '活动详情'
  const inviteQ = buildInviteQuery({ channel: 'share_activity', from: 'activity_detail' })
  const cover = String(a.coverUrl || '')
  return {
    channel: 'share_activity',
    title,
    path: id
      ? `/pages/activity/detail?id=${encodeURIComponent(id)}&${inviteQ}`
      : undefined,
    query: id ? `id=${encodeURIComponent(id)}` : '',
    imageUrl: /^https?:\/\//i.test(cover) ? cover : '',
    from: 'activity_detail',
  }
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
    favorited.value = !!(data.activity && data.activity.favorited)
    uni.setNavigationBarTitle({ title: (data.activity && data.activity.title) || '活动详情' })
  } catch (e) {
    const msg = (e && e.message) || '加载失败'
    err.value = /下架|不存在/.test(msg) ? '活动不存在或已下架' : msg
  }
}

function goDetail(id) {
  uni.redirectTo({ url: `/pages/activity/detail?id=${id}` })
}

function goOrganizer() {
  const a = activity.value || {}
  const oid = Number((a.organizer && a.organizer.id) || a.organizationId || 0)
  if (!oid) {
    uni.showToast({ title: '暂无主办方资料', icon: 'none' })
    return
  }
  uni.navigateTo({ url: `/pages/activity/organizer?id=${oid}` })
}

function isTicketOnSale(t) {
  const s = String((t && t.salesEndAt) || '').trim()
  if (!s) return true
  const dl = Date.parse(s)
  return !(Number.isFinite(dl) && Date.now() > dl)
}

function goRegister() {
  if (!requireAuth(`/pages/activity/detail?id=${actId}`, '请先登录后再报名')) return
  const tickets = ((activity.value && activity.value.tickets) || []).filter(isTicketOnSale)
  if (!tickets.length) {
    uni.showToast({ title: '暂无可售票种', icon: 'none' })
    return
  }
  const only = tickets.length === 1 ? tickets[0] : null
  const onlyIsGroup = !!(only && (only.isGroup || only.ticketKind === 'group'))
  // 仅一种普通票：跳过选票页；团购票需选数量，进入选票页
  if (only && only.id && !onlyIsGroup) {
    const q = encodeURIComponent(
      JSON.stringify({
        activityId: actId,
        ticketIds: [only.id],
        qty: 1,
      })
    )
    uni.navigateTo({ url: `/pages/activity/form?payload=${q}` })
    return
  }
  uni.navigateTo({ url: `/pages/activity/tickets?id=${actId}` })
}

async function toggleFav() {
  if (!requireAuth(`/pages/activity/detail?id=${actId}`, '请先登录后再收藏')) return
  if (favBusy.value || !activity.value) return
  favBusy.value = true
  try {
    const data = await request(`/api/traffic/v1/activities/${actId}/favorite`, { method: 'POST' })
    favorited.value = !!(data && data.favorited)
    activity.value.favCount = Number((data && data.favCount) || activity.value.favCount || 0)
    activity.value.favorited = favorited.value
    uni.showToast({ title: favorited.value ? '已收藏' : '已取消收藏', icon: 'none' })
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '操作失败', icon: 'none' })
  } finally {
    favBusy.value = false
  }
}

onLoad((q) => {
  actId = entryIdFromQuery(q, 'a')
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
.cover-wrap { width: 100%; background: #eee; min-height: 280rpx; }
.cover { width: 100%; display: block; }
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
.org-logo-wrap { width: 72rpx; height: 72rpx; border-radius: 12rpx; overflow: hidden; flex-shrink: 0; background: #333; }
.org-logo { width: 72rpx; height: 72rpx; }
.org-m { flex: 1; min-width: 0; }
.org-name-row { display: flex; align-items: center; gap: 8rpx; }
.org-name { font-size: 28rpx; font-weight: 700; }
.org-v { font-size: 18rpx; background: #2f6fe8; padding: 2rpx 8rpx; border-radius: 6rpx; }
.org-s { margin-top: 6rpx; font-size: 22rpx; color: rgba(255,255,255,.65); }
.org-more { font-size: 22rpx; color: rgba(255,255,255,.55); flex-shrink: 0; }
.reg-proof { padding: 8rpx 28rpx 18rpx; font-size: 24rpx; color: #666; background: #fff; }
.sec { margin-top: 16rpx; background: #fff; padding: 24rpx 28rpx; }
.sec-detail { padding-left: 0; padding-right: 0; padding-bottom: 0; }
.sec-detail .sec-h { padding: 0 28rpx; }
.sec-detail .detail-html { display: block; padding: 0 28rpx 16rpx; }
.sec-h { display: block; font-size: 32rpx; font-weight: 750; margin-bottom: 16rpx; }
.d-imgs { width: 100%; font-size: 0; line-height: 0; }
.d-img-wrap { width: 100%; margin: 0; padding: 0; border-radius: 0; overflow: hidden; }
.d-img { width: 100%; height: auto; display: block; vertical-align: top; }
.d-imgs :deep(.cms-img) { width: 100%; height: auto; display: block; vertical-align: top; }
.muted { color: #999; font-size: 26rpx; text-align: center; padding: 24rpx 0; }
.rec-h { display: flex; align-items: center; gap: 16rpx; justify-content: center; color: #999; font-size: 24rpx; margin-bottom: 16rpx; }
.rec-h .line { flex: 1; height: 1px; background: #eee; }
.rec-row { display: flex; gap: 16rpx; padding: 16rpx 0; border-bottom: 1px solid #f2f2f2; }
.rec-thumb-wrap { width: 180rpx; height: 120rpx; border-radius: 10rpx; overflow: hidden; background: #eee; flex-shrink: 0; }
.rec-thumb { width: 180rpx; height: 120rpx; }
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
.dock-ico-wrap {
  width: 48rpx;
  height: 48rpx;
  margin: 0 auto 2rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}
.dock-org-logo {
  width: 44rpx;
  height: 44rpx;
  border-radius: 50%;
  background: #f0f2f5;
}
.dock-ico { display: block; font-size: 28rpx; color: #333; line-height: 48rpx; }
.dock-ico.on { color: #e5484d; }
.dock-lab { font-size: 20rpx; color: #666; }
.cta {
  flex: 1; height: 84rpx; line-height: 84rpx; border-radius: 999rpx;
  background: #00b37a; color: #fff; font-size: 30rpx; font-weight: 700; border: none;
}
.tip { padding: 80rpx; text-align: center; color: #999; }
</style>
