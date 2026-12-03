<template>
  <view class="page">
    <view class="steps">
      <text class="s" :class="{ on: step === 0 }">基础设置</text>
      <text class="s" :class="{ on: step === 1 }">时间与报名</text>
      <text class="s" :class="{ on: step === 2 }">高级设置</text>
    </view>

    <scroll-view scroll-y class="body">
      <view v-if="step === 0" class="card">
        <view class="cell">
          <text class="lab req">活动标题</text>
          <input class="ctrl" v-model="form.title" placeholder="请输入活动标题" maxlength="60" />
        </view>
        <view class="cell">
          <text class="lab req">封面图</text>
          <view class="cover" @tap="pickCover">
            <CmsImage v-if="form.coverUrl" class="cover-img" :src="form.coverUrl" mode="aspectFill" />
            <view v-else class="cover-ph">
              <text class="cover-ph-main">点击上传封面</text>
              <text class="cover-ph-sub">必填 · 建议 750×420，与活动列表一致</text>
            </view>
          </view>
          <text class="hint">列表按宽度铺满展示（widthFix），建议上传 750×420 JPG/PNG</text>
        </view>
        <view class="cell">
          <text class="lab">活动介绍（选填）</text>
          <textarea
            class="ctrl area short"
            v-model="form.introHtml"
            placeholder="简要介绍规则、奖励等（最多1000字）"
            maxlength="1000"
            :auto-height="false"
          />
          <text class="hint">最多 1000 字</text>
        </view>
      </view>

      <view v-if="step === 1" class="card">
        <view class="cell">
          <text class="lab req">投票开始</text>
          <picker mode="date" :value="voteStartDate" @change="onVoteStartDate">
            <view class="ctrl pick">{{ form.voteStartAt || '选择日期' }}</view>
          </picker>
          <picker mode="time" :value="voteStartTime" @change="onVoteStartTime">
            <view class="ctrl pick sub">时间 {{ voteStartTime }}</view>
          </picker>
        </view>
        <view class="cell">
          <text class="lab req">投票结束</text>
          <picker mode="date" :value="voteEndDate" @change="onVoteEndDate">
            <view class="ctrl pick">{{ form.voteEndAt || '选择日期' }}</view>
          </picker>
          <picker mode="time" :value="voteEndTime" @change="onVoteEndTime">
            <view class="ctrl pick sub">时间 {{ voteEndTime }}</view>
          </picker>
        </view>
        <view class="row-sw">
          <text class="row-lab">投票分组</text>
          <switch :checked="form.groupEnabled" @change="(e) => (form.groupEnabled = !!e.detail.value)" :color="THEME" />
        </view>
        <view v-if="form.groupEnabled" class="cell">
          <text class="lab">分组名称（逗号分隔）</text>
          <input class="ctrl" v-model="groupsText" placeholder="如：最美教师,最美辅导员" />
        </view>
        <view class="row-sw">
          <text class="row-lab">开放报名</text>
          <switch :checked="form.regEnabled" @change="(e) => (form.regEnabled = !!e.detail.value)" :color="THEME" />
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

      <view v-if="step === 2" class="card">
        <view class="cell">
          <text class="lab">投票次数</text>
          <view class="inline">
            <picker :range="periodOpts" range-key="t" @change="onPeriod">
              <view class="ctrl pick mini">{{ periodLabel }}</view>
            </picker>
            <input class="ctrl num" type="number" v-model="form.voteLimit" />
            <text class="unit">次</text>
          </view>
        </view>
        <view class="row-sw"><text class="row-lab">投票选项多选</text><switch :checked="form.multiSelect" @change="(e) => (form.multiSelect = !!e.detail.value)" :color="THEME" /></view>
        <view class="row-sw"><text class="row-lab">智能防刷</text><switch :checked="form.antiCheat" @change="(e) => (form.antiCheat = !!e.detail.value)" :color="THEME" /></view>
        <view class="cell"><text class="lab">地区限定</text><input class="ctrl" v-model="form.regionLimit" placeholder="全国" /></view>
        <view class="cell">
          <text class="lab">默认列表</text>
          <picker :range="sortOpts" range-key="t" @change="onSort">
            <view class="ctrl pick">{{ sortLabel }}</view>
          </picker>
        </view>
        <view class="row-sw"><text class="row-lab">隐藏选手票数</text><switch :checked="form.hideVotes" @change="(e) => (form.hideVotes = !!e.detail.value)" :color="THEME" /></view>
        <view class="row-sw"><text class="row-lab">隐藏排行榜</text><switch :checked="form.hideRank" @change="(e) => (form.hideRank = !!e.detail.value)" :color="THEME" /></view>
        <view class="cell"><text class="lab">投票按钮名称</text><input class="ctrl" v-model="form.voteBtnText" maxlength="8" /></view>
        <view class="cell"><text class="lab">票数单位</text><input class="ctrl" v-model="form.voteUnit" maxlength="4" /></view>
        <view class="cell"><text class="lab">活动公告</text><input class="ctrl" v-model="form.announcement" maxlength="100" placeholder="选填，100字内" /></view>
      </view>
    </scroll-view>

    <view class="foot">
      <button v-if="step > 0" class="ghost" hover-class="none" @tap="step -= 1">上一步</button>
      <button v-if="step < 2" class="primary" hover-class="none" @tap="next">下一步</button>
      <button v-else class="primary" hover-class="none" :loading="saving" @tap="publish">{{ editId ? '保存并发布' : '立即发布' }}</button>
    </view>
    <LoginSheet />
  </view>
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import CmsImage from '../../components/CmsImage.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import { getMyVote, saveMyVote } from '../../api/vote.js'
import { uploadMediaFile } from '../../utils/uploadMedia.js'
import { requireAuth } from '../../utils/loginGate.js'
import { usePageShare } from '../../utils/share.js'

