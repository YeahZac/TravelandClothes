<template>
  <view class="page">
    <view class="sky" :style="{ paddingTop: statusBar + 'px' }">
      <view class="body">
        <ModuleRenderer v-for="mod in modules" :key="mod.id" :mod="mod" />
        <!-- #ifdef MP-WEIXIN -->
        <view class="ad-foot">
          <!-- unit-id 须字面量，勿 props 绑定 -->
          <ad-custom
            unit-id="adunit-186f7c784882352b"
            @load="onTaskAdLoad"
            @error="onTaskAdError"
            @close="onTaskAdClose"
          />
        </view>
        <!-- #endif -->
      </view>
    </view>
    <RewardPopup />
    <LoginSheet />
  </view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import ModuleRenderer from '../../components/modules/ModuleRenderer.vue'
import RewardPopup from '../../components/RewardPopup.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import { pageModules, refreshAppConfigIfNeeded, loadAppConfig } from '../../store/appConfig.js'
import { syncTabBar } from '../../utils/tabbar.js'
import { usePageShare } from '../../utils/share.js'
import { getStatusBarHeight } from '../../utils/systemInfo.js'
import { bindPullRefresh } from '../../utils/pullRefresh.js'

usePageShare({ channel: 'share_energy' })

const statusBar = ref(getStatusBarHeight(20))

const modules = computed(() => pageModules('energy'))

function onTaskAdLoad() {
  console.log('[ad] energy tab custom load')
}
function onTaskAdError(err) {
  console.error('[ad] energy tab custom error', err)
}
function onTaskAdClose() {
  console.log('[ad] energy tab custom close')
}

onShow(async () => {
  await refreshAppConfigIfNeeded()
  syncTabBar(3)
})

bindPullRefresh(async () => {
  // 下拉强制 bootstrap，并驱动页内模块重拉
  await loadAppConfig(true)
  syncTabBar(3)
})
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: var(--paper);
  padding-bottom: 140rpx;
}
.sky {
  min-height: 640rpx;
  background: linear-gradient(180deg, #eef6ea 0%, #f7f1ea 48%, var(--paper) 78%);
}
.body {
  padding: 16rpx var(--page-x) 32rpx;
  display: flex;
  flex-direction: column;
  gap: var(--mod-gap);
}
.ad-foot {
  margin-top: 8rpx;
  margin-bottom: 24rpx;
}
</style>
