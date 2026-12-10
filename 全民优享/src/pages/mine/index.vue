/* Hallmark · genre: playful · macrostructure: app-shell · theme: cream-rose · designed-as-app */
<template>
  <view class="page">
    <view class="hero" :style="{ paddingTop: statusBar + 'px' }">
      <view class="hero-inner">
        <view class="profile" @click="onProfileTap">
          <view class="avatar-wrap">
            <view class="avatar">
              <CmsImage
                v-if="session.user.avatarUrl"
                class="avatar-img"
                :src="session.user.avatarUrl"
                mode="aspectFill"
              />
              <view v-else class="sil" />
            </view>
            <text v-if="loggedIn && partnerBadgeText" class="partner-badge">{{ partnerBadgeText }}</text>
          </view>
          <view class="who">
            <view class="name-row">
              <text class="name">{{ displayName }}</text>
              <view v-if="loggedIn" class="medal">
                <VIcon name="medal" :size="30" color="#C9A36B" stroke="#7A5A1F" />
                <text class="medal-t">Lv.{{ session.user.level || 1 }}</text>
              </view>
            </view>
            <text class="meta">{{ metaText }}</text>
          </view>
        </view>
        <view class="stats">
          <view class="si">
            <text class="sn yx-num">{{ displayEnergy }}</text>
            <text class="mute">能量值</text>
          </view>
          <view class="sep" />
          <view v-if="playOn" class="si" @click="goFriends">
            <text class="sn yx-num">{{ loggedIn ? friendCount : 0 }}</text>
            <text class="mute">好友</text>
          </view>
          <view v-else class="si">
            <text class="sn yx-num">{{ displayStreak }}</text>
            <text class="mute">连签</text>
          </view>
        </view>
      </view>
      <view v-if="loggedIn && profileIncomplete" class="profile-nudge" @click="goAuthorizeProfile">
        <text class="profile-nudge-t">尚未授权微信头像昵称，兑礼与社交展示更完整</text>
        <text class="profile-nudge-a">去授权</text>
      </view>
    </view>

    <view class="body">
      <!-- 订单 / 票务宫格 -->
      <view class="grid-box">
        <view v-for="g in orderGrid" :key="g.key" class="grid-item" @click="g.onTap">
          <view class="grid-ico">
            <VIcon :name="g.icon" :size="44" color="#3F3A36" line />
          </view>
          <text class="grid-t">{{ g.title }}</text>
        </view>
      </view>

      <!-- 办活动 -->
      <view class="host-box">
        <view class="host-head">
          <text class="host-title">办活动</text>
          <button class="host-create" hover-class="none" @click.stop="goCreateAct">创建活动</button>
        </view>
        <view v-if="hostOrg" class="host-card" @click="goMyCreated">
          <view class="host-av">
            <CmsImage
              v-if="hostOrg.logoUrl || hostOrg.logo"
              class="host-av-img"
              :src="hostOrg.logoUrl || hostOrg.logo"
              mode="aspectFill"
            />
            <view v-else class="host-av-ph" />
          </view>
          <view class="host-meta">
            <view class="host-name-row">
              <text class="host-name">{{ hostOrg.name }}</text>
              <text class="host-tag" :class="{ ok: hostOrg.auditStatus === 'approved' }">
                {{ hostOrg.auditStatus === 'approved' ? '已认证' : hostOrg.auditStatus === 'rejected' ? '未通过' : '待审核' }}
              </text>
            </view>
            <text class="host-sub">我创建的活动 {{ myActCount }} · 点此管理</text>
          </view>
          <VIcon name="arrow" :size="28" color="#9AA3B2" stroke="#9AA3B2" />
        </view>
        <view v-else class="host-empty" @click="goCreateAct">
          <text class="host-empty-t">还没有主办方，创建活动时可一并创建</text>
        </view>
        <view class="host-all" @click="goMyCreated">
          <text>我创建的活动{{ myActCount ? ` ${myActCount}` : '' }} ›</text>
        </view>
      </view>

      <!-- 次要服务列表 -->
      <view class="list-box">
        <view
          v-for="(row, idx) in serviceLinks"
          :key="row.key"
          class="list-row"
          :class="{ last: idx === serviceLinks.length - 1 }"
          @click="row.onTap"
        >
          <view class="list-lead">
            <view class="list-ico">
              <VIcon :name="row.icon" :size="40" color="#3F3A36" line />
            </view>
            <view class="list-txt">
              <text class="list-t">{{ row.title }}</text>
              <text v-if="row.sub" class="list-sub">{{ row.sub }}</text>
            </view>
          </view>
          <view class="list-chev">
            <VIcon name="arrow" :size="28" color="#9AA3B2" stroke="#9AA3B2" />
          </view>
        </view>
      </view>

      <ModuleRenderer v-for="mod in noteMods" :key="'n-' + mod.id" :mod="mod" />

      <view class="auth-box">
        <button v-if="!loggedIn" class="login-cta" @click="goLogin">微信授权</button>
        <button v-else class="logout-cta" @click="onLogout">退出登录</button>
      </view>

      <!-- 能量规则说明 + 分享入口：仅个人中心最底部 -->
      <view class="rules-foot" @click="goEnergyRules">
        <text class="rules-t">能量值是营销积分，不可提现 / 转赠 / 兑红包</text>
        <text class="rules-link">规则说明 ›</text>
      </view>
      <ShareEntry />
    </view>
    <RewardPopup />
    <LoginSheet />

    <view v-if="profileShow" class="mask" @click="profileShow = false">
      <view class="sheet" @click.stop>
        <text class="sheet-t">修改资料</text>
        <text class="sheet-sub">可重新点选微信头像/昵称，或自行修改展示信息</text>
        <button class="avatar-btn" open-type="chooseAvatar" hover-class="avatar-btn-hover" @chooseavatar="onEditAvatar">
          <image
            v-if="editAvatar && (editAvatar.startsWith('wxfile://') || editAvatar.startsWith('http://tmp') || editAvatar.startsWith('http://usr'))"
            class="sheet-av"
            :src="editAvatar"
            mode="aspectFill"
          />
          <CmsImage
            v-else
            class="sheet-av"
            :src="editAvatar || session.user.avatarUrl || '/static/ui/ico-invite.png'"
            mode="aspectFill"
          />
          <text class="sheet-hint">点击头像可更换</text>
        </button>
        <view class="sheet-row">
          <text class="sheet-lab">昵称</text>
          <input
            class="sheet-inp"
            type="nickname"
            :value="editNick"
            placeholder="点选微信昵称或自行修改"
            @input="onEditNick"
            @blur="onEditNick"
          />
        </view>
        <view class="sheet-row">
          <text class="sheet-lab">性别</text>
          <view class="gopts">
            <text
              v-for="g in genderOpts"
              :key="g"
              class="gopt"
              :class="{ on: editGender === g }"
              @click="editGender = g"
            >{{ g }}</text>
          </view>
        </view>
        <picker mode="region" :value="editRegion" @change="onRegionChange">
          <view class="sheet-row">
            <text class="sheet-lab">地区</text>
            <text class="sheet-inp" :class="{ mute: !regionText }">{{ regionText || '请选择省 / 市 / 区' }}</text>
          </view>
        </picker>
        <button class="sheet-save" :loading="profileBusy" @click="saveProfile">保存</button>
      </view>
    </view>
  </view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import ModuleRenderer from '../../components/modules/ModuleRenderer.vue'
