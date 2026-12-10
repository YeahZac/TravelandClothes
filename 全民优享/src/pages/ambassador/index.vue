<template>
  <view class="page yx-safe-bottom">
    <view class="empty">
      <text class="et">推广数据门户已关闭</text>
      <text class="es">校园合伙人身份仍由运营后台标记；分成与结算请在运营台查看，小程序不再展示数据入口。</text>
      <button class="back" @click="goBack">返回</button>
    </view>
  </view>
</template>

<script setup>
import { onShow } from '@dcloudio/uni-app'
import { isCampusPartnerCendPortalEnabled } from '../../config/featureFlags.js'
import { usePageShare } from '../../utils/share.js'

usePageShare({ channel: 'share_mine' })

function goBack() {
  const pages = getCurrentPages()
  if (pages && pages.length > 1) {
    uni.navigateBack()
    return
  }
  uni.switchTab({ url: '/pages/mine/index' })
}

onShow(() => {
  // 门户关闭时不拉 dashboard / 不展示任何合伙人数据表
  if (!isCampusPartnerCendPortalEnabled()) return
  // 若日后重开门户，再恢复原大使页逻辑
})
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: linear-gradient(180deg, #f7efe6 0%, #fbf8f4 40%, #f4f0ea 100%);
  padding: 24rpx 28rpx 48rpx;
  box-sizing: border-box;
}
.empty {
  padding: 160rpx 40rpx;
  text-align: center;
}
.et {
  display: block;
  font-size: 32rpx;
  color: #3f3a36;
  font-weight: 700;
}
.es {
  display: block;
  margin-top: 16rpx;
  font-size: 24rpx;
  color: #9aa3b2;
  line-height: 1.6;
}
.back {
  margin-top: 48rpx;
  background: #3f3a36;
  color: #fff;
  border-radius: 999rpx;
  font-size: 28rpx;
}
</style>
