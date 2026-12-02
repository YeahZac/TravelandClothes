<template>
  <view class="page" :style="{ '--theme': theme }">
    <view v-if="loading" class="tip">加载中…</view>
    <block v-else-if="campaign">
      <view class="org" v-if="campaign.title">
        <text class="org-t">{{ campaign.title }}</text>
      </view>
      <CmsImage v-if="campaign.coverUrl" class="hero" :src="campaign.coverUrl" mode="aspectFill" />
      <view class="stats">
        <view class="st"><text class="n">{{ campaign.entryCount || 0 }}</text><text class="l">报名人数</text></view>
        <view class="st"><text class="n">{{ campaign.hideVotes ? '—' : (campaign.voteCount || 0) }}</text><text class="l">总票数</text></view>
        <view class="st"><text class="n">{{ campaign.viewCount || 0 }}</text><text class="l">浏览次数</text></view>
      </view>
      <text class="phase">{{ campaign.phaseText }}</text>
      <text v-if="campaign.announcement" class="ann">{{ campaign.announcement }}</text>

      <scroll-view v-if="groups.length" scroll-x class="groups">
        <text class="g" :class="{ on: !groupId }" @click="groupId = 0">全部</text>
        <text v-for="g in groups" :key="g.id" class="g" :class="{ on: groupId === g.id }" @click="groupId = g.id">{{ g.name }}</text>
      </scroll-view>

      <view class="search">
        <input v-model="q" placeholder="搜索编号或名字" confirm-type="search" @confirm="reloadEntries" />
        <button size="mini" class="sbtn" @click="reloadEntries">搜索</button>
      </view>

      <view class="grid">
        <view v-for="e in entries" :key="e.id" class="card">
          <view class="pic-wrap">
            <CmsImage class="pic" :src="e.coverUrl" mode="aspectFill" :show-placeholder="true" />
            <text class="no">{{ e.entryNo }}号</text>
          </view>
          <text class="name">{{ e.name }}</text>
          <text v-if="e.intro" class="intro">{{ e.intro }}</text>
          <text v-if="!campaign.hideVotes" class="votes">{{ e.voteCount || 0 }}{{ campaign.voteUnit || '票' }}</text>
          <button class="vbtn" size="mini" @click="onVote(e)">{{ campaign.voteBtnText || '投票' }}</button>
        </view>
      </view>
      <view v-if="!entries.length" class="empty">暂无选手</view>
      <view class="pad" />
    </block>

    <VoteTabBar
      v-if="campaign"
      :campaign-id="id"
      active="home"
      :show-plus="!!campaign.regEnabled"
      :theme-color="theme"
      @plus="goEntry"
    />
    <LoginSheet />
  </view>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app'
import CmsImage from '../../components/CmsImage.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import VoteTabBar from '../../components/VoteTabBar.vue'
import { castVote, getVote, listVoteEntries } from '../../api/vote.js'
import { requireAuth } from '../../utils/loginGate.js'
import { usePageShare } from '../../utils/share.js'

const id = ref(0)
const loading = ref(true)
const campaign = ref(null)
const groups = ref([])
const entries = ref([])
const groupId = ref(0)
const q = ref('')
const THEME = '#D83068'
const theme = computed(() => THEME)

usePageShare({
  title: () => (campaign.value ? `帮我投一票｜${campaign.value.title}` : '投票'),
  path: () => `/pages/vote/home?id=${id.value}`,
})