import RewardPopup from '../../components/RewardPopup.vue'
import VIcon from '../../components/VIcon.vue'
import { pageModules, refreshAppConfigIfNeeded, loadAppConfig } from '../../store/appConfig.js'
import { bindPullRefresh } from '../../utils/pullRefresh.js'
import { session } from '../../store/session.js'
import { syncTabBar } from '../../utils/tabbar.js'
import {
  authEpoch,
  isLoggedIn,
  logout,
  restoreSession,
  refreshMeIfStale,
  applyAuthSession,
  updateProfile,
} from '../../api/auth.js'
import { clearLocalCartOnly } from '../../store/cart.js'
import { clearLocalOrdersOnly } from '../../store/order.js'
import { uploadAvatarFile, pickAvatarStoragePath } from '../../utils/uploadAvatar.js'
import CmsImage from '../../components/CmsImage.vue'
import { isEnergyJarPlayEnabled } from '../../config/featureFlags.js'
import { getStatusBarHeight } from '../../utils/systemInfo.js'
import LoginSheet from '../../components/LoginSheet.vue'
import ShareEntry from '../../components/ShareEntry.vue'
import { goLogin as openLogin } from '../../utils/loginGate.js'
import { USE_REMOTE, request } from '../../api/request.js'
import { fetchPromoterAccess } from '../../api/promoter.js'
import { isCampusPartnerCendPortalEnabled } from '../../config/featureFlags.js'
import { listMyActivities, listMyActivityOrgs } from '../../api/activity.js'
import { usePageShare } from '../../utils/share.js'
import { goEnergyRules, goLegalDoc } from '../../utils/energyRulesCopy.js'
import {
  isPlaceholderNick,
  needsProfileComplete,
  wasProfilePromptedToday,
  markProfilePromptedToday,
} from '../../utils/profileFields.js'
import { chinaDayKey } from '../../utils/chinaTime.js'

