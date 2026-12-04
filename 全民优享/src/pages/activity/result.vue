<template>
  <view class="page" v-if="reg">
    <view class="status" :class="statusTone">
      <text class="check">{{ statusIcon }}</text>
      <text class="st">{{ statusText }}</text>
    </view>
    <view class="card">
      <text class="title">{{ reg.activityTitle }}</text>
      <text class="line">⏱ {{ reg.timeText }}</text>
      <text class="line">📍 {{ reg.address }}</text>
      <text class="line">票种 {{ reg.ticketTypeLabel || (reg.isGroup ? '团购票' : '普通票') }} · {{ reg.ticketNames }} ×{{ reg.qty }}</text>
      <text v-if="reg.isGroup && reg.remainingQty > 0 && reg.verifiedQty > 0" class="line remain">剩余未核验 {{ reg.remainingQty }} 张</text>
      <text class="price">{{ reg.priceText }}</text>
      <view class="audit-box">
        <text class="audit-lab">审核状态</text>
        <text class="audit-val">{{ auditText }}</text>
        <text v-if="refundText" class="refund">{{ refundText }}</text>
      </view>
      <view class="acts">
        <button v-if="needPay" class="pay" :loading="paying" @click="retryPay">去支付</button>
        <button class="ghost" open-type="share">邀请好友</button>
      </view>
    </view>

    <view
      v-if="showPassQr"
      class="qr-box pass-box"
      :class="{ muted: stampKind === 'used' || stampKind === 'expired' }"
    >
      <text class="pass-t">{{ reg.isGroup ? '入场电子票 · 团购票' : '入场电子票' }}</text>
      <swiper
        v-if="passList.length > 1"
        class="pass-swiper"
        :current="passIndex"
        @change="onPassSwipe"
      >
        <swiper-item v-for="(p, i) in passList" :key="p.ticketNo || i">
          <view class="pass-slide">
            <text class="pass-idx">{{ i + 1 }} / {{ passList.length }}</text>
            <view class="qr-frame">
              <image class="qr" :src="p.qrImageUrl" mode="aspectFit" show-menu-by-longpress />
              <TicketQrStamp :kind="unitStamp(p)" />
            </view>
            <text class="qn">票号 {{ p.ticketNo }}</text>
            <text class="qh">{{ unitHint(p) }}</text>
          </view>
        </swiper-item>
      </swiper>
      <view v-else>
        <view class="qr-frame">
          <image class="qr" :src="(passList[0] && passList[0].qrImageUrl) || reg.qrImageUrl" mode="aspectFit" show-menu-by-longpress />
          <TicketQrStamp :kind="stampKind" />
        </view>
        <text class="qn">票号 {{ (passList[0] && passList[0].ticketNo) || reg.ticketNo }}</text>
        <text v-if="stampKind === 'used' && reg.verifiedAt" class="verified-tip date">{{
          formatVerifiedAt(reg.verifiedAt)
        }}</text>
        <text class="qh">{{ passHint }}</text>
      </view>
    </view>

    <view
      v-else-if="showSuccessOnly"
      class="success-only"
    >
      <text class="success-t">报名成功</text>
      <text class="success-s">本场活动无需现场扫码验票，请按活动通知准时参加</text>
    </view>

    <view v-if="reg.contactQrUrl && !isRejected && !needPay" class="qr-box">
      <image class="qr" :src="reg.contactQrUrl" mode="aspectFit" show-menu-by-longpress />
      <text class="qn">{{ reg.contactName }}</text>
      <text class="qh">{{ reg.contactHint || '联系我们了解更多' }}</text>
      <button class="save" @click="saveQr">下载保存</button>
    </view>

    <view class="rec-h"><text class="line" /><text>为你推荐</text><text class="line" /></view>
    <view
      v-for="item in recommend"
      :key="item.id"
      class="rec-row"
      @click="go(item.id)"
    >
      <view class="thumb-wrap">
        <CmsImage class="thumb" :src="item.coverUrl" mode="aspectFill" :show-placeholder="true" />
      </view>
      <view class="m">
        <text class="t">{{ item.title }}</text>
        <text class="l">{{ item.dateText }}</text>
        <text class="p">{{ item.priceText }}</text>
      </view>
    </view>
  </view>
  <view v-else class="tip">{{ err || '加载中…' }}</view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { request } from '../../api/request.js'
