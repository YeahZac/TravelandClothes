<template>
  <view class="page">
    <view class="card">
      <view class="cell">
        <text class="lab"><text class="req">*</text>主办方名称</text>
        <input class="ctrl" v-model="form.name" maxlength="64" placeholder="与公司 / 组织名称一致" />
      </view>
      <view class="cell">
        <text class="lab">Logo</text>
        <view class="logo" @tap="pickLogo">
          <CmsImage v-if="form.logo" class="logo-img" :src="form.logo" mode="aspectFill" />
          <text v-else class="logo-ph">上传</text>
        </view>
      </view>
      <view class="cell">
        <text class="lab">简介</text>
        <textarea class="area" v-model="form.intro" maxlength="500" placeholder="展示在小程序主办方页" />
      </view>
      <view class="cell">
        <text class="lab">联系人</text>
        <input class="ctrl" v-model="form.contactName" maxlength="32" placeholder="选填" />
      </view>
      <view class="cell">
        <text class="lab">联系电话</text>
        <input class="ctrl" v-model="form.contactPhone" maxlength="20" placeholder="选填" />
      </view>
      <view class="cell last">
        <text class="lab">微信号</text>
        <input class="ctrl" v-model="form.contactWechat" maxlength="40" placeholder="选填" />
      </view>
    </view>
    <view class="hint">创建后需运营审核通过，方可在公开展示中作为主办方。</view>
    <view class="foot">
      <button class="primary" hover-class="none" :loading="saving" @tap="save">保存</button>
    </view>
    <LoginSheet />
  </view>
</template>

<script setup>
import { getCurrentInstance, reactive, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import CmsImage from '../../components/CmsImage.vue'
import LoginSheet from '../../components/LoginSheet.vue'
import { saveMyActivityOrg } from '../../api/activity.js'
import { uploadMediaFile } from '../../utils/uploadMedia.js'
import { requireAuth } from '../../utils/loginGate.js'

const form = reactive({
  id: 0,
  name: '',
  logo: '',
  intro: '',
  contactName: '',
  contactPhone: '',
  contactWechat: '',
})
const saving = ref(false)
let channel = null

async function pickLogo() {
  uni.chooseImage({
    count: 1,
    sizeType: ['compressed'],
    success: async (res) => {
      const path = res.tempFilePaths && res.tempFilePaths[0]
      if (!path) return
      try {
        uni.showLoading({ title: '上传中' })
        const out = await uploadMediaFile(path, { folder: 'org' })
        form.logo = out.path
      } catch (e) {
        uni.showToast({ title: (e && e.message) || '上传失败', icon: 'none' })
      } finally {
        uni.hideLoading()
      }
    },
  })
}

async function save() {
  if (!requireAuth('/pages/activity/org-edit')) return
  if (!String(form.name || '').trim()) {
    uni.showToast({ title: '请填写主办方名称', icon: 'none' })
    return
  }
  saving.value = true
  try {
    const data = await saveMyActivityOrg({
      id: form.id || undefined,
      name: String(form.name).trim(),
      logo: form.logo,
      intro: form.intro,
      contactName: form.contactName,
      contactPhone: form.contactPhone,
      contactWechat: form.contactWechat,
    })
    const org = data && data.organization
    uni.showToast({ title: '已提交审核', icon: 'success' })
    if (channel && org) channel.emit('saved', org)
    setTimeout(() => uni.navigateBack(), 400)
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '保存失败', icon: 'none' })
  } finally {
    saving.value = false
  }
}

onLoad((q) => {
  if (!requireAuth('/pages/activity/org-edit')) return
  const inst = getCurrentInstance()
  const proxy = inst && inst.proxy
  channel = proxy && proxy.getOpenerEventChannel && proxy.getOpenerEventChannel()
  if (q && q.id) form.id = Number(q.id) || 0
})
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #f5f6f8;
  padding: 24rpx;
  padding-bottom: 180rpx;
}
.card {
  background: #fff;
  border-radius: 20rpx;
  padding: 8rpx 28rpx;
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
  font-weight: 600;
  margin-bottom: 12rpx;
}
.req {
  color: #e11d48;
}
.ctrl {
  width: 100%;
  font-size: 28rpx;
}
.area {
  width: 100%;
  min-height: 140rpx;
  font-size: 26rpx;
}
.logo {
  width: 128rpx;
  height: 128rpx;
  border-radius: 16rpx;
  background: #f5f6f8;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}
.logo-img {
  width: 100%;
  height: 100%;
}
.logo-ph {
  font-size: 24rpx;
  color: #9aa3b2;
}
.hint {
  margin-top: 16rpx;
  font-size: 22rpx;
  color: #9aa3b2;
  padding: 0 8rpx;
}
.foot {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 20rpx 28rpx calc(20rpx + env(safe-area-inset-bottom));
  background: #fff;
}
.primary {
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 44rpx;
  background: #12b886;
  color: #fff;
  font-size: 30rpx;
  font-weight: 600;
  border: none;
  margin: 0;
}
</style>
