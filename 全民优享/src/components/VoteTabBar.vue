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
  themeColor: { type: String, default: '#D83068' },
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
  display: flex; align-items: center; gap: 16rpx;
  padding: 12rpx 24rpx calc(12rpx + env(safe-area-inset-bottom));
  background: #fff; border-top: 1px solid var(--line, #eae0d5); z-index: 20;
  min-height: 112rpx; box-sizing: border-box;
}
.tabs { flex: 1; display: flex; align-items: center; justify-content: space-around; }
.item { display: flex; flex-direction: column; align-items: center; min-width: 88rpx; color: var(--ink-3, #a89b91); }
.item.on { color: v-bind(themeColor); }
.ico { font-size: 32rpx; line-height: 1; }
.lab { font-size: 22rpx; margin-top: 6rpx; }
.plus {
  width: 80rpx; height: 80rpx; border-radius: 50%;
  background: v-bind(themeColor); color: #fff;
  display: flex; align-items: center; justify-content: center;
  margin: 0 8rpx; box-shadow: 0 8rpx 20rpx rgba(216,48,104,.28);
}
.plus-t { font-size: 48rpx; line-height: 1; font-weight: 300; }
.share {
  margin: 0; padding: 0 32rpx; height: 72rpx; line-height: 72rpx;
  border-radius: 999rpx; background: v-bind(themeColor); color: #fff;
  font-size: 28rpx; border: none;
}
.share::after { border: none; }
</style>
