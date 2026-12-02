<template>
  <view class="page">
    <view v-if="loading" class="tip">加载中…</view>
    <view v-else class="card">
      <view v-if="show('name')" class="field">
        <text class="lab" :class="{ req: required('name') }">名称</text>
        <input v-model="form.name" placeholder="请输入名称" maxlength="40" />
      </view>
      <view v-if="show('images')" class="field">
        <text class="lab" :class="{ req: required('images') }">图片（最多9张）</text>
        <view class="imgs">
          <view v-for="(u, i) in form.images" :key="i" class="img-item">
            <CmsImage class="img" :src="u" mode="aspectFill" />
            <text class="del" @click="form.images.splice(i, 1)">×</text>
          </view>
          <view v-if="form.images.length < 9" class="add" @click="pickImages">+</view>
        </view>
      </view>
      <view v-if="show('video')" class="field">
        <text class="lab" :class="{ req: required('video') }">短视频</text>
        <button size="mini" @click="pickVideo">{{ form.videoUrl ? '已选视频，点击重选' : '上传短视频' }}</button>
      </view>
      <view v-if="show('intro')" class="field">
        <text class="lab" :class="{ req: required('intro') }">简介</text>
        <textarea v-model="form.intro" maxlength="500" placeholder="介绍一下" />
      </view>
      <view v-if="show('phone')" class="field">
        <text class="lab" :class="{ req: required('phone') }">手机号（仅主办可见）</text>
        <input v-model="form.phone" type="number" maxlength="11" placeholder="手机号" />
      </view>
      <view v-if="show('wechat')" class="field">
        <text class="lab" :class="{ req: required('wechat') }">微信号（仅主办可见）</text>
        <input v-model="form.wechat" placeholder="微信号" />
      </view>
      <view v-if="groups.length" class="field">
        <text class="lab">分组</text>
        <picker :range="groups" range-key="name" @change="onGroup">
          <view class="picker">{{ groupName || '选择分组' }}</view>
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
  videoUrl: '',
  intro: '',
  phone: '',
  wechat: '',
})

function mode(k) {
  return (fields.value && fields.value[k]) || 'optional'
}
function show(k) {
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

function pickVideo() {
  uni.chooseVideo({
    maxDuration: 360,
    success: async (res) => {
      try {
        uni.showLoading({ title: '上传中' })
        const out = await uploadMediaFile(res.tempFilePath, { folder: 'vote', kind: 'video' })
        form.videoUrl = out.path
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
      videoUrl: form.videoUrl,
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
.page { min-height: 100vh; background: #f5f6f8; padding: 24rpx; }
.tip { text-align: center; color: #999; padding: 80rpx; }
.card { background: #fff; border-radius: 16rpx; padding: 24rpx; }
.field { margin-bottom: 24rpx; }
.lab { display: block; font-size: 26rpx; margin-bottom: 10rpx; color: #333; }
.lab.req::before { content: '*'; color: #e11; margin-right: 4rpx; }
input, textarea {
  width: 100%; box-sizing: border-box; background: #f7f8fa; border-radius: 12rpx;
  padding: 18rpx 20rpx; font-size: 28rpx;
}
textarea { min-height: 140rpx; }
.imgs { display: flex; flex-wrap: wrap; gap: 12rpx; }
.img-item { position: relative; width: 160rpx; height: 160rpx; }
.img { width: 100%; height: 100%; border-radius: 8rpx; }
.del {
  position: absolute; right: -6rpx; top: -6rpx; width: 36rpx; height: 36rpx;
  background: #111; color: #fff; border-radius: 50%; text-align: center; line-height: 36rpx; font-size: 24rpx;
}
.add {
  width: 160rpx; height: 160rpx; border-radius: 8rpx; background: #f0f0f0;
  display: flex; align-items: center; justify-content: center; font-size: 48rpx; color: #999;
}
.picker { padding: 16rpx 20rpx; background: #f7f8fa; border-radius: 12rpx; }
.submit {
  margin-top: 12rpx; background: #3b82f6; color: #fff; border: none; border-radius: 12rpx;
  height: 84rpx; line-height: 84rpx;
}
.submit::after { border: none; }
</style>
