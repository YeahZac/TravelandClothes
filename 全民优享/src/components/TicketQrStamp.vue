<template>
  <!--
    used/expired：居中盖章（票已失效，遮挡不影响可用扫码）
    pending：角落小章 + 不接收点击，避免挡住二维码识别区
  -->
  <view v-if="kind" class="stamp-layer" :class="kind" aria-hidden="true">
    <image class="stamp-img" :src="src" mode="aspectFit" />
  </view>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  /** used | expired | pending | '' */
  kind: { type: String, default: '' },
})

const SRC = {
  used: '/static/ui/stamps/stamp-used.png',
  expired: '/static/ui/stamps/stamp-expired.png',
  pending: '/static/ui/stamps/stamp-pending.png',
}

const src = computed(() => SRC[props.kind] || '')
</script>

<style scoped>
.stamp-layer {
  position: absolute;
  z-index: 2;
  pointer-events: none;
  display: flex;
  align-items: center;
  justify-content: center;
}
.stamp-layer.used,
.stamp-layer.expired {
  inset: 0;
  background: rgba(20, 16, 12, 0.28);
}
.stamp-layer.used .stamp-img,
.stamp-layer.expired .stamp-img {
  width: 72%;
  height: 72%;
  transform: rotate(-12deg);
  opacity: 0.92;
}
/* 待使用：右上角小章，避开码心，不影响扫码 */
.stamp-layer.pending {
  top: 0;
  right: 0;
  width: 34%;
  height: 34%;
  background: transparent;
}
.stamp-layer.pending .stamp-img {
  width: 100%;
  height: 100%;
  transform: rotate(8deg);
  opacity: 0.88;
}
</style>
