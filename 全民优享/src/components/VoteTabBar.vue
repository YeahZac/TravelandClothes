<template>
  <view class="bar safe-pad">
    <view class="tabs">
      <view class="item" :class="{ on: active === 'home' }" @click="go('home')">
        <text class="ico">⌂</text>
        <text class="lab">首页</text>
      </view>
      <view class="item" :class="{ on: active === 'rank' }" @click="go('rank')">
        <text class="ico">☰</text>
        <text class="lab">排名</text>
      </view>
      <view v-if="showPlus" class="plus" @click="onPlus">
        <text class="plus-t">+</text>
      </view>
      <view class="item" :class="{ on: active === 'detail' }" @click="go('detail')">
        <text class="ico">ⓘ</text>
        <text class="lab">详情</text>
      </view>
    </view>
    <button class="share" open-type="share">分享</button>
  </view>
</template>

<script setup>
const props = defineProps({
  campaignId: { type: [Number, String], required: true },
  active: { type: String, default: 'home' },
  showPlus: { type: Boolean, default: false },
  themeColor: { type: String, default: '#3B82F6' },
})

const emit = defineEmits(['plus'])

function go(tab) {
  if (tab === props.active) return
  const id = props.campaignId
  const map = {
    home: `/pages/vote/home?id=${id}`,
    rank: `/pages/vote/rank?id=${id}`,
    detail: `/pages/vote/detail?id=${id}`,
  }
  uni.redirectTo({ url: map[tab] })
}

function onPlus() {
  emit('plus')
}
</script>

<style scoped>
.bar {
  position: fixed; left: 0; right: 0; bottom: 0;
  display: flex; align-items: center; gap: 12rpx;
  padding: 12rpx 20rpx calc(12rpx + env(safe-area-inset-bottom));
  background: #fff; border-top: 1px solid #eee; z-index: 20;
}
.tabs { flex: 1; display: flex; align-items: center; justify-content: space-around; }
.item { display: flex; flex-direction: column; align-items: center; min-width: 80rpx; color: #888; }
.item.on { color: v-bind(themeColor); }
.ico { font-size: 28rpx; line-height: 1; }
.lab { font-size: 20rpx; margin-top: 4rpx; }
.plus {
  width: 72rpx; height: 72rpx; border-radius: 50%;
  background: v-bind(themeColor); color: #fff;
  display: flex; align-items: center; justify-content: center;
  margin: 0 8rpx; box-shadow: 0 6rpx 16rpx rgba(59,130,246,.35);
}
.plus-t { font-size: 44rpx; line-height: 1; font-weight: 300; }
.share {
  margin: 0; padding: 0 28rpx; height: 64rpx; line-height: 64rpx;
  border-radius: 999rpx; background: v-bind(themeColor); color: #fff;
  font-size: 26rpx; border: none;
}
.share::after { border: none; }
</style>
