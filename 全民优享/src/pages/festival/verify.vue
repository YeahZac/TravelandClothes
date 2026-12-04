<template>
  <view class="yx-page page yx-safe-bottom">
    <view class="card">
      <text class="h">活动验票</text>
      <text class="sub">扫用户报名电子票二维码，核对真伪与有效性</text>
      <text class="note">今日（东八区）：{{ today || '—' }} · 团购票可全部核验或输入本次张数；普通多张票按码逐张核验。</text>

      <view v-if="activities.length > 1" class="pick">
        <text class="pick-lab">选择活动</text>
        <picker :range="activityNames" :value="actIndex" @change="onPickAct">
          <view class="pick-val">{{ currentActivity ? currentActivity.title : '请选择活动' }} ▾</view>
        </picker>
      </view>
      <view v-else-if="currentActivity" class="pick single">
        <text class="pick-lab">当前活动</text>
        <text class="pick-val">{{ currentActivity.title }}</text>
      </view>

      <button class="yx-btn yx-btn-orange scan" :disabled="!currentActivity" @click="scan">扫一扫验票</button>
      <input class="inp" v-model="code" placeholder="扫码或粘贴 ACT|票号|核销码（不可仅票号）" />
      <button class="yx-btn manual" :loading="busy" :disabled="!currentActivity" @click="submit(false)">确认查验</button>

      <view v-if="showGroupActions" class="group-actions">
        <text class="group-lab">团购票核验数量</text>
        <view class="group-row">
          <button class="yx-btn group-all" :loading="busy" @click="verifyGroupAll">全部核验（{{ remainingShown }}张）</button>
        </view>
        <view class="group-row">
          <input class="inp qty" type="number" v-model="verifyCount" :placeholder="`本次核验几张（剩 ${remainingShown}）`" />
          <button class="yx-btn group-part" :loading="busy" @click="verifyGroupPart">核验</button>
        </view>
      </view>

      <button class="yx-btn void" :loading="busy" :disabled="!currentActivity" @click="confirmVoid">标记已使用</button>
    </view>

    <view v-if="last" class="result" :class="resultClass">
      <text class="rt">{{ last.msg }}</text>
      <view v-if="last.ticket" class="ticket">
        <text class="rd strong">{{ last.ticket.activityTitle || last.ticket.ticketNames || '活动票' }}</text>
        <text class="rd type" v-if="last.ticket.isGroup || last.ticket.ticketKind === 'group'">票种类型 · 团购票</text>
        <text class="rd">票种 · {{ last.ticket.ticketNames || '—' }} ×{{ last.ticket.qty || 1 }}</text>
        <text v-if="last.ticket.isGroup || last.ticket.ticketKind === 'group'" class="rd">
          核验进度 · {{ last.ticket.verifiedQty || 0 }}/{{ last.ticket.qty || 1 }}
          <text v-if="(last.ticket.remainingQty || 0) > 0"> · 剩余 {{ last.ticket.remainingQty }} 张未核验</text>
        </text>
        <text class="rd">状态 · {{ last.ticket.statusLabel }}</text>
        <text class="rd">出行人 · {{ last.ticket.visitor || '—' }} · {{ last.ticket.phone || '—' }}</text>
        <text class="rd mono">票号 {{ last.ticket.ticketNo }}</text>
        <text class="rd mono">订单 {{ last.ticket.orderNo }}</text>
      </view>
      <text v-if="last.ok && !last.invalidated" class="pass-tip">可放行入场</text>
      <text v-else-if="!last.ok" class="fail-tip">请勿放行</text>
    </view>
  </view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { USE_REMOTE, request } from '../../api/request.js'
import { requireAuth } from '../../utils/loginGate.js'
import { usePageShare } from '../../utils/share.js'
usePageShare({ title: '活动验票' })

const code = ref('')
const busy = ref(false)
const last = ref(null)
const today = ref('')
const activities = ref([])
const actIndex = ref(0)
const verifyCount = ref('')

const activityNames = computed(() => activities.value.map((a) => a.title || `活动#${a.id}`))
const currentActivity = computed(() => activities.value[actIndex.value] || null)

const showGroupActions = computed(() => {
  const t = last.value && last.value.ticket
  if (!t) return false
  if (!(t.isGroup || t.ticketKind === 'group')) return false
  return Number(t.remainingQty || 0) > 0
})

const remainingShown = computed(() => {
  const t = last.value && last.value.ticket
  return Math.max(0, Number((t && t.remainingQty) || 0))
})

