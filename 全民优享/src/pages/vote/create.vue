<template>
  <view class="page">
    <view class="steps">
      <text class="s" :class="{ on: step === 0 }">基础设置</text>
      <text class="s" :class="{ on: step === 1 }">时间与报名</text>
      <text class="s" :class="{ on: step === 2 }">高级设置</text>
    </view>

    <scroll-view scroll-y class="body">
      <!-- 基础 -->
      <view v-if="step === 0" class="card">
        <view class="field">
          <text class="lab req">活动标题</text>
          <input v-model="form.title" placeholder="请输入活动标题" maxlength="60" />
        </view>
        <view class="field">
          <text class="lab">封面图</text>
          <view class="cover" @click="pickCover">
            <CmsImage v-if="form.coverUrl" class="cover-img" :src="form.coverUrl" mode="aspectFill" />
            <text v-else class="cover-ph">点击上传封面</text>
          </view>
        </view>
        <view class="field">
          <text class="lab">主题色</text>
          <view class="colors">
            <view
              v-for="c in colors"
              :key="c"
              class="dot"
              :style="{ background: c }"
              :class="{ on: form.themeColor === c }"
              @click="form.themeColor = c"
            />
          </view>
        </view>
        <view class="field">
          <text class="lab">活动介绍（选填）</text>
          <textarea v-model="form.introHtml" placeholder="介绍活动规则、奖励等" maxlength="2000" />
        </view>
      </view>

      <!-- 时间与报名 -->
      <view v-if="step === 1" class="card">
        <view class="field">
          <text class="lab req">投票开始</text>
          <picker mode="date" :value="voteStartDate" @change="onVoteStartDate">
            <view class="picker">{{ form.voteStartAt || '选择日期时间' }}</view>
          </picker>
          <picker mode="time" :value="voteStartTime" @change="onVoteStartTime">
            <view class="picker sub">时间 {{ voteStartTime }}</view>
          </picker>
        </view>
        <view class="field">
          <text class="lab req">投票结束</text>
          <picker mode="date" :value="voteEndDate" @change="onVoteEndDate">
            <view class="picker">{{ form.voteEndAt || '选择日期时间' }}</view>
          </picker>
          <picker mode="time" :value="voteEndTime" @change="onVoteEndTime">
            <view class="picker sub">时间 {{ voteEndTime }}</view>
          </picker>
        </view>
        <view class="row-sw">
          <text>投票分组</text>
          <switch :checked="form.groupEnabled" @change="(e) => (form.groupEnabled = !!e.detail.value)" color="#3B82F6" />
        </view>
        <view v-if="form.groupEnabled" class="field">
          <text class="lab">分组名称（逗号分隔）</text>
          <input v-model="groupsText" placeholder="如：最美教师,最美辅导员" />
        </view>
        <view class="row-sw">
          <text>开放报名</text>
          <switch :checked="form.regEnabled" @change="(e) => (form.regEnabled = !!e.detail.value)" color="#3B82F6" />
        </view>
        <view v-if="form.regEnabled">
          <text class="sec">作品信息</text>
          <view v-for="f in fieldKeys" :key="f.key" class="field-mode">
            <text class="fm-lab">{{ f.label }}</text>
            <view class="fm-opts">
              <text
                v-for="m in modes"
                :key="m.v"
                class="fm"
                :class="{ on: form.fields[f.key] === m.v, dis: f.key === 'name' && m.v !== 'required' }"
                @click="setFieldMode(f.key, m.v)"
              >{{ m.t }}</text>
            </view>
          </view>
        </view>
      </view>

      <!-- 高级 -->
      <view v-if="step === 2" class="card">
        <view class="field">
          <text class="lab">投票次数</text>
          <view class="inline">
            <picker :range="periodOpts" range-key="t" @change="onPeriod">
              <view class="picker mini">{{ periodLabel }}</view>
            </picker>
            <input class="num" type="number" v-model="form.voteLimit" />
            <text>次</text>
          </view>
        </view>
        <view class="row-sw"><text>投票选项多选</text><switch :checked="form.multiSelect" @change="(e) => (form.multiSelect = !!e.detail.value)" /></view>
        <view class="row-sw"><text>智能防刷</text><switch :checked="form.antiCheat" @change="(e) => (form.antiCheat = !!e.detail.value)" color="#3B82F6" /></view>
        <view class="field"><text class="lab">地区限定</text><input v-model="form.regionLimit" placeholder="全国" /></view>
        <view class="field">
          <text class="lab">默认列表</text>
          <picker :range="sortOpts" range-key="t" @change="onSort">
            <view class="picker">{{ sortLabel }}</view>
          </picker>
        </view>
        <view class="row-sw"><text>隐藏选手票数</text><switch :checked="form.hideVotes" @change="(e) => (form.hideVotes = !!e.detail.value)" /></view>
        <view class="row-sw"><text>隐藏排行榜</text><switch :checked="form.hideRank" @change="(e) => (form.hideRank = !!e.detail.value)" /></view>
        <view class="field"><text class="lab">投票按钮名称</text><input v-model="form.voteBtnText" maxlength="8" /></view>
        <view class="field"><text class="lab">票数单位</text><input v-model="form.voteUnit" maxlength="4" /></view>
        <view class="field"><text class="lab">活动公告</text><input v-model="form.announcement" maxlength="100" placeholder="选填，100字内" /></view>
      </view>
    </scroll-view>

    <view class="foot">
      <button v-if="step > 0" class="ghost" @click="step -= 1">上一步</button>
      <button v-if="step < 2" class="primary" @click="next">下一步</button>
      <button v-else class="primary" :loading="saving" @click="publish">立即发布</button>
    </view>
    <LoginSheet />
  </view>
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import CmsImage from '../../components/CmsImage.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import { saveMyVote } from '../../api/vote.js'
import { uploadMediaFile } from '../../utils/uploadMedia.js'
import { requireAuth } from '../../utils/loginGate.js'
import { usePageShare } from '../../utils/share.js'

