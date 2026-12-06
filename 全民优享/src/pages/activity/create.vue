<template>
  <view class="page">
    <scroll-view scroll-y class="body">
      <!-- Step 0: 基础信息 -->
      <view v-if="step === 0" class="block">
        <view class="poster" @tap="pickCover">
          <CmsImage v-if="form.coverUrl" class="poster-img" :src="form.coverUrl" mode="aspectFill" />
          <view v-else class="poster-ph">
            <text class="poster-plus">+</text>
            <text class="poster-t">添加海报</text>
            <text class="poster-sub">建议1080*640px，jpg 或 png 格式，不超过 4M</text>
          </view>
        </view>

        <view class="card">
          <view class="cell">
            <text class="lab"><text class="req">*</text>活动标题</text>
            <input class="ctrl" v-model="form.title" maxlength="60" placeholder="活动标题，不少于 5 个字" />
          </view>
          <view class="cell">
            <text class="lab"><text class="req">*</text>活动时间</text>
            <view class="time-row">
              <picker mode="date" :value="startDate" @change="onStartDate">
                <view class="pick">{{ startDate || '开始日期' }}</view>
              </picker>
              <picker mode="time" :value="startTime" @change="onStartTime">
                <view class="pick">{{ startTime }}</view>
              </picker>
              <text class="tilde">~</text>
              <picker mode="date" :value="endDate" @change="onEndDate">
                <view class="pick">{{ endDate || '结束日期' }}</view>
              </picker>
              <picker mode="time" :value="endTime" @change="onEndTime">
                <view class="pick">{{ endTime }}</view>
              </picker>
            </view>
          </view>
          <view class="cell">
            <text class="lab"><text class="req">*</text>举办地点</text>
            <picker mode="region" :value="region" @change="onRegion">
              <view class="region-row">
                <text class="reg-box">{{ region[0] || '中国' }}</text>
                <text class="reg-box">{{ region[1] || '省份 / 直辖市' }}</text>
                <text class="reg-box">{{ region[2] || '城市 / 地区' }}</text>
              </view>
            </picker>
            <input class="ctrl mt" v-model="form.address" placeholder="请填写详细地址" />
            <view class="check-row" @tap="form.addressAfterReg = !form.addressAfterReg">
              <view class="chk" :class="{ on: form.addressAfterReg }" />
              <text class="chk-t">详细地址仅报名后可见</text>
            </view>
          </view>
          <view class="cell last">
            <text class="lab">活动亮点</text>
            <textarea
              class="area"
              v-model="form.highlight"
              maxlength="80"
              placeholder="请一句话概述活动亮点，便于搜索引擎检索，且展示在微信分享卡片上"
            />
          </view>
        </view>
      </view>

      <!-- Step 1: 详情 / 票种 / 表单 / 选项 -->
      <view v-else-if="step === 1" class="block">
        <view class="card">
          <textarea
            class="detail-area"
            v-model="form.detailHtml"
            maxlength="5000"
            placeholder="请描述更多活动细节，让大家对活动充满期待..."
          />
        </view>

        <view class="sec-card">
          <text class="sec-t"><text class="req">*</text>活动票种</text>
          <view class="row">
            <text class="row-lab">总名额</text>
            <input class="row-inp" type="number" v-model="qtyLimitText" />
          </view>
          <view class="row link" @tap="goTicketEdit">
            <text class="row-lab">票种设置</text>
            <text class="row-val">{{ ticketsLabel }}</text>
            <text class="chev">›</text>
          </view>
        </view>

        <view class="sec-card">
          <text class="sec-t"><text class="req">*</text>报名表单</text>
          <view class="row">
            <text class="row-lab">默认表单</text>
            <text class="row-val mute">姓名、手机、邮箱</text>
          </view>
          <view class="row link" @tap="toastSoon">
            <text class="row-lab">自定义项</text>
            <text class="row-val">{{ customFields.length ? `已设 ${customFields.length} 项` : '未设置' }}</text>
            <text class="chev">›</text>
          </view>
        </view>

        <view class="sec-card">
          <text class="sec-t"><text class="req">*</text>选项设置</text>
          <view class="row link" @tap="goOrgPick">
            <text class="row-lab">主办方</text>
            <text class="row-val">{{ orgLabel }}</text>
            <text class="chev">›</text>
          </view>
          <view class="row link" @tap="togglePublic">
            <text class="row-lab">是否公开</text>
            <text class="row-val">{{ form.isPublic ? '公开发布' : '仅分享可见' }}</text>
            <text class="chev">›</text>
          </view>
        </view>
      </view>

      <!-- Step 2: 退款与发票 + 协议 -->
      <view v-else class="block">
        <view class="sec-card">
          <text class="sec-t">用户发票由谁开？</text>
          <view
            v-for="opt in invoiceOpts"
            :key="opt.v"
            class="radio-row"
            @tap="form.invoiceMode = opt.v"
          >
            <view class="radio" :class="{ on: form.invoiceMode === opt.v }" />
            <text class="radio-t">{{ opt.t }}</text>
          </view>
          <view class="tip tip-warm">主办方自行处理用户发票申请；请在联系方式中填写售后对接人。</view>
        </view>

        <view class="sec-card">
          <text class="sec-t">退款政策</text>
          <view
            v-for="opt in refundOpts"
            :key="opt.v"
            class="radio-row"
            @tap="form.refundPolicy = opt.v"
          >
            <view class="radio" :class="{ on: form.refundPolicy === opt.v }" />
            <text class="radio-t">{{ opt.t }}</text>
          </view>
          <view v-if="form.refundPolicy === 'platform'" class="tip tip-ok">
            平台协助退款说明：活动开始前 24 小时以上可申请退款；开始前 24 小时内不支持退款。（本版仅记录政策偏好）
          </view>
        </view>

        <view class="agree" @tap="agreed = !agreed">
          <view class="chk" :class="{ on: agreed }" />
          <text class="agree-t">我已阅读并同意活动发布规范，提交后将进入运营审核</text>
        </view>
      </view>

      <view class="safe" />
    </scroll-view>

    <view class="foot">
      <button class="ghost" hover-class="none" :loading="saving" @tap="saveDraft">存草稿</button>
      <button v-if="step < 2" class="primary" hover-class="none" @tap="next">下一步</button>
      <button v-else class="primary" hover-class="none" :loading="saving" @tap="submit">提交</button>
    </view>

    <!-- 主办方选择 -->
    <view v-if="orgSheet" class="mask" @tap="orgSheet = false">
      <view class="sheet" @tap.stop>
        <text class="sheet-t">选择主办方</text>
        <view v-for="o in myOrgs" :key="o.id" class="org-item" @tap="pickOrg(o)">
          <text class="org-name">{{ o.name }}</text>
          <text class="org-audit">{{ orgAuditLabel(o) }}</text>
        </view>
        <button class="sheet-btn" hover-class="none" @tap="goCreateOrg">+ 创建主办方</button>
      </view>
    </view>
    <LoginSheet />
  </view>
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import CmsImage from '../../components/CmsImage.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import {
  getMyActivity,
  listMyActivityOrgs,
  saveMyActivity,
} from '../../api/activity.js'
import { uploadMediaFile } from '../../utils/uploadMedia.js'
import { requireAuth } from '../../utils/loginGate.js'
import { usePageShare } from '../../utils/share.js'