const resultClass = computed(() => {
  if (!last.value) return ''
  if (last.value.ok && last.value.invalidated) return 'warn'
  if (last.value.ok) return 'ok'
  return 'bad'
})

function onPickAct(e) {
  actIndex.value = Number(e.detail.value) || 0
  last.value = null
  verifyCount.value = ''
}

async function ensureAccess() {
  if (!requireAuth('/pages/festival/verify')) return false
  if (!USE_REMOTE) {
    uni.showToast({ title: '离线模式不可验票', icon: 'none' })
    return false
  }
  try {
    const data = await request('/api/traffic/v1/activity/verify/access', { noCache: true })
    const list = (data && data.activities) || []
    activities.value = list
    today.value = (data && data.today) || ''
    if (!(data && data.allowed) || !list.length) {
      uni.showModal({
        title: '无验票权限',
        content: '仅运营配置的活动验票管理员可使用本页。请联系后台在「系统设置 · 验票管理员」为你绑定活动。',
        showCancel: false,
        success: () => uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/mine/index' }) }),
      })
      return false
    }
    if (actIndex.value >= list.length) actIndex.value = 0
    return true
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '权限校验失败', icon: 'none' })
    return false
  }
}

onShow(() => {
  ensureAccess()
})

async function doVerify(raw, opts = {}) {
  const c = String(raw || '').trim()
  if (!c) {
    uni.showToast({ title: '请输入或扫码', icon: 'none' })
    return
  }
  if (!(await ensureAccess())) return
  const act = currentActivity.value
  if (!act) {
    uni.showToast({ title: '请先选择活动', icon: 'none' })
    return
  }
  busy.value = true
  last.value = null
  try {
    const payload = {
      code: c,
      activityId: act.id,
      invalidate: !!opts.invalidate,
    }
    if (opts.verifyAll) payload.verifyAll = true
    if (opts.verifyQty != null) payload.verifyQty = Number(opts.verifyQty)
    const data = await request('/api/traffic/v1/activity/verify', {
      method: 'POST',
      data: payload,
    })
    last.value = {
      ok: !!(data && data.ok),
      msg: (data && data.msg) || (opts.invalidate ? '已处理' : '已查验'),
      ticket: data && data.ticket,
      invalidated: !!(data && data.invalidated),
      code: data && data.code,
      needVerifyQty: !!(data && data.needVerifyQty),
      remainingQty: data && data.remainingQty,
    }
    if (last.value.ticket && (last.value.remainingQty != null) && last.value.ticket.remainingQty == null) {
      last.value.ticket.remainingQty = last.value.remainingQty
    }
    uni.showToast({
      title: last.value.msg,
      icon: last.value.ok ? 'success' : 'none',
      duration: 2500,
    })
    if ((opts.invalidate || opts.verifyAll || opts.verifyQty != null) && last.value.ok) {
      if (last.value.invalidated) code.value = ''
    }
  } catch (e) {
    last.value = { ok: false, msg: (e && e.message) || '操作失败', ticket: null }
    uni.showToast({ title: (e && e.message) || '操作失败', icon: 'none' })
  } finally {
    busy.value = false
  }
}

function scan() {
  // #ifdef MP-WEIXIN
  uni.scanCode({
    onlyFromCamera: false,
    success(res) {
      const raw = (res && (res.result || res.path)) || ''
      code.value = raw
      doVerify(raw, {})
    },
    fail() {
      uni.showToast({ title: '扫码取消', icon: 'none' })
    },
  })
  // #endif
  // #ifndef MP-WEIXIN
  uni.showToast({ title: '请在小程序内扫码', icon: 'none' })
  // #endif
}

function submit(invalidate) {
  doVerify(code.value, { invalidate: !!invalidate })
}

function verifyGroupAll() {
  uni.showModal({
    title: '全部核验？',
    content: `将核验剩余全部 ${remainingShown.value} 张团购票。`,
    success: (res) => {
      if (res.confirm) doVerify(code.value, { verifyAll: true, invalidate: true })
    },
  })
}

function verifyGroupPart() {
  const n = Math.floor(Number(verifyCount.value) || 0)
  if (n <= 0) {
    uni.showToast({ title: '请输入本次核验张数', icon: 'none' })
    return
  }
  if (n > remainingShown.value) {
    uni.showToast({ title: `不能超过剩余 ${remainingShown.value} 张`, icon: 'none' })
    return
  }
  doVerify(code.value, { verifyQty: n, invalidate: true })
}

