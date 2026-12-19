<template>
  <view class="yx-page gift-list yx-safe-bottom">
    <view class="intro">
      <text class="title">换步数</text>
      <text class="lead">今日 {{ steps }} 步（已授权会自动同步；未授权请回首页点「步数同步」）。走满对应步数即可领取。</text>
      <view class="modes">
        <text class="mode" @click="goHistory">达标记录</text>
      </view>
    </view>

    <view v-if="!cards.length" class="empty">后台还没有配置步数档位</view>

    <view v-for="t in cards" :key="t.id" class="gift" @click="onTier(t)">
      <view class="cover" :class="t.photo ? 'cover-photo' : 'cover-plain'">
        <CmsImage
          v-if="t.photo"
          :src="t.photo"
          mode="aspectFill"
          placeholder="/static/ui/ico-gift.jpg"
          :show-placeholder="true"
        />
        <view v-else class="cover-fallback">
          <image class="cover-ico" :src="t.iconUrl" mode="aspectFit" />
          <text class="cover-cap">{{ t.coverLabel }}</text>
        </view>
        <text class="wave">第{{ t.index }}档</text>
      </view>
      <view class="body">
        <view class="top">
          <text class="name">{{ t.name }}</text>
          <text class="tag">{{ t.tag }}</text>
        </view>
        <text class="desc">{{ t.desc }}</text>
        <view class="foot">
          <text class="price">{{ t.rewardText }}</text>
          <text class="cta-hint" :class="{ done: t.claimed, ready: t.unlocked && !t.claimed }">{{ t.cta }}</text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import CmsImage from '../../components/CmsImage.vue'
import { appConfig } from '../../store/appConfig.js'
import { session } from '../../store/session.js'
import { USE_REMOTE, getToken } from '../../api/request.js'
import { isLoggedIn } from '../../api/auth.js'
import { fetchStepsStatus, apiStepsClaim } from '../../api/growth.js'
import { maybeAutoSyncSteps } from '../../utils/stepsAutoSync.js'
import { goLogin } from '../../utils/loginGate.js'
import { applyWalletEnergy, flashEnergyDelta } from '../../utils/energyFx.js'
import { bindPullRefresh } from '../../utils/pullRefresh.js'
import { resolveLinkEntryTitle, LINK_TITLE_FALLBACK } from '../../utils/entrySlots.js'
import { usePageShare } from '../../utils/share.js'
import { isStepsWerunEnabled } from '../../config/featureFlags.js'

usePageShare({ channel: 'share_steps' })

const coinUrl = computed(() => {
  const icons = (appConfig.catalog && appConfig.catalog.icons) || {}
  const assets = appConfig.assets || {}
  return icons.coin || icons.walletCoin || assets.coin || '/static/ui/ico-coin.jpg'
})
const giftIcon = computed(() => {
  const icons = (appConfig.catalog && appConfig.catalog.icons) || {}
  const assets = appConfig.assets || {}
  return icons.gift || icons.chest || assets.chest || '/static/ui/ico-gift.jpg'
})
const steps = ref(Number(session.user.stepsToday) || 0)
const remoteTiers = ref(null)
const requireCheckin = ref(false)
const checkedIn = ref(false)
const busy = ref(false)

function configTiers() {
  const list = (appConfig.game && appConfig.game.steps && appConfig.game.steps.tiers) || []
  if (Array.isArray(list) && list.length) return list
  return [
    { steps: 3000, energy: 30, rewardType: 'energy' },
    { steps: 6000, energy: 80, rewardType: 'energy' },
    { steps: 10000, energy: 120, rewardType: 'energy' },
  ]
}

function catalogProduct(productId) {
  const id = String(productId || '').trim()
  if (!id) return null
  const products = (appConfig.catalog && appConfig.catalog.products) || []
  return products.find((p) => String(p.id || p.productId || '') === id) || null
}

