<template>
  <view class="page">
    <view v-if="loading" class="tip">加载中…</view>
    <view v-else class="card">
      <view v-if="show('name')" class="cell">
        <text class="lab" :class="{ req: required('name') }">名称</text>
        <input class="ctrl" v-model="form.name" placeholder="请输入名称" maxlength="40" />
      </view>
      <view v-if="show('images')" class="cell">
        <text class="lab" :class="{ req: required('images') }">图片（最多9张）</text>
        <view class="imgs">
          <view v-for="(u, i) in form.images" :key="i" class="img-item">
            <CmsImage class="img" :src="u" mode="aspectFill" />
            <text class="del" @click="form.images.splice(i, 1)">×</text>
          </view>
          <view v-if="form.images.length < 9" class="add" @click="pickImages">+</view>
        </view>
      </view>
      <view v-if="show('intro')" class="cell">
        <text class="lab" :class="{ req: required('intro') }">简介</text>
        <textarea
          class="ctrl area short"
          v-model="form.intro"
          maxlength="500"
          placeholder="介绍一下（最多500字）"
          :auto-height="false"
        />
        <text class="hint">最多 500 字</text>
      </view>
      <view v-if="show('phone')" class="cell">
        <text class="lab" :class="{ req: required('phone') }">手机号（仅主办可见）</text>
        <input class="ctrl" v-model="form.phone" type="number" maxlength="11" placeholder="手机号" />
      </view>
      <view v-if="show('wechat')" class="cell">
        <text class="lab" :class="{ req: required('wechat') }">微信号（仅主办可见）</text>
        <input class="ctrl" v-model="form.wechat" placeholder="微信号" />
      </view>
      <view v-if="groups.length" class="cell">
        <text class="lab">分组</text>
        <picker :range="groups" range-key="name" @change="onGroup">
          <view class="ctrl pick">{{ groupName || '选择分组' }}</view>
        </picker>
      </view>
      <button class="submit" :loading="busy" @click="submit">提交报名</button>
    </view>
    <LoginSheet />
  </view>
</template>

<script setup>
import { reactive, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import CmsImage from '../../components/CmsImage.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import { getVote, submitVoteEntry } from '../../api/vote.js'
import { uploadMediaFile } from '../../utils/uploadMedia.js'
import { requireAuth } from '../../utils/loginGate.js'

const id = ref(0)
const loading = ref(true)
const busy = ref(false)
const fields = ref({})
const groups = ref([])
const groupId = ref(0)
const groupName = ref('')
const form = reactive({
  name: '',
  images: [],
  intro: '',
  phone: '',
  wechat: '',
})

function mode(k) {
  return (fields.value && fields.value[k]) || 'optional'
}
function show(k) {
  if (k === 'video') return false
  return mode(k) !== 'hidden'
}
function required(k) {
  return mode(k) === 'required'
}

function onGroup(e) {
  const i = Number(e.detail.value) || 0
  const g = groups.value[i]
  groupId.value = g ? g.id : 0
  groupName.value = g ? g.name : ''
}

async function pickImages() {
  uni.chooseImage({
    count: Math.max(1, 9 - form.images.length),
    sizeType: ['compressed'],
    success: async (res) => {
      const paths = res.tempFilePaths || []
      uni.showLoading({ title: '上传中' })
      try {
        for (const p of paths) {
          const out = await uploadMediaFile(p, { folder: 'vote' })
          form.images.push(out.path)
        }
      } catch (e) {
        uni.showToast({ title: (e && e.message) || '上传失败', icon: 'none' })
      } finally {
        uni.hideLoading()
      }
    },
  })
}

async function submit() {
  if (!requireAuth(`/pages/vote/entry-form?id=${id.value}`)) return
  busy.value = true
  try {
    await submitVoteEntry(id.value, {
      name: form.name,
      images: form.images,
      intro: form.intro,
      phone: form.phone,
      wechat: form.wechat,
      groupId: groupId.value,
    })
    uni.showToast({ title: '已提交，待审核', icon: 'success' })
    setTimeout(() => uni.navigateBack(), 600)
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '提交失败', icon: 'none' })
  } finally {
    busy.value = false
  }
}

onLoad(async (q) => {
  id.value = Number((q && q.id) || 0)
  if (!requireAuth(`/pages/vote/entry-form?id=${id.value}`, '请先登录')) return
  try {
    const data = await getVote(id.value, { bumpView: false })
    fields.value = (data.campaign && data.campaign.fields) || {}
    groups.value = data.groups || []
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
})
</script>

<style scoped>
.page { min-height: 100vh; background: var(--paper, #fbf8f4); padding: 24rpx 32rpx; box-sizing: border-box; }
.tip { text-align: center; color: var(--ink-3, #a89b91); padding: 80rpx; }
.card {
  background: #fff; border-radius: var(--radius-card, 28rpx); padding: 8rpx 32rpx 32rpx;
}
.cell { padding: 24rpx 0; border-bottom: 1px solid var(--line-soft, #f0e8dd); }
.lab { display: block; font-size: 28rpx; margin-bottom: 16rpx; color: var(--ink, #2b2520); font-weight: 500; }
.lab.req::before { content: '*'; color: var(--warn, #c23a2a); margin-right: 6rpx; }
.ctrl {
  width: 100%; height: 88rpx; line-height: 88rpx; box-sizing: border-box;
  background: var(--paper-soft, #f7f1ea); border-radius: var(--radius-input, 16rpx);
  padding: 0 28rpx; font-size: 30rpx; color: var(--ink, #2b2520);
}
.ctrl.area { height: auto; min-height: 160rpx; line-height: 1.5; padding: 24rpx 28rpx; }
.ctrl.area.short {
  height: 140rpx; min-height: 140rpx; max-height: 140rpx;
  line-height: 1.45; padding: 20rpx 24rpx; font-size: 28rpx;
}
.hint {
  display: block; margin-top: 12rpx; font-size: 22rpx; color: var(--ink-3, #a89b91); line-height: 1.4;
}
.ctrl.pick { display: flex; align-items: center; }
.imgs { display: flex; flex-wrap: wrap; gap: 16rpx; }
.img-item { position: relative; width: 160rpx; height: 160rpx; }
.img { width: 100%; height: 100%; border-radius: var(--radius-input, 16rpx); }
.del {
  position: absolute; right: -8rpx; top: -8rpx; width: 40rpx; height: 40rpx;
  background: #111; color: #fff; border-radius: 50%; text-align: center; line-height: 40rpx; font-size: 24rpx;
}
.add {
  width: 160rpx; height: 160rpx; border-radius: var(--radius-input, 16rpx);
  background: var(--paper-soft, #f7f1ea);
  display: flex; align-items: center; justify-content: center; font-size: 48rpx; color: var(--ink-3, #a89b91);
}
.submit {
  margin-top: 32rpx; background: var(--accent, #d83068); color: #fff; border: none;
  border-radius: var(--radius-input, 16rpx); height: 88rpx; line-height: 88rpx; font-size: 32rpx; font-weight: 600;
}
.submit::after { border: none; }
</style>
