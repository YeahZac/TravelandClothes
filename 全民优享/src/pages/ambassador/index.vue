<template>
  <view class="page yx-safe-bottom">
    <view v-if="denied" class="empty">
      <text class="et">暂无推广大使权限</text>
      <text class="es">需运营后台标记为校园合伙人才可进入</text>
    </view>
    <view v-else-if="loading" class="empty"><text class="et">加载中…</text></view>
    <view v-else>
      <view class="hero">
        <text class="hero-t">推广大使</text>
        <text class="hero-s">{{ schoolLine || partnerLabel }}</text>
        <view class="today">
          <view class="ti">
            <text class="tn yx-num">{{ todayActivation }}</text>
            <text class="tl">今日有效激活（次）</text>
          </view>
          <view class="sep" />
          <view class="ti">
            <text class="tn yx-num">{{ todayPeople }}</text>
            <text class="tl">今日有效人数</text>
          </view>
        </view>
      </view>

      <view class="card">
        <text class="ct">收益概览</text>
        <view class="row">
          <text class="lab">有效单价</text>
          <text class="val">¥{{ unitYuan }}/人</text>
        </view>
        <view class="row">
          <text class="lab">累计有效用户</text>
          <text class="val">{{ validTotal }}</text>
        </view>
        <view class="row">
          <text class="lab">可提现</text>
          <text class="val accent">¥{{ availableYuan }}</text>
        </view>
        <view class="row">
          <text class="lab">已提现</text>
          <text class="val">¥{{ withdrawnYuan }}</text>
        </view>
        <view class="row">
          <text class="lab">审核中</text>
          <text class="val">¥{{ pendingYuan }}</text>
        </view>
        <button
          class="wd-btn"
          :class="{ off: !canWithdraw || withdrawing }"
          :loading="withdrawing"
          :disabled="!canWithdraw || withdrawing"
          @click="onWithdraw"
        >
          {{ canWithdraw ? '申请提现' : `满 ¥${withdrawMinYuan} 可提现` }}
        </button>
        <text class="hint">门槛：可提现余额 ≥ ¥{{ withdrawMinYuan }}；金额以服务端余额为准</text>
      </view>

      <view class="card">
        <text class="ct">分成与规则（只读）</text>
        <text class="hint">比例由运营后台配置，本页不可修改</text>
        <view class="row">
          <text class="lab">一级下线佣金</text>
          <text class="val">{{ l1Pct }}%</text>
        </view>
        <view class="row">
          <text class="lab">二级下线佣金</text>
          <text class="val">{{ l2Pct }}%</text>
        </view>
        <text class="rule">{{ accrualHint }}</text>
        <text class="rule">{{ l1PartnerHint }}</text>
      </view>

      <view class="card">
        <text class="ct">有效用户</text>
        <view v-if="!validUsers.length" class="empty soft"><text class="es">暂无邀请用户</text></view>
        <view v-else class="tbl">
          <view class="tr th">
            <text class="td flex">用户</text>
            <text class="td">状态</text>
          </view>
          <view v-for="u in validUsers" :key="u.userId" class="tr">
            <view class="td flex who">
              <text class="nm">{{ u.nickName || ('#' + u.userId) }}</text>
              <text class="sub">{{ short(u.confirmedAt || u.boundAt) }}</text>
            </view>
            <text class="td st" :class="{ on: u.confirmed }">
              {{ u.inviteStatusLabel || (u.confirmed ? '有效' : '待首签') }}
            </text>
          </view>
        </view>
        <text class="hint">共邀请 {{ inviteCount }} · 有效 {{ validListTotal }}</text>
      </view>

      <view class="card">
        <text class="ct">有效用户 · 每日新增</text>
        <view v-if="!dailyRows.length" class="empty soft"><text class="es">近 {{ dailyDays }} 日暂无新增</text></view>
        <view v-else class="tbl">
          <view class="tr th">
            <text class="td flex">日期</text>
            <text class="td">人数</text>
          </view>
          <view v-for="d in dailyRows" :key="d.dayKey" class="tr">
            <text class="td flex">{{ d.dayKey }}</text>
            <text class="td">{{ Number(d.count || 0) }}</text>
          </view>
        </view>
      </view>

      <view class="card">
        <text class="ct">合伙人下线</text>
        <view class="badge-row">
          <text class="pill">一级 {{ l1Count }}</text>
          <text class="pill">二级 {{ l2Count }}</text>
        </view>
        <view v-if="!downlineRows.length" class="empty soft"><text class="es">暂无合伙人下线</text></view>
        <view v-else class="tbl">
          <view class="tr th">
            <text class="td sm">层</text>
            <text class="td flex">用户</text>
            <text class="td">身份</text>
          </view>
          <view v-for="x in downlineRows" :key="x.userId + '-' + x.attributionLayer" class="tr">
            <text class="td sm">{{ x.attributionLayer || '—' }}</text>
            <view class="td flex who">
              <text class="nm">{{ x.nickName || x.realName || ('#' + x.userId) }}</text>
              <text v-if="x.attributionNote" class="sub">{{ x.attributionNote }}</text>
            </view>
            <text class="td st" :class="{ on: x.isL1Partner }">{{ x.partnerTierLabel || '校园合伙人' }}</text>
          </view>
        </view>
      </view>

      <view class="card">
        <text class="ct">打款 / 提现记录</text>
        <view v-if="!records.length" class="empty soft"><text class="es">暂无记录</text></view>
        <view v-for="r in records" :key="r.id" class="rec">
          <view class="rec-main">
            <text class="rec-amt">¥{{ Number(r.amountYuan || 0).toFixed(2) }}</text>
            <text class="rec-st" :class="{ on: r.settled || r.status === 'paid' }">
              {{ r.settledLabel || r.statusLabel || r.status }}
            </text>
          </view>
          <text class="rec-meta">
            申请 {{ short(r.applyAt) }}
            <text v-if="r.settleDate || r.settleAt"> · 结算 {{ short(r.settleDate || r.settleAt) }}</text>
          </text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup>