usePageShare({ title: '创建活动' })

const THEME = '#12B886'
const step = ref(0)
const saving = ref(false)
const editId = ref(0)
const agreed = ref(false)
const orgSheet = ref(false)
const myOrgs = ref([])
const tickets = ref([])
const customFields = ref([])

const startDate = ref('')
const startTime = ref('09:00')
const endDate = ref('')
const endTime = ref('18:00')
const region = ref(['', '', ''])
const qtyLimitText = ref('500')

const form = reactive({
  title: '',
  coverUrl: '',
  address: '',
  addressAfterReg: false,
  highlight: '',
  detailHtml: '',
  organizationId: 0,
  organizationName: '',
  isPublic: true,
  invoiceMode: 'host',
  refundPolicy: 'platform',
})

const invoiceOpts = [
  { v: 'host', t: '主办方自理（推荐）' },
  { v: 'platform', t: '委托平台代开' },
]
const refundOpts = [
  { v: 'none', t: '不支持退款' },
  { v: 'platform', t: '委托平台退款' },
  { v: 'conditional', t: '条件退' },
  { v: 'checkin_full', t: '签到全额退' },
]

const ticketsLabel = computed(() => {
  if (!tickets.value.length) return '未设置'
  return `已设 ${tickets.value.length} 种`
})
const orgLabel = computed(() => form.organizationName || '请选择 / 创建')