import { payOrder } from '../../store/order.js'
import { usePageShare } from '../../utils/share.js'
import CmsImage from '../../components/CmsImage.vue'
import TicketQrStamp from '../../components/TicketQrStamp.vue'

function formatVerifiedAt(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return s.replace('T', ' ').slice(0, 19)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const reg = ref(null)
const recommend = ref([])
const err = ref('')
const paying = ref(false)
const passIndex = ref(0)
let regId = 0

const passList = computed(() => {
  const r = reg.value
  if (!r) return []
  if (Array.isArray(r.passes) && r.passes.length) return r.passes
  if (r.qrImageUrl) {
    return [
      {
        ticketNo: r.ticketNo,
        qrImageUrl: r.qrImageUrl,
        status: r.verifyStatus,
        stamp: r.stamp,
        statusLabel: r.statusLabel,
      },
    ]
  }
  return []
})

function onPassSwipe(e) {
  passIndex.value = Number(e && e.detail && e.detail.current) || 0
}

function unitStamp(p) {
  if (!p) return ''
  if (p.stamp) return p.stamp
  if (p.status === 'used') return 'used'
  if (p.status === 'expired') return 'expired'
  return stampKind.value
}

function unitHint(p) {
  if (!p) return ''
  if (p.status === 'used') return '该张已核验'
  if (p.statusLabel) return p.statusLabel
  return passHint.value
}

const needPay = computed(
  () =>
    !!(
      reg.value &&
      (reg.value.needWxPay ||
        (Number(reg.value.payCashCent) > 0 &&
          (reg.value.payStatus === 'unpaid' || reg.value.payStatus === 'prepay')))
    )
)
const isRejected = computed(() => reg.value && reg.value.auditStatus === 'rejected')
const needQrVerify = computed(() => {
  if (!reg.value) return true
  return reg.value.needQrVerify !== false && reg.value.needQrVerify !== 0
})
const showPassQr = computed(
  () =>
    !!(
      needQrVerify.value &&
      reg.value &&
      reg.value.qrImageUrl &&
      !isRejected.value &&
      !needPay.value &&
      reg.value.auditStatus !== 'pending'
    )
)
const showSuccessOnly = computed(
  () =>
    !!(
      !needQrVerify.value &&
      reg.value &&
      !isRejected.value &&
      !needPay.value &&
      reg.value.auditStatus !== 'pending' &&
      reg.value.payStatus !== 'cancelled'
    )
)
const stampKind = computed(() => {
  const r = reg.value
  if (!r) return ''
  if (r.stamp) return r.stamp
  if (r.verified || r.verifyStatus === 'used') return 'used'
  if (r.verifyStatus === 'expired') return 'expired'
  const win = r.passWindow || ''
  if (win === 'after') return 'expired'
  if (win === 'before') return 'pending'
  return ''
})
const passHint = computed(() => {
  const r = reg.value
  if (!r) return ''
  if (r.passHint) return r.passHint
  if (stampKind.value === 'used') return '该票已使用，不能再次入场'
  if (stampKind.value === 'expired') return '该票已过期（不可用）'
  if (stampKind.value === 'pending') return '活动尚未开始 · 待使用'
  return '请向验票员出示此码'
})
const statusTone = computed(() => {
  if (!reg.value) return ''
  if (needPay.value || reg.value.payStatus === 'cancelled') return 'warn'
  if (reg.value.auditStatus === 'pending') return 'warn'
  if (reg.value.auditStatus === 'rejected') return 'bad'
  return 'ok'
})
const statusIcon = computed(() => {
  if (!reg.value) return ''
  if (needPay.value) return '¥'
  if (reg.value.payStatus === 'cancelled') return '×'
  if (reg.value.auditStatus === 'pending') return '…'
  if (reg.value.auditStatus === 'rejected') return '!'
  return '✓'
})
const statusText = computed(() => {
  if (!reg.value) return ''
  return reg.value.statusLabel || ({
    pending: '待审核',
    rejected: '未通过',
    approved: '报名成功',
    none: '报名成功',
  })[reg.value.auditStatus] || '报名成功'
})
const auditText = computed(() => {
  if (!reg.value) return ''
  if (needPay.value) return '订单待支付，支付完成后报名生效'
  if (reg.value.payStatus === 'cancelled') return '报名已取消'
  if (reg.value.auditStatus === 'pending') return '主办方审核中，请留意结果通知'
  if (reg.value.auditStatus === 'rejected') return '审核未通过'
  if (reg.value.auditStatus === 'approved' || reg.value.auditStatus === 'none') return '已通过'
  return String(reg.value.auditStatus || '—')
})
const refundText = computed(() => {
  if (!reg.value || reg.value.auditStatus !== 'rejected') return ''
  if (!(Number(reg.value.payCashCent) > 0)) return ''
  const st = reg.value.refundStatus || reg.value.payStatus
  if (st === 'success' || st === 'refunded' || reg.value.payStatus === 'refunded') {
    const yuan = ((Number(reg.value.refundCent) || Number(reg.value.payCashCent) || 0) / 100).toFixed(2)
    return `已原路退款 ¥${yuan}`
  }
  if (st === 'processing') return '退款处理中，请稍后在微信支付查看'
  return '退款处理中或稍后到账'
})

usePageShare({
  title: () => (reg.value && reg.value.activityTitle) || '活动报名',
})

function go(id) {
  uni.redirectTo({ url: `/pages/activity/detail?id=${id}` })
}
async function retryPay() {
  if (!reg.value || !reg.value.orderNo || paying.value) return
  paying.value = true
  try {
    const paid = await payOrder(reg.value.orderNo)
    if (!paid || paid.ok === false) throw new Error((paid && paid.msg) || '支付未完成')
    uni.showToast({ title: '支付成功', icon: 'success' })
    await load()
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '支付失败', icon: 'none' })
    await load()
  } finally {
    paying.value = false
  }
}
function saveQr() {
  const url = reg.value && reg.value.contactQrUrl
  if (!url) return
  uni.downloadFile({
    url,
    success: (res) => {
      uni.saveImageToPhotosAlbum({
        filePath: res.tempFilePath,
        success: () => uni.showToast({ title: '已保存', icon: 'success' }),
        fail: () => uni.showToast({ title: '请授权相册后重试', icon: 'none' }),
      })
    },
    fail: () => uni.showToast({ title: '下载失败', icon: 'none' }),
  })
}

