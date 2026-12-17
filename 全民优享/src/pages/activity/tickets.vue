<template>
  <view class="page" v-if="activity">
    <view class="banner">
      <text class="ok">●</text>
      <text>该主办方已进行企业实名认证，请放心购买！</text>
    </view>
    <view
      v-for="t in saleTickets"
      :key="t.id"
      class="ticket"
      :class="{ on: selected.includes(t.id) }"
      @click="toggle(t)"
    >
      <view class="t-main">
        <view class="t-left">
          <text class="t-name">{{ t.name }}</text>
          <text v-if="isGroupTicket(t)" class="t-tag">团购票 · {{ groupRangeText(t) }}</text>
        </view>
        <text class="t-price">{{ ticketPriceLabel(t) }}</text>
      </view>
      <view v-if="ticketNeedsAudit(t)" class="t-hint">审 {{ ticketAuditHint(t) }}</view>
    </view>
    <view v-if="activity.needAudit" class="act-audit">本活动报名需主办方审核通过后生效</view>

    <view class="qty-row">
      <text>数量</text>
      <text class="lim">{{ qtyHint }}</text>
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
  <LoginSheet />
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { request } from '../../api/request.js'
import { requireAuth } from '../../utils/loginGate.js'
import LoginSheet from '../../components/LoginSheet.vue'

const activity = ref(null)
const selected = ref([])
const qty = ref(1)
let actId = 0

const mode = computed(() => (activity.value && activity.value.ticketSelectMode) || 'single')

/** 销售截止后不展示；空 salesEndAt = 不限制（服务端也会过滤/拒购） */
function isTicketOnSale(t) {
  const s = String((t && t.salesEndAt) || '').trim()
  if (!s) return true
  const dl = Date.parse(s)
  return !(Number.isFinite(dl) && Date.now() > dl)
}

const saleTickets = computed(() => {
  const list = (activity.value && activity.value.tickets) || []
  return list.filter(isTicketOnSale)
})

function isGroupTicket(t) {
  return !!(t && (t.isGroup || t.ticketKind === 'group'))
}

function groupMin(t) {
  return Math.max(1, Number(t && t.groupMinQty) || 1)
}

function groupMax(t) {
  const min = groupMin(t)
  return Math.max(min, Number(t && t.groupMaxQty) || min)
}

function groupRangeText(t) {
  const min = groupMin(t)
  const max = groupMax(t)
  return min === max ? `${min}张起` : `${min}~${max}张`
}

/** 票种展示单价；团购也是单价，底部合计 = 单价 × 数量 */
function ticketPriceLabel(t) {
  const unit = Number(t && t.priceYuan) || 0
  if (!(unit > 0)) return '免费'
  return isGroupTicket(t) ? `¥${unit}/张` : `¥${unit}`
}

const selectedTicket = computed(() => {
  if (!selected.value.length) return null
  return saleTickets.value.find((x) => x.id === selected.value[0]) || null
})

const qtyBounds = computed(() => {
  const actLim = Math.max(1, Number(activity.value && activity.value.qtyLimit) || 1)
  const t = selectedTicket.value
  if (t && isGroupTicket(t)) {
    const min = groupMin(t)
    const max = Math.min(groupMax(t), Math.max(min, actLim))
    return { min, max }
  }
  return { min: 1, max: actLim }
})

const qtyHint = computed(() => {
  const t = selectedTicket.value
  if (t && isGroupTicket(t)) {
    return `团购限购 ${qtyBounds.value.min}~${qtyBounds.value.max} 张`
  }
  return `每笔订单限购${qtyBounds.value.max}张`
})

const payText = computed(() => {
  if (!selected.value.length) return '免费'
  const unit = selected.value.reduce((s, id) => {
    const t = saleTickets.value.find((x) => x.id === id)
    return s + (t ? Number(t.priceYuan) || 0 : 0)
  }, 0)
  const total = unit * qty.value
  return total > 0 ? `¥${total}` : '免费'
})

watch(
  () => [selected.value.slice(), qtyBounds.value.min, qtyBounds.value.max],
  () => {
    const { min, max } = qtyBounds.value
    if (qty.value < min) qty.value = min
    if (qty.value > max) qty.value = max
  },
  { deep: true }
)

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
    if (isGroupTicket(t)) qty.value = groupMin(t)
    else qty.value = Math.min(qty.value, qtyBounds.value.max) || 1
    return
  }
  if (isGroupTicket(t)) {
    // 团购票强制单选
    selected.value = [t.id]
    qty.value = groupMin(t)
    return
  }
  // 若已选团购，换成普通票时清掉团购
  const cur = selectedTicket.value
  if (cur && isGroupTicket(cur)) {
    selected.value = [t.id]
    qty.value = 1
    return
  }
  const i = selected.value.indexOf(t.id)
  if (i >= 0) selected.value.splice(i, 1)
  else selected.value.push(t.id)
}

function dec() {
  qty.value = Math.max(qtyBounds.value.min, qty.value - 1)
}
function inc() {
  qty.value = Math.min(qtyBounds.value.max, qty.value + 1)
}

function next() {
  if (!selected.value.length) return
  const { min, max } = qtyBounds.value
  if (qty.value < min) {
    uni.showToast({ title: `至少购买 ${min} 张`, icon: 'none' })
    qty.value = min
    return
  }
  if (qty.value > max) qty.value = max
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
    const tickets = ((data.activity && data.activity.tickets) || []).filter(isTicketOnSale)
    const first = tickets[0]
    if (first) {
      selected.value = [first.id]
      qty.value = isGroupTicket(first) ? groupMin(first) : 1
    } else {
      selected.value = []
    }
    // 仅一种普通票：直接进填表；团购票需确认数量，留在本页
    if (tickets.length === 1 && first && first.id && !isGroupTicket(first)) {
      const payload = encodeURIComponent(
        JSON.stringify({
          activityId: actId,
          ticketIds: [first.id],
          qty: 1,
        })
      )
      uni.redirectTo({ url: `/pages/activity/form?payload=${payload}` })
    }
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
.t-main { display: flex; justify-content: space-between; align-items: flex-start; gap: 16rpx; }
.t-left { flex: 1; min-width: 0; }
.t-name { display: block; font-size: 30rpx; font-weight: 650; color: #222; }
.t-tag {
  display: inline-block; margin-top: 8rpx; padding: 2rpx 12rpx; border-radius: 8rpx;
  background: #fff4e8; color: #c45c3e; font-size: 20rpx; font-weight: 600;
}
.t-price { font-size: 36rpx; font-weight: 750; color: #00b37a; flex-shrink: 0; }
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
