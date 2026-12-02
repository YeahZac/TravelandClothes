<template>
  <view class="page" :style="{ '--theme': theme }">
    <view v-if="loading" class="tip">加载中…</view>
    <view v-else-if="campaign" class="card">
      <view class="sec">
        <text class="h">【活动时间】</text>
        <text class="p">投票时间：{{ campaign.voteStartAt }} ~ {{ campaign.voteEndAt }}</text>
      </view>
      <view class="sec">
        <text class="h">【投票规则】</text>
        <text class="p">每人{{ periodText }}投票{{ campaign.voteLimit }}次｜{{ campaign.multiSelect ? '可多选' : '每次不限选项' }}</text>
        <text class="p">面向地区：{{ campaign.regionLimit || '全国' }}</text>
      </view>
      <view class="sec">
        <text class="h">【活动介绍】</text>
        <rich-text v-if="campaign.introHtml" :nodes="campaign.introHtml" />
        <text v-else class="muted">暂无介绍</text>
      </view>
    </view>
    <VoteTabBar
      v-if="campaign"
      :campaign-id="id"
      active="detail"
      :show-plus="!!campaign.regEnabled"
      :theme-color="theme"
      @plus="goEntry"
    />
    <LoginSheet />
  </view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app'
import LoginSheet from '../../components/LoginSheet.vue'
import VoteTabBar from '../../components/VoteTabBar.vue'
import { getVote } from '../../api/vote.js'
import { requireAuth } from '../../utils/loginGate.js'
import { usePageShare } from '../../utils/share.js'

const id = ref(0)
const loading = ref(true)
const campaign = ref(null)
const THEME = '#D83068'
const theme = computed(() => THEME)
const periodText = computed(() =>
  campaign.value && campaign.value.votePeriod === 'total' ? '全程' : '每天'
)

usePageShare({
  title: () => (campaign.value ? `帮我投一票｜${campaign.value.title}` : '投票'),
  path: () => `/pages/vote/home?id=${id.value}`,
})

onLoad(async (q) => {
  id.value = Number((q && q.id) || 0)
  try {
    const data = await getVote(id.value, { bumpView: false })
    campaign.value = data.campaign
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
})

function goEntry() {
  if (!requireAuth(`/pages/vote/entry-form?id=${id.value}`)) return
  uni.navigateTo({ url: `/pages/vote/entry-form?id=${id.value}` })
}

onShareAppMessage(() => ({
  title: campaign.value ? `帮我投一票｜${campaign.value.title}` : '投票',
  path: `/pages/vote/home?id=${id.value}`,
}))
</script>

<style scoped>
.page { min-height: 100vh; background: var(--paper, #fbf8f4); padding: 24rpx 32rpx 160rpx; }
.tip { padding: 80rpx; text-align: center; color: var(--ink-3, #a89b91); }
.card { background: #fff; border-radius: var(--radius-card, 28rpx); padding: 32rpx; }
.sec { margin-bottom: 32rpx; }
.h { display: block; font-weight: 700; font-size: 30rpx; margin-bottom: 12rpx; color: var(--accent, #d83068); }
.p { display: block; font-size: 28rpx; color: var(--ink-2, #6e6258); line-height: 1.6; margin-bottom: 6rpx; }
.muted { color: var(--ink-3, #a89b91); font-size: 28rpx; }
</style>