function catalogProductImage(productId) {
  const hit = catalogProduct(productId)
  if (!hit) return ''
  return String(hit.imageUrl || hit.coverUrl || hit.thumbUrl || hit.image_url || '').trim()
}

function catalogProductName(productId) {
  const hit = catalogProduct(productId)
  return hit ? String(hit.name || hit.title || '').trim() : ''
}

const cards = computed(() => {
  const src = remoteTiers.value || configTiers()
  const walked = Number(steps.value) || 0
  return src.map((t, i) => {
    const n = Number(t.steps) || 0
    const rt = String(t.rewardType || 'energy').toLowerCase()
    const physical =
      (rt === 'physical' || rt === 'both') && !!(t.productId || t.productName || t.name)
    const energy = Number(t.energy) || 0
    const hasEnergy = (rt === 'energy' || rt === 'both') && energy > 0
    const rawName = String(t.productName || t.name || t.label || '').trim()
    const giftName =
      (rawName && !/^达标\d+步礼品$/.test(rawName) ? rawName : '') ||
      catalogProductName(t.productId) ||
      '实物礼品'
    const name =
      physical && hasEnergy
        ? `走满 ${n} 步 · 礼品+能量`
        : physical
          ? giftName
          : `走满 ${n} 步`
    const claimed = !!t.claimed
    const unlocked = t.unlocked != null ? !!t.unlocked : walked >= n
    let cta = `还差 ${Math.max(0, n - walked)} 步`
    if (claimed) cta = '已领取'
    else if (unlocked) cta = '立即领取'
    // 展示顺序：礼品在前，能量在后
    const rewardParts = []
    if (physical) rewardParts.push(giftName)
    if (hasEnergy) rewardParts.push(`+${energy} 能量值`)
    const descParts = [`今日步数达到 ${n} 步`]
    if (hasEnergy && physical) descParts.push('可同时领取实物礼品与能量值')
    else if (physical) descParts.push('可兑换这件礼品')
    else descParts.push(`可兑换 ${energy} 能量值`)
    const photo = physical
      ? t.productImageUrl || t.imageUrl || t.coverUrl || catalogProductImage(t.productId) || ''
      : ''
    return {
      id: `${n}-${i}`,
      index: i + 1,
      steps: n,
      name,
      tag: hasEnergy && physical ? '能量+实物' : physical ? '实物' : '能量值',
      desc: descParts.join('，'),
      rewardText: rewardParts.join(' · ') || `达标 ${n} 步`,
      photo,
      iconUrl: physical ? giftIcon.value : coinUrl.value,
      coverLabel: hasEnergy && physical ? `礼·+${energy}` : physical ? '礼品' : `+${energy}`,
      cta,
      claimed,
      unlocked,
    }
  })
})

function applyStatus(r) {
  if (!r) return
  if (r.steps != null) steps.value = Number(r.steps) || 0
  if (Array.isArray(r.tiers)) remoteTiers.value = r.tiers
  if (r.requireCheckin != null) requireCheckin.value = !!r.requireCheckin
  if (r.checkedIn != null) checkedIn.value = !!r.checkedIn
  session.user.stepsToday = steps.value
  if (r.wallet && r.wallet.energy != null) applyWalletEnergy(r.wallet.energy)
}

async function reload() {
  if (!isStepsWerunEnabled()) {
    uni.setNavigationBarTitle({ title: '步数玩法' })
    uni.showToast({ title: '步数玩法暂未开放', icon: 'none' })
    setTimeout(() => {
      uni.switchTab({ url: '/pages/home/index', fail() {} })
    }, 400)
    return
  }
  const title = resolveLinkEntryTitle('energy', appConfig.pages) || LINK_TITLE_FALLBACK.energy || '换步数'
  uni.setNavigationBarTitle({ title })
  if (!(USE_REMOTE && getToken() && isLoggedIn())) {
    remoteTiers.value = null
    return
  }
  try {
    applyStatus(await fetchStepsStatus())
  } catch (_) {}
  try {
    const r = await maybeAutoSyncSteps({ silent: true, minIntervalMs: 45 * 1000 })
    if (r && r.ok) applyStatus(r)
  } catch (_) {}
}