usePageShare({ channel: 'share_mine' })

const playOn = isEnergyJarPlayEnabled()

const statusBar = ref(getStatusBarHeight(20))

const allMineMods = computed(() => pageModules('mine') || [])
/** 仅保留合规说明等富文本；菜单改由本页固定列表渲染 */
const noteMods = computed(() => allMineMods.value.filter((m) => m.type === 'rich_text'))
const friendCount = computed(() => (session.friends && session.friends.length) || 0)
/**
 * 订阅 authEpoch + session.user.loggedIn，避免只读 storage 时 computed 不刷新
 *（登录后头像已更新、昵称仍卡「点击登录」的根因）
 */
const loggedIn = computed(() => {
  void session.authEpoch
  void authEpoch.value
  return !!session.user.loggedIn || isLoggedIn()
})
const displayEnergy = computed(() =>
  loggedIn.value ? Number(session.user.energy || session.user.points || 0) || 0 : 0
)
const displayStreak = computed(() => (loggedIn.value ? Number(session.checkin.streak) || 0 : 0))

const displayName = computed(() => {
  if (!loggedIn.value) return '点击授权'
  if (isPlaceholderNick(session.user.nickName)) return '授权头像昵称'
  return session.user.nickName
})
const profileIncomplete = computed(() => {
  void session.authEpoch
  void session.user.nickName
  void session.user.avatarUrl
  return loggedIn.value && needsProfileComplete(session.user)
})
const canVerifyTicket = ref(false)
const isCampusPartner = ref(false)
const partnerBadgeText = ref('')
const hostOrg = ref(null)
const myActCount = ref(0)

const orderGrid = computed(() => {
  const rows = [
    { key: 'orders', title: '我的订单', icon: 'order', onTap: () => goOrders() },
    { key: 'myActs', title: '我报名的', icon: 'ticket', onTap: () => goMyActs() },
    { key: 'cart', title: '购物车', icon: 'cart', onTap: () => goCart() },
    { key: 'records', title: '中奖兑礼', icon: 'lottery', onTap: () => goRecords('wins') },
    { key: 'myVotes', title: '我的投票', icon: 'lottery', onTap: () => goMyVotes() },
  ]
  if (canVerifyTicket.value) {
    rows.push({ key: 'festVerify', title: '验票', icon: 'medal', onTap: () => goFestVerify() })
  }
  return rows
})

const serviceLinks = computed(() => {
  const rows = []
  // C 端合伙人数据门户关闭：不展示「推广大使」入口与任何分佣/提现表
  if (isCampusPartnerCendPortalEnabled() && isCampusPartner.value) {
    rows.push({
      key: 'ambassador',
      title: '推广大使',
      sub: '有效激活 · 分成 · 提现',
      icon: 'medal',
      onTap: () => goAmbassador(),
    })
  }
  rows.push(
    {
      key: 'festTickets',
      title: '我的汉服节票',
      sub: '电子票 / 核验码',
      icon: 'ticket',
      onTap: () => goFestTickets(),
    },
    {
      key: 'galaDanmaku',
      title: '年会祝福弹幕',
      sub: '签到后发到大屏',
      icon: 'bell',
      onTap: () => goGalaDanmaku(),
    },
    { key: 'address', title: '收货地址', sub: '兑礼必填', icon: 'pin', onTap: () => goAddress() },
    { key: 'shipped', title: '发货记录', sub: '物流单号', icon: 'truck', onTap: () => goRecords('shipped') },
    {
      key: 'energyRules',
      title: '能量值规则',
      sub: '营销积分说明 · 不可提现',
      icon: 'coin',
      onTap: () => goEnergyRules(),
    },
    {
      key: 'tos',
      title: '用户服务协议',
      sub: '服务条款',
      icon: 'medal',
      onTap: () => goLegalDoc('tos'),
    },
    {
      key: 'privacy',
      title: '隐私政策',
      sub: '个人信息保护',
      icon: 'bell',
      onTap: () => goLegalDoc('privacy'),
    },
    { key: 'feedback', title: '意见反馈', sub: '问题与建议', icon: 'bell', onTap: () => goFeedback() }
  )
  return rows
})
const metaText = computed(() => {
  if (!loggedIn.value) return '登录后同步能量 · 签到 · 兑礼'
  const g = session.user.gender ? ` · ${session.user.gender}` : ''
  const region = [session.user.province, session.user.city, session.user.district]
    .filter(Boolean)
    .join(' ')
  const reg = region ? ` · ${region}` : ''
  return `${session.user.levelName || '能量新星'}${g}${reg} · 连签 ${displayStreak.value} 天`
})