function orgAuditLabel(o) {
  const a = (o && o.auditStatus) || 'pending'
  if (a === 'approved') return '已通过'
  if (a === 'rejected') return '未通过'
  return '待审核'
}

function syncTimes() {
  form.startAt = startDate.value ? `${startDate.value} ${startTime.value}:00` : ''
  form.endAt = endDate.value ? `${endDate.value} ${endTime.value}:00` : ''
}
function onStartDate(e) {
  startDate.value = e.detail.value
  syncTimes()
}
function onStartTime(e) {
  startTime.value = e.detail.value
  syncTimes()
}
function onEndDate(e) {
  endDate.value = e.detail.value
  syncTimes()
}
function onEndTime(e) {
  endTime.value = e.detail.value
  syncTimes()
}
function onRegion(e) {
  const v = e.detail.value || []
  region.value = v
  form.province = v[0] || ''
  form.city = v[1] || ''
  form.district = v[2] || ''
}

async function pickCover() {
  if (!requireAuth('/pages/activity/create')) return
  uni.chooseImage({
    count: 1,
    sizeType: ['compressed'],
    success: async (res) => {
      const path = res.tempFilePaths && res.tempFilePaths[0]
      if (!path) return
      try {
        uni.showLoading({ title: '上传中' })
        const out = await uploadMediaFile(path, { folder: 'activity' })
        form.coverUrl = out.path
      } catch (e) {
        uni.showToast({ title: (e && e.message) || '上传失败', icon: 'none' })
      } finally {
        uni.hideLoading()
      }
    },
  })
}

function toastSoon() {
  uni.showToast({ title: '本版使用默认表单，自定义项下版开放', icon: 'none' })
}

function togglePublic() {
  form.isPublic = !form.isPublic
}

async function loadOrgs() {
  try {
    const data = await listMyActivityOrgs()
    myOrgs.value = (data && data.list) || []
    if (!form.organizationId && myOrgs.value.length) {
      pickOrg(myOrgs.value[0], false)
    }
  } catch (_) {
    myOrgs.value = []
  }
}

function goOrgPick() {
  orgSheet.value = true
  loadOrgs()
}

function pickOrg(o, close = true) {
  if (!o) return
  form.organizationId = Number(o.id) || 0
  form.organizationName = o.name || ''
  if (close) orgSheet.value = false
}

function goCreateOrg() {
  orgSheet.value = false
  uni.navigateTo({
    url: '/pages/activity/org-edit',
    events: {
      saved(org) {
        if (org) {
          myOrgs.value = [org, ...myOrgs.value.filter((x) => x.id !== org.id)]
          pickOrg(org)
        }
      },
    },
  })
}

function goTicketEdit() {
  const draft = tickets.value[0] || {
    name: '',
    priceYuan: 0,
    stock: 0,
    needAudit: false,
    auditHint: '',
  }
  uni.navigateTo({
    url: '/pages/activity/ticket-edit',
    events: {
      saved(t) {
        if (!t || !String(t.name || '').trim()) return
        tickets.value = [t]
      },
    },
    success(res) {
      res.eventChannel.emit('init', draft)
    },
  })
}

