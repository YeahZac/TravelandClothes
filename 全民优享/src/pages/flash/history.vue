<template>
  <view class="yx-page gift-list yx-safe-bottom">
    <view class="intro">
      <text class="title">准点兑换礼品</text>
      <text class="lead">按整点开兑 · 每个时间点限时 5 分钟 · 能量值不够可「能量值+现金」组合兑</text>
    </view>

    <view
      v-for="g in list"
      :key="g.slotId || g.id"
      class="gift"
      @click="goDetail(g)"
    >
      <view class="cover">
        <CmsImage
          v-if="g.imageUrl"
          :src="g.imageUrl"
          mode="aspectFill"
          placeholder="/static/ui/ico-gift.jpg"
          :show-placeholder="true"
        />
        <view v-else class="cover-fallback tone-mint">
          <text class="cover-letter">{{ (g.name || '?').slice(0, 1) }}</text>
        </view>
        <text class="wave">{{ g.tag || hourLabel(g.hour) }}</text>
        <text v-if="mixOf(g).payMode === 'mix'" class="mix-flag">组合兑</text>
      </view>
      <view class="body">
        <view class="top">
          <text class="name">{{ g.name }}</text>
          <text class="tag">{{ g.openHm || hourLabel(g.hour) }}</text>
        </view>
        <text class="desc">{{ g.desc || slotDesc(g) }}</text>
        <view class="foot">
          <PriceMix :item="priceItem(g)" size="md" />
          <button class="cta" @click.stop="onCta(g)">去兑换</button>
        </view>
      </view>
    </view>

    <view v-if="!loading && !list.length" class="empty">暂无启用的整点礼品，请先在后台配置</view>
    <view v-if="loading" class="empty">加载中…</view>
  </view>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { request, USE_REMOTE } from '../../api/request.js'
import { resolvePayMix } from '../../utils/payMix.js'
import CmsImage from '../../components/CmsImage.vue'
import PriceMix from '../../components/PriceMix.vue'
import { bindPullRefresh } from '../../utils/pullRefresh.js'
import { usePageShare } from '../../utils/share.js'
import { safeShowToast } from '../../utils/safeUi.js'

usePageShare({ channel: 'share_gift' })

const list = ref([])
const loading = ref(true)

function hourLabel(h) {
  const n = Number(h)
  if (!Number.isFinite(n)) return '整点'
  return `${n}点`
}

function slotDesc(g) {
  const hm = g.openHm || `${String(g.hour || 0).padStart(2, '0')}:00`
  const min = Math.max(1, Math.round(Number(g.windowSec || 300) / 60))
  return `每天 ${hm} 开兑 · 限时${min}分钟`
}

function mixOf(g) {
  return resolvePayMix(priceItem(g))
}

function priceItem(g) {
  return {
    payPoints: Number(g.payPoints) || 0,
    payCashCent: Number(g.payCashCent) || 0,
    payMode: g.payMode,
  }
}

function goDetail(g) {
  if (!g || !g.id) return
  uni.navigateTo({ url: `/pages/gift/detail?id=${encodeURIComponent(g.id)}&from=flash` })
}

function onCta(g) {
  const hm = (g && g.openHm) || hourLabel(g && g.hour)
  safeShowToast({ title: `${hm} 开兑 · 请到首页准点模块兑换`, icon: 'none' })
}

