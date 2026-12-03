<template>
  <view class="yx-page page yx-safe-bottom">
    <view class="card">
      <text class="h">活动验票</text>
      <text class="sub">扫用户报名电子票二维码，核对真伪与有效性</text>
      <text class="note">今日（东八区）：{{ today || '—' }} · 通过后可放行；作废后为已使用不可再进。</text>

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
      <button class="yx-btn void" :loading="busy" :disabled="!currentActivity" @click="confirmVoid">标记已使用</button>
    </view>

    <view v-if="last" class="result" :class="resultClass">
      <text class="rt">{{ last.msg }}</text>
      <view v-if="last.ticket" class="ticket">
        <text class="rd strong">{{ last.ticket.activityTitle || last.ticket.ticketNames || '活动票' }}</text>
        <text class="rd">票种 · {{ last.ticket.ticketNames || '—' }} ×{{ last.ticket.qty || 1 }}</text>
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

const activityNames = computed(() => activities.value.map((a) => a.title || `活动#${a.id}`))
const currentActivity = computed(() => activities.value[actIndex.value] || null)

const resultClass = computed(() => {
  if (!last.value) return ''
  if (last.value.ok && last.value.invalidated) return 'warn'
  if (last.value.ok) return 'ok'
  return 'bad'
})

function onPickAct(e) {
  actIndex.value = Number(e.detail.value) || 0
  last.value = null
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

async function doVerify(raw, invalidate = false) {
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
    const data = await request('/api/traffic/v1/activity/verify', {
      method: 'POST',
      data: { code: c, activityId: act.id, invalidate: !!invalidate },
    })
    last.value = {
      ok: !!(data && data.ok),
      msg: (data && data.msg) || (invalidate ? '已处理' : '已查验'),
      ticket: data && data.ticket,
      invalidated: !!(data && data.invalidated),
      code: data && data.code,
    }
    uni.showToast({
      title: last.value.msg,
      icon: last.value.ok ? 'success' : 'none',
      duration: 2500,
    })
    if (invalidate && last.value.ok) code.value = ''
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
      doVerify(raw, false)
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
  doVerify(code.value, !!invalidate)
}

function confirmVoid() {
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