usePageShare({ title: '创建投票' })

/** 小程序品牌主题色（不可选） */
const THEME = '#D83068'

const step = ref(0)
const saving = ref(false)
const editId = ref(0)
const groupsText = ref('')
const modes = [
  { v: 'required', t: '必选' },
  { v: 'optional', t: '选填' },
  { v: 'hidden', t: '隐藏' },
]
const fieldKeys = [
  { key: 'name', label: '名称' },
  { key: 'images', label: '图片（最多9张）' },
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
  themeColor: THEME,
  introHtml: '',
  voteStartAt: '',
  voteEndAt: '',
  groupEnabled: false,
  regEnabled: true,
  fields: {
    name: 'required',
    images: 'required',
    video: 'hidden',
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

function validateTimes() {
  syncVoteStart()
  syncVoteEnd()
  if (!form.voteStartAt || !form.voteEndAt) {
    uni.showToast({ title: '请设置投票时间', icon: 'none' })
    return false
  }
  const s = Date.parse(String(form.voteStartAt).replace(/-/g, '/'))
  const e = Date.parse(String(form.voteEndAt).replace(/-/g, '/'))
  if (!Number.isFinite(s) || !Number.isFinite(e)) {
    uni.showToast({ title: '时间格式无效', icon: 'none' })
    return false
  }
  if (e <= s) {
    uni.showToast({ title: '结束时间须晚于开始时间', icon: 'none' })
    return false
  }
  return true
}

function next() {
  if (step.value === 0) {
    if (!String(form.title || '').trim()) {
      uni.showToast({ title: '请填写标题', icon: 'none' })
      return
    }
    if (!String(form.coverUrl || '').trim()) {
      uni.showToast({ title: '请上传封面图', icon: 'none' })
      return
    }
  }
  if (step.value === 1 && !validateTimes()) return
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
  if (!String(form.title || '').trim()) {
    uni.showToast({ title: '请填写标题', icon: 'none' })
    step.value = 0
    return
  }
  if (!String(form.coverUrl || '').trim()) {
    uni.showToast({ title: '请上传封面图', icon: 'none' })
    step.value = 0
    return
  }
  if (!validateTimes()) return
  saving.value = true
  try {
    const groups = form.groupEnabled
      ? String(groupsText.value || '')
          .split(/[,，]/)
          .map((s) => s.trim())
          .filter(Boolean)
          .map((name) => ({ name }))
      : []
    form.themeColor = THEME
    form.fields.video = 'hidden'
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
    const camp = data && data.campaign
    const id = camp && camp.id
    const audit = (camp && camp.auditStatus) || 'pending'
    const tip =
      audit === 'approved' ? (editId.value ? '已保存' : '已发布') : audit === 'rejected' ? '已保存，仍未通过' : '已提交，待运营审核'
    uni.showToast({ title: tip, icon: 'success' })
    setTimeout(() => {
      if (audit === 'approved' && id) uni.redirectTo({ url: `/pages/vote/home?id=${id}` })
      else uni.redirectTo({ url: '/pages/vote/manage' })
    }, 600)
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '发布失败', icon: 'none' })
  } finally {
    saving.value = false
  }
}

