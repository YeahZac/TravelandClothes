<template>
  <view class="yx-page invite yx-safe-bottom">
    <view class="top">
      <text class="title">{{ pageName }}</text>
      <text class="sub">有效邀请需对方首签 · 奖励冻结 {{ freezeHours }} 小时</text>
      <view class="stats">
        <view class="stat">
          <text class="stat-n yx-num">{{ validCount }}</text>
          <text class="stat-l">有效邀请</text>
        </view>
        <view class="stat-div" />
        <view class="stat">
          <text class="stat-n yx-num">{{ frozenEnergy }}</text>
          <text class="stat-l">冻结能量</text>
        </view>
      </view>
    </view>

    <view class="code-row" @click="copyCode">
      <view class="code-main">
        <text class="code-label">我的邀请码</text>
        <text class="code yx-num">{{ inviteCode || '—' }}</text>
      </view>
      <text class="code-copy">复制</text>
    </view>

    <view class="qr-card">
      <text class="block-title">专属邀请码</text>
      <text class="qr-hint">好友扫码打开并登录，自动绑定你为邀请人</text>
      <view class="qr-wrap">
        <image v-if="qrSrc" class="qr-img" :src="qrSrc" mode="aspectFit" show-menu-by-longpress />
        <view v-else class="qr-empty">
          <text class="qr-empty-txt">{{ qrLoading ? '生成中…' : qrErr || '暂无二维码' }}</text>
          <button
            v-if="!qrLoading && !qrSrc"
            class="yx-btn yx-btn-orange qr-retry"
            size="mini"
            @click="loadQr(true)"
          >
            重新生成
          </button>
        </view>
      </view>
      <view class="qr-actions">
        <button class="save-btn" :loading="savingQr" :disabled="!qrSrc || savingQr" @click="saveQr">
          保存二维码
        </button>
        <text class="qr-tip">也可长按图片保存</text>
      </view>
    </view>

    <view class="tier-card">
      <text class="block-title">邀请档位</text>
      <view v-for="t in tiers" :key="t.need" class="tier" :class="{ on: t.reached }">
        <view class="tier-l">
          <text class="t-need">邀 {{ t.need }} 人</text>
          <text class="t-lab">{{ t.label || `${t.type}+${t.value}` }}</text>
        </view>
        <text class="t-gap">{{ t.reached ? '已达成' : `还差 ${t.gap}` }}</text>
      </view>
    </view>

    <view class="tier-card">
      <view class="block-head">
        <text class="block-title">我邀请的人</text>
        <text class="block-meta">共 {{ inviteesTotal }} 人</text>
      </view>
      <view v-if="!invitees.length" class="invitee-empty">
        <text class="invitee-empty-txt">还没有好友通过你的邀请码进来</text>
      </view>
      <view v-for="p in invitees" :key="p.id || p.boundAt" class="invitee">
        <image class="invitee-av" :src="p.avatarUrl || defaultAvatar" mode="aspectFill" />
        <view class="invitee-main">
          <text class="invitee-name">{{ p.nickName || '微信用户' }}</text>
          <text class="invitee-time">注册 {{ formatInviteTime(p.registeredAt || p.boundAt) }}</text>
        </view>
        <text class="invitee-st" :class="{ on: p.checkinDone }">{{ p.checkinLabel || (p.checkinDone ? '已签到' : '待首签') }}</text>
      </view>
    </view>

    <view v-if="holds.length" class="tier-card">
      <text class="block-title">奖励状态</text>
      <view v-for="h in holds" :key="h.id" class="hold">
        <text class="h-lab">{{ h.reward.label || h.reward.type }}</text>
        <text class="h-st">
          {{ h.status === 'frozen' ? `冻结中 · ${formatRemain(h.remainMs)}` : '已到账' }}
        </text>
      </view>
    </view>

    <NearMissSheet
      :visible="showNearMiss"
      kind="invite"
      @close="showNearMiss = false"
    />

    <button class="yx-btn yx-btn-orange share" open-type="share">喊好友搭把手</button>
    <LoginSheet />
  </view>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { bindPullRefresh } from '../../utils/pullRefresh.js'
