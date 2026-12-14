<template>
  <view class="page" v-if="ready">
    <view v-if="!fields.length" class="empty-tip">本活动无需填写额外信息，确认后提交报名</view>
    <view v-for="f in fields" :key="f.key" v-show="isFieldVisible(f)" class="field">
      <view class="lab">
        <text>{{ f.label }}</text>
        <text v-if="f.required" class="req">*</text>
      </view>
      <text v-if="f.hint" class="hint">({{ f.hint }})</text>

      <textarea
        v-if="f.type === 'textarea'"
        class="inp area"
        v-model="form[f.key]"
        :placeholder="fieldPlaceholder(f)"
      />

      <radio-group
        v-else-if="f.type === 'radio'"
        class="choice-group"
        :value="String(form[f.key] || '')"
        @change="(e) => onRadio(f.key, e)"
      >
        <label v-for="(opt, oi) in (f.options || [])" :key="f.key + '-r-' + oi" class="choice">
          <radio :value="String(opt)" :checked="String(form[f.key] || '') === String(opt)" color="#00b37a" />
          <text>{{ opt }}</text>
        </label>
      </radio-group>

      <checkbox-group
        v-else-if="f.type === 'checkbox'"
        class="choice-group"
        @change="(e) => onCheckbox(f.key, e)"
      >
        <label v-for="(opt, oi) in (f.options || [])" :key="f.key + '-c-' + oi" class="choice">
          <checkbox
            :value="String(opt)"
            :checked="(form[f.key] || []).includes(String(opt))"
            color="#00b37a"
          />
          <text>{{ opt }}</text>
        </label>
      </checkbox-group>

      <picker
        v-else-if="f.type === 'date'"
        mode="date"
        :value="form[f.key] || defaultDateValue()"
        @change="(e) => onDate(f.key, e)"
      >
        <view class="inp date-inp" :class="{ placeholder: !form[f.key] }">
          {{ form[f.key] || datePlaceholder(f) }}
        </view>
      </picker>

      <!-- 时间：到分钟 = 日期 + 时间 两个 picker -->
      <view v-else-if="f.type === 'datetime'" class="dt-row">
        <picker
          mode="date"
          :value="datePart(form[f.key]) || defaultDateValue()"
          @change="(e) => onDateTimeDate(f.key, e)"
        >
          <view class="inp date-inp half" :class="{ placeholder: !datePart(form[f.key]) }">
            {{ datePart(form[f.key]) || '选择日期' }}
          </view>
        </picker>
        <picker
          mode="time"
          :value="timePart(form[f.key]) || '12:00'"
          @change="(e) => onDateTimeTime(f.key, e)"
        >
          <view class="inp date-inp half" :class="{ placeholder: !timePart(form[f.key]) }">
            {{ timePart(form[f.key]) || '选择时间' }}
          </view>
        </picker>
      </view>

      <!-- 时间范围：开始 / 结束 各一对 date+time -->
      <view v-else-if="f.type === 'datetimerange'" class="range-block">
        <view class="range-lab">开始</view>
        <view class="dt-row">
          <picker
            mode="date"
            :value="datePart(rangeVal(f.key).start) || defaultDateValue()"
            @change="(e) => onRangeDate(f.key, 'start', e)"
          >
            <view class="inp date-inp half" :class="{ placeholder: !datePart(rangeVal(f.key).start) }">
              {{ datePart(rangeVal(f.key).start) || '日期' }}
            </view>
          </picker>
          <picker
            mode="time"
            :value="timePart(rangeVal(f.key).start) || '12:00'"
            @change="(e) => onRangeTime(f.key, 'start', e)"
          >
            <view class="inp date-inp half" :class="{ placeholder: !timePart(rangeVal(f.key).start) }">
              {{ timePart(rangeVal(f.key).start) || '时间' }}
            </view>
          </picker>
        </view>
        <view class="range-lab">结束</view>
        <view class="dt-row">
          <picker
            mode="date"
            :value="datePart(rangeVal(f.key).end) || defaultDateValue()"
            @change="(e) => onRangeDate(f.key, 'end', e)"
          >
            <view class="inp date-inp half" :class="{ placeholder: !datePart(rangeVal(f.key).end) }">
              {{ datePart(rangeVal(f.key).end) || '日期' }}
            </view>
          </picker>
          <picker
            mode="time"
            :value="timePart(rangeVal(f.key).end) || '12:00'"
            @change="(e) => onRangeTime(f.key, 'end', e)"
          >
            <view class="inp date-inp half" :class="{ placeholder: !timePart(rangeVal(f.key).end) }">
              {{ timePart(rangeVal(f.key).end) || '时间' }}
            </view>
          </picker>
        </view>
      </view>

      <input
        v-else
        class="inp"
        :type="f.type === 'phone' ? 'number' : f.type === 'number' ? 'digit' : 'text'"
        :maxlength="f.type === 'phone' ? 11 : f.type === 'number' ? 16 : f.type === 'idcard' ? 18 : 64"
        v-model="form[f.key]"
        :placeholder="fieldPlaceholder(f)"
      />
    </view>
    <view class="dock">
      <view class="dock-spacer" />
      <button class="next" :loading="busy" @click="submit">{{ fields.length ? '下一步' : '提交报名' }}</button>
    </view>
  </view>
  <view v-else class="tip">{{ loadErr || '加载中…' }}</view>
