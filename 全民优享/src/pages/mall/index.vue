<template>
  <view class="page">
    <view class="body">
      <ModuleRenderer v-for="mod in modules" :key="mod.id" :mod="mod" />
    </view>
    <RewardPopup />
    <LoginSheet />
  </view>
</template>

<script setup>
import { computed } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import ModuleRenderer from '../../components/modules/ModuleRenderer.vue'
import RewardPopup from '../../components/RewardPopup.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import {
  pageModules,
  refreshAppConfigIfNeeded,
  refreshMallCatalog,
  pageTitle,
} from '../../store/appConfig.js'
import { syncTabBar } from '../../utils/tabbar.js'
import { reportTaskBrowse } from '../../utils/taskActionReport.js'
import { bindPullRefresh } from '../../utils/pullRefresh.js'
import { usePageShare } from '../../utils/share.js'

usePageShare({ channel: 'share_mall' })

const modules = computed(() => pageModules('mall'))

async function reloadMall() {
  await refreshAppConfigIfNeeded()
  await refreshMallCatalog({ force: true })
  uni.setNavigationBarTitle({ title: pageTitle('mall') || '商城' })
  syncTabBar(1)
}

onShow(async () => {
  await refreshAppConfigIfNeeded()
  // Tab 回访 90s 内不重打 catalog；下拉 force
  await refreshMallCatalog({ minIntervalMs: 90 * 1000 })
  uni.setNavigationBarTitle({ title: pageTitle('mall') || '商城' })
  syncTabBar(1)
  reportTaskBrowse('browse_mall')
})

bindPullRefresh(reloadMall)
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #fbf8f4;
  padding: 16rpx 32rpx 140rpx;
}
</style>