import NearMissSheet from '../../components/NearMissSheet.vue'
import { session } from '../../store/session.js'
import { appConfig } from '../../store/appConfig.js'
import { USE_REMOTE, getToken } from '../../api/request.js'
import { fetchInviteSummary, fetchInviteQrcode, apiInviteUnlock } from '../../api/growth.js'
import { usePageShare } from '../../utils/share.js'
import { resolveLinkEntryTitle, LINK_TITLE_FALLBACK } from '../../utils/entrySlots.js'
import { ensureLocalImage } from '../../utils/cloudImage.js'
import { requireAuth } from '../../utils/loginGate.js'
import LoginSheet from '../../components/LoginSheet.vue'

const pageName = computed(
  () => resolveLinkEntryTitle('invite', appConfig.pages) || LINK_TITLE_FALLBACK.invite || '邀好友'
)
const inviteCode = ref(session.user.inviteCode || '')
const freezeHours = ref(24)
const frozenEnergy = ref(0)
const validCount = ref(0)
const tiers = ref([])
const holds = ref([])
const invitees = ref([])
const inviteesTotal = ref(0)
const showNearMiss = ref(false)
const qrSrc = ref('')
const qrLoading = ref(false)
const qrErr = ref('')
const savingQr = ref(false)
const defaultAvatar = '/static/ui/ico-invite.png'

function formatRemain(ms) {
  if (!ms || ms <= 0) return '即将到账'
  const h = Math.floor(ms / 3600000)
  const m = Math.floor((ms % 3600000) / 60000)
  return h > 0 ? `${h}小时${m}分` : `${m}分钟`
}

function formatInviteTime(t) {
  const s = String(t || '').trim()
  if (!s) return '—'
  return s.replace('T', ' ').slice(0, 16)
}

function copyCode() {
  const c = inviteCode.value
  if (!c) {
    uni.showToast({ title: '暂无邀请码', icon: 'none' })
    return
  }
  uni.setClipboardData({
    data: c,
    success: () => uni.showToast({ title: '已复制', icon: 'success' }),
  })
}

function saveLocalToAlbum(filePath) {
  return new Promise((resolve, reject) => {
    uni.saveImageToPhotosAlbum({
      filePath,
      success: resolve,
      fail: reject,
    })
  })
}

async function ensureAlbumAuth() {
  // #ifdef MP-WEIXIN
  try {
    const setting = await new Promise((resolve) => {
      uni.getSetting({ success: resolve, fail: () => resolve(null) })
    })
    const ok = setting && setting.authSetting && setting.authSetting['scope.writePhotosAlbum']
    if (ok) return true
    try {
      await new Promise((resolve, reject) => {
        uni.authorize({
          scope: 'scope.writePhotosAlbum',
          success: resolve,
          fail: reject,
        })
      })
      return true
    } catch (_) {
      const modal = await new Promise((resolve) => {
        uni.showModal({
          title: '需要相册权限',
          content: '请允许保存图片到相册，方便分享给好友',
          confirmText: '去设置',
          success: resolve,
          fail: () => resolve({ confirm: false }),
        })
      })
      if (modal && modal.confirm) {
        uni.openSetting({})
      }
      return false
    }
  } catch (_) {
    return true
  }
  // #endif
  // #ifndef MP-WEIXIN
  return true
  // #endif
}

async function saveQr() {
  if (!qrSrc.value || savingQr.value) {
    uni.showToast({ title: '二维码未就绪', icon: 'none' })
    return
  }
  const allowed = await ensureAlbumAuth()
  if (!allowed) return
  savingQr.value = true
  try {
    const src = qrSrc.value
    // 本地缓存路径可直接保存；远程 URL 先下载
    if (/^https?:\/\//i.test(src)) {
      const dl = await new Promise((resolve, reject) => {
        uni.downloadFile({
          url: src,
          success: (res) =>
            res.statusCode === 200 && res.tempFilePath
              ? resolve(res.tempFilePath)
              : reject(new Error('下载失败')),
          fail: reject,
        })
      })
      await saveLocalToAlbum(dl)
    } else {
      await saveLocalToAlbum(src)
    }
    uni.showToast({ title: '已保存到相册', icon: 'success' })
  } catch (e) {
    uni.showToast({ title: (e && e.errMsg) || (e && e.message) || '保存失败', icon: 'none' })
  } finally {
    savingQr.value = false
  }
}

