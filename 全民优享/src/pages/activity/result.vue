<template>
  <view class="page" v-if="reg">
    <view class="status">
      <text class="check">✓</text>
      <text class="st">{{ statusText }}</text>
    </view>
    <view class="card">
      <text class="title">{{ reg.activityTitle }}</text>
      <text class="line">⏱ {{ reg.timeText }}</text>
      <text class="line">📍 {{ reg.address }}</text>
      <text class="price">{{ reg.priceText }}</text>
      <view class="acts">
        <button class="ghost" open-type="share">邀请好友</button>
        <view class="ghost disabled">{{ auditText }}</view>
      </view>
    </view>

    <view v-if="reg.contactQrUrl" class="qr-box">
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
      <image class="thumb" :src="item.coverUrl" mode="aspectFill" />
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
import { onLoad } from '@dcloudio/uni-app'
import { request } from '../../api/request.js'
import { usePageShare } from '../../utils/share.js'

const reg = ref(null)
const recommend = ref([])
const err = ref('')

const statusText = computed(() => {
  if (!reg.value) return ''
  if (reg.value.auditStatus === 'pending') return '待审核!'
  if (reg.value.auditStatus === 'rejected') return '未通过'
  return '报名成功!'
})
const auditText = computed(() => {
  if (!reg.value) return ''
  if (reg.value.auditStatus === 'pending') return '正在审核中'
  if (reg.value.auditStatus === 'rejected') return '审核未通过'
  return '已通过'
})

usePageShare({
  title: () => (reg.value && reg.value.activityTitle) || '活动报名',
})

function go(id) {
  uni.redirectTo({ url: `/pages/activity/detail?id=${id}` })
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

onLoad(async (q) => {
  const id = Number((q && q.id) || 0)
  if (!id) {
    err.value = '缺少报名 id'
    return
  }
  try {
    const data = await request({ url: `/api/traffic/v1/activity-registrations/${id}`, method: 'GET' })
    reg.value = data.registration
    if (reg.value && reg.value.activityId) {
      const d2 = await request({ url: `/api/traffic/v1/activities/${reg.value.activityId}`, method: 'GET' })
      recommend.value = d2.recommend || []
    }
  } catch (e) {
    err.value = (e && e.message) || '加载失败'
  }
})
</script>

<style scoped>
.page { min-height: 100vh; background: #fff; padding: 32rpx 28rpx 60rpx; }
.status { text-align: center; margin-bottom: 20rpx; }
.check {
  display: inline-flex; width: 56rpx; height: 56rpx; border-radius: 50%;
  background: #00b37a; color: #fff; align-items: center; justify-content: center;
  font-size: 32rpx; margin-right: 10rpx;
}
.st { font-size: 36rpx; font-weight: 750; color: #00b37a; vertical-align: middle; }
.card {
  background: #fff; border-radius: 16rpx; padding: 24rpx;
  box-shadow: 0 8rpx 28rpx rgba(0,0,0,.06); border: 1px solid #f0f0f0;
}
.title { display: block; font-size: 30rpx; font-weight: 700; color: #222; }
.line { display: block; margin-top: 10rpx; font-size: 24rpx; color: #666; }
.price { display: block; margin-top: 16rpx; font-size: 40rpx; font-weight: 750; color: #111; }
.acts { margin-top: 20rpx; display: flex; border-top: 1px solid #f0f0f0; }
.ghost {
  flex: 1; height: 80rpx; line-height: 80rpx; background: transparent; border: none;
  font-size: 26rpx; color: #333; text-align: center;
}
.ghost.disabled { color: #00b37a; }
.qr-box { margin-top: 36rpx; text-align: center; }
.qr { width: 280rpx; height: 280rpx; background: #f7f7f7; }
.qn { display: block; margin-top: 12rpx; font-size: 26rpx; color: #333; }
.qh { display: block; margin-top: 6rpx; font-size: 22rpx; color: #999; }
.save {
  margin-top: 20rpx; width: 80%; height: 80rpx; line-height: 80rpx; border-radius: 999rpx;
  background: #00b37a; color: #fff; font-weight: 700; border: none;
}
.rec-h { margin: 40rpx 0 16rpx; display: flex; align-items: center; gap: 16rpx; color: #999; font-size: 24rpx; }
.rec-h .line { flex: 1; height: 1px; background: #eee; }
.rec-row { display: flex; gap: 16rpx; padding: 16rpx 0; border-bottom: 1px solid #f3f3f3; }
.thumb { width: 180rpx; height: 120rpx; border-radius: 10rpx; background: #eee; }
.m { flex: 1; min-width: 0; }
.t { font-size: 28rpx; font-weight: 650; color: #222; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.l { display: block; margin-top: 6rpx; font-size: 22rpx; color: #888; }
.p { display: block; margin-top: 8rpx; color: #00b37a; font-weight: 700; }
.tip { padding: 80rpx; text-align: center; color: #999; }
</style>