import { ref, computed } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { bindPullRefresh } from '../../utils/pullRefresh.js'
import { requireAuth } from '../../utils/loginGate.js'
import { fetchPromoterDashboard, apiPromoterWithdraw } from '../../api/promoter.js'
import { usePageShare } from '../../utils/share.js'

usePageShare({ channel: 'share_mine' })

const loading = ref(true)
const denied = ref(false)
const dash = ref(null)
const withdrawing = ref(false)

const todayActivation = computed(() =>
  Number((dash.value && dash.value.today && dash.value.today.todayValidActivationCount) || 0)
)
const todayPeople = computed(() =>
  Number((dash.value && dash.value.today && dash.value.today.todayValidPeopleCount) || 0)
)
const partnerLabel = computed(() => {
  const p = dash.value && dash.value.promoter
  return (p && p.partnerTierLabel) || '校园合伙人'
})
const schoolLine = computed(() => {
  const p = dash.value && dash.value.promoter
  if (!p) return ''
  return [p.realName, p.school, p.campus].filter(Boolean).join(' · ')
})
const unitYuan = computed(() =>
  Number(
    (dash.value &&
      dash.value.promoter &&
      (dash.value.promoter.effectiveUnitPriceYuan != null
        ? dash.value.promoter.effectiveUnitPriceYuan
        : dash.value.promoter.unitPriceYuan)) ||
      0
  ).toFixed(2)
)
const validTotal = computed(() =>
  Number((dash.value && dash.value.wallet && dash.value.wallet.validInviteCount) || 0)
)
const availableYuan = computed(() =>
  Number((dash.value && dash.value.wallet && dash.value.wallet.availableYuan) || 0).toFixed(2)
)
const withdrawnYuan = computed(() =>
  Number((dash.value && dash.value.wallet && dash.value.wallet.withdrawnYuan) || 0).toFixed(2)
)
const pendingYuan = computed(() =>
  Number((dash.value && dash.value.wallet && dash.value.wallet.pendingYuan) || 0).toFixed(2)
)
const canWithdraw = computed(() => !!(dash.value && dash.value.wallet && dash.value.wallet.canWithdraw))
const withdrawMinYuan = computed(() =>
  Number(
    (dash.value &&
      dash.value.wallet &&
      (dash.value.wallet.withdrawMinYuan != null
        ? dash.value.wallet.withdrawMinYuan
        : dash.value.commissionRules && dash.value.commissionRules.withdrawMinYuan)) ||
      10
  ).toFixed(0)
)
const l1Pct = computed(() =>
  Number(
    (dash.value &&
      ((dash.value.commissionRules && dash.value.commissionRules.l1CommissionPct) ||
        (dash.value.promoter && dash.value.promoter.l1CommissionPct))) ||
      0
  )
)
const l2Pct = computed(() =>
  Number(
    (dash.value &&
      ((dash.value.commissionRules && dash.value.commissionRules.l2CommissionPct) ||
        (dash.value.promoter && dash.value.promoter.l2CommissionPct))) ||
      0
  )
)
const accrualHint = computed(
  () =>
    (dash.value && dash.value.commissionRules && dash.value.commissionRules.accrualHint) ||
    '结算参考：有效用户数 × 有效单价。'
)
const l1PartnerHint = computed(
  () =>
    (dash.value && dash.value.commissionRules && dash.value.commissionRules.l1PartnerHint) ||
    '一级合伙人不按二级计，并打断上级 L2 归因。'
)
const validUsers = computed(() => {
  const list = (dash.value && dash.value.validUsers && dash.value.validUsers.list) || []
  return list
})
const validListTotal = computed(() =>
  Number((dash.value && dash.value.validUsers && dash.value.validUsers.total) || validTotal.value || 0)
)
const inviteCount = computed(() =>
  Number((dash.value && dash.value.validUsers && dash.value.validUsers.inviteCount) || 0)
)
const dailyRows = computed(() => {
  const list = (dash.value && dash.value.dailyStats && dash.value.dailyStats.list) || []
  return list.filter((d) => Number(d.count || 0) > 0)
})
const dailyDays = computed(() =>
  Number((dash.value && dash.value.dailyStats && dash.value.dailyStats.days) || 30)
)
const l1Count = computed(() =>
  Number((dash.value && dash.value.downlines && dash.value.downlines.l1Count) || 0)
)
const l2Count = computed(() =>
  Number((dash.value && dash.value.downlines && dash.value.downlines.l2Count) || 0)
)
const downlineRows = computed(() => {
  const d = (dash.value && dash.value.downlines) || {}
  return [...(d.l1 || []), ...(d.l2 || [])]
})
const records = computed(() => {
  const list = (dash.value && (dash.value.settlements || dash.value.withdrawals)) || []
  return list
})