async function loadQr(force = false) {
  if (!(USE_REMOTE && getToken())) return
  qrLoading.value = true
  qrErr.value = ''
  try {
    const r = await fetchInviteQrcode(force)
    if (r && r.inviteCode) inviteCode.value = r.inviteCode
    const path = (r && (r.qrUrl || r.qrPath)) || ''
    if (!path) {
      qrErr.value = (r && r.msg) || '生成失败，请稍后重试'
      qrSrc.value = ''
      return
    }
    const local = await ensureLocalImage(path)
    qrSrc.value = local || path
    if (!qrSrc.value) qrErr.value = (r && r.msg) || '二维码加载失败'
  } catch (e) {
    qrErr.value = (e && e.message) || '生成失败'
    qrSrc.value = ''
  } finally {
    qrLoading.value = false
  }
}

async function refresh() {
  if (!(USE_REMOTE && getToken())) return
  try {
    const s = await fetchInviteSummary()
    if (!s) return
    inviteCode.value = s.inviteCode || inviteCode.value
    freezeHours.value = s.freezeHours || 24
    frozenEnergy.value = s.frozenEnergy || 0
    validCount.value = s.validInviteCount || 0
    tiers.value = s.tiers || []
    holds.value = s.holds || []
    invitees.value = Array.isArray(s.invitees) ? s.invitees : []
    inviteesTotal.value = Number(s.inviteesTotal != null ? s.inviteesTotal : invitees.value.length) || 0
    session.user.inviteCode = inviteCode.value
    session.user.frozenInviteReward = frozenEnergy.value
    if (s.missOne) showNearMiss.value = true
    // 摘要只读；到期奖励改走显式 unlock，避免 GET 发奖拖垮后端
    if (s.canUnlock || (s.unlockReadyCount || 0) > 0) {
      try {
        const u = await apiInviteUnlock()
        if (u && u.unlocked && u.unlocked.length) {
          uni.showToast({ title: u.msg || '邀请奖励已到账', icon: 'none' })
          frozenEnergy.value = Math.max(0, Number(frozenEnergy.value || 0) - Number(u.totalEnergy || 0))
          session.user.frozenInviteReward = frozenEnergy.value
          const again = await fetchInviteSummary()
          if (again) {
            frozenEnergy.value = again.frozenEnergy || 0
            holds.value = again.holds || []
            session.user.frozenInviteReward = frozenEnergy.value
          }
        }
      } catch (e) {
        console.warn('[invite] unlock', e)
      }
    }
  } catch (e) {
    console.warn('[invite]', e)
  }
  loadQr(false)
}

function applyNavTitle() {
  uni.setNavigationBarTitle({ title: pageName.value })
}

onMounted(() => {
  applyNavTitle()
  if (!requireAuth('/pages/invite/index')) return
  refresh()
})
onShow(() => {
  applyNavTitle()
  if (!(USE_REMOTE && getToken())) return
  refresh()
})
bindPullRefresh(async () => {
  applyNavTitle()
  await refresh()
})

usePageShare({ channel: 'share_invite' })
</script>

