<template>
  <view v-if="visible" class="mask" @click="onMask">
    <view class="sheet" @click.stop>
      <view class="handle" />

      <!--
        官方口径：
        - wx.login / 服务端 token：身份态，可本地持久 + 静默刷新，无需每次点「登录」
        - 头像昵称：禁止静默拉取，只能 chooseAvatar + input type=nickname 由用户点选一次
        本页把「身份登录 + 头像昵称采集」合成一次授权；自由改资料放到「我的」编辑页
      -->
      <text class="title">{{ sheetTitle }}</text>
      <text class="sub">{{ sheetSub }}</text>

      <view v-if="needAgree" class="agree" @click="toggleAgree">
        <view class="box" :class="{ on: agreed }">
          <text v-if="agreed" class="tick">✓</text>
        </view>
        <view class="agree-txt">
          <text class="plain">我已阅读并同意</text>
          <text class="link" @click.stop="openLegal('tos')">《用户服务协议》</text>
          <text class="plain">、</text>
          <text class="link" @click.stop="openLegal('privacy')">《隐私政策》</text>
          <text class="plain">与</text>
          <text class="link" @click.stop="openLegal('energy')">《能量值规则》</text>
        </view>
      </view>

      <form v-if="needProfileAuth" @submit="onAuthorizeSubmit">
        <button
          class="avatar-btn"
          open-type="chooseAvatar"
          form-type="button"
          @chooseavatar="onChooseAvatar"
        >
          <image class="avatar" :src="avatarUrl || defaultAvatar" mode="aspectFill" />
          <text class="avatar-hint">{{ avatarUrl ? '已选微信头像' : '点选微信头像' }}</text>
        </button>

        <view class="nick-row">
          <text class="nick-lab">昵称</text>
          <input
            class="nick-inp"
            name="nickName"
            type="nickname"
            :value="nickName"
            placeholder="点此选用微信昵称"
            @blur="onNickInput"
            @nicknamereview="onNickReview"
          />
        </view>
        <text class="nick-tip">此处仅采集微信头像/昵称，不支持自定义修改；以后可在「我的」里改</text>

        <view v-if="showInvite" class="invite-field">
          <text class="invite-label">邀请码（选填）</text>
          <input
            class="invite-input"
            :class="{ err: inviteErr }"
            type="text"
            maxlength="16"
            :value="inviteCode"
            placeholder="有邀请码可填写，授权后不可改"
            placeholder-class="invite-ph"
            @input="onInviteInput"
            @blur="validateInvite"
          />
          <text v-if="inviteErr" class="invite-err">{{ inviteErr }}</text>
          <text v-else-if="inviteOk" class="invite-ok">邀请码有效</text>
        </view>

        <button class="wx-btn" form-type="submit" :loading="busy" :disabled="busy || (needAgree && !agreed)">
          授权并进入
        </button>
      </form>

      <!-- 年会：身份登录即可，资料在签到页采集 -->
      <block v-else>
        <view v-if="showInvite" class="invite-field">
          <text class="invite-label">邀请码（选填）</text>
          <input
            class="invite-input"
            :class="{ err: inviteErr }"
            type="text"
            maxlength="16"
            :value="inviteCode"
            placeholder="有邀请码可填写"
            placeholder-class="invite-ph"
            @input="onInviteInput"
            @blur="validateInvite"
          />
          <text v-if="inviteErr" class="invite-err">{{ inviteErr }}</text>
          <text v-else-if="inviteOk" class="invite-ok">邀请码有效</text>
        </view>
        <button
          class="wx-btn"
          :class="{ disabled: needAgree && !agreed }"
          :loading="busy"
          :disabled="busy"
          @click="onIdentityLoginOnly"
        >
          授权进入
        </button>
      </block>

      <button class="cancel" @click="close">取消</button>
    </view>
  </view>
</template>

<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { loginSheet, closeLoginSheet, markLoginSheetMounted } from '../store/loginSheet.js'
import {
  loginWithWeChat,
  fetchWxLoginCode,
  updateProfile,
  applyAuthSession,
  hasEverLogged,
  isLoggedIn,
} from '../api/auth.js'
import { fetchLegalMeta } from '../api/legal.js'
import { request, USE_REMOTE, getToken } from '../api/request.js'
import { runPostLoginSideEffects } from '../utils/postLogin.js'
import { readPendingInviteCode, clearPendingInvite } from '../utils/inviteCapture.js'
import { uploadAvatarFile, pickAvatarStoragePath, isTempAvatarPath } from '../utils/uploadAvatar.js'
import { isPlaceholderNick, needsProfileComplete } from '../utils/profileFields.js'
import { session } from '../store/session.js'