function short(t) {
  const s = String(t || '').trim()
  return s ? s.replace('T', ' ').slice(0, 16) : '—'
}

async function loadDash() {
  if (!requireAuth('/pages/ambassador/index', '登录后查看推广大使')) {
    denied.value = true
    loading.value = false
    return
  }
  loading.value = true
  denied.value = false
  try {
    const data = await fetchPromoterDashboard()
    if (!data || data.isCampusPartner === false) {
      denied.value = true
      dash.value = null
      return
    }
    dash.value = data
  } catch (e) {
    const msg = String((e && e.message) || '')
    if (/403|无权|仅校园|合伙人|封禁/.test(msg)) {
      denied.value = true
    } else {
      uni.showToast({ title: msg || '加载失败', icon: 'none' })
    }
  } finally {
    loading.value = false
  }
}

async function onWithdraw() {
  if (!canWithdraw.value || withdrawing.value) return
  const ok = await new Promise((resolve) => {
    uni.showModal({
      title: '申请提现',
      content: `将按可提现余额 ¥${availableYuan.value} 提交审核，确认？`,
      success: (res) => resolve(!!res.confirm),
    })
  })
  if (!ok) return
  withdrawing.value = true
  try {
    await apiPromoterWithdraw()
    uni.showToast({ title: '已提交', icon: 'success' })
    await loadDash()
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '提现失败', icon: 'none' })
  } finally {
    withdrawing.value = false
  }
}