</template>

<script setup>
import { reactive, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { request } from '../../api/request.js'
import { isAuthed, goLogin, currentPagePath } from '../../utils/loginGate.js'
import { placeOrder, payOrder } from '../../store/order.js'

function fieldPlaceholder(f) {
  const p = String((f && f.placeholder) || '').trim()
  const label = String((f && f.label) || '').trim()
  if (p) return p.startsWith('请输入') ? p : `请输入${p}`
  if (label.startsWith('请输入')) return label
  return `请输入${label}`
}

function datePlaceholder(f) {
  const p = String((f && f.placeholder) || '').trim()
  if (p) return p
  return `请选择${String((f && f.label) || '日期')}`
}

function defaultDateValue() {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function datePart(s) {
  const m = String(s || '').trim().match(/^(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : ''
}

function timePart(s) {
  const m = String(s || '')
    .trim()
    .match(/\d{4}-\d{2}-\d{2}[ T](\d{2}):(\d{2})/)
  return m ? `${m[1]}:${m[2]}` : ''
}

function joinDateTime(date, time) {
  const d = String(date || '').trim()
  const t = String(time || '').trim()
  if (!d || !t) return d && t ? `${d} ${t}` : d || ''
  return `${d} ${t.slice(0, 5)}`
}

function normalizeShowWhen(raw) {
  if (raw == null || raw === '' || raw === false) return null
  let obj = raw
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw)
    } catch (_) {
      return null
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  const key = String(obj.key || obj.fieldKey || obj.field_key || '').trim()
  if (!key) return null
  let list = []
  if (Array.isArray(obj.in)) list = obj.in
  else if (Array.isArray(obj.values)) list = obj.values
  else if (obj.equals != null && obj.equals !== '') list = [obj.equals]
  else if (obj.value != null && obj.value !== '') list = [obj.value]
  list = [...new Set(list.map((x) => String(x == null ? '' : x).trim()).filter(Boolean))]
  if (!list.length) return null
  return { key, in: list }
}

function normalizeFormField(raw) {
  const f = { ...(raw || {}) }
  const key = String(f.key || '').trim()
  const label = String(f.label || '').trim()
  let type = String(f.type || 'text').trim() || 'text'
  let options = Array.isArray(f.options) ? f.options.map((x) => String(x || '').trim()).filter(Boolean) : []

  if (key === 'gender' || label === '性别') {
    type = 'radio'
    if (!options.length) options = ['男', '女']
  } else if (key === 'birthday' || label === '生日' || type === 'date') {
    type = 'date'
  }

  return { ...f, key, label, type, options, showWhen: normalizeShowWhen(f.showWhen || f.show_when) }
}

const fields = ref([])
const form = reactive({})
const busy = ref(false)
const ready = ref(false)
const loadErr = ref('')
let payload = { activityId: 0, ticketIds: [], qty: 1 }

function rangeVal(key) {
  const v = form[key]
  if (v && typeof v === 'object') return v
  return { start: '', end: '' }
}

function isFieldVisible(field, visiting = null) {
  const sw = field && field.showWhen
  if (!sw || !sw.key) return true
  const seen = visiting || new Set()
  const selfKey = String((field && field.key) || '')
  if (selfKey) {
    if (seen.has(selfKey)) return true
    seen.add(selfKey)
  }
  const parent = fields.value.find((f) => f && String(f.key || '') === sw.key)
  if (parent && parent.key !== selfKey && !isFieldVisible(parent, seen)) return false
  if (parent && String(parent.type || '') !== 'radio') return false
  const cur = form[sw.key]
  const curStr = cur == null ? '' : String(cur).trim()
  if (!curStr) return false
  return (sw.in || []).map(String).includes(curStr)
}

function clearHiddenFields() {
  for (const f of fields.value) {
    if (isFieldVisible(f)) continue
    if (f.type === 'checkbox') form[f.key] = []
    else if (f.type === 'datetimerange') form[f.key] = { start: '', end: '' }
    else form[f.key] = ''
  }
}

function onRadio(key, e) {
  form[key] = (e && e.detail && e.detail.value) || ''
  clearHiddenFields()
}

function onCheckbox(key, e) {
  form[key] = (e && e.detail && e.detail.value) || []
}

function onDate(key, e) {
  form[key] = (e && e.detail && e.detail.value) || ''
}

function onDateTimeDate(key, e) {
  const d = (e && e.detail && e.detail.value) || ''
  const t = timePart(form[key]) || '12:00'
  form[key] = joinDateTime(d, t)
}

function onDateTimeTime(key, e) {
  const t = (e && e.detail && e.detail.value) || ''
  const d = datePart(form[key]) || defaultDateValue()
  form[key] = joinDateTime(d, t)
}

function onRangeDate(key, side, e) {
  const cur = { ...rangeVal(key) }
  const d = (e && e.detail && e.detail.value) || ''
  const t = timePart(cur[side]) || '12:00'
  cur[side] = joinDateTime(d, t)
  form[key] = cur
}

function onRangeTime(key, side, e) {
  const cur = { ...rangeVal(key) }
  const t = (e && e.detail && e.detail.value) || ''
  const d = datePart(cur[side]) || defaultDateValue()
  cur[side] = joinDateTime(d, t)
  form[key] = cur
}

function isValidDateDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const y = Number(s.slice(0, 4))
  const m = Number(s.slice(5, 7))
  const d = Number(s.slice(8, 10))
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() + 1 === m && dt.getDate() === d
}

function isValidDateTimeMinute(s) {
  const m = String(s || '')
    .trim()
    .match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})$/)
  if (!m) return false
  if (!isValidDateDay(m[1])) return false
  const hh = Number(m[2])
  const mm = Number(m[3])
  return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59
}