function splitDateTime(raw) {
  const s = String(raw || '').trim().replace('T', ' ')
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/)
  if (!m) return { date: '', time: '10:00' }
  return { date: m[1], time: m[2] }
}

function applyCampaign(c, groups) {
  if (!c) return
  form.title = c.title || ''
  form.coverUrl = c.coverUrlRaw || c.coverUrl || ''
  form.introHtml = c.introHtml || ''
  form.groupEnabled = !!c.groupEnabled
  form.regEnabled = c.regEnabled !== false
  form.fields = Object.assign(
    {
      name: 'required',
      images: 'required',
      video: 'hidden',
      intro: 'optional',
      phone: 'hidden',
      wechat: 'hidden',
      customFields: [],
    },
    c.fields || {}
  )
  form.fields.name = 'required'
  form.fields.video = 'hidden'
  form.votePeriod = c.votePeriod === 'total' ? 'total' : 'daily'
  form.voteLimit = Number(c.voteLimit) || 3
  form.multiSelect = !!c.multiSelect
  form.antiCheat = c.antiCheat !== false
  form.regionLimit = c.regionLimit || '全国'
  form.defaultSort = c.defaultSort || 'latest'
  form.hideVotes = !!c.hideVotes
  form.hideRank = !!c.hideRank
  form.voteBtnText = c.voteBtnText || '投票'
  form.voteUnit = c.voteUnit || '票'
  form.announcement = c.announcement || ''
  groupsText.value = (groups || [])
    .map((g) => g.name || '')
    .filter(Boolean)
    .join(',')
  const st = splitDateTime(c.voteStartAt)
  const et = splitDateTime(c.voteEndAt)
  if (st.date) {
    voteStartDate.value = st.date
    voteStartTime.value = st.time || '10:00'
  }
  if (et.date) {
    voteEndDate.value = et.date
    voteEndTime.value = et.time || '23:59'
  }
  syncVoteStart()
  syncVoteEnd()
}

async function loadEdit(id) {
  try {
    uni.showLoading({ title: '加载中' })
    const data = await getMyVote(id)
    applyCampaign((data && data.campaign) || null, (data && data.groups) || [])
    uni.setNavigationBarTitle({ title: '编辑投票' })
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  } finally {
    uni.hideLoading()
  }
}