const profileShow = ref(false)
const profileBusy = ref(false)
const editNick = ref('')
const editAvatar = ref('')
const editGender = ref('')
const editRegion = ref(['', '', ''])
const genderOpts = ['男', '女', '保密']
const regionText = computed(() => (editRegion.value || []).filter(Boolean).join(' '))

function goLogin() {
  openLogin('/pages/mine/index')
}

/** 已登录但缺头像昵称：走授权采集（不可自由改）；已完善：走修改资料 */
function goAuthorizeProfile() {
  openLogin('/pages/mine/index')
}

function openProfileSheet() {
  editNick.value = isPlaceholderNick(session.user.nickName) ? '' : session.user.nickName || ''
  editAvatar.value = ''
  editGender.value = session.user.gender || ''
  editRegion.value = [
    session.user.province || '',
    session.user.city || '',
    session.user.district || '',
  ]
  profileShow.value = true
}

function onProfileTap() {
  if (!isLoggedIn()) {
    goLogin()
    return
  }
  if (needsProfileComplete(session.user)) {
    goAuthorizeProfile()
    return
  }
  openProfileSheet()
}

function onEditAvatar(e) {
  const url = e && e.detail && e.detail.avatarUrl
  if (url) editAvatar.value = url
}

function onEditNick(e) {
  editNick.value = (e && e.detail && e.detail.value) || editNick.value
}

function onRegionChange(e) {
  const v = (e && e.detail && e.detail.value) || []
  editRegion.value = [v[0] || '', v[1] || '', v[2] || '']
}

async function saveProfile() {
  if (profileBusy.value) return
  if (!isLoggedIn()) {
    profileShow.value = false
    goLogin()
    return
  }
  const nick = (editNick.value || '').trim()
  if (!nick || isPlaceholderNick(nick)) {
    uni.showToast({ title: '请填写昵称', icon: 'none' })
    return
  }
  profileBusy.value = true
  let avatarWarn = ''
  try {
    let avatarPath = ''
    if (editAvatar.value) {
      try {
        const up = await uploadAvatarFile(editAvatar.value)
        avatarPath = pickAvatarStoragePath(up)
        if (up && up.user) applyAuthSession(up)
        if (avatarPath) session.user.avatarUrl = avatarPath
      } catch (ae) {
        // 头像失败不阻断昵称/地区保存
        avatarWarn = (ae && ae.message) || '头像上传失败'
        console.warn('[mine] avatar upload', avatarWarn)
      }
    }
    const data = await updateProfile({
      nickName: nick,
      avatarUrl: avatarPath || undefined,
      gender: editGender.value || undefined,
      province: editRegion.value[0] || '',
      city: editRegion.value[1] || '',
      district: editRegion.value[2] || '',
    })
    if (data) applyAuthSession(data)
    session.user.nickName = nick
    profileShow.value = false
    uni.showToast({
      title: avatarWarn ? `资料已保存（${avatarWarn}）` : '已保存',
      icon: 'none',
    })
  } catch (e) {
    const msg = (e && e.message) || '保存失败'
    if (/未登录|token|401/i.test(msg)) {
      profileShow.value = false
      uni.showToast({ title: '登录已失效，请重新登录', icon: 'none' })
      setTimeout(() => goLogin(), 400)
      return
    }
    uni.showToast({ title: msg, icon: 'none' })
  } finally {
    profileBusy.value = false
  }
}

function maybePromptProfile() {
  if (!loggedIn.value || !needsProfileComplete(session.user)) return
  const day = chinaDayKey()
  if (wasProfilePromptedToday(day)) return
  if (profileShow.value) return
  markProfilePromptedToday(day)
  uni.showModal({
    title: '授权头像昵称',
    content: '微信不会因登录自动给出头像昵称，请点选一次微信头像与昵称。',
    confirmText: '去授权',
    cancelText: '稍后',
    success(res) {
      if (res.confirm) goAuthorizeProfile()
    },
  })
}