async function submit() {
  if (busy.value) return
  // 登录已在「立即报名 / 选票」前置校验；此处仅静默兜底，避免表单页再弹「请先微信授权」
  if (!isAuthed()) {
    goLogin(currentPagePath() || `/pages/activity/form`)
    return
  }
  busy.value = true
  try {
    clearHiddenFields()
    const visible = fields.value.filter((f) => isFieldVisible(f))
    for (const f of visible) {
      if (f.type === 'checkbox') {
        const arr = Array.isArray(form[f.key]) ? form[f.key] : []
        if (f.required && !arr.length) throw new Error(`请选择${f.label}`)
        continue
      }
      if (f.type === 'radio' || f.type === 'date') {
        const v = String(form[f.key] || '').trim()
        if (f.required && !v) throw new Error(`请选择${f.label}`)
        if (f.type === 'date' && v && !isValidDateDay(v)) throw new Error(`${f.label}请选择有效日期`)
        continue
      }
      if (f.type === 'datetime') {
        const v = String(form[f.key] || '').trim()
        if (f.required && !v) throw new Error(`请选择${f.label}`)
        if (v && !isValidDateTimeMinute(v)) throw new Error(`${f.label}请选择到分钟的时间`)
        continue
      }
      if (f.type === 'datetimerange') {
        const r = rangeVal(f.key)
        if (f.required && (!r.start || !r.end)) throw new Error(`请选择${f.label}`)
        if ((r.start || r.end) && (!r.start || !r.end)) throw new Error(`${f.label}请完整选择开始与结束时间`)
        if (r.start && !isValidDateTimeMinute(r.start)) throw new Error(`${f.label}开始时间无效`)
        if (r.end && !isValidDateTimeMinute(r.end)) throw new Error(`${f.label}结束时间无效`)
        if (r.start && r.end && r.start > r.end) throw new Error(`${f.label}开始时间不能晚于结束时间`)
        continue
      }
      const v = String(form[f.key] || '').trim()
      if (f.required && !v) throw new Error(`请填写${f.label}`)
      if ((f.key === 'phone' || f.type === 'phone') && v && !/^1\d{10}$/.test(v)) {
        throw new Error('请填写有效手机号')
      }
      if (f.type === 'number' && v && !/^-?\d+(\.\d+)?$/.test(v)) {
        throw new Error(`${f.label}请填写数字`)
      }
    }
    const formOut = {}
    for (const f of visible) {
      if (f.type === 'checkbox') {
        formOut[f.key] = Array.isArray(form[f.key]) ? form[f.key] : []
      } else if (f.type === 'datetimerange') {
        formOut[f.key] = { ...rangeVal(f.key) }
      } else {
        formOut[f.key] = form[f.key]
      }
    }
    const body = {
      orderType: 'activity',
      activityId: payload.activityId,
      ticketIds: payload.ticketIds,
      qty: payload.qty,
      form: formOut,
    }
    const r = await placeOrder(body)
    if (!r || r.ok === false) throw new Error((r && r.msg) || '提交失败')
    if (r.needWxPay && r.orderNo) {
      const paid = await payOrder(r.orderNo)
      if (!paid || paid.ok === false) {
        throw new Error((paid && paid.msg) || '支付未完成，请重新提交')
      }
    }
    const rid = r.registrationId
    if (!rid) throw new Error('报名已提交，但未返回报名号')
    uni.redirectTo({ url: `/pages/activity/result?id=${rid}` })
  } catch (e) {
    uni.showToast({ title: (e && e.message) || '提交失败', icon: 'none' })
  } finally {
    busy.value = false
  }
}