<style scoped lang="scss">
.invite {
  padding: 24rpx 32rpx 48rpx;
  background: linear-gradient(180deg, #fff5f2 0%, #f7f5f2 28%, #f7f5f2 100%);
  min-height: 100vh;
  box-sizing: border-box;
}
.top {
  margin-bottom: 20rpx;
}
.title {
  display: block;
  font-size: 44rpx;
  font-weight: 800;
  color: #1a1a1a;
  letter-spacing: 1rpx;
}
.sub {
  display: block;
  margin-top: 10rpx;
  font-size: 22rpx;
  color: #8a7f76;
  line-height: 1.45;
}
.stats {
  margin-top: 24rpx;
  display: flex;
  align-items: center;
  padding: 22rpx 8rpx;
  border-radius: 24rpx;
  background: rgba(255, 255, 255, 0.88);
  box-shadow: 0 8rpx 28rpx rgba(255, 92, 74, 0.08);
}
.stat {
  flex: 1;
  text-align: center;
}
.stat-n {
  display: block;
  font-size: 40rpx;
  font-weight: 800;
  color: #ff5c4a;
  line-height: 1.1;
}
.stat-l {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #8a7f76;
}
.stat-div {
  width: 1rpx;
  height: 48rpx;
  background: rgba(0, 0, 0, 0.06);
}
.code-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 20rpx;
  padding: 18rpx 22rpx;
  border-radius: 20rpx;
  background: #fff;
  border: 1rpx solid rgba(255, 92, 74, 0.14);
}
.code-main {
  flex: 1;
  min-width: 0;
}
.code-label {
  display: block;
  font-size: 20rpx;
  color: #a3988e;
}
.code {
  display: block;
  margin-top: 4rpx;
  font-size: 30rpx;
  font-weight: 750;
  letter-spacing: 3rpx;
  color: #1a1a1a;
}
.code-copy {
  flex-shrink: 0;
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  background: #ff5c4a;
  color: #fff;
  font-size: 22rpx;
  font-weight: 700;
}
.qr-card,
.tier-card {
  margin-bottom: 20rpx;
  padding: 28rpx 24rpx;
  border-radius: 28rpx;
  background: #fff;
  box-shadow: 0 10rpx 30rpx rgba(26, 26, 26, 0.04);
}
.qr-card {
  text-align: center;
}
.block-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 8rpx;
}
.block-title {
  display: block;
  font-size: 30rpx;
  font-weight: 750;
  color: #1a1a1a;
  margin-bottom: 8rpx;
}
.block-head .block-title {
  margin-bottom: 0;
}
.block-meta {
  font-size: 22rpx;
  color: #a3988e;
  font-weight: 600;
}
.invitee-empty {
  padding: 28rpx 0 12rpx;
}
.invitee-empty-txt {
  font-size: 24rpx;
  color: #b0a79e;
}
.invitee {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 18rpx 0;
  border-bottom: 1rpx solid rgba(0, 0, 0, 0.05);
}
.invitee:last-child {
  border-bottom: none;
  padding-bottom: 0;
}
.invitee-av {
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  background: #f3eee8;
  flex-shrink: 0;
}
.invitee-main {
  flex: 1;
  min-width: 0;
}
.invitee-name {
  display: block;
  font-size: 28rpx;
  font-weight: 700;
  color: #1a1a1a;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.invitee-time {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #a3988e;
}
.invitee-st {
  flex-shrink: 0;
  font-size: 22rpx;
  font-weight: 700;
  color: #b0a79e;
}
.invitee-st.on {
  color: #1a9e92;
}
.qr-hint {
  display: block;
  margin-bottom: 22rpx;
  font-size: 22rpx;
  color: #8a7f76;
  line-height: 1.45;
}
.qr-wrap {
  width: 320rpx;
  height: 320rpx;
  margin: 0 auto;
  border-radius: 28rpx;
  background: #faf7f4;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 1rpx solid rgba(0, 0, 0, 0.04);
}
.qr-img {
  width: 280rpx;
  height: 280rpx;
}
.qr-empty {
  padding: 24rpx;
}
.qr-empty-txt {
  display: block;
  font-size: 24rpx;
  color: #8a7f76;
  margin-bottom: 16rpx;
}
.qr-retry {
  display: inline-block;
}
.qr-actions {
  margin-top: 24rpx;
}
.save-btn {
  width: 100%;
  height: 80rpx;
  margin: 0;
  padding: 0;
  border-radius: 999rpx;
  background: #1a1a1a;
  color: #fff;
  font-size: 28rpx;
  font-weight: 700;
  line-height: 80rpx;
}
.save-btn::after {
  border: none;
}
.save-btn[disabled] {
  opacity: 0.45;
}
.qr-tip {
  display: block;
  margin-top: 12rpx;
  font-size: 20rpx;
  color: #b0a79e;
}
.tier,
.hold {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12rpx;
  padding: 20rpx 0;
  border-bottom: 1rpx solid rgba(0, 0, 0, 0.05);
}
.tier:last-child,
.hold:last-child {
  border-bottom: none;
  padding-bottom: 0;
}
.tier-l {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}
.t-need {
  font-size: 26rpx;
  font-weight: 700;
  color: #1a1a1a;
}
.t-lab {
  font-size: 22rpx;
  color: #8a7f76;
}
.t-gap,
.h-st {
  flex-shrink: 0;
  font-size: 22rpx;
  color: #b0a79e;
  font-weight: 600;
}
.tier.on .t-need {
  color: #ff5c4a;
}
.tier.on .t-gap {
  color: #1a9e92;
}
.h-lab {
  font-size: 24rpx;
  color: #1a1a1a;
}
.share {
  margin-top: 12rpx;
  width: 100%;
}
</style>
