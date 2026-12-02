<template>
  <view class="page">
    <view class="tabs">
      <text class="t" :class="{ on: tab === 'mine' }" @click="tab = 'mine'">我创建的</text>
      <text class="t" :class="{ on: tab === 'audit' }" @click="openAudit">待审核</text>
    </view>

    <view v-if="tab === 'mine'">
      <view v-if="loading" class="tip">加载中…</view>
      <view v-else-if="!list.length" class="empty">还没有创建投票，去活动页创建一个吧</view>
      <view v-for="c in list" :key="c.id" class="card" @click="goHome(c.id)">
        <CmsImage class="cover" :src="c.coverUrl" mode="aspectFill" />
        <view class="body">
          <text class="title">{{ c.title }}</text>
          <text class="meta">{{ statusLab(c) }} · 报名{{ c.entryCount || 0 }} · 票{{ c.voteCount || 0 }}</text>
          <view class="ops" @click.stop>
            <button size="mini" @click="goHome(c.id)">打开</button>
            <button size="mini" @click="pickAudit(c)">审核投稿{{ c.pendingCount ? `(${c.pendingCount})` : '' }}</button>
          </view>
        </view>
      </view>
    </view>

    <view v-else>
      <view class="hint">当前活动：{{ auditTitle }}</view>
      <view v-if="!entries.length" class="empty">暂无待审投稿</view>
      <view v-for="e in entries" :key="e.id" class="entry">
        <CmsImage class="thumb" :src="e.coverUrl" mode="aspectFill" />
        <view class="emeta">
          <text class="ename">{{ e.entryNo }}号 {{ e.name }}</text>
          <text class="epriv" v-if="e.phone || e.wechat">手机 {{ e.phone || '—' }} · 微信 {{ e.wechat || '—' }}</text>
          <view class="eops">
            <button size="mini" type="primary" @click="audit(e.id, 'approved')">通过</button>
            <button size="mini" @click="audit(e.id, 'rejected')">拒绝</button>
          </view>
        </view>
      </view>
    </view>
    <LoginSheet />
  </view>
</template>

<script setup>
import { ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import CmsImage from '../../components/CmsImage.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import { auditVoteEntry, listMyVoteEntries, listMyVotes } from '../../api/vote.js'
import { requireAuth } from '../../utils/loginGate.js'

const tab = ref('mine')
const loading = ref(true)
const list = ref([])
const entries = ref([])
const auditId = ref(0)
const auditTitle = ref('')

function statusLab(c) {
  if (c.status === 'on') return c.phaseText || '已发布'
  if (c.status === 'off') return '已下架'
  return '草稿'
}

async function loadMine() {
  if (!requireAuth('/pages/vote/manage')) return
  loading.value = true
  try {
    const data = await listMyVotes({ page: 1, pageSize: 50 })
    list.value = (data && data.list) || []
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

async function pickAudit(c) {
  auditId.value = c.id
  auditTitle.value = c.title
  tab.value = 'audit'
  await loadEntries()
}

async function openAudit() {
  if (!auditId.value) {
    if (list.value[0]) pickAudit(list.value[0])
    else uni.showToast({ title: '请先选择一场活动', icon: 'none' })
    return
  }
  tab.value = 'audit'
  await loadEntries()
}

async function loadEntries() {
  try {
    const data = await listMyVoteEntries(auditId.value, { auditStatus: 'pending' })
    entries.value = (data && data.list) || []
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  }
}

async function audit(entryId, st) {
  try {
    await auditVoteEntry(entryId, st)
    uni.showToast({ title: st === 'approved' ? '已通过' : '已拒绝', icon: 'success' })
    loadEntries()
    loadMine()
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '操作失败', icon: 'none' })
  }
}

function goHome(id) {
  uni.navigateTo({ url: `/pages/vote/home?id=${id}` })
}

onShow(() => loadMine())
</script>

<style scoped>
.page { min-height: 100vh; background: #f5f6f8; padding-bottom: 40rpx; }
.tabs { display: flex; background: #fff; padding: 16rpx 24rpx; gap: 24rpx; }
.t { font-size: 28rpx; color: #888; padding-bottom: 8rpx; }
.t.on { color: #3b82f6; font-weight: 600; border-bottom: 4rpx solid #3b82f6; }
.tip, .empty { padding: 80rpx; text-align: center; color: #999; }
.card {
  margin: 20rpx 24rpx; background: #fff; border-radius: 16rpx; overflow: hidden;
}
.cover { width: 100%; height: 240rpx; display: block; background: #eee; }
.body { padding: 20rpx; }
.title { font-size: 30rpx; font-weight: 600; color: #111; }
.meta { display: block; margin-top: 8rpx; font-size: 24rpx; color: #888; }
.ops { display: flex; gap: 12rpx; margin-top: 16rpx; }
.hint { padding: 16rpx 24rpx; font-size: 24rpx; color: #666; }
.entry {
  display: flex; gap: 16rpx; margin: 12rpx 24rpx; padding: 16rpx; background: #fff; border-radius: 12rpx;
}
.thumb { width: 120rpx; height: 120rpx; border-radius: 8rpx; background: #eee; }
.emeta { flex: 1; min-width: 0; }
.ename { font-size: 28rpx; font-weight: 600; }
.epriv { display: block; font-size: 22rpx; color: #999; margin-top: 6rpx; }
.eops { display: flex; gap: 12rpx; margin-top: 12rpx; }
</style>
