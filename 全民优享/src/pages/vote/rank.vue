<template>
  <view class="page">
    <view v-if="loading" class="tip">加载中…</view>
    <view v-else-if="hidden" class="empty">排行榜已隐藏</view>
    <block v-else>
      <scroll-view v-if="groups.length" scroll-x class="groups" :show-scrollbar="false">
        <text class="g" :class="{ on: !groupId }" @click="pickGroup(0)">全部</text>
        <text v-for="g in groups" :key="g.id" class="g" :class="{ on: groupId === g.id }" @click="pickGroup(g.id)">{{ g.name }}</text>
      </scroll-view>

      <view class="podium" v-if="top3.length">
        <view class="p p2" v-if="top3[1]" @click="goDetail(top3[1])">
          <view class="av-wrap">
            <CmsImage class="av" :src="top3[1].coverUrl" mode="aspectFill" :show-placeholder="true" />
          </view>
          <text class="rk">第2名</text>
          <text class="no">{{ top3[1].entryNo }}号</text>
          <text class="nm">{{ top3[1].name }}</text>
          <text v-if="top3[1].intro" class="intro">{{ top3[1].intro }}</text>
          <text v-if="!hideVotes" class="vt">{{ top3[1].voteCount }}{{ unit }}</text>
        </view>
        <view class="p p1" v-if="top3[0]" @click="goDetail(top3[0])">
          <view class="av-wrap big">
            <CmsImage class="av big" :src="top3[0].coverUrl" mode="aspectFill" :show-placeholder="true" />
          </view>
          <text class="rk">第1名</text>
          <text class="no">{{ top3[0].entryNo }}号</text>
          <text class="nm">{{ top3[0].name }}</text>
          <text v-if="top3[0].intro" class="intro">{{ top3[0].intro }}</text>
          <text v-if="!hideVotes" class="vt">{{ top3[0].voteCount }}{{ unit }}</text>
        </view>
        <view class="p p3" v-if="top3[2]" @click="goDetail(top3[2])">
          <view class="av-wrap">
            <CmsImage class="av" :src="top3[2].coverUrl" mode="aspectFill" :show-placeholder="true" />
          </view>
          <text class="rk">第3名</text>
          <text class="no">{{ top3[2].entryNo }}号</text>
          <text class="nm">{{ top3[2].name }}</text>
          <text v-if="top3[2].intro" class="intro">{{ top3[2].intro }}</text>
          <text v-if="!hideVotes" class="vt">{{ top3[2].voteCount }}{{ unit }}</text>
        </view>
      </view>

      <view class="list">
        <view v-for="e in rest" :key="e.id" class="row" @click="goDetail(e)">
          <text class="r">{{ e.rank }}</text>
          <CmsImage class="thumb" :src="e.coverUrl" mode="aspectFill" :show-placeholder="true" />
          <view class="meta">
            <text class="no-line">{{ e.entryNo }}号</text>
            <text class="t">{{ e.name }}</text>
            <text v-if="e.intro" class="intro-line">{{ e.intro }}</text>
          </view>
          <text v-if="!hideVotes" class="c">{{ e.voteCount }}{{ unit }}</text>
        </view>
        <view v-if="!list.length" class="empty-inline">暂无排名</view>
      </view>
    </block>
    <VoteTabBar v-if="id" :campaign-id="id" active="rank" :show-plus="regEnabled" :theme-color="THEME" @plus="goEntry" />
    <LoginSheet />
  </view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app'
import CmsImage from '../../components/CmsImage.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import VoteTabBar from '../../components/VoteTabBar.vue'
import { getVote, rankVote } from '../../api/vote.js'
import { requireAuth } from '../../utils/loginGate.js'
import { usePageShare } from '../../utils/share.js'

const THEME = '#D83068'

const id = ref(0)
const loading = ref(true)
const list = ref([])
const top3 = ref([])
const groups = ref([])
const groupId = ref(0)
const hidden = ref(false)
const hideVotes = ref(false)
const regEnabled = ref(false)
const unit = ref('票')
const title = ref('投票')

const rest = computed(() => list.value.filter((x) => Number(x.rank) > 3))

usePageShare({
  title: () => `帮我投一票｜${title.value}`,
  path: () => `/pages/vote/home?id=${id.value}`,
})

