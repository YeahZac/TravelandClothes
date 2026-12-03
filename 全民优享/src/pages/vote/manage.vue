<template>
  <view class="page">
    <view class="tabs">
      <text class="t" :class="{ on: tab === 'mine' }" @click="tab = 'mine'">我创建的</text>
      <text class="t" :class="{ on: tab === 'audit' }" @click="openAudit">待审核</text>
    </view>

    <view v-if="tab === 'mine'">
      <view v-if="loading" class="tip">加载中…</view>
      <EmptyState
        v-else-if="loadErr && !list.length"
        :scene="loadNet ? 'network' : 'error'"
        :desc="loadErr"
        @action="loadMine"
      />
      <EmptyState
        v-else-if="!list.length"
        scene="mineVote"
        @action="goCreate"
      />
      <view v-for="c in list" :key="c.id" class="card" @click="openCampaign(c)">
        <CmsImage class="cover" :src="c.coverUrl" mode="aspectFill" />
        <view class="body">
          <view class="title-row">
            <text class="title">{{ c.title }}</text>
            <text class="badge" :class="auditClass(c)">{{ statusLab(c) }}</text>
          </view>
          <text class="meta">报名{{ c.entryCount || 0 }} · 票{{ c.voteCount || 0 }}</text>
          <text v-if="(c.auditStatus || 'approved') === 'pending'" class="audit-tip">审核通过后才会出现在公开列表</text>
          <text v-else-if="c.auditStatus === 'rejected'" class="audit-tip warn">未通过，请修改后重新提交</text>
          <view class="ops" @click.stop>
            <button size="mini" @click="openCampaign(c)">打开</button>
            <button size="mini" @click="goEdit(c.id)">编辑</button>
            <button
              v-if="(c.auditStatus || 'approved') === 'approved' && c.status === 'on'"
              size="mini"
              @click="pickAudit(c)"
            >审核投稿{{ c.pendingCount ? `(${c.pendingCount})` : '' }}</button>
          </view>
        </view>
      </view>
    </view>

    <view v-else>
      <view class="hint">当前活动：{{ auditTitle }}</view>
      <EmptyState v-if="!entries.length" scene="audit" />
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
import EmptyState from '../../components/EmptyState.vue'
import { auditVoteEntry, listMyVoteEntries, listMyVotes } from '../../api/vote.js'
import { requireAuth } from '../../utils/loginGate.js'

const tab = ref('mine')
const loading = ref(true)
const list = ref([])
const entries = ref([])
const auditId = ref(0)
const auditTitle = ref('')
const loadErr = ref('')
const loadNet = ref(false)

function isNetworkErr(e) {
  const m = String((e && e.message) || e || '')
  return /network|超时|timeout|fail|连接|断网|502|503|云托管|繁忙|request:fail/i.test(m)
}

function goCreate() {
  uni.navigateTo({ url: '/pages/vote/create' })
}

function goEdit(id) {
  if (!id) return
  uni.navigateTo({ url: `/pages/vote/create?id=${id}` })
}

function statusLab(c) {
  const audit = c.auditStatus || 'approved'
  if (audit === 'pending') return '待运营审核'
  if (audit === 'rejected') return '审核未通过'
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
    loadErr.value = ''
    loadNet.value = false
  } catch (e) {
    loadErr.value = (e && e.message) || '加载失败'
    loadNet.value = isNetworkErr(e)
    if (list.value.length) uni.showToast({ title: loadErr.value, icon: 'none' })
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

function auditClass(c) {
  const a = c.auditStatus || 'approved'
  if (a === 'pending') return 'pending'
  if (a === 'rejected') return 'rejected'
  return 'ok'
}

function openCampaign(c) {
  if (!c || !c.id) return
  const audit = c.auditStatus || 'approved'
  if (audit !== 'approved' || c.status !== 'on') {
    goEdit(c.id)
    return
  }
  uni.navigateTo({ url: `/pages/vote/home?id=${c.id}` })
}

onShow(() => loadMine())
</script>

<style scoped>
.page { min-height: 100vh; background: #f5f6f8; padding-bottom: 40rpx; }
.tabs { display: flex; background: #fff; padding: 16rpx 24rpx; gap: 24rpx; }
.t { font-size: 28rpx; color: #888; padding-bottom: 8rpx; }
.t.on { color: #d83068; font-weight: 600; border-bottom: 4rpx solid #d83068; }
.tip, .empty { padding: 80rpx; text-align: center; color: #999; }
.card {
  margin: 20rpx 24rpx; background: #fff; border-radius: 16rpx; overflow: hidden;
}
.cover { width: 100%; height: 240rpx; display: block; background: #eee; }
.body { padding: 20rpx; }
.title-row { display: flex; align-items: flex-start; gap: 12rpx; }
.title { flex: 1; font-size: 30rpx; font-weight: 600; color: #111; }
.badge {
  flex-shrink: 0; font-size: 20rpx; padding: 4rpx 12rpx; border-radius: 8rpx; line-height: 1.4;
}
.badge.pending { background: #fff7ed; color: #c2410c; }
.badge.rejected { background: #fef2f2; color: #b91c1c; }
.badge.ok { background: #ecfdf5; color: #047857; }
.meta { display: block; margin-top: 8rpx; font-size: 24rpx; color: #888; }
.audit-tip { display: block; margin-top: 8rpx; font-size: 22rpx; color: #c2410c; }
.audit-tip.warn { color: #b91c1c; }
.ops { display: flex; flex-wrap: wrap; gap: 12rpx; margin-top: 16rpx; }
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
