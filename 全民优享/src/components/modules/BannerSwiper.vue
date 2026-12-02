<template>
  <swiper
    v-if="items.length"
    class="banner"
    circular
    autoplay
    :interval="4000"
    indicator-dots
    indicator-color="rgba(255,255,255,.35)"
    indicator-active-color="#ffffff"
  >
    <swiper-item
      v-for="item in items"
      :key="item.id"
      @click="openLink(item.linkKey || item.link)"
    >
      <view class="card">
        <CmsImage
          class="bg"
          :src="item.imageUrl"
          mode="aspectFill"
          :show-placeholder="false"
        />
      </view>
    </swiper-item>
  </swiper>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { openLink } from '../../utils/navigate.js'
import { prefetchImages } from '../../utils/cloudImage.js'
import { listBanners } from '../../api/banners.js'
import CmsImage from '../CmsImage.vue'

const props = defineProps({ mod: Object })

const liveItems = ref([])

function usableImage(url) {
  const u = String(url || '').trim()
  if (!u) return false
  // 壳层种子 /static/ui/banner-*.png 多数已不进包，会露出色调底造成「空白」
  if (u.startsWith('/static/')) return false
  return true
}

function normalizeList(list) {
  return (list || [])
    .filter((it) => it && usableImage(it.imageUrl))
    .map((it) => ({
      id: it.id,
      title: it.title || '',
      sub: it.sub || '',
      imageUrl: String(it.imageUrl || '').trim(),
      tone: it.tone || 'orange',
      linkKey: it.linkKey || it.link || '',
    }))
}

function inferPageKey(mod) {
  const pk = mod && mod.payload && mod.payload.pageKey
  if (pk) return String(pk).trim()
  const id = String((mod && mod.id) || '')
  if (/mall/i.test(id)) return 'mall'
  if (/activ/i.test(id)) return 'activity'
  return 'home'
}

const pageKey = computed(() => inferPageKey(props.mod))

const fallbackItems = computed(() =>
  normalizeList((props.mod && props.mod.payload && props.mod.payload.items) || [])
)

const items = computed(() => {
  const live = normalizeList(liveItems.value)
  return live.length ? live : fallbackItems.value
})

async function refreshLive() {
  const key = pageKey.value
  try {
    const data = await listBanners(key)
    liveItems.value = (data && data.list) || []
  } catch (_) {
    liveItems.value = []
  }
}

watch(
  pageKey,
  () => {
    refreshLive()
  },
  { immediate: true }
)

watch(
  items,
  (list) => {
    prefetchImages((list || []).map((i) => i.imageUrl).filter(Boolean))
  },
  { immediate: true }
)
</script>

<style scoped>
.banner {
  height: 280rpx;
  width: 100%;
}
.card {
  position: relative;
  height: 280rpx;
  border-radius: 28rpx;
  overflow: hidden;
  background: #dfe5ee;
}
.bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
</style>