async function loadCampaign() {
  loading.value = true
  try {
    const data = await getVote(id.value)
    campaign.value = data.campaign
    groups.value = data.groups || []
    await reloadEntries()
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

async function reloadEntries() {
  try {
    const data = await listVoteEntries(id.value, {
      q: q.value,
      groupId: groupId.value,
      page: 1,
      pageSize: 40,
      noCache: true,
    })
    entries.value = (data && data.list) || []
    if (data && data.campaign) campaign.value = { ...campaign.value, ...data.campaign }
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  }
}

function assertVoteWindow() {
  const c = campaign.value
  if (!c) return false
  if (c.phase === 'ended') {
    uni.showToast({ title: '投票时间已经结束', icon: 'none' })
    return false
  }
  if (c.phase === 'upcoming') {
    uni.showToast({ title: '投票尚未开始', icon: 'none' })
    return false
  }
  const end = Date.parse(String(c.voteEndAt || '').replace(/-/g, '/'))
  if (Number.isFinite(end) && Date.now() > end) {
    uni.showToast({ title: '投票时间已经结束', icon: 'none' })
    return false
  }
  return true
}

async function onVote(e) {
  if (!requireAuth(`/pages/vote/home?id=${id.value}`, '请先登录再投票')) return
  if (!assertVoteWindow()) return
  try {
    const out = await castVote(id.value, e.id)
    uni.showToast({ title: '投票成功', icon: 'success' })
    if (out && out.entry) {
      const i = entries.value.findIndex((x) => x.id === e.id)
      if (i >= 0) entries.value[i] = { ...entries.value[i], ...out.entry }
    }
    if (campaign.value && !campaign.value.hideVotes) {
      campaign.value.voteCount = (Number(campaign.value.voteCount) || 0) + 1
    }
  } catch (err) {
    const msg = (err && err.message) || '投票失败'
    uni.showToast({
      title: /结束/.test(msg) ? '投票时间已经结束' : msg,
      icon: 'none',
    })
  }
}

function goEntry() {
  if (!requireAuth(`/pages/vote/entry-form?id=${id.value}`, '请先登录再报名')) return
  uni.navigateTo({ url: `/pages/vote/entry-form?id=${id.value}` })
}

watch(groupId, () => reloadEntries())

onLoad((query) => {
  id.value = Number((query && query.id) || 0)
  if (!id.value) {
    uni.showToast({ title: '缺少活动', icon: 'none' })
    return
  }
  loadCampaign()
})

onShareAppMessage(() => ({
  title: campaign.value ? `帮我投一票｜${campaign.value.title}` : '投票',
  path: `/pages/vote/home?id=${id.value}`,
}))
</script>

<style scoped>
.page { min-height: 100vh; background: var(--paper, #fbf8f4); padding-bottom: 160rpx; }
.tip, .empty { padding: 80rpx; text-align: center; color: var(--ink-3, #a89b91); }
.org { padding: 20rpx 32rpx; background: #fff; }
.org-t { font-size: 28rpx; color: var(--ink-2, #6e6258); font-weight: 600; }
.hero { width: 100%; height: 360rpx; display: block; background: #ddd; }
.stats {
  margin: -40rpx 32rpx 0; background: #fff; border-radius: var(--radius-card, 28rpx);
  display: flex; padding: 28rpx 12rpx; box-shadow: var(--shadow-soft, 0 8rpx 24rpx rgba(0,0,0,.06)); position: relative; z-index: 1;
}
.st { flex: 1; text-align: center; }
.n { display: block; font-size: 40rpx; font-weight: 700; color: var(--accent, #d83068); }
.l { font-size: 22rpx; color: var(--ink-3, #a89b91); }
.phase { display: block; text-align: center; color: var(--ink-3, #a89b91); font-size: 24rpx; margin: 16rpx 0; }
.ann {
  display: block; margin: 0 32rpx 12rpx; padding: 16rpx 20rpx;
  background: var(--accent-soft, #fce8f0); color: var(--accent-text, #c0285a);
  font-size: 24rpx; border-radius: var(--radius-input, 16rpx);
}
.groups { white-space: nowrap; padding: 8rpx 32rpx; }
.g {
  display: inline-block; margin-right: 12rpx; padding: 0 24rpx; height: 56rpx; line-height: 56rpx;
  border-radius: 999rpx; background: #fff; font-size: 24rpx; color: var(--ink-2, #6e6258);
}
.g.on { background: var(--accent, #d83068); color: #fff; }
.search {
  display: flex; gap: 12rpx; align-items: center; margin: 12rpx 32rpx; padding: 8rpx 8rpx 8rpx 24rpx;
  background: #fff; border-radius: 999rpx; min-height: 72rpx;
}
.search input { flex: 1; font-size: 28rpx; height: 56rpx; }
.sbtn { background: var(--accent, #d83068); color: #fff; border: none; border-radius: 999rpx; }
.grid { display: flex; flex-wrap: wrap; gap: 20rpx; padding: 12rpx 32rpx; }
.card {
  width: calc(50% - 10rpx); background: #fff; border-radius: var(--radius-card, 28rpx); overflow: hidden;
  padding-bottom: 20rpx; box-sizing: border-box;
}
.pic-wrap { position: relative; height: 280rpx; }
.pic { width: 100%; height: 100%; }
.no {
  position: absolute; right: 10rpx; bottom: 10rpx; background: var(--accent, #d83068); color: #fff;
  font-size: 20rpx; padding: 6rpx 14rpx; border-radius: 999rpx;
}
.name {
  display: block; padding: 14rpx 16rpx 4rpx; font-size: 28rpx; color: var(--ink, #2b2520); font-weight: 600;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.intro {
  display: block; padding: 0 16rpx 4rpx; font-size: 22rpx; color: var(--ink-2, #6e6258);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.votes { display: block; padding: 0 16rpx; font-size: 24rpx; color: var(--accent, #d83068); font-weight: 600; }
.vbtn {
  margin: 14rpx 16rpx 0; background: var(--accent, #d83068); color: #fff; border: none;
  width: calc(100% - 32rpx); height: 64rpx; line-height: 64rpx; border-radius: var(--radius-input, 16rpx);
}
.vbtn::after { border: none; }
.pad { height: 20rpx; }
</style>