function goFriends() {
  if (!playOn) {
    uni.showToast({ title: '养成玩法下版开放', icon: 'none' })
    return
  }
  if (!loggedIn.value) {
    goLogin()
    return
  }
  uni.navigateTo({ url: '/pages/friends/index' })
}

function goRecords(tab = 'wins') {
  if (!loggedIn.value) {
    goLogin()
    return
  }
  uni.navigateTo({ url: `/pages/mine/records?tab=${encodeURIComponent(tab)}` })
}

function goFeedback() {
  if (!loggedIn.value) {
    goLogin()
    return
  }
  uni.navigateTo({ url: '/pages/mine/feedback' })
}

function goGalaDanmaku() {
  if (!loggedIn.value) {
    goLogin()
    return
  }
  let code = ''
  try {
    code = String(uni.getStorageSync('qmyx_gala_code') || '').trim()
  } catch (_) {}
  const q = code ? `?code=${encodeURIComponent(code)}` : ''
  uni.navigateTo({ url: `/pages/gala/danmaku${q}` })
}

function goCart() {
  uni.navigateTo({ url: '/pages/cart/index' })
}

function goMyActs() {
  if (!loggedIn.value) {
    goLogin()
    return
  }
  uni.navigateTo({ url: '/pages/activity/my-regs' })
}

function goMyVotes() {
  if (!loggedIn.value) {
    goLogin()
    return
  }
  uni.navigateTo({ url: '/pages/vote/manage' })
}

function goCreateAct() {
  if (!loggedIn.value) {
    goLogin()
    return
  }
  uni.navigateTo({ url: '/pages/activity/create' })
}

function goMyCreated() {
  if (!loggedIn.value) {
    goLogin()
    return
  }
  uni.navigateTo({ url: '/pages/activity/my-created' })
}

async function refreshHostBlock() {
  if (!(USE_REMOTE && loggedIn.value)) {
    hostOrg.value = null
    myActCount.value = 0
    return
  }
  try {
    const [orgs, acts] = await Promise.all([
      listMyActivityOrgs().catch(() => ({ list: [] })),
      listMyActivities({ page: 1, pageSize: 1 }).catch(() => ({ total: 0 })),
    ])
    const list = (orgs && orgs.list) || []
    hostOrg.value = list[0] || null
    myActCount.value = Number((acts && acts.total) || 0) || 0
  } catch (_) {
    hostOrg.value = null
    myActCount.value = 0
  }
}

function goFestTickets() {
  uni.navigateTo({ url: '/pages/festival/my-tickets' })
}

function goFestVerify() {
  if (!loggedIn.value) {
    goLogin()
    return
  }
  uni.navigateTo({ url: '/pages/festival/verify' })
}

function goAmbassador() {
  if (!isCampusPartnerCendPortalEnabled()) {
    uni.showToast({ title: '推广数据仅运营后台查看', icon: 'none' })
    return
  }
  if (!loggedIn.value) {
    goLogin()
    return
  }
  if (!isCampusPartner.value) {
    uni.showToast({ title: '暂无大使权限', icon: 'none' })
    return
  }
  uni.navigateTo({ url: '/pages/ambassador/index' })
}

async function refreshVerifyAccess() {
  if (!(USE_REMOTE && loggedIn.value)) {
    canVerifyTicket.value = false
    return
  }
  try {
    // 短超时：仅控制验票入口显隐，失败静默隐藏，勿拖慢「我的」页
    const data = await request('/api/traffic/v1/activity/verify/access', {
      timeout: 5000,
      cacheTtl: 60 * 1000,
    })
    canVerifyTicket.value = !!(data && data.allowed)
  } catch (_) {
    canVerifyTicket.value = false
  }
}

async function refreshPromoterAccess() {
  if (!(USE_REMOTE && loggedIn.value)) {
    isCampusPartner.value = false
    partnerBadgeText.value = ''
    return
  }
  try {
    // 入口与角标只信服务端 access /me，不读本地伪造 flag
    const fromMe = !!(session.user && session.user.isCampusPartner)
    const data = await fetchPromoterAccess()
    const allowed = !!(data && (data.allowed || data.isCampusPartner))
    isCampusPartner.value = allowed
    if (allowed) {
      partnerBadgeText.value =
        (data && data.partnerTierLabel) ||
        (session.user && session.user.partnerTierLabel) ||
        (data && data.isL1Partner ? '一级合伙人' : '校园合伙人')
    } else {
      partnerBadgeText.value = ''
      // 纠正本地残留
      if (session.user) {
        session.user.isCampusPartner = false
        session.user.isL1Partner = false
        session.user.partnerTier = ''
        session.user.partnerTierLabel = ''
      }
    }
    // /me 与 access 不一致时以 access 为准（门禁）
    if (fromMe && !allowed) {
      isCampusPartner.value = false
      partnerBadgeText.value = ''
    }
  } catch (_) {
    isCampusPartner.value = false
    partnerBadgeText.value = ''
  }
}

