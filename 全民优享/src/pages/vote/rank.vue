<template>
  <view class="page" :style="{ '--theme': theme }">
    <view v-if="loading" class="tip">加载中…</view>
    <view v-else-if="hidden" class="empty">排行榜已隐藏</view>
    <block v-else>
      <view class="podium" v-if="top3.length">
        <view class="p p2" v-if="top3[1]">
          <CmsImage class="av" :src="top3[1].coverUrl" mode="aspectFill" />
          <text class="rk">2</text>
          <text class="nm">{{ top3[1].entryNo }}号 {{ top3[1].name }}</text>
          <text v-if="!hideVotes" class="vt">{{ top3[1].voteCount }}{{ unit }}</text>
        </view>
        <view class="p p1" v-if="top3[0]">
          <CmsImage class="av big" :src="top3[0].coverUrl" mode="aspectFill" />
          <text class="rk">1</text>
          <text class="nm">{{ top3[0].entryNo }}号 {{ top3[0].name }}</text>
          <text v-if="!hideVotes" class="vt">{{ top3[0].voteCount }}{{ unit }}</text>
        </view>
        <view class="p p3" v-if="top3[2]">
          <CmsImage class="av" :src="top3[2].coverUrl" mode="aspectFill" />
          <text class="rk">3</text>
          <text class="nm">{{ top3[2].entryNo }}号 {{ top3[2].name }}</text>
          <text v-if="!hideVotes" class="vt">{{ top3[2].voteCount }}{{ unit }}</text>
        </view>
      </view>
      <view class="list">
        <view v-for="e in rest" :key="e.id" class="row">
          <text class="r">{{ e.rank }}</text>
          <CmsImage class="thumb" :src="e.coverUrl" mode="aspectFill" />
          <view class="meta">
            <text class="t">{{ e.entryNo }}号 {{ e.name }}</text>
          </view>
          <text v-if="!hideVotes" class="c">{{ e.voteCount }}{{ unit }}</text>
        </view>
      </view>
    </block>
    <VoteTabBar v-if="id" :campaign-id="id" active="rank" :show-plus="regEnabled" :theme-color="theme" @plus="goEntry" />
    <LoginSheet />
  </view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app'
import CmsImage from '../../components/CmsImage.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import VoteTabBar from '../../components/VoteTabBar.vue'
import { rankVote } from '../../api/vote.js'
import { requireAuth } from '../../utils/loginGate.js'
import { usePageShare } from '../../utils/share.js'

const id = ref(0)
const loading = ref(true)
const list = ref([])
const top3 = ref([])
const hidden = ref(false)
const hideVotes = ref(false)
const regEnabled = ref(false)
const theme = ref('#3B82F6')
const unit = ref('票')
const title = ref('网络投票')

const rest = computed(() => list.value.filter((x) => x.rank > 3))

usePageShare({
  title: () => `帮我投一票｜${title.value}`,
  path: () => `/pages/vote/home?id=${id.value}`,
})

async function load() {
  loading.value = true
  try {
    const data = await rankVote(id.value)
    hidden.value = !!data.hidden
    list.value = data.list || []
    top3.value = data.top3 || []
    const c = data.campaign || {}
    hideVotes.value = !!c.hideVotes
    regEnabled.value = !!c.regEnabled
    theme.value = c.themeColor || '#3B82F6'
    unit.value = c.voteUnit || '票'
    title.value = c.title || '网络投票'
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

function goEntry() {
  if (!requireAuth(`/pages/vote/entry-form?id=${id.value}`)) return
  uni.navigateTo({ url: `/pages/vote/entry-form?id=${id.value}` })
}

onLoad((q) => {
  id.value = Number((q && q.id) || 0)
  if (id.value) load()
})

onShareAppMessage(() => ({
  title: `帮我投一票｜${title.value}`,
  path: `/pages/vote/home?id=${id.value}`,
}))
</script>

<style scoped>
.page { min-height: 100vh; background: #f7f7fb; padding-bottom: 140rpx; }
.tip, .empty { padding: 100rpx; text-align: center; color: #999; }
.podium {
  display: flex; align-items: flex-end; justify-content: center; gap: 16rpx;
  padding: 40rpx 24rpx 24rpx; background: linear-gradient(180deg, #fff, #f7f7fb);
}
.p { flex: 1; text-align: center; max-width: 220rpx; }
.av { width: 120rpx; height: 120rpx; border-radius: 50%; margin: 0 auto; background: #ddd; display: block; }
.av.big { width: 160rpx; height: 160rpx; }
.rk { display: block; margin-top: 8rpx; font-weight: 700; color: var(--theme); }
.nm { display: block; font-size: 22rpx; color: #333; margin-top: 4rpx; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vt { display: block; font-size: 22rpx; color: var(--theme); font-weight: 600; }
.list { background: #fff; margin: 0 24rpx; border-radius: 16rpx; padding: 8rpx 0; }
.row { display: flex; align-items: center; gap: 16rpx; padding: 18rpx 20rpx; border-bottom: 1px solid #f3f3f3; }
.r { width: 40rpx; text-align: center; color: #999; font-weight: 600; }
.thumb { width: 72rpx; height: 72rpx; border-radius: 50%; background: #eee; }
.meta { flex: 1; min-width: 0; }
.t { font-size: 26rpx; color: #222; }
.c { color: var(--theme); font-weight: 600; font-size: 26rpx; }
</style>