function validateStep0() {
  if (!String(form.coverUrl || '').trim()) {
    uni.showToast({ title: '请添加海报', icon: 'none' })
    return false
  }
  if (String(form.title || '').trim().length < 5) {
    uni.showToast({ title: '标题不少于 5 个字', icon: 'none' })
    return false
  }
  syncTimes()
  if (!form.startAt || !form.endAt) {
    uni.showToast({ title: '请设置活动时间', icon: 'none' })
    return false
  }
  if (!form.province || !form.city || !String(form.address || '').trim()) {
    uni.showToast({ title: '请完善举办地点', icon: 'none' })
    return false
  }
  return true
}

function validateStep1() {
  if (!tickets.value.length) {
    uni.showToast({ title: '请设置票种', icon: 'none' })
    return false
  }
  if (!form.organizationId) {
    uni.showToast({ title: '请选择主办方', icon: 'none' })
    return false
  }
  return true
}

function next() {
  if (step.value === 0 && !validateStep0()) return
  if (step.value === 1 && !validateStep1()) return
  step.value += 1
}

function buildBody(publish) {
  syncTimes()
  return {
    id: editId.value || undefined,
    title: String(form.title || '').trim(),
    coverUrl: form.coverUrl,
    startAt: form.startAt,
    endAt: form.endAt,
    province: form.province || '',
    city: form.city || '',
    district: form.district || '',
    address: String(form.address || '').trim(),
    addressAfterReg: !!form.addressAfterReg,
    highlight: String(form.highlight || '').trim(),
    detailHtml: String(form.detailHtml || ''),
    organizationId: form.organizationId,
    qtyLimit: Math.max(1, Number(qtyLimitText.value) || 500),
    isPublic: !!form.isPublic,
    invoiceMode: form.invoiceMode,
    refundPolicy: form.refundPolicy,
    tickets: tickets.value.map((t) => ({
      name: t.name,
      priceYuan: Number(t.priceYuan) || 0,
      stock: Number(t.stock) > 0 ? Number(t.stock) : 9999,
      needAudit: !!t.needAudit,
      auditHint: t.auditHint || '',
    })),
    publish: !!publish,
    status: publish ? 'on' : 'draft',
  }
}

async function saveDraft() {
  if (!requireAuth('/pages/activity/create')) return
  if (String(form.title || '').trim().length < 5) {
    uni.showToast({ title: '标题不少于 5 个字', icon: 'none' })
    return
  }
  if (!form.organizationId) {
    uni.showToast({ title: '请先选择主办方', icon: 'none' })
    return
  }
  saving.value = true
  try {
    const data = await saveMyActivity(buildBody(false))
    const act = data && data.activity
    if (act && act.id) editId.value = act.id
    uni.showToast({ title: '草稿已保存', icon: 'success' })
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '保存失败', icon: 'none' })
  } finally {
    saving.value = false
  }
}

async function submit() {
  if (!requireAuth('/pages/activity/create')) return
  if (!validateStep0()) {
    step.value = 0
    return
  }
  if (!validateStep1()) {
    step.value = 1
    return
  }
  if (!agreed.value) {
    uni.showToast({ title: '请先勾选同意发布规范', icon: 'none' })
    return
  }
  saving.value = true
  try {
    const data = await saveMyActivity(buildBody(true))
    const act = data && data.activity
    const audit = (act && act.auditStatus) || 'pending'
    const tip =
      audit === 'approved' ? '已发布' : audit === 'rejected' ? '已保存，仍未通过' : '已提交，待运营审核'
    uni.showToast({ title: tip, icon: 'success' })
    setTimeout(() => {
      uni.redirectTo({ url: '/pages/activity/my-created' })
    }, 600)
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '提交失败', icon: 'none' })
  } finally {
    saving.value = false
  }
}

function splitDateTime(raw) {
  const s = String(raw || '')
    .trim()
    .replace('T', ' ')
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/)
  if (!m) return { date: '', time: '09:00' }
  return { date: m[1], time: m[2] }
}