async function load() {
  if (!regId) return
  try {
    const data = await request(`/api/traffic/v1/activity-registrations/${regId}`, {
      method: 'GET',
      noCache: true,
    })
    reg.value = data.registration
    if (reg.value && reg.value.activityId) {
      try {
        const d2 = await request(`/api/traffic/v1/activities/${reg.value.activityId}`, {
          method: 'GET',
          noCache: true,
        })
        recommend.value = d2.recommend || []
      } catch (_) {
        recommend.value = []
      }
    }
  } catch (e) {
    err.value = (e && e.message) || '加载失败'
  }
}

onLoad(async (q) => {
  regId = Number((q && q.id) || 0)
  if (!regId) {
    err.value = '缺少报名 id'
    return
  }
  await load()
})
onShow(() => {
  if (regId) load()
})
</script>

<style scoped>
.page { min-height: 100vh; background: #fff; padding: 32rpx 28rpx 60rpx; }
.status { text-align: center; margin-bottom: 20rpx; }
.check {
  display: inline-flex; width: 56rpx; height: 56rpx; border-radius: 50%;
  background: #00b37a; color: #fff; align-items: center; justify-content: center;
  font-size: 32rpx; margin-right: 10rpx; vertical-align: middle;
}
.status.warn .check { background: #d97706; }
.status.bad .check { background: #e5484d; }
.st { font-size: 36rpx; font-weight: 750; vertical-align: middle; }
.card { background: #f7f8fa; border-radius: 16rpx; padding: 24rpx; }
.title { display: block; font-size: 32rpx; font-weight: 750; color: #111; }
.line { display: block; margin-top: 10rpx; font-size: 26rpx; color: #666; }
.price { display: block; margin-top: 16rpx; font-size: 36rpx; font-weight: 750; color: #00b37a; }
.audit-box {
  margin-top: 18rpx; padding: 16rpx; border-radius: 12rpx; background: #fff;
  border: 1px solid #eee;
}
.audit-lab { display: block; font-size: 22rpx; color: #999; }
.audit-val { display: block; margin-top: 6rpx; font-size: 28rpx; font-weight: 700; color: #222; }
.refund { display: block; margin-top: 8rpx; font-size: 24rpx; color: #00b37a; }
.acts { margin-top: 18rpx; display: flex; gap: 12rpx; }
.pay {
  flex: 1; height: 72rpx; line-height: 72rpx; border-radius: 999rpx;
  background: #00b37a; color: #fff; font-size: 26rpx; font-weight: 700; border: none;
}
.ghost {
  flex: 1; height: 72rpx; line-height: 72rpx; border-radius: 999rpx;
  background: #fff; border: 1px solid #ddd; font-size: 26rpx; color: #333;
}
.success-only {
  margin-top: 36rpx; padding: 40rpx 28rpx; text-align: center;
  background: #f0fdf6; border-radius: 20rpx;
}
.success-t { display: block; font-size: 34rpx; font-weight: 800; color: #00b37a; }
.success-s { display: block; margin-top: 12rpx; font-size: 24rpx; color: #6b7280; line-height: 1.5; }
.qr-box { margin-top: 36rpx; text-align: center; }
.pass-box { padding: 28rpx 20rpx; background: #f8faf8; border-radius: 20rpx; }
.pass-box.muted .qr { opacity: 0.55; filter: grayscale(0.7); }
.pass-t { display: block; font-size: 28rpx; font-weight: 800; color: #1a1a1a; margin-bottom: 12rpx; }
.remain { color: #c45c3e !important; font-weight: 650; }
.pass-swiper { height: 480rpx; }
.pass-slide { text-align: center; padding: 0 12rpx; }
.pass-idx {
  display: block; margin-bottom: 10rpx; font-size: 26rpx; font-weight: 700; color: #666;
}
.qr-frame {
  position: relative;
  width: 280rpx;
  height: 280rpx;
  margin: 0 auto;
  background: #fff;
  border-radius: 12rpx;
  overflow: hidden;
}
.verified-tip {
  display: block; margin-top: 16rpx; font-size: 34rpx; font-weight: 800; color: #e5484d;
}
.verified-tip.date { margin-top: 8rpx; font-size: 28rpx; }
.qr { width: 280rpx; height: 280rpx; background: #f3f3f3; display: block; }
.qn { display: block; margin-top: 12rpx; font-weight: 700; }
.qh { display: block; margin-top: 6rpx; color: #999; font-size: 24rpx; }
.save {
  margin-top: 16rpx; width: 60%; height: 72rpx; line-height: 72rpx;
  border-radius: 999rpx; background: #111; color: #fff; font-size: 26rpx; border: none;
}
.rec-h {
  margin: 40rpx 0 16rpx; display: flex; align-items: center; gap: 16rpx;
  color: #999; font-size: 24rpx; justify-content: center;
}
.rec-h .line { flex: 1; height: 1px; background: #eee; margin: 0; }
.rec-row { display: flex; gap: 16rpx; padding: 16rpx 0; border-bottom: 1px solid #f2f2f2; }
.thumb-wrap { width: 160rpx; height: 108rpx; border-radius: 10rpx; overflow: hidden; background: #eee; flex-shrink: 0; }
.thumb { width: 160rpx; height: 108rpx; }
.m { flex: 1; min-width: 0; }
.t { font-size: 28rpx; font-weight: 700; color: #222; }
.l, .p { display: block; margin-top: 6rpx; font-size: 24rpx; color: #888; }
.p { color: #00b37a; font-weight: 700; }
.tip { padding: 80rpx; text-align: center; color: #999; }
</style>
