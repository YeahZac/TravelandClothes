<template>
  <view class="page" v-if="activity">
    <view class="banner">
      <text class="ok">●</text>
      <text>该主办方已进行企业实名认证，请放心购买！</text>
    </view>
    <view
      v-for="t in activity.tickets"
      :key="t.id"
      class="ticket"
      :class="{ on: selected.includes(t.id) }"
      @click="toggle(t)"
    >
      <view class="t-main">
        <text class="t-name">{{ t.name }}</text>
        <text class="t-price">{{ t.priceYuan > 0 ? ('¥' + t.priceYuan) : '免费' }}</text>
      </view>
      <view v-if="ticketNeedsAudit(t)" class="t-hint">审 {{ ticketAuditHint(t) }}</view>
    </view>
    <view v-if="activity.needAudit" class="act-audit">本活动报名需主办方审核通过后生效</view>

    <view class="qty-row">
      <text>数量</text>
      <text class="lim">每笔订单限购{{ activity.qtyLimit || 1 }}张</text>
      <view class="stepper">
        <text class="sp" @click="dec">－</text>
        <text class="num">{{ qty }}</text>
        <text class="sp" @click="inc">＋</text>
      </view>
    </view>

    <view class="dock">
      <text class="sum">{{ payText }}</text>
      <button class="next" :disabled="!selected.length" @click="next">下一步</button>
    </view>
  </view>
  <view v-else class="tip">加载中…</view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { request } from '../../api/request.js'
import { requireAuth } from '../../utils/loginGate.js'

const activity = ref(null)
const selected = ref([])
const qty = ref(1)
let actId = 0

const mode = computed(() => (activity.value && activity.value.ticketSelectMode) || 'single')
const payText = computed(() => {
  if (!activity.value || !selected.value.length) return '免费'
  const tickets = activity.value.tickets || []
  const unit = selected.value.reduce((s, id) => {
    const t = tickets.find((x) => x.id === id)
    return s + (t ? Number(t.priceYuan) || 0 : 0)
  }, 0)
  const total = unit * qty.value
  return total > 0 ? `¥${total}` : '免费'
})

function ticketNeedsAudit(t) {
  return !!(t && t.needAudit) || !!(activity.value && activity.value.needAudit)
}
function ticketAuditHint(t) {
  if (t && t.needAudit) return t.auditHint || '订购此票种需要主办方审核'
  return '报名后需主办方审核'
}

function toggle(t) {
  if (mode.value === 'single') {
    selected.value = [t.id]
    return
  }
  const i = selected.value.indexOf(t.id)
  if (i >= 0) selected.value.splice(i, 1)
  else selected.value.push(t.id)
}

function dec() {
  qty.value = Math.max(1, qty.value - 1)
}
function inc() {
  const lim = Math.max(1, Number(activity.value && activity.value.qtyLimit) || 1)
  qty.value = Math.min(lim, qty.value + 1)
}

function next() {
  if (!selected.value.length) return
  if (!requireAuth(`/pages/activity/tickets?id=${actId}`, '请先登录后再报名')) return
  const q = encodeURIComponent(JSON.stringify({
    activityId: actId,
    ticketIds: selected.value,
    qty: qty.value,
  }))
  uni.navigateTo({ url: `/pages/activity/form?payload=${q}` })
}

onLoad(async (q) => {
  actId = Number((q && q.id) || 0)
  uni.setNavigationBarTitle({ title: '选择票种' })
  try {
    const data = await request(`/api/traffic/v1/activities/${actId}`, { method: 'GET', noCache: true })
    activity.value = data.activity
    const first = (data.activity.tickets || [])[0]
    if (first) selected.value = [first.id]
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  }
})
</script>

<style scoped>
.page { min-height: 100vh; background: #f7f8fa; padding: 20rpx 24rpx 160rpx; }
.banner {
  display: flex; gap: 10rpx; align-items: center; color: #00b37a; font-size: 24rpx;
  background: rgba(0,179,122,.08); padding: 16rpx 18rpx; border-radius: 12rpx; margin-bottom: 20rpx;
}
.ok { font-size: 18rpx; }
.ticket {
  background: #fff; border-radius: 16rpx; padding: 24rpx; margin-bottom: 16rpx;
  border: 2rpx solid transparent; box-shadow: 0 6rpx 20rpx rgba(0,0,0,.04);
}
.ticket.on { border-color: #00b37a; }
.t-main { display: flex; justify-content: space-between; align-items: center; gap: 16rpx; }
.t-name { font-size: 30rpx; font-weight: 650; color: #222; }
.t-price { font-size: 36rpx; font-weight: 750; color: #00b37a; }
.t-hint { margin-top: 12rpx; font-size: 22rpx; color: #00b37a; }
.act-audit {
  margin: 0 0 16rpx; padding: 14rpx 16rpx; border-radius: 12rpx;
  background: #fff7e8; color: #8a5a10; font-size: 24rpx;
}
.qty-row {
  margin-top: 24rpx; background: #fff; border-radius: 16rpx; padding: 22rpx 24rpx;
  display: flex; align-items: center; gap: 12rpx; font-size: 28rpx;
}
.lim { flex: 1; color: #999; font-size: 22rpx; }
.stepper { display: flex; align-items: center; gap: 16rpx; }
.sp {
  width: 52rpx; height: 52rpx; border-radius: 50%; background: #f2f2f2;
  text-align: center; line-height: 52rpx; font-size: 28rpx;
}
.num { min-width: 40rpx; text-align: center; font-weight: 700; }
.dock {
  position: fixed; left: 0; right: 0; bottom: 0;
  display: flex; align-items: center; justify-content: space-between;
  gap: 24rpx;
  padding: 16rpx 24rpx calc(16rpx + env(safe-area-inset-bottom));
  background: #fff; border-top: 1px solid #eee;
}
.sum { flex: 1; font-size: 34rpx; font-weight: 750; color: #00b37a; }
.next {
  width: auto; min-width: 220rpx; margin: 0; padding: 0 40rpx;
  height: 80rpx; line-height: 80rpx; border-radius: 999rpx;
  background: #00b37a; color: #fff; font-weight: 700; border: none;
  flex-shrink: 0;
}
.next[disabled] { opacity: .45; }
.tip { padding: 80rpx; text-align: center; color: #999; }
</style>