usePageShare({ title: '创建投票' })

const step = ref(0)
const saving = ref(false)
const editId = ref(0)
const groupsText = ref('')
const colors = ['#3B82F6', '#F97316', '#EC4899', '#10B981', '#8B5CF6']
const modes = [
  { v: 'required', t: '必选' },
  { v: 'optional', t: '选填' },
  { v: 'hidden', t: '隐藏' },
]
const fieldKeys = [
  { key: 'name', label: '名称' },
  { key: 'images', label: '图片（最多9张）' },
  { key: 'video', label: '短视频（6分钟内）' },
  { key: 'intro', label: '简介' },
  { key: 'phone', label: '手机号（私密）' },
  { key: 'wechat', label: '微信号（私密）' },
]
const periodOpts = [
  { v: 'daily', t: '每天' },
  { v: 'total', t: '全程' },
]
const sortOpts = [
  { v: 'latest', t: '最新' },
  { v: 'votes', t: '票数' },
  { v: 'no', t: '编号' },
]

const form = reactive({
  title: '',
  coverUrl: '',
  themeColor: '#3B82F6',
  introHtml: '',
  voteStartAt: '',
  voteEndAt: '',
  groupEnabled: false,
  regEnabled: true,
  fields: {
    name: 'required',
    images: 'required',
    video: 'optional',
    intro: 'optional',
    phone: 'hidden',
    wechat: 'hidden',
    customFields: [],
  },
  votePeriod: 'daily',
  voteLimit: 3,
  multiSelect: false,
  antiCheat: true,
  regionLimit: '全国',
  defaultSort: 'latest',
  hideVotes: false,
  hideRank: false,
  voteBtnText: '投票',
  voteUnit: '票',
  announcement: '',
})

const voteStartDate = ref('')
const voteStartTime = ref('10:00')
const voteEndDate = ref('')
const voteEndTime = ref('23:59')

const periodLabel = computed(() => (periodOpts.find((x) => x.v === form.votePeriod) || periodOpts[0]).t)
const sortLabel = computed(() => (sortOpts.find((x) => x.v === form.defaultSort) || sortOpts[0]).t)

function syncVoteStart() {
  if (voteStartDate.value) form.voteStartAt = `${voteStartDate.value} ${voteStartTime.value}:00`
}
function syncVoteEnd() {
  if (voteEndDate.value) form.voteEndAt = `${voteEndDate.value} ${voteEndTime.value}:00`
}
function onVoteStartDate(e) {
  voteStartDate.value = e.detail.value
  syncVoteStart()
}
function onVoteStartTime(e) {
  voteStartTime.value = e.detail.value
  syncVoteStart()
}
function onVoteEndDate(e) {
  voteEndDate.value = e.detail.value
  syncVoteEnd()
}
function onVoteEndTime(e) {
  voteEndTime.value = e.detail.value
  syncVoteEnd()
}
function onPeriod(e) {
  form.votePeriod = periodOpts[Number(e.detail.value) || 0].v
}
function onSort(e) {
  form.defaultSort = sortOpts[Number(e.detail.value) || 0].v
}
function setFieldMode(key, mode) {
  if (key === 'name' && mode !== 'required') return
  form.fields[key] = mode
}

function next() {
  if (step.value === 0) {
    if (!String(form.title || '').trim()) {
      uni.showToast({ title: '请填写标题', icon: 'none' })
      return
    }
  }
  if (step.value === 1) {
    syncVoteStart()
    syncVoteEnd()
    if (!form.voteStartAt || !form.voteEndAt) {
      uni.showToast({ title: '请设置投票时间', icon: 'none' })
      return
    }
  }
  step.value += 1
}

async function pickCover() {
  if (!requireAuth('/pages/vote/create')) return
  uni.chooseImage({
    count: 1,
    sizeType: ['compressed'],
    success: async (res) => {
      const path = res.tempFilePaths && res.tempFilePaths[0]
      if (!path) return
      try {
        uni.showLoading({ title: '上传中' })
        const out = await uploadMediaFile(path, { folder: 'vote' })
        form.coverUrl = out.path
      } catch (e) {
        uni.showToast({ title: (e && e.message) || '上传失败', icon: 'none' })
      } finally {
        uni.hideLoading()
      }
    },
  })
}