function applyActivity(a) {
  if (!a) return
  form.title = a.title || ''
  form.coverUrl = a.coverUrl || ''
  form.address = a.address || ''
  form.addressAfterReg = !!a.addressAfterReg
  form.highlight = a.highlight || ''
  form.detailHtml = a.detailHtml || ''
  form.organizationId = Number(a.organizationId) || 0
  form.organizationName = (a.organizer && a.organizer.name) || ''
  form.isPublic = a.isPublic !== false
  form.invoiceMode = a.invoiceMode || 'host'
  form.refundPolicy = a.refundPolicy || 'platform'
  form.province = a.province || ''
  form.city = a.city || ''
  form.district = a.district || ''
  region.value = [a.province || '', a.city || '', a.district || '']
  qtyLimitText.value = String(a.qtyLimit || 500)
  const st = splitDateTime(a.startAt)
  const et = splitDateTime(a.endAt)
  if (st.date) {
    startDate.value = st.date
    startTime.value = st.time || '09:00'
  }
  if (et.date) {
    endDate.value = et.date
    endTime.value = et.time || '18:00'
  }
  syncTimes()
  if (Array.isArray(a.tickets) && a.tickets.length) {
    tickets.value = a.tickets.map((t) => ({
      name: t.name,
      priceYuan: Number(t.priceYuan) || 0,
      stock: Number(t.stock) || 0,
      needAudit: !!t.needAudit,
      auditHint: t.auditHint || '',
    }))
  }
}

onLoad(async (q) => {
  if (!requireAuth('/pages/activity/create')) return
  const id = Number((q && q.id) || 0)
  await loadOrgs()
  if (id) {
    editId.value = id
    try {
      uni.showLoading({ title: '加载中' })
      const data = await getMyActivity(id)
      applyActivity(data && data.activity)
    } catch (e) {
      uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
    } finally {
      uni.hideLoading()
    }
  } else {
    const d = new Date()
    const pad = (n) => String(n).padStart(2, '0')
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    startDate.value = day
    endDate.value = day
    syncTimes()
  }
})

