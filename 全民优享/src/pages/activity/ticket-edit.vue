<template>
  <view class="page">
    <view class="card">
      <view class="cell">
        <text class="lab"><text class="req">*</text>票种名称</text>
        <input class="ctrl" v-model="form.name" placeholder="请输入票种名称" maxlength="40" />
      </view>
      <view class="cell">
        <text class="lab"><text class="req">*</text>票种价格</text>
        <input
          class="ctrl"
          type="digit"
          :value="priceText"
          placeholder="免费"
          @input="onPrice"
        />
      </view>
      <view class="cell last">
        <text class="lab">票种数量</text>
        <input
          class="ctrl"
          type="number"
          :value="stockText"
          placeholder="不限制"
          @input="onStock"
        />
      </view>
    </view>

    <view class="card">
      <view class="sw-row">
        <text class="sw-lab">报名需审核</text>
        <switch :checked="form.needAudit" color="#12B886" @change="onNeedAudit" />
      </view>
      <view class="sw-row">
        <text class="sw-lab">限制订购日期</text>
        <switch :checked="limitOrder" color="#12B886" @change="(e) => (limitOrder = !!e.detail.value)" />
      </view>
      <view class="sw-row">
        <text class="sw-lab">限制票券有效期</text>
        <switch :checked="limitValid" color="#12B886" @change="(e) => (limitValid = !!e.detail.value)" />
      </view>
      <view class="cell last">
        <text class="lab">票种说明</text>
        <textarea class="area" v-model="form.auditHint" maxlength="200" placeholder="选填" />
        <text class="counter">{{ (form.auditHint || '').length }}/200</text>
      </view>
    </view>

    <view class="foot">
      <button class="primary" hover-class="none" @tap="save">保存</button>
    </view>
  </view>
</template>

<script setup>
import { getCurrentInstance, reactive, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'

const form = reactive({
  name: '',
  priceYuan: 0,
  stock: 0,
  needAudit: false,
  auditHint: '',
})
const priceText = ref('')
const stockText = ref('')
const limitOrder = ref(false)
const limitValid = ref(false)
let channel = null

function onPrice(e) {
  const v = String(e.detail.value || '').trim()
  priceText.value = v
  form.priceYuan = v === '' ? 0 : Math.max(0, Number(v) || 0)
}
function onStock(e) {
  const v = String(e.detail.value || '').trim()
  stockText.value = v
  form.stock = v === '' ? 0 : Math.max(0, Number(v) || 0)
}
function onNeedAudit(e) {
  form.needAudit = !!e.detail.value
}

function save() {
  if (!String(form.name || '').trim()) {
    uni.showToast({ title: '请填写票种名称', icon: 'none' })
    return
  }
  const payload = {
    name: String(form.name).trim(),
    priceYuan: Number(form.priceYuan) || 0,
    stock: Number(form.stock) || 0,
    needAudit: !!form.needAudit,
    auditHint: String(form.auditHint || '').trim(),
    limitOrder: !!limitOrder.value,
    limitValid: !!limitValid.value,
  }
  if (channel) channel.emit('saved', payload)
  uni.navigateBack()
}

onLoad(() => {
  const inst = getCurrentInstance()
  const proxy = inst && inst.proxy
  channel = proxy && proxy.getOpenerEventChannel && proxy.getOpenerEventChannel()
  if (channel && channel.on) {
    channel.on('init', (t) => {
      if (!t) return
      form.name = t.name || ''
      form.priceYuan = Number(t.priceYuan) || 0
      form.stock = Number(t.stock) || 0
      form.needAudit = !!t.needAudit
      form.auditHint = t.auditHint || ''
      priceText.value = form.priceYuan > 0 ? String(form.priceYuan) : ''
      stockText.value = form.stock > 0 && form.stock < 9999 ? String(form.stock) : ''
      limitOrder.value = !!t.limitOrder
      limitValid.value = !!t.limitValid
    })
  }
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
  margin-bottom: 20rpx;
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
.sw-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 28rpx 0;
  border-bottom: 1px solid #f0f2f5;
}
.sw-lab {
  font-size: 28rpx;
}
.area {
  width: 100%;
  min-height: 160rpx;
  font-size: 26rpx;
}
.counter {
  display: block;
  text-align: right;
  font-size: 22rpx;
  color: #9aa3b2;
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