async function publish() {
  if (!requireAuth('/pages/vote/create')) return
  syncVoteStart()
  syncVoteEnd()
  saving.value = true
  try {
    const groups = form.groupEnabled
      ? String(groupsText.value || '')
          .split(/[,，]/)
          .map((s) => s.trim())
          .filter(Boolean)
          .map((name) => ({ name }))
      : []
    const body = {
      id: editId.value || undefined,
      ...form,
      voteLimit: Number(form.voteLimit) || 3,
      groups,
      publish: true,
      status: 'on',
      regStartAt: form.voteStartAt,
      regEndAt: form.voteEndAt,
    }
    const data = await saveMyVote(body)
    const id = data && data.campaign && data.campaign.id
    uni.showToast({ title: '已发布', icon: 'success' })
    setTimeout(() => {
      if (id) uni.redirectTo({ url: `/pages/vote/home?id=${id}` })
      else uni.navigateBack()
    }, 500)
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '发布失败', icon: 'none' })
  } finally {
    saving.value = false
  }
}

onLoad((q) => {
  if (!requireAuth('/pages/vote/create', '请先登录')) return
  editId.value = Number((q && q.id) || 0) || 0
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  voteStartDate.value = today
  const end = new Date(d.getTime() + 7 * 86400000)
  voteEndDate.value = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`
  syncVoteStart()
  syncVoteEnd()
})
</script>

<style scoped>
.page { min-height: 100vh; background: #f5f6f8; display: flex; flex-direction: column; }
.steps {
  display: flex; background: #fff; border-bottom: 1px solid #eee;
  padding: 20rpx 12rpx;
}
.s { flex: 1; text-align: center; font-size: 24rpx; color: #999; }
.s.on { color: #3b82f6; font-weight: 600; border-bottom: 4rpx solid #3b82f6; padding-bottom: 8rpx; }
.body { flex: 1; height: 0; padding: 20rpx 24rpx 140rpx; }
.card { background: #fff; border-radius: 16rpx; padding: 24rpx; }
.field { margin-bottom: 24rpx; }
.lab { display: block; font-size: 26rpx; color: #333; margin-bottom: 10rpx; }
.lab.req::before { content: '*'; color: #e11; margin-right: 4rpx; }
input, textarea {
  width: 100%; background: #f7f8fa; border-radius: 12rpx; padding: 18rpx 20rpx;
  font-size: 28rpx; box-sizing: border-box;
}
textarea { min-height: 160rpx; }
.cover {
  height: 280rpx; border-radius: 12rpx; background: #eee;
  display: flex; align-items: center; justify-content: center; overflow: hidden;
}
.cover-img { width: 100%; height: 100%; }
.cover-ph { color: #999; font-size: 26rpx; }
.colors { display: flex; gap: 16rpx; }
.dot { width: 48rpx; height: 48rpx; border-radius: 8rpx; border: 2rpx solid transparent; }
.dot.on { border-color: #111; }
.row-sw {
  display: flex; justify-content: space-between; align-items: center;
  padding: 18rpx 0; border-bottom: 1px solid #f3f3f3; font-size: 28rpx;
}
.sec { display: block; margin: 24rpx 0 12rpx; font-weight: 600; font-size: 28rpx; }
.field-mode { padding: 16rpx 0; border-bottom: 1px solid #f5f5f5; }
.fm-lab { font-size: 26rpx; color: #333; }
.fm-opts { display: flex; gap: 12rpx; margin-top: 12rpx; }
.fm {
  font-size: 22rpx; padding: 8rpx 18rpx; border-radius: 8rpx;
  background: #f3f4f6; color: #666;
}
.fm.on { background: #dbeafe; color: #1d4ed8; }
.fm.dis { opacity: 0.4; }
.picker { padding: 16rpx 20rpx; background: #f7f8fa; border-radius: 12rpx; font-size: 28rpx; }
.picker.sub { margin-top: 8rpx; font-size: 24rpx; color: #666; }
.picker.mini { display: inline-block; min-width: 120rpx; }
.inline { display: flex; align-items: center; gap: 12rpx; }
.num { width: 120rpx; text-align: center; }
.foot {
  position: fixed; left: 0; right: 0; bottom: 0;
  display: flex; gap: 16rpx; padding: 16rpx 24rpx calc(16rpx + env(safe-area-inset-bottom));
  background: #fff; border-top: 1px solid #eee;
}
.primary {
  flex: 1; background: #3b82f6; color: #fff; border: none; border-radius: 12rpx;
  font-size: 30rpx; height: 84rpx; line-height: 84rpx;
}
.ghost {
  width: 200rpx; background: #fff; color: #333; border: 1px solid #ddd; border-radius: 12rpx;
  height: 84rpx; line-height: 84rpx; font-size: 28rpx;
}
.primary::after, .ghost::after { border: none; }
</style>
