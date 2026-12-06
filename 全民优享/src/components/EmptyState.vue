<template>
  <view class="empty-state" :class="[`tone-${tone}`]">
    <image class="illu" src="/static/ui/empty-mascot.jpg" mode="aspectFit" />
    <text class="title">{{ titleText }}</text>
    <text v-if="descText" class="desc">{{ descText }}</text>
    <button v-if="actionLabel" class="action" size="mini" @click="onAction">{{ actionLabel }}</button>
    <slot />
  </view>
</template>

<script setup>
import { computed } from 'vue'

/**
 * scene 预设：
 * empty | network | error | search | activity | vote | entries | rank | order | records | address | cart | content
 */
const props = defineProps({
  scene: { type: String, default: 'empty' },
  title: { type: String, default: '' },
  desc: { type: String, default: '' },
  actionText: { type: String, default: '' },
  showAction: { type: Boolean, default: true },
})

const emit = defineEmits(['action'])

const PRESETS = {
  empty: {
    title: '这里还空空的',
    desc: '过一会儿再来看看吧',
    action: '',
    tone: 'soft',
  },
  network: {
    title: '网络开小差了',
    desc: '请检查网络后重试',
    action: '重新加载',
    tone: 'warn',
  },
  error: {
    title: '加载出了点问题',
    desc: '别着急，点一下再试一次',
    action: '重新加载',
    tone: 'warn',
  },
  search: {
    title: '没有找到相关内容',
    desc: '换个关键词试试',
    action: '',
    tone: 'soft',
  },
  activity: {
    title: '暂无活动',
    desc: '新活动上架后会出现在这里',
    action: '',
    tone: 'soft',
  },
  vote: {
    title: '暂无投票活动',
    desc: '右下角点「创建投票」发起一场吧',
    action: '',
    tone: 'soft',
  },
  mineVote: {
    title: '还没有创建过投票',
    desc: '去活动页投票栏目，点右下角创建',
    action: '去创建',
    tone: 'soft',
  },
  entries: {
    title: '还没有选手报名',
    desc: '开放报名后，选手会出现在这里',
    action: '',
    tone: 'soft',
  },
  rank: {
    title: '暂无排名',
    desc: '有人投票后，排行榜就会热闹起来',
    action: '',
    tone: 'soft',
  },
  order: {
    title: '暂无订单',
    desc: '商城购买或兑礼后会出现在这里',
    action: '',
    tone: 'soft',
  },
  records: {
    title: '暂无记录',
    desc: '中奖、兑礼记录会显示在这里',
    action: '',
    tone: 'soft',
  },
  address: {
    title: '还没有收货地址',
    desc: '兑礼前先添加一个常用地址',
    action: '去添加',
    tone: 'soft',
  },
  cart: {
    title: '购物车空空的',
    desc: '去商城逛逛，挑点喜欢的',
    action: '去逛逛',
    tone: 'soft',
  },
  content: {
    title: '内容暂时看不到',
    desc: '可能已下架或网络不稳定',
    action: '重新加载',
    tone: 'warn',
  },
  audit: {
    title: '暂无待审投稿',
    desc: '有新投稿时会显示在这里',
    action: '',
    tone: 'soft',
  },
}

const preset = computed(() => PRESETS[props.scene] || PRESETS.empty)
const titleText = computed(() => props.title || preset.value.title)
const descText = computed(() => (props.desc !== '' ? props.desc : preset.value.desc))
const actionLabel = computed(() => {
  if (!props.showAction) return ''
  if (props.actionText) return props.actionText
  return preset.value.action || ''
})
const tone = computed(() => preset.value.tone || 'soft')

function onAction() {
  emit('action')
}
</script>

<style scoped>
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 72rpx 48rpx 96rpx;
  box-sizing: border-box;
  min-height: 520rpx;
}
.illu {
  width: 360rpx;
  height: 360rpx;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 16rpx 40rpx rgba(43, 37, 32, 0.08);
}
.title {
  margin-top: 36rpx;
  font-size: 32rpx;
  font-weight: 700;
  color: var(--ink, #2b2520);
  text-align: center;
  line-height: 1.4;
}
.desc {
  margin-top: 12rpx;
  font-size: 26rpx;
  color: var(--ink-2, #6e6258);
  text-align: center;
  line-height: 1.55;
  max-width: 520rpx;
}
.action {
  margin-top: 36rpx;
  min-width: 220rpx;
  height: 72rpx;
  line-height: 72rpx;
  padding: 0 36rpx;
  border-radius: 999rpx;
  background: var(--accent, #d83068);
  color: #fff;
  font-size: 28rpx;
  font-weight: 600;
  border: none;
}
.action::after { border: none; }
.tone-warn .illu {
  box-shadow: 0 16rpx 40rpx rgba(194, 58, 42, 0.08);
}
</style>