async function onTier(t) {
  if (t.claimed) {
    uni.showToast({ title: '这一档已经领取', icon: 'none' })
    return
  }
  if (!t.unlocked) {
    uni.showToast({ title: t.cta, icon: 'none' })
    return
  }
  if (USE_REMOTE && !(getToken() && isLoggedIn())) {
    goLogin('/pages/steps/exchange')
    return
  }
  if (requireCheckin.value && !checkedIn.value) {
    uni.showToast({ title: '先完成今日签到，再领步数奖励', icon: 'none' })
    return
  }
  if (busy.value) return
  busy.value = true
  try {
    const before = Number(session.user.energy || 0)
    const r = await apiStepsClaim()
    applyStatus(r)
    const got = Number((r.reward && r.reward.energy) || 0)
    if (!(r.wallet && r.wallet.energy != null) && got > 0) {
      session.user.energy = before + got
      flashEnergyDelta(got)
    }
    if (r && r.claimToken && r.productId) {
      uni.showModal({
        title: '领取成功',
        content: (r.msg || '获得实物礼品') + '\n请填写地址完成兑奖',
        confirmText: '去兑奖',
        success: (res) => {
          if (!res.confirm) return
          const token = encodeURIComponent(r.claimToken)
          const pid = encodeURIComponent(r.productId)
          uni.navigateTo({
            url: `/pages/order/confirm?type=lottery&productId=${pid}&claimToken=${token}&entryFrom=steps`,
          })
        },
      })
    } else {
      uni.showToast({ title: (r && r.msg) || '领取成功', icon: 'none' })
    }
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '领取失败', icon: 'none' })
  } finally {
    busy.value = false
  }
}

function goHistory() {
  uni.navigateTo({ url: '/pages/steps/history' })
}

onShow(reload)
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
.modes {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 20rpx;
}
.mode {
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.85);
  font-size: 22rpx;
  color: #6b7280;
}
.mode.on {
  background: #e11d48;
  color: #fff;
  font-weight: 700;
}
.empty {
  padding: 40rpx 8rpx;
  color: #6b7280;
  font-size: 26rpx;
}
.gift {
  display: flex;
  gap: 20rpx;
  margin-bottom: 16rpx;
  padding: 18rpx;
  background: #fff;
  border-radius: 20rpx;
  box-shadow: 0 8rpx 24rpx rgba(17, 24, 39, 0.05);
}
.cover {
  width: 180rpx;
  height: 180rpx;
  border-radius: 16rpx;
  overflow: hidden;
  flex-shrink: 0;
  position: relative;
  background: transparent;
}
.cover-photo {
  background: #f3f4f6;
}
.cover-plain {
  background: transparent;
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
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6rpx;
  background: transparent;
}
.cover-ico {
  width: 108rpx;
  height: 108rpx;
}
.cover-cap {
  font-size: 22rpx;
  font-weight: 800;
  color: #9f1239;
  line-height: 1;
}
.wave {
  position: absolute;
  left: 8rpx;
  top: 8rpx;
  font-size: 18rpx;
  font-weight: 700;
  padding: 4rpx 10rpx;
  border-radius: 8rpx;
  color: #fff;
  background: #f97316;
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
}
.tag {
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
}
.foot {
  margin-top: auto;
  padding-top: 12rpx;
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 12rpx;
}
.price {
  font-size: 28rpx;
  font-weight: 800;
  color: #e11d48;
}
.cta-hint {
  flex-shrink: 0;
  font-size: 20rpx;
  color: #fff;
  background: #111827;
  padding: 8rpx 14rpx;
  border-radius: 999rpx;
  font-weight: 600;
}
.cta-hint.ready {
  background: #e11d48;
}
.cta-hint.done {
  background: #d1d5db;
  color: #4b5563;
}
</style>