onShow(() => {
  loadDash()
})
bindPullRefresh(() => loadDash())
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: linear-gradient(180deg, #f7efe6 0%, #fbf8f4 40%, #f4f0ea 100%);
  padding: 24rpx 28rpx 48rpx;
  box-sizing: border-box;
}
.hero {
  background: #3f3a36;
  border-radius: 28rpx;
  padding: 36rpx 32rpx;
  color: #fbf8f4;
  margin-bottom: 24rpx;
}
.hero-t {
  font-size: 40rpx;
  font-weight: 700;
  display: block;
}
.hero-s {
  margin-top: 8rpx;
  font-size: 24rpx;
  opacity: 0.75;
  display: block;
}
.today {
  margin-top: 28rpx;
  display: flex;
  align-items: center;
  background: rgba(255, 255, 255, 0.08);
  border-radius: 20rpx;
  padding: 20rpx 12rpx;
}
.ti {
  flex: 1;
  text-align: center;
}
.tn {
  display: block;
  font-size: 44rpx;
  font-weight: 800;
  color: #e8c07a;
}
.tl {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  opacity: 0.7;
}
.sep {
  width: 1rpx;
  height: 56rpx;
  background: rgba(255, 255, 255, 0.18);
}
.card {
  background: #fff;
  border-radius: 24rpx;
  padding: 28rpx;
  margin-bottom: 20rpx;
  box-shadow: 0 8rpx 24rpx rgba(63, 58, 54, 0.04);
}
.ct {
  font-size: 30rpx;
  font-weight: 700;
  color: #3f3a36;
  display: block;
  margin-bottom: 16rpx;
}
.row {
  display: flex;
  justify-content: space-between;
  padding: 12rpx 0;
  border-bottom: 1rpx solid #f0ebe4;
}
.row:last-of-type {
  border-bottom: none;
}
.lab {
  color: #8a837a;
  font-size: 26rpx;
}
.val {
  color: #3f3a36;
  font-size: 28rpx;
  font-weight: 600;
}
.val.accent {
  color: #c45c26;
}
.wd-btn {
  margin-top: 24rpx;
  background: #c45c26;
  color: #fff;
  border-radius: 999rpx;
  font-size: 30rpx;
  font-weight: 600;
}
.wd-btn.off {
  background: #d9d2c8;
  color: #fff;
}
.hint {
  display: block;
  margin-top: 12rpx;
  font-size: 22rpx;
  color: #9aa3b2;
  line-height: 1.5;
}
.rule {
  display: block;
  margin-top: 10rpx;
  font-size: 22rpx;
  color: #8a837a;
  line-height: 1.55;
}
.tbl {
  margin-top: 4rpx;
}
.tr {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  padding: 14rpx 0;
  border-bottom: 1rpx solid #f0ebe4;
}
.tr.th {
  padding-top: 0;
  border-bottom-color: #e8e0d6;
}
.tr.th .td {
  color: #9aa3b2;
  font-size: 22rpx;
  font-weight: 600;
}
.td {
  font-size: 26rpx;
  color: #3f3a36;
  flex-shrink: 0;
}
.td.flex {
  flex: 1;
  min-width: 0;
}
.td.sm {
  width: 64rpx;
}
.td.st {
  font-size: 22rpx;
  color: #9aa3b2;
  background: #f3eee7;
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
}
.td.st.on {
  color: #2f7d4a;
  background: #e7f5ec;
}
.who .nm {
  display: block;
  font-weight: 600;
}
.who .sub {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #9aa3b2;
}
.badge-row {
  display: flex;
  gap: 12rpx;
  margin-bottom: 8rpx;
}
.pill {
  font-size: 22rpx;
  color: #6b635a;
  background: #f3eee7;
  padding: 6rpx 14rpx;
  border-radius: 999rpx;
}
.rec {
  padding: 16rpx 0;
  border-bottom: 1rpx solid #f0ebe4;
}
.rec:last-child {
  border-bottom: none;
}
.rec-main {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.rec-amt {
  font-size: 30rpx;
  font-weight: 700;
  color: #3f3a36;
}
.rec-st {
  font-size: 22rpx;
  color: #9aa3b2;
  padding: 4rpx 12rpx;
  background: #f3eee7;
  border-radius: 999rpx;
}
.rec-st.on {
  color: #2f7d4a;
  background: #e7f5ec;
}
.rec-meta {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #9aa3b2;
}
.empty {
  padding: 120rpx 40rpx;
  text-align: center;
}
.empty.soft {
  padding: 24rpx 0;
}
.et {
  display: block;
  font-size: 30rpx;
  color: #3f3a36;
  font-weight: 600;
}
.es {
  display: block;
  margin-top: 12rpx;
  font-size: 24rpx;
  color: #9aa3b2;
}
</style>