function redirectPath() {
  return String(loginSheet.redirect || '')
}

function currentRoute() {
  try {
    const pages = getCurrentPages()
    const cur = pages && pages.length ? pages[pages.length - 1] : null
    return cur && cur.route ? String(cur.route) : ''
  } catch (_) {
    return ''
  }
}

/** 年会签到/祝福：身份即可，资料在签到页收集 */
function isGalaFlow() {
  if (/pages\/gala\//.test(redirectPath())) return true
  if (/pages\/gala\//.test(currentRoute())) return true
  return false
}

const defaultAvatar =
  'https://mmbiz.qpic.cn/mmbiz/icTdbqWNOwNRna42FI242Lcia07jQodd2FJGIYQfG0LAJGFxM4FbnQP6yfMxBgJ0F3YRqJCJ1aPAK2dQagdusBZg/0'

const visible = ref(false)
const busy = ref(false)
const agreed = ref(false)
const inviteCode = ref('')
const inviteErr = ref('')
const inviteOk = ref(false)
const showInvite = ref(true)
const tosVersion = ref('1.0.0')
const privacyVersion = ref('1.0.0')
const nickName = ref('')
const avatarUrl = ref('')
const avatarLocal = ref('')
/** 已有服务端登录态，只需补头像昵称 */
const profileOnly = ref(false)

const TAB_ROOTS = [
  '/pages/home/index',
  '/pages/mall/index',
  '/pages/activity/list',
  '/pages/festival/index',
  '/pages/energy/index',
  '/pages/mine/index',
]

const needProfileAuth = computed(() => !isGalaFlow())
const needAgree = computed(() => !profileOnly.value)

const sheetTitle = computed(() => {
  if (profileOnly.value) return '授权头像昵称'
  if (isGalaFlow()) return '微信授权'
  return '微信授权'
})

const sheetSub = computed(() => {
  if (profileOnly.value) {
    return '点选一次微信头像与昵称即可；自定义修改请到「我的」编辑资料'
  }
  if (isGalaFlow()) {
    return '完成微信身份授权后即可继续；头像昵称在签到页填写'
  }
  return '登录态由微信静默维持。请点选微信头像与昵称完成授权（官方不支持静默读取）'
})

onMounted(() => {
  markLoginSheetMounted(1)
  visible.value = !!loginSheet.visible
  if (visible.value) bootstrap()
})
onUnmounted(() => markLoginSheetMounted(-1))

watch(
  () => loginSheet.visible,
  (v) => {
    visible.value = !!v
    if (v) bootstrap()
  }
)

async function bootstrap() {
  try {
    busy.value = false
    agreed.value = false
    inviteErr.value = ''
    inviteOk.value = false
    nickName.value = ''
    avatarUrl.value = ''
    avatarLocal.value = ''

    const logged = !!(getToken() && (isLoggedIn() || (session.user && session.user.loggedIn)))
    profileOnly.value = logged && needsProfileComplete(session.user || {}) && !isGalaFlow()
    if (profileOnly.value) {
      const sn = (session.user && session.user.nickName) || ''
      const sa = String((session.user && session.user.avatarUrl) || '').trim()
      nickName.value = !isPlaceholderNick(sn) ? sn : ''
      avatarUrl.value = sa || ''
    }

    if (isGalaFlow()) {
      clearPendingInvite()
      showInvite.value = false
      inviteCode.value = ''
    } else {
      showInvite.value = !hasEverLogged() && !profileOnly.value
      inviteCode.value = showInvite.value ? readPendingInviteCode() : ''
      if (!inviteCode.value) clearPendingInvite()
    }

    try {
      const meta = await Promise.race([
        fetchLegalMeta(),
        new Promise((r) => setTimeout(() => r(null), 3000)),
      ])
      if (meta && meta.tos && meta.tos.version) tosVersion.value = meta.tos.version
      if (meta && meta.privacy && meta.privacy.version) privacyVersion.value = meta.privacy.version
    } catch (_) {}

    if (showInvite.value && inviteCode.value) {
      const ok = await validateInvite()
      if (ok === false) {
        inviteCode.value = ''
        inviteErr.value = ''
        clearPendingInvite()
      }
    } else inviteErr.value = ''
  } catch (e) {
    console.warn('[loginSheet] bootstrap', e && e.message)
    busy.value = false
  }
}

function isLoginPage() {
  try {
    const pages = getCurrentPages()
    const cur = pages && pages.length ? pages[pages.length - 1] : null
    return !!(cur && cur.route && String(cur.route).includes('pages/login/index'))
  } catch (_) {
    return false
  }
}

function close() {
  closeLoginSheet()
  if (isLoginPage()) {
    uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) })
  }
}