function goOrders() {
  if (!loggedIn.value) {
    goLogin()
    return
  }
  uni.navigateTo({ url: '/pages/order/list' })
}

function goAddress() {
  if (!loggedIn.value) {
    goLogin()
    return
  }
  uni.navigateTo({ url: '/pages/address/list' })
}

async function onLogout() {
  uni.showModal({
    title: '退出登录',
    content: '退出后本地登录态清除；再次进入可重新微信授权',
    success: async (res) => {
      if (!res.confirm) return
      await logout()
      clearLocalCartOnly()
      clearLocalOrdersOnly()
      uni.showToast({ title: '已退出', icon: 'none' })
    },
  })
}

async function reloadMine() {
  await loadAppConfig(true)
  syncTabBar(4)
  if (!isLoggedIn() && !session.user.loggedIn) {
    canVerifyTicket.value = false
    isCampusPartner.value = false
    partnerBadgeText.value = ''
    return
  }
  try {
    // 下拉强制走完整 restore；失败也不自动踢登录
    const data = await restoreSession()
    if (data && data.loggedIn) {
      if (!data.offline) applyAuthSession(data)
      await Promise.all([refreshVerifyAccess(), refreshPromoterAccess()])
      await refreshHostBlock()
    }
  } catch (_) {}
}

onShow(async () => {
  await refreshAppConfigIfNeeded()
  syncTabBar(4)
  if (!isLoggedIn() && !session.user.loggedIn) {
    canVerifyTicket.value = false
    isCampusPartner.value = false
    partnerBadgeText.value = ''
    hostOrg.value = null
    myActCount.value = 0
    return
  }
  try {
    // 60s 内用本地快照秒开，避免每次进「我的」都卡 /me
    const data = await refreshMeIfStale({ maxAgeMs: 60 * 1000 })
    if (data && data.loggedIn) {
      if (!data.offline) applyAuthSession(data)
    } else if (!isLoggedIn()) {
      canVerifyTicket.value = false
      isCampusPartner.value = false
      partnerBadgeText.value = ''
      hostOrg.value = null
      myActCount.value = 0
      return
    }
    await Promise.all([refreshVerifyAccess(), refreshPromoterAccess()])
    await refreshHostBlock()
    // 缺资料时每日最多软提示一次（可跳过）；常驻条见 hero 下方
    maybePromptProfile()
  } catch (e) {
    // 任何异常都不自动退出；仅无 token 时保持访客 UI
    if (!isLoggedIn() && !session.user.loggedIn) {
      canVerifyTicket.value = false
      isCampusPartner.value = false
      partnerBadgeText.value = ''
    }
  }
})

bindPullRefresh(reloadMine)
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: var(--paper);
  padding-bottom: 140rpx;
}
.hero {
  background: var(--paper-3);
  padding: 0 var(--page-x) 40rpx;
  border-bottom-left-radius: 36rpx;
  border-bottom-right-radius: 36rpx;
}
.profile-nudge {
  margin-top: 8rpx;
  padding: 20rpx 24rpx;
  border-radius: 20rpx;
  background: rgba(47, 107, 255, 0.08);
  border: 1rpx solid rgba(47, 107, 255, 0.18);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}
