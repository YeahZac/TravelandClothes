<template>
  <view class="share-entry" @click="onShareHint">
    <text class="t">分享给好友，一起攒能量兑礼</text>
  </view>
</template>

<script setup>
function onShareHint() {
  uni.showToast({ title: '点右上角 · 转发给朋友', icon: 'none' })
}
</script>

<style scoped>
.share-entry {
  margin: 24rpx 0 8rpx;
  padding: 20rpx 24rpx;
  text-align: center;
}
.t {
  font-size: 22rpx;
  color: #9aa3b2;
}
</style>