onLoad((q) => {
  if (!requireAuth('/pages/vote/create', '请先登录')) return
  editId.value = Number((q && q.id) || 0) || 0
  if (editId.value) {
    loadEdit(editId.value)
    return
  }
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
.page { min-height: 100vh; background: var(--paper, #fbf8f4); display: flex; flex-direction: column; }
.steps {
  display: flex; background: #fff; border-bottom: 1px solid var(--line, #eae0d5);
  padding: 0 8rpx; height: 88rpx; align-items: stretch;
}
.s {
  flex: 1; display: flex; align-items: center; justify-content: center;
  font-size: 28rpx; color: var(--ink-3, #a89b91); position: relative;
}
.s.on { color: var(--accent, #d83068); font-weight: 600; }
.s.on::after {
  content: ''; position: absolute; left: 50%; bottom: 0; transform: translateX(-50%);
  width: 48rpx; height: 6rpx; border-radius: 999rpx; background: var(--accent, #d83068);
}
.body { flex: 1; height: 0; padding: 24rpx 32rpx 160rpx; box-sizing: border-box; }
.card {
  background: #fff; border-radius: var(--radius-card, 28rpx);
  padding: 8rpx 32rpx 24rpx; box-shadow: var(--shadow-soft, none);
}
.cell { padding: 24rpx 0; border-bottom: 1px solid var(--line-soft, #f0e8dd); }
.cell:last-child { border-bottom: none; }
.lab {
  display: block; font-size: 28rpx; color: var(--ink, #2b2520); margin-bottom: 16rpx; font-weight: 500;
}
.lab.req::before { content: '*'; color: var(--warn, #c23a2a); margin-right: 6rpx; }
.ctrl {
  width: 100%; height: 88rpx; line-height: 88rpx; box-sizing: border-box;
  background: var(--paper-soft, #f7f1ea); border-radius: var(--radius-input, 16rpx);
  padding: 0 28rpx; font-size: 30rpx; color: var(--ink, #2b2520);
}
.ctrl.area {
  height: auto; min-height: 180rpx; line-height: 1.5; padding: 24rpx 28rpx;
}
.ctrl.area.short {
  height: 140rpx; min-height: 140rpx; max-height: 140rpx;
  line-height: 1.45; padding: 20rpx 24rpx; font-size: 28rpx;
}
.hint {
  display: block; margin-top: 12rpx; font-size: 22rpx; color: var(--ink-3, #a89b91); line-height: 1.4;
}
.ctrl.pick { display: flex; align-items: center; }
.ctrl.pick.sub { margin-top: 12rpx; height: 72rpx; line-height: 72rpx; font-size: 28rpx; color: var(--ink-2, #6e6258); }
.ctrl.pick.mini { width: auto; min-width: 160rpx; display: inline-flex; }
.ctrl.num { width: 160rpx; text-align: center; padding: 0 12rpx; }
.cover {
  /* 750×420 ≈ 宽满 × 高度 0.56 */
  height: 360rpx; border-radius: var(--radius-input, 16rpx); background: var(--paper-3, #f4ede6);
  display: flex; align-items: center; justify-content: center; overflow: hidden;
}
.cover-img { width: 100%; height: 100%; }
.cover-ph {
  display: flex; flex-direction: column; align-items: center; gap: 8rpx;
  color: var(--ink-3, #a89b91); padding: 0 24rpx; text-align: center;
}
.cover-ph-main { font-size: 28rpx; }
.cover-ph-sub { font-size: 22rpx; line-height: 1.4; }
.row-sw {
  display: flex; justify-content: space-between; align-items: center;
  min-height: 96rpx; padding: 12rpx 0; border-bottom: 1px solid var(--line-soft, #f0e8dd);
}
.row-lab { font-size: 30rpx; color: var(--ink, #2b2520); }
.sec { display: block; margin: 28rpx 0 8rpx; font-weight: 600; font-size: 30rpx; color: var(--ink, #2b2520); }
.field-mode { padding: 20rpx 0; border-bottom: 1px solid var(--line-soft, #f0e8dd); }
.fm-lab { font-size: 28rpx; color: var(--ink, #2b2520); }
.fm-opts { display: flex; gap: 16rpx; margin-top: 16rpx; }
.fm {
  flex: 1; text-align: center; font-size: 26rpx; height: 64rpx; line-height: 64rpx;
  border-radius: var(--radius-input, 16rpx); background: var(--paper-soft, #f7f1ea); color: var(--ink-2, #6e6258);
}
.fm.on { background: var(--accent-soft, #fce8f0); color: var(--accent, #d83068); font-weight: 600; }
.fm.dis { opacity: 0.35; }
.inline { display: flex; align-items: center; gap: 16rpx; }
.unit { font-size: 28rpx; color: var(--ink-2, #6e6258); }
.foot {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 50;
  display: flex; gap: 20rpx; padding: 16rpx 32rpx calc(16rpx + env(safe-area-inset-bottom));
  background: #fff; border-top: 1px solid var(--line, #eae0d5);
}
.primary {
  flex: 1; background: var(--accent, #d83068); color: #fff; border: none;
  border-radius: var(--radius-input, 16rpx); font-size: 32rpx; height: 88rpx; line-height: 88rpx; font-weight: 600;
}
.ghost {
  width: 200rpx; background: #fff; color: var(--ink, #2b2520);
  border: 1px solid var(--line, #eae0d5); border-radius: var(--radius-input, 16rpx);
  height: 88rpx; line-height: 88rpx; font-size: 30rpx;
}
.primary::after, .ghost::after { border: none; }
</style>