function onMask() {
  if (!busy.value) close()
}

function toggleAgree() {
  agreed.value = !agreed.value
}

function openLegal(id) {
  uni.navigateTo({ url: `/pages/legal/detail?id=${id}` })
}

function onInviteInput(e) {
  const v = (e && e.detail && e.detail.value) || ''
  inviteCode.value = String(v)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
  inviteErr.value = ''
  inviteOk.value = false
}

async function validateInvite() {
  const code = inviteCode.value
  if (!code) {
    inviteErr.value = ''
    inviteOk.value = false
    return true
  }
  if (!USE_REMOTE) return true
  try {
    const r = await request(`/api/traffic/v1/invite/check?code=${encodeURIComponent(code)}`, {
      method: 'GET',
      timeout: 5000,
    })
    if (r && r.valid) {
      inviteErr.value = ''
      inviteOk.value = true
      return true
    }
    inviteErr.value = (r && r.msg) || '邀请码错误或不存在'
    inviteOk.value = false
    return false
  } catch (_) {
    inviteErr.value = ''
    inviteOk.value = false
    return true
  }
}

function afterLoginNav() {
  try {
    afterLoginNavUnsafe()
  } catch (e) {
    console.warn('[loginSheet] nav', e && e.message)
    closeLoginSheet()
    uni.switchTab({ url: '/pages/home/index', fail() {} })
  }
}

function afterLoginNavUnsafe() {
  const redirect = loginSheet.redirect || ''
  const onLoginRoute = isLoginPage()
  closeLoginSheet()
  if (onLoginRoute) {
    if (!redirect) {
      uni.switchTab({ url: '/pages/mine/index' })
      return
    }
    const raw = decodeURIComponent(redirect)
    const pathOnly = String(raw).split('?')[0]
    const isTab = TAB_ROOTS.some((t) => pathOnly === t || pathOnly.endsWith(t))
    if (isTab) {
      uni.switchTab({ url: pathOnly, fail: () => uni.switchTab({ url: '/pages/mine/index' }) })
      return
    }
    uni.redirectTo({
      url: raw.startsWith('/') ? raw : `/${raw}`,
      fail: () => uni.switchTab({ url: '/pages/mine/index' }),
    })
    return
  }
  if (!redirect) return
  const raw = decodeURIComponent(redirect)
  const pathOnly = String(raw).split('?')[0]
  try {
    const pages = getCurrentPages()
    const cur = pages && pages.length ? pages[pages.length - 1] : null
    const route = cur && cur.route ? `/${cur.route}` : ''
    if (route && (pathOnly === route || pathOnly.endsWith(route))) return
  } catch (_) {}
  const isTab = TAB_ROOTS.some((t) => pathOnly === t || pathOnly.endsWith(t))
  if (isTab) {
    uni.switchTab({ url: pathOnly, fail: () => {} })
    return
  }
  uni.navigateTo({
    url: raw.startsWith('/') ? raw : `/${raw}`,
    fail: () => {},
  })
}

function onChooseAvatar(e) {
  const url = e && e.detail && e.detail.avatarUrl
  if (!url) return
  avatarLocal.value = url
  avatarUrl.value = url
}

/** 仅同步展示；正式取值走 form submit（官方推荐） */
function onNickInput(e) {
  const v = ((e && e.detail && e.detail.value) || '').trim()
  if (v) nickName.value = v
}

function onNickReview(e) {
  const d = (e && e.detail) || {}
  if (d.pass === false) {
    nickName.value = ''
    uni.showToast({ title: '昵称未通过安全检测', icon: 'none' })
  }
}

async function ensureInviteClean() {
  if (!inviteCode.value) return
  const ok = await validateInvite()
  if (ok === false) {
    inviteCode.value = ''
    inviteErr.value = ''
    clearPendingInvite()
  }
}

async function uploadAvatarIfNeeded() {
  let finalAvatar = pickAvatarStoragePath(avatarUrl.value)
  const local = avatarLocal.value || avatarUrl.value
  if (local && (isTempAvatarPath(local) || !finalAvatar)) {
    const up = await uploadAvatarFile(local)
    finalAvatar = pickAvatarStoragePath(up) || finalAvatar
    if (up && up.user) applyAuthSession(up)
  }
  return finalAvatar || ''
}