onLoad(async (q) => {
  uni.setNavigationBarTitle({ title: '填写报名表单' })
  try {
    payload = JSON.parse(decodeURIComponent((q && q.payload) || '{}'))
  } catch (_) {
    payload = { activityId: Number((q && q.id) || 0), ticketIds: [], qty: 1 }
  }
  try {
    const data = await request(`/api/traffic/v1/activities/${payload.activityId}`, {
      method: 'GET',
      noCache: true,
    })
    const allFields = (data.activity && data.activity.formFields) || []
    const selected = (payload.ticketIds || []).map((x) => Number(x)).filter((n) => n > 0)
    fields.value = allFields
      .filter((f) => {
        const scope = Array.isArray(f.forTicketIds) ? f.forTicketIds.map(Number).filter((n) => Number.isFinite(n)) : []
        if (!scope.length) return true // 未配置 = 全部票种
        if (scope.length === 1 && scope[0] === 0) return false
        if (!selected.length) return true
        return scope.some((id) => id > 0 && selected.includes(id))
      })
      .map(normalizeFormField)
    fields.value.forEach((f) => {
      if (f.type === 'checkbox') form[f.key] = []
      else if (f.type === 'datetimerange') form[f.key] = { start: '', end: '' }
      else form[f.key] = ''
    })
    ready.value = true
  } catch (e) {
    loadErr.value = (e && e.message) || '加载失败'
    uni.showToast({ title: loadErr.value, icon: 'none' })
  }
})
</script>

<style scoped>
.page { min-height: 100vh; background: #fff; padding: 24rpx 28rpx 160rpx; }
.empty-tip {
  margin-bottom: 24rpx; padding: 20rpx; border-radius: 12rpx;
  background: #f7f8fa; color: #666; font-size: 26rpx; line-height: 1.5;
}
.field { margin-bottom: 28rpx; }
.lab { font-size: 28rpx; font-weight: 700; color: #222; }
.req { color: #e5484d; margin-left: 4rpx; }
.hint { display: block; margin-top: 6rpx; font-size: 22rpx; color: #999; }
.inp {
  margin-top: 12rpx; width: 100%; min-height: 80rpx; padding: 0 20rpx;
  border: 1px solid #e6e6e6; border-radius: 12rpx; font-size: 28rpx; box-sizing: border-box;
}
.date-inp {
  display: flex; align-items: center; color: #222;
}
.date-inp.placeholder { color: #999; }
.dt-row {
  margin-top: 12rpx; display: flex; gap: 12rpx;
}
.dt-row .half {
  margin-top: 0; flex: 1; min-width: 0;
}
.range-block { margin-top: 8rpx; }
.range-lab { margin-top: 12rpx; font-size: 24rpx; color: #666; }
.area { min-height: 160rpx; padding: 16rpx 20rpx; }
.choice-group { margin-top: 12rpx; display: flex; flex-direction: column; gap: 16rpx; }
.choice { display: flex; align-items: center; gap: 12rpx; font-size: 28rpx; color: #333; }
.dock {
  position: fixed; left: 0; right: 0; bottom: 0;
  display: flex; align-items: center; justify-content: flex-end; gap: 16rpx;
  padding: 16rpx 24rpx calc(16rpx + env(safe-area-inset-bottom));
  background: #fff; border-top: 1px solid #eee;
}
.dock-spacer { flex: 1; }
.next {
  width: auto; min-width: 220rpx; margin: 0; padding: 0 40rpx;
  height: 88rpx; line-height: 88rpx; border-radius: 999rpx;
  background: #00b37a; color: #fff; font-size: 30rpx; font-weight: 700; border: none;
  flex-shrink: 0;
}
.tip { padding: 80rpx; text-align: center; color: #999; }
</style>