async function reload() {
  loading.value = true
  try {
    if (!USE_REMOTE) {
      list.value = []
      return
    }
    const data = await request('/api/traffic/v1/flash/slots')
    const raw = (data && data.list) || []
    // 兜底：同小时去重 + 自当前最近整点起环形排序（后端也会排）
    const byHour = new Map()
    for (const g of raw) {
      const h = ((Number(g.hour) % 24) + 24) % 24
      const prev = byHour.get(h)
      const prefer =
        !prev ||
        (String(g.slotId || '').startsWith('fs_h') && !String(prev.slotId || '').startsWith('fs_h'))
      if (prefer) byHour.set(h, { ...g, hour: h })
    }
    const uniq = [...byHour.values()]
    const now = new Date()
    // 东八区小时
    let pivot = Number(
      new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', hour12: false }).format(now)
    )
    if (pivot === 24) pivot = 0
    const at = uniq.find((g) => Number(g.hour) === pivot)
    if (at) {
      const win = Math.max(1, Number(at.windowSec) || 300)
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Shanghai',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).formatToParts(now)
      const minute = Number((parts.find((p) => p.type === 'minute') || {}).value || 0)
      const second = Number((parts.find((p) => p.type === 'second') || {}).value || 0)
      if (minute * 60 + second >= win) pivot = (pivot + 1) % 24
    } else {
      for (let i = 0; i < 24; i++) {
        const h = (pivot + i) % 24
        if (byHour.has(h)) {
          pivot = h
          break
        }
      }
    }
    uniq.sort((a, b) => ((Number(a.hour) - pivot + 24) % 24) - ((Number(b.hour) - pivot + 24) % 24))
    list.value = uniq
  } catch (e) {
    list.value = []
  } finally {
    loading.value = false
  }
}

onMounted(reload)
onShow(() => {
  uni.setNavigationBarTitle({ title: '准点兑换礼品' })
})
bindPullRefresh(reload)
</script>

<style scoped lang="scss">
.gift-list {
  padding: 24rpx 28rpx 48rpx;
  background: #f6f7fb;
  min-height: 100vh;
}

.intro {
  margin-bottom: 20rpx;
  padding: 28rpx;
  border-radius: 24rpx;
  background: linear-gradient(135deg, #fff1f2 0%, #fff7ed 100%);
}

.title {
  display: block;
  font-size: 40rpx;
  font-weight: 800;
  color: #111827;
}

.lead {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #9f1239;
  line-height: 1.45;
}

.gift {
  position: relative;
  display: flex;
  gap: 20rpx;
  margin-bottom: 16rpx;
  padding: 18rpx;
  background: #fff;
  border-radius: 20rpx;
  box-shadow: 0 8rpx 24rpx rgba(17, 24, 39, 0.05);
}

.wave,
.mix-flag {
  position: absolute;
  font-size: 18rpx;
  font-weight: 700;
  padding: 4rpx 10rpx;
  border-radius: 8rpx;
  color: #fff;
}
.wave {
  left: 8rpx;
  top: 8rpx;
  background: #f97316;
}
.mix-flag {
  right: 8rpx;
  bottom: 8rpx;
  background: #e11d48;
}

.cover {
  width: 180rpx;
  height: 180rpx;
  border-radius: 16rpx;
  overflow: hidden;
  flex-shrink: 0;
  position: relative;
  background: #f3f4f6;
}
.cover :deep(.cms-img),
.cover :deep(.cms-ph) {
  width: 100%;
  height: 100%;
}

.cover-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.tone-mint {
  background: #d8f6f2;
}

.cover-letter {
  font-size: 64rpx;
  font-weight: 800;
  color: rgba(43, 37, 32, 0.25);
}

.body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.top {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.name {
  font-size: 30rpx;
  font-weight: 700;
  color: #111827;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tag {
  flex-shrink: 0;
  font-size: 18rpx;
  color: #e11d48;
  background: #fff1f2;
  padding: 2rpx 10rpx;
  border-radius: 6rpx;
  font-weight: 700;
}

.desc {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #6b7280;
  line-height: 1.4;
  height: 60rpx;
  overflow: hidden;
}

.foot {
  margin-top: auto;
  padding-top: 12rpx;
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 12rpx;
}

.cta {
  flex-shrink: 0;
  margin: 0;
  padding: 0 22rpx;
  height: 56rpx;
  line-height: 56rpx;
  border-radius: 999rpx;
  background: #111827;
  color: #fff;
  font-size: 22rpx;
  font-weight: 700;
  border: none;
  max-width: 240rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cta::after {
  border: none;
}

.empty {
  padding: 80rpx 40rpx;
  text-align: center;
  color: #9ca3af;
  font-size: 26rpx;
}
</style>