onShow(() => {
  loadOrgs()
})
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #f5f6f8;
  display: flex;
  flex-direction: column;
}
.body {
  flex: 1;
  height: 0;
}
.block {
  padding: 24rpx 24rpx 0;
}
.poster {
  height: 320rpx;
  border-radius: 20rpx;
  border: 2rpx dashed #c5cdd6;
  background: #fff;
  overflow: hidden;
  margin-bottom: 20rpx;
}
.poster-img {
  width: 100%;
  height: 100%;
}
.poster-ph {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
}
.poster-plus {
  font-size: 56rpx;
  color: #9aa3b2;
  line-height: 1;
}
.poster-t {
  font-size: 30rpx;
  color: #3f3a36;
  font-weight: 600;
}
.poster-sub {
  font-size: 22rpx;
  color: #9aa3b2;
  padding: 0 40rpx;
  text-align: center;
}
.card,
.sec-card {
  background: #fff;
  border-radius: 20rpx;
  padding: 8rpx 28rpx;
  margin-bottom: 20rpx;
}
.sec-card {
  padding-top: 24rpx;
  padding-bottom: 8rpx;
}
.sec-t {
  display: block;
  font-size: 30rpx;
  font-weight: 700;
  color: #1a1a1a;
  margin-bottom: 8rpx;
}
.cell {
  padding: 24rpx 0;
  border-bottom: 1px solid #f0f2f5;
}
.cell.last {
  border-bottom: none;
}
.lab {
  display: block;
  font-size: 28rpx;
  color: #1a1a1a;
  font-weight: 600;
  margin-bottom: 12rpx;
}
.req {
  color: #e11d48;
  margin-right: 4rpx;
}
.ctrl {
  width: 100%;
  font-size: 28rpx;
  color: #1a1a1a;
}
.mt {
  margin-top: 16rpx;
}
.area {
  width: 100%;
  min-height: 120rpx;
  font-size: 26rpx;
  color: #1a1a1a;
}
.detail-area {
  width: 100%;
  min-height: 240rpx;
  padding: 24rpx 0;
  font-size: 28rpx;
}
.time-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8rpx;
}
.pick {
  padding: 12rpx 16rpx;
  background: #f5f6f8;
  border-radius: 12rpx;
  font-size: 24rpx;
  color: #1a1a1a;
}
.tilde {
  color: #9aa3b2;
  margin: 0 4rpx;
}
.region-row {
  display: flex;
  gap: 12rpx;
}
.reg-box {
  flex: 1;
  text-align: center;
  padding: 16rpx 8rpx;
  background: #f5f6f8;
  border-radius: 12rpx;
  font-size: 24rpx;
  color: #3f3a36;
}
.check-row,
.agree {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-top: 16rpx;
}
.chk {
  width: 32rpx;
  height: 32rpx;
  border-radius: 8rpx;
  border: 2rpx solid #c5cdd6;
  box-sizing: border-box;
}
.chk.on {
  background: #12B886;
  border-color: #12B886;
}
.chk-t,
.agree-t {
  font-size: 24rpx;
  color: #666;
  flex: 1;
}
.row {
  display: flex;
  align-items: center;
  padding: 28rpx 0;
  border-bottom: 1px solid #f0f2f5;
}
.row:last-child {
  border-bottom: none;
}
.row-lab {
  flex: 1;
  font-size: 28rpx;
  color: #1a1a1a;
}
.row-inp {
  width: 160rpx;
  text-align: right;
  font-size: 28rpx;
}
.row-val {
  font-size: 26rpx;
  color: #1a1a1a;
  max-width: 360rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.row-val.mute {
  color: #9aa3b2;
}
.chev {
  margin-left: 8rpx;
  color: #c0c4cc;
  font-size: 32rpx;
}
.radio-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 22rpx 0;
}
.radio {
  width: 36rpx;
  height: 36rpx;
  border-radius: 50%;
  border: 2rpx solid #c5cdd6;
  box-sizing: border-box;
}
.radio.on {
  border-color: #12B886;
  background: #12B886;
  box-shadow: inset 0 0 0 6rpx #fff;
}
.radio-t {
  font-size: 28rpx;
  color: #1a1a1a;
}
.tip {
  margin: 8rpx 0 20rpx;
  padding: 16rpx 20rpx;
  border-radius: 12rpx;
  font-size: 22rpx;
  line-height: 1.5;
}
.tip-warm {
  background: #fff5f5;
  color: #a33;
}
.tip-ok {
  background: #eefbf5;
  color: #0a7;
}
.safe {
  height: 180rpx;
}
.foot {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  gap: 20rpx;
  padding: 20rpx 28rpx calc(20rpx + env(safe-area-inset-bottom));
  background: #fff;
  box-shadow: 0 -4rpx 20rpx rgba(0, 0, 0, 0.04);
}
.ghost,
.primary {
  flex: 1;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 44rpx;
  font-size: 30rpx;
  font-weight: 600;
  margin: 0;
  padding: 0;
}
.ghost {
  background: #fff;
  color: #12B886;
  border: 2rpx solid #12B886;
}
.primary {
  flex: 1.6;
  background: #12B886;
  color: #fff;
  border: none;
}
.mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  z-index: 50;
  display: flex;
  align-items: flex-end;
}
.sheet {
  width: 100%;
  background: #fff;
  border-radius: 28rpx 28rpx 0 0;
  padding: 32rpx 28rpx calc(32rpx + env(safe-area-inset-bottom));
}
.sheet-t {
  display: block;
  font-size: 32rpx;
  font-weight: 700;
  margin-bottom: 16rpx;
}
.org-item {
  display: flex;
  justify-content: space-between;
  padding: 28rpx 0;
  border-bottom: 1px solid #f0f2f5;
}
.org-name {
  font-size: 28rpx;
  color: #1a1a1a;
}
.org-audit {
  font-size: 24rpx;
  color: #9aa3b2;
}
.sheet-btn {
  margin-top: 24rpx;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 42rpx;
  background: #12B886;
  color: #fff;
  font-size: 28rpx;
  font-weight: 600;
}
</style>