function failLogin(e) {
  let msg = (e && e.message) || '授权失败，请重试'
  if (/invalid code|code been used|js_code/i.test(msg)) {
    msg = '授权凭证失效，请关闭小程序重开后再试'
  } else if (/繁忙|503/i.test(msg)) {
    msg = '服务繁忙，请稍后重试'
  } else if (/callContainer|云托管|timeout|TIMED_OUT|超时/i.test(msg)) {
    msg = '连接云服务失败，请检查网络后重试'
  } else if (/邀请码/.test(msg)) {
    inviteErr.value = msg
  }
  console.error('[login]', msg, e)
  try {
    uni.showModal({
      title: '授权失败',
      content: String(msg).slice(0, 160),
      showCancel: false,
      fail() {},
    })
  } catch (_) {
    try {
      uni.showToast({ title: String(msg).slice(0, 40), icon: 'none', fail() {} })
    } catch (__) {}
  }
}

/** 年会：仅身份登录 */
async function onIdentityLoginOnly() {
  if (busy.value) return
  if (needAgree.value && !agreed.value) {
    uni.showToast({ title: '请先勾选同意协议', icon: 'none' })
    return
  }
  busy.value = true
  try {
    await ensureInviteClean()
    const wxCode = USE_REMOTE ? await fetchWxLoginCode() : ''
    const loginResult = await loginWithWeChat({
      nickName: '',
      avatarUrl: '',
      agreeLegal: true,
      tosVersion: tosVersion.value,
      privacyVersion: privacyVersion.value,
      inviteCode: inviteCode.value || '',
      code: wxCode || '',
    })
    try {
      runPostLoginSideEffects({
        needCheckinSync: !!(loginResult && loginResult.needCheckinSync),
      }).catch(() => {})
    } catch (_) {}
    uni.showToast({ title: '授权成功', icon: 'success' })
    setTimeout(afterLoginNav, 350)
  } catch (e) {
    failLogin(e)
  } finally {
    busy.value = false
  }
}