.profile-nudge-t {
  flex: 1;
  font-size: 24rpx;
  color: #2f3a4a;
  line-height: 1.4;
}
.profile-nudge-a {
  flex-shrink: 0;
  font-size: 24rpx;
  font-weight: 700;
  color: #2f6bff;
}
.hero-inner {
  display: flex;
  flex-direction: column;
}
.profile {
  display: flex;
  gap: 24rpx;
  align-items: center;
  min-height: 132rpx;
  padding: 20rpx 0 32rpx;
}
.avatar-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10rpx;
  flex-shrink: 0;
}
.avatar {
  position: relative;
  width: 120rpx;
  height: 120rpx;
  border-radius: 50%;
  background: var(--paper-2);
  display: flex;
  align-items: flex-end;
  justify-content: center;
  overflow: hidden;
  box-shadow: var(--shadow-soft);
  border: 3rpx solid var(--paper-2);
}
.partner-badge {
  max-width: 160rpx;
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  background: #3f3a36;
  color: #e8c07a;
  font-size: 20rpx;
  font-weight: 600;
  line-height: 1.3;
  text-align: center;
}
.avatar-img {
  width: 100%;
  height: 100%;
}
.sil {
  width: 60rpx;
  height: 68rpx;
  border-radius: 40rpx 40rpx 12rpx 12rpx;
  background: var(--line);
  margin-bottom: 12rpx;
}
.who {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}
.name-row {
  display: flex;
  align-items: center;
  gap: 14rpx;
}
.name {
  font-size: 42rpx;
  font-weight: 800;
  color: var(--ink);
  line-height: 1.2;
  letter-spacing: -0.5rpx;
}
.medal {
  display: flex;
  align-items: center;
  gap: 6rpx;
  background: var(--paper-2);
  padding: 6rpx 16rpx 6rpx 6rpx;
  border-radius: var(--radius-pill);
  border: 1rpx solid var(--gold-soft);
}
.medal-t {
  font-size: 22rpx;
  font-weight: 700;
  color: var(--gold);
  font-variant-numeric: tabular-nums;
}
.meta {
  margin-top: 10rpx;
  font-size: 24rpx;
  color: var(--ink-2);
}
.stats {
  background: var(--paper-2);
  border-radius: var(--radius-card);
  padding: 32rpx 0;
  display: flex;
  align-items: center;
  box-shadow: var(--shadow-soft);
  border: 1rpx solid var(--line-soft);
}
.si {
  flex: 1;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.sep {
  width: 1rpx;
  height: 56rpx;
  background: var(--line);
}
.sn {
  font-size: 44rpx;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
  line-height: 1.1;
  letter-spacing: -0.5rpx;
}
.mute {
  margin-top: 8rpx;
  font-size: 22rpx;
  color: var(--ink-3);
}
.grid-box {
  display: flex;
  flex-wrap: wrap;
  background: var(--paper-2);
  border-radius: var(--radius-card);
  padding: 28rpx 12rpx 12rpx;
  margin-bottom: 24rpx;
  box-shadow: var(--shadow-soft);
  border: 1rpx solid var(--line-soft);
}
.grid-item {
  width: 20%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12rpx;
  padding-bottom: 20rpx;
  box-sizing: border-box;
}
.grid-ico {
  width: 72rpx;
  height: 72rpx;
  border-radius: 20rpx;
  background: var(--paper);
  display: flex;
  align-items: center;
  justify-content: center;
}
.grid-t {
  font-size: 22rpx;
  color: var(--ink-2);
  text-align: center;
}
.host-box {
  background: var(--paper-2);
  border-radius: var(--radius-card);
  padding: 28rpx 28rpx 16rpx;
  margin-bottom: 24rpx;
  box-shadow: var(--shadow-soft);
  border: 1rpx solid var(--line-soft);
}
.host-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20rpx;
}
.host-title {
  font-size: 32rpx;
  font-weight: 800;
  color: var(--ink);
}
.host-create {
  margin: 0;
  padding: 0 28rpx;
  height: 56rpx;
  line-height: 56rpx;
  border-radius: 28rpx;
  background: #12b886;
  color: #fff;
  font-size: 24rpx;
  font-weight: 650;
  border: none;
}
.host-card {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 20rpx;
  background: var(--paper);
  border-radius: 20rpx;
}
.host-av {
  width: 88rpx;
  height: 88rpx;
  border-radius: 50%;
  overflow: hidden;
  background: var(--line);
  flex-shrink: 0;
}
.host-av-img {
  width: 100%;
  height: 100%;
}
.host-av-ph {
  width: 100%;
  height: 100%;
  background: var(--line);
}
.host-meta {
  flex: 1;
  min-width: 0;
}
.host-name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}
.host-name {
  font-size: 28rpx;
  font-weight: 700;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.host-tag {
  flex-shrink: 0;
  font-size: 20rpx;
  padding: 2rpx 10rpx;
  border-radius: 8rpx;
  background: #fff0f0;
  color: #c0392b;
}
.host-tag.ok {
  background: #eefbf5;
  color: #0a7;
}
.host-sub {
  margin-top: 8rpx;
  font-size: 22rpx;
  color: var(--ink-3);
}
.host-empty {
  padding: 28rpx 20rpx;
  background: var(--paper);
  border-radius: 20rpx;
}
.host-empty-t {
  font-size: 24rpx;
  color: var(--ink-3);
}
.host-all {
  margin-top: 16rpx;
  padding: 16rpx 0 8rpx;
  text-align: center;
  font-size: 26rpx;
  color: #12b886;
  font-weight: 600;
}
.body {
  padding: 36rpx var(--page-x);
  display: flex;
  flex-direction: column;
  gap: var(--mod-gap);
}
.list-box {
  background: var(--paper-2);
  border-radius: 24rpx;
  overflow: hidden;
  box-shadow: var(--shadow);
}
.list-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 28rpx 24rpx;
  border-bottom: 1rpx solid var(--line-soft);
  gap: 16rpx;
}
.list-row.last {
  border-bottom: none;
}
.list-lead {
  display: flex;
  align-items: center;
  gap: 20rpx;
  min-width: 0;
}
.list-ico {
  width: 72rpx;
  height: 72rpx;
  border-radius: 18rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f7f4ef;
  border: 1rpx solid #e7e1d8;
  flex-shrink: 0;
}
.list-txt {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.list-t {
  font-size: 28rpx;
  font-weight: 700;
  color: var(--ink);
}
.list-sub {
  margin-top: 4rpx;
  font-size: 22rpx;
  color: var(--mute);
}
.list-chev {
  width: 32rpx;
  height: 32rpx;
  flex-shrink: 0;
}
.auth-box {
  margin-top: 12rpx;
}
.rules-foot {
  margin-top: 20rpx;
  padding: 20rpx 22rpx;
  border-radius: 16rpx;
  background: rgba(255, 255, 255, 0.92);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}
.rules-t {
  flex: 1;
  font-size: 22rpx;
  color: #6b7280;
  line-height: 1.4;
}
.rules-link {
  flex-shrink: 0;
  font-size: 22rpx;
  font-weight: 700;
  color: #0f766e;
}
.login-cta {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 999rpx;
  border: none;
  background: #07c160;
  color: #fff;
  font-size: 30rpx;
  font-weight: 700;
}
.login-cta::after {
  border: none;
}
.logout-cta {
  width: 100%;
  height: 80rpx;
  line-height: 80rpx;
  border-radius: 999rpx;
  border: 1rpx solid var(--line);
  background: var(--paper-2);
  color: var(--ink-3);
  font-size: 28rpx;
}
.logout-cta::after {
  border: none;
}
.mask {
  position: fixed;
  inset: 0;
  z-index: 1200;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
.sheet {
  width: 100%;
  background: #fff;
  border-radius: 28rpx 28rpx 0 0;
  padding: 36rpx 32rpx calc(36rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}
.sheet-sub {
  display: block;
  margin: 8rpx 0 24rpx;
  font-size: 22rpx;
  color: #9aa3b2;
  text-align: center;
  line-height: 1.4;
}
.sheet-t {
  display: block;
  text-align: center;
  font-size: 32rpx;
  font-weight: 800;
  color: var(--ink);
  margin-bottom: 24rpx;
}
.avatar-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  background: transparent;
  border: none;
  padding: 12rpx 24rpx 8rpx;
  margin: 0 auto 24rpx;
  line-height: 1.2;
  min-width: 200rpx;
}
.avatar-btn::after {
  border: none;
}
.avatar-btn-hover {
  opacity: 0.86;
}
.sheet-av {
  width: 128rpx;
  height: 128rpx;
  border-radius: 50%;
  background: #f3f0ea;
  pointer-events: none;
}
.sheet-hint {
  margin-top: 12rpx;
  font-size: 22rpx;
  color: #2f6bff;
  font-weight: 600;
  pointer-events: none;
}
.sheet-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 18rpx 20rpx;
  border-radius: 16rpx;
  background: #f6f4ef;
  margin-bottom: 16rpx;
}
.sheet-lab {
  font-size: 24rpx;
  color: var(--ink-3);
  flex-shrink: 0;
}
.sheet-inp {
  flex: 1;
  font-size: 28rpx;
  color: var(--ink);
  height: 44rpx;
  line-height: 44rpx;
}
.sheet-inp.mute {
  color: var(--ink-3);
}
.gopts {
  display: flex;
  gap: 12rpx;
  flex: 1;
}
.gopt {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  color: var(--ink-3);
  background: #fff;
  border: 1rpx solid var(--line);
}
.gopt.on {
  color: #fff;
  background: #07c160;
  border-color: #07c160;
}
.sheet-save {
  margin-top: 12rpx;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 999rpx;
  background: #e11d48;
  color: #fff;
  font-size: 30rpx;
  font-weight: 700;
  border: none;
}
.sheet-save::after {
  border: none;
}
</style>