function confirmVoid() {
  const t = last.value && last.value.ticket
  if (t && (t.isGroup || t.ticketKind === 'group') && Number(t.remainingQty || 0) > 0) {
    verifyGroupAll()
    return
  }
  uni.showModal({
    title: '标记为已使用？',
    content: '标记后该票状态变为已使用，不能再入场。',
    success: (res) => {
      if (res.confirm) submit(true)
    },
  })
}
</script>

<style scoped>
.page {
  padding: 28rpx;
  min-height: 100vh;
  background: #f6f1ea;
}
.card {
  padding: 36rpx 28rpx;
  background: #fffdf9;
  border-radius: 24rpx;
  border: 1rpx solid #ebe3d8;
}
.h {
  display: block;
  font-size: 34rpx;
  font-weight: 800;
  color: #1f1814;
}
.sub {
  display: block;
  margin: 8rpx 0 12rpx;
  font-size: 24rpx;
  color: #8a7b6d;
}
.note {
  display: block;
  margin-bottom: 24rpx;
  font-size: 22rpx;
  color: #8a4b2e;
  line-height: 1.45;
}
.pick {
  margin-bottom: 20rpx;
  padding: 16rpx 18rpx;
  border-radius: 16rpx;
  background: #f6f1ea;
}
.pick-lab {
  display: block;
  font-size: 22rpx;
  color: #8a7b6d;
  margin-bottom: 6rpx;
}
.pick-val {
  font-size: 28rpx;
  font-weight: 700;
  color: #1f1814;
}
.scan {
  margin-bottom: 24rpx;
}
.inp {
  width: 100%;
  height: 88rpx;
  padding: 0 20rpx;
  box-sizing: border-box;
  border-radius: 16rpx;
  background: #f6f1ea;
  font-size: 26rpx;
  margin-bottom: 20rpx;
}
.inp.qty {
  flex: 1;
  margin-bottom: 0;
}
.manual {
  background: #2b2520;
  color: #fff;
  border-radius: 44rpx;
  height: 84rpx;
  line-height: 84rpx;
  font-size: 28rpx;
  font-weight: 700;
  border: none;
  margin-bottom: 16rpx;
}
.group-actions {
  margin-bottom: 16rpx;
  padding: 16rpx;
  border-radius: 16rpx;
  background: #fff4e8;
}
.group-lab {
  display: block;
  font-size: 24rpx;
  font-weight: 700;
  color: #8a4b2e;
  margin-bottom: 12rpx;
}
.group-row {
  display: flex;
  gap: 12rpx;
  align-items: center;
  margin-bottom: 12rpx;
}
.group-all {
  flex: 1;
  background: #c45c3e;
  color: #fff;
  border-radius: 40rpx;
  height: 76rpx;
  line-height: 76rpx;
  font-size: 26rpx;
  font-weight: 700;
  border: none;
}
.group-part {
  width: 160rpx;
  background: #2b2520;
  color: #fff;
  border-radius: 40rpx;
  height: 76rpx;
  line-height: 76rpx;
  font-size: 26rpx;
  font-weight: 700;
  border: none;
  flex-shrink: 0;
}
.void {
  background: transparent;
  color: #c45c3e;
  border: 2rpx solid #c45c3e;
  border-radius: 44rpx;
  height: 84rpx;
  line-height: 80rpx;
  font-size: 28rpx;
  font-weight: 700;
}
.result {
  margin-top: 28rpx;
  padding: 28rpx;
  border-radius: 20rpx;
  background: #f8ebe4;
}
.result.ok {
  background: #e6f2ea;
  border: 2rpx solid #7fa67a;
}
.result.bad {
  background: #f8ebe4;
  border: 2rpx solid #c45c3e;
}
.result.warn {
  background: #fff4e5;
  border: 2rpx solid #e8a87c;
}
.rt {
  display: block;
  font-size: 30rpx;
  font-weight: 800;
  color: #1f1814;
  line-height: 1.4;
}
.ticket {
  margin-top: 16rpx;
  padding-top: 16rpx;
  border-top: 1rpx dashed rgba(43, 37, 32, 0.15);
}
.rd {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #5c574f;
}
.rd.strong {
  font-size: 28rpx;
  font-weight: 700;
  color: #1f1814;
}
.rd.type {
  color: #c45c3e;
  font-weight: 700;
}
.rd.mono {
  font-family: ui-monospace, Menlo, monospace;
  font-size: 22rpx;
}
.pass-tip {
  display: block;
  margin-top: 20rpx;
  font-size: 28rpx;
  font-weight: 800;
  color: #3d7a4a;
}
.fail-tip {
  display: block;
  margin-top: 20rpx;
  font-size: 26rpx;
  font-weight: 700;
  color: #c45c3e;
}
</style>