/** 主路径：点选微信头像昵称 + 身份登录（或仅补资料） */
async function onAuthorizeSubmit(e) {
  if (busy.value) return
  if (needAgree.value && !agreed.value) {
    uni.showToast({ title: '请先勾选同意协议', icon: 'none' })
    return
  }
  const formNick =
    (e && e.detail && e.detail.value && e.detail.value.nickName) || nickName.value || ''
  const nick = String(formNick).trim()
  const hasAvatar = !!(avatarLocal.value || avatarUrl.value)
  if (!hasAvatar) {
    uni.showToast({ title: '请点选微信头像', icon: 'none' })
    return
  }
  if (!nick || isPlaceholderNick(nick)) {
    uni.showToast({ title: '请点选微信昵称', icon: 'none' })
    return
  }
  nickName.value = nick
  busy.value = true
  try {
    await ensureInviteClean()

    if (profileOnly.value) {
      const finalAvatar = await uploadAvatarIfNeeded()
      await updateProfile({
        nickName: nick,
        avatarUrl: finalAvatar || undefined,
      })
      session.user.nickName = nick
      if (finalAvatar) session.user.avatarUrl = finalAvatar
      uni.showToast({ title: '授权成功', icon: 'success' })
      setTimeout(afterLoginNav, 350)
      return
    }

    const preAvatar = String(avatarLocal.value || avatarUrl.value || '').trim()
    const wxCode = USE_REMOTE ? await fetchWxLoginCode() : ''
    const loginResult = await loginWithWeChat({
      nickName: nick,
      avatarUrl: preAvatar && !isTempAvatarPath(preAvatar) ? preAvatar : '',
      agreeLegal: true,
      tosVersion: tosVersion.value,
      privacyVersion: privacyVersion.value,
      inviteCode: inviteCode.value || '',
      code: wxCode || '',
    })
    try {
      runPostLoginSideEffects({
        needCheckinSync: !!(loginResult && loginResult.needCheckinSync),
      }).catch(() => {})
    } catch (_) {}

    // 临时头像：登录后上传并回写（不挡进页）
    if (preAvatar && isTempAvatarPath(preAvatar)) {
      uploadAvatarFile(preAvatar)
        .then((up) => {
          const path = pickAvatarStoragePath(up)
          if (!path) return
          updateProfile({ avatarUrl: path, nickName: nick }).catch(() => {})
          session.user.avatarUrl = path
          session.user.nickName = nick
        })
        .catch(() => {})
    } else if (preAvatar && !isTempAvatarPath(preAvatar)) {
      session.user.avatarUrl = preAvatar
      session.user.nickName = nick
    } else {
      session.user.nickName = nick
    }

    uni.showToast({ title: '授权成功', icon: 'success' })
    setTimeout(afterLoginNav, 350)
  } catch (err) {
    failLogin(err)
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.mask {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  z-index: 10000;
  background: rgba(12, 18, 16, 0.45);
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}
.sheet {
  background: #fffaf4;
  border-radius: 32rpx 32rpx 0 0;
  padding: 20rpx 40rpx calc(28rpx + env(safe-area-inset-bottom));
  box-shadow: 0 -12rpx 40rpx rgba(0, 0, 0, 0.12);
  max-height: 88vh;
  overflow-y: auto;
}
.handle {
  width: 64rpx;
  height: 8rpx;
  border-radius: 999rpx;
  background: #d8d2ca;
  margin: 8rpx auto 28rpx;
}
.title {
  display: block;
  font-size: 36rpx;
  font-weight: 800;
  color: #1c1a17;
  text-align: center;
}
.sub {
  display: block;
  margin-top: 10rpx;
  margin-bottom: 28rpx;
  font-size: 24rpx;
  color: #8a948c;
  text-align: center;
  line-height: 1.45;
}
.agree {
  display: flex;
  align-items: flex-start;
  gap: 14rpx;
  margin-bottom: 28rpx;
}
.box {
  width: 36rpx;
  height: 36rpx;
  border-radius: 8rpx;
  border: 2rpx solid #c9c2b8;
  margin-top: 4rpx;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
}
.box.on {
  background: #2f6bff;
  border-color: #2f6bff;
}
.tick {
  color: #fff;
  font-size: 22rpx;
  font-weight: 700;
  line-height: 1;
}
.agree-txt {
  flex: 1;
  font-size: 22rpx;
  line-height: 1.5;
  color: #6b736c;
}
.plain {
  color: #6b736c;
}
.link {
  color: #2f6bff;
}
.avatar-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12rpx;
  background: transparent;
  border: none;
  padding: 0;
  margin: 0 auto 24rpx;
  line-height: 1.2;
}
.avatar-btn::after {
  border: none;
}
.avatar {
  width: 144rpx;
  height: 144rpx;
  border-radius: 50%;
  background: #efeae3;
  border: 3rpx solid #fff;
  box-shadow: 0 8rpx 24rpx rgba(28, 26, 23, 0.08);
}
.avatar-hint {
  font-size: 22rpx;
  color: #2f6bff;
  font-weight: 600;
}
.nick-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 18rpx 20rpx;
  border-radius: 16rpx;
  background: #fff;
  border: 1rpx solid #ebe4da;
  margin-bottom: 12rpx;
}
.nick-lab {
  width: 72rpx;
  font-size: 26rpx;
  color: #5c564e;
  flex-shrink: 0;
}
.nick-inp {
  flex: 1;
  font-size: 28rpx;
  color: #1c1a17;
  height: 48rpx;
}
.nick-tip {
  display: block;
  margin: 0 4rpx 24rpx;
  font-size: 22rpx;
  color: #9aa3b2;
  line-height: 1.4;
}
.invite-field {
  margin-bottom: 24rpx;
}
.invite-label {
  display: block;
  font-size: 22rpx;
  color: #8a948c;
  margin-bottom: 10rpx;
}
.invite-input {
  height: 72rpx;
  padding: 0 20rpx;
  border-radius: 14rpx;
  background: #fff;
  border: 1rpx solid #ebe4da;
  font-size: 26rpx;
  color: #1c1a17;
}
.invite-input.err {
  border-color: #e25b4a;
}
.invite-ph {
  color: #b0a99f;
}
.invite-err {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #e25b4a;
}
.invite-ok {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #2f9b6a;
}
.wx-btn {
  margin-top: 8rpx;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 999rpx;
  background: #2f6bff;
  color: #fff;
  font-size: 30rpx;
  font-weight: 700;
  border: none;
}
.wx-btn::after {
  border: none;
}
.wx-btn.disabled,
.wx-btn[disabled] {
  opacity: 0.45;
}
.cancel {
  margin-top: 12rpx;
  height: 72rpx;
  line-height: 72rpx;
  background: transparent;
  color: #8a948c;
  font-size: 26rpx;
  border: none;
}
.cancel::after {
  border: none;
}
</style>