async function load() {
  loading.value = true
  try {
    const data = await rankVote(id.value, { groupId: groupId.value || undefined })
    hidden.value = !!data.hidden
    list.value = data.list || []
    top3.value = data.top3 || []
    const c = data.campaign || {}
    hideVotes.value = !!c.hideVotes
    regEnabled.value = !!c.regEnabled
    unit.value = c.voteUnit || '票'
    title.value = c.title || '投票'
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

function pickGroup(gid) {
  groupId.value = Number(gid) || 0
  load()
}

function goDetail(e) {
  if (!e || !e.id) return
  uni.navigateTo({ url: `/pages/vote/home?id=${id.value}` })
}

function goEntry() {
  if (!requireAuth(`/pages/vote/entry-form?id=${id.value}`)) return
  uni.navigateTo({ url: `/pages/vote/entry-form?id=${id.value}` })
}

onLoad(async (q) => {
  id.value = Number((q && q.id) || 0)
  if (!id.value) return
  try {
    const data = await getVote(id.value, { bumpView: false })
    groups.value = data.groups || []
  } catch (_) {}
  load()
})

onShareAppMessage(() => ({
  title: `帮我投一票｜${title.value}`,
  path: `/pages/vote/home?id=${id.value}`,
}))
</script>

<style scoped>
.page { min-height: 100vh; background: var(--paper, #fbf8f4); padding-bottom: 160rpx; }
.tip, .empty { padding: 100rpx; text-align: center; color: var(--ink-3, #a89b91); }
.groups {
  white-space: nowrap; padding: 20rpx 32rpx 8rpx; background: #fff;
}
.g {
  display: inline-block; margin-right: 16rpx; padding: 0 28rpx; height: 56rpx; line-height: 56rpx;
  border-radius: 999rpx; background: var(--paper-soft, #f7f1ea); font-size: 26rpx; color: var(--ink-2, #6e6258);
}
.g.on { background: var(--accent, #d83068); color: #fff; font-weight: 600; }
.podium {
  display: flex; align-items: flex-end; justify-content: center; gap: 12rpx;
  padding: 36rpx 24rpx 28rpx; background: #fff;
}
.p { flex: 1; text-align: center; max-width: 230rpx; min-width: 0; }
.av-wrap {
  width: 120rpx; height: 120rpx; margin: 0 auto; border-radius: 50%;
  border: 4rpx solid var(--accent-soft, #fce8f0); overflow: hidden; background: #eee;
}
.av-wrap.big { width: 160rpx; height: 160rpx; border-width: 6rpx; border-color: var(--accent, #d83068); }
.av { width: 100%; height: 100%; display: block; border-radius: 50%; }
.rk { display: block; margin-top: 12rpx; font-size: 24rpx; font-weight: 700; color: var(--accent, #d83068); }
.no { display: block; margin-top: 4rpx; font-size: 22rpx; color: var(--ink-3, #a89b91); }
.nm {
  display: block; font-size: 26rpx; color: var(--ink, #2b2520); margin-top: 4rpx; font-weight: 600;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 0 8rpx;
}
.intro {
  display: block; font-size: 20rpx; color: var(--ink-3, #a89b91); margin-top: 4rpx;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 0 8rpx;
}
.vt { display: block; font-size: 26rpx; color: var(--accent, #d83068); font-weight: 700; margin-top: 6rpx; }
.list {
  background: #fff; margin: 16rpx 24rpx 0; border-radius: var(--radius-card, 28rpx); padding: 8rpx 0;
}
.row {
  display: flex; align-items: center; gap: 20rpx; padding: 24rpx 28rpx;
  border-bottom: 1px solid var(--line-soft, #f0e8dd); min-height: 112rpx; box-sizing: border-box;
}
.row:last-child { border-bottom: none; }
.r { width: 48rpx; text-align: center; color: var(--ink-3, #a89b91); font-weight: 700; font-size: 28rpx; }
.thumb { width: 80rpx; height: 80rpx; border-radius: 50%; background: #eee; flex-shrink: 0; }
.meta { flex: 1; min-width: 0; }
.no-line { display: block; font-size: 22rpx; color: var(--ink-3, #a89b91); }
.t {
  display: block; font-size: 28rpx; color: var(--ink, #2b2520); font-weight: 600;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.intro-line {
  display: block; font-size: 22rpx; color: var(--ink-2, #6e6258); margin-top: 4rpx;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.c { color: var(--accent, #d83068); font-weight: 700; font-size: 28rpx; flex-shrink: 0; }
.empty-inline { padding: 48rpx; text-align: center; color: var(--ink-3, #a89b91); font-size: 26rpx; }
</style>
