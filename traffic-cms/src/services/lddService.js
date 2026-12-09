/**
 * 乐多多后台：同一套库、同一套运营台登录。
 * 商品 / 券 / 签到 / 抽奖放在 ldd_doc，中奖记录放在 ldd_lottery_draw。
 * 不写入全民优享的 lottery_prize（那条保存路径会把奖池强制改回 default）。
 */
const dbMod = require('../db')
const { chinaDayKey, chinaDayRangeUtc } = require('./chinaDay')

const DOC_KEY = 'catalog'
let schemaReady = false

function defaultDoc() {
  return {
    goods: [
      { id: 'g1', name: '家用抽纸', spec: '3 包装 · 柔韧不易破', points: 280, listPoints: 360, cover: 'paper', stock: 46, cycleHours: 36, scope: 'paper' },
      { id: 'g2', name: '温和湿巾', spec: '80 抽 · 日常清洁', points: 320, listPoints: 420, cover: 'wipe', stock: 30, cycleHours: 20, scope: 'paper' },
      { id: 'g3', name: '纯棉面巾', spec: '1 条 · 吸水柔软', points: 460, listPoints: 590, cover: 'towel', stock: 18, cycleHours: 48, scope: 'towel' },
      { id: 'g4', name: '厨房纸巾', spec: '2 卷 · 吸油吸水', points: 240, listPoints: 300, cover: 'kitchen', stock: 22, cycleHours: 28, scope: 'paper' }
    ],
    coupons: [
      { id: 'c1', name: '兑换立减券', off: 50, min: 200, scopeText: '全场日用品', goods: [] },
      { id: 'c2', name: '纸品专享券', off: 80, min: 280, scopeText: '纸巾、湿巾可用', goods: ['g1', 'g2', 'g4'] },
      { id: 'c3', name: '新人见面券', off: 30, min: 100, scopeText: '全场日用品', goods: [] }
    ],
    checkinGains: [5, 8, 10, 12, 15, 20, 30],
    lottery: {
      title: '乐豆抽奖',
      cost: 20,
      dailyLimit: 3,
      prizes: [
        { id: 'lp1', name: '5 乐豆', type: 'points', value: 5, weight: 40, stock: -1, status: 'on' },
        { id: 'lp2', name: '20 乐豆', type: 'points', value: 20, weight: 25, stock: -1, status: 'on' },
        { id: 'lp3', name: '家用抽纸', type: 'goods', value: 0, goodsId: 'g1', weight: 8, stock: 10, status: 'on' },
        { id: 'lp4', name: '谢谢参与', type: 'empty', value: 0, weight: 27, stock: -1, status: 'on' }
      ]
    },
    banners: [
      { id: 'b1', kicker: '每日签到', title: '连续签到领乐豆', sub: '第 7 天加得最多', theme: 'gold', url: '/pages/checkin/checkin' },
      { id: 'b2', kicker: '消费领券', title: '日用券可以减乐豆', sub: '纸巾、湿巾、毛巾都能用', theme: 'red', url: '/pages/coupon/coupon' },
      { id: 'b3', kicker: '限时兑换', title: '家用小物正在换', sub: '乐豆够了就能填地址', theme: 'ink', url: '/pages/exchange/exchange' }
    ],
    steps: [
      { steps: 3000, gain: 5 },
      { steps: 6000, gain: 10 },
      { steps: 10000, gain: 20 }
    ],
    blessings: [
      { id: 'm1', cat: '早安', kicker: '早上好', title: '从从容容', theme: 'dawn', lines: ['新的一天，不必赶。吃过早饭，再出门。', '晨光刚好，记得给自己留一点慢。', '今天也要好好吃饭，身体比日程重要。'] },
      { id: 'm2', cat: '早安', kicker: '晨安', title: '记得吃早饭', theme: 'sun', lines: ['一碗热的，比一句忙更有用。', '把门打开之前，先把今天过稳。', '早安。家里的人都还在，这就很好。'] },
      { id: 'n1', cat: '晚安', kicker: '晚上好', title: '今天到这里', theme: 'night', lines: ['白天的事放到白天。现在可以休息了。', '灯暗下来，心也放轻一点。晚安。', '今天已经足够，不必再补做完。'] },
      { id: 'n2', cat: '晚安', kicker: '晚安', title: '睡得安稳', theme: 'rose', lines: ['愿你一夜好眠，明天仍有精神。', '把担心留在门外，床只用来睡觉。', '夜安。有人惦记你，已经够了。'] },
      { id: 'f1', cat: '节日', kicker: '节气', title: '应时而过', theme: 'term', lines: ['换了节气，衣服和饭菜也跟着换。', '不急着热闹，一家人齐就是节日。', '这个日子刚刚好，适合打一个电话。'] },
      { id: 'f2', cat: '节日', kicker: '团圆', title: '有空回家', theme: 'fest', lines: ['路远就说一声，人到了比礼物重要。', '节日不在桌上，在谁还愿意等你。', '把今天这张卡片，先发给家里。'] },
      { id: 'b1', cat: '生日', kicker: '生日快乐', title: '仍被珍惜', theme: 'birth', lines: ['又长一岁，健康平安比什么都强。', '这一天属于你，其余的事可以晚一点。', '谢谢你还在，生日只是一个提醒。'] },
      { id: 'b2', cat: '生日', kicker: '送给你', title: '岁岁平安', theme: 'gift', lines: ['不说大话，只祝你吃饭香、睡觉稳。', '蜡烛可以少，人要在。', '生日快乐。今年也要被好好对待。'] }
    ],
    moods: [
      { id: 'joy', name: '开心', color: '#F8E7C2' },
      { id: 'calm', name: '平静', color: '#E4F0E6' },
      { id: 'miss', name: '想念', color: '#E7EEF8' },
      { id: 'thanks', name: '感恩', color: '#F8E4EA' },
      { id: 'tired', name: '疲惫', color: '#EEEAE4' }
    ],
    home: {
      searchPlaceholder: '搜索纸巾、湿巾、毛巾',
      brandMark: '乐',
      pointsName: '乐豆',
      welcomePoints: 100,
      couponEntry: '消费领券',
      couponEntryDesc: '兑换可减乐豆',
      checkinEntry: '签到领豆',
      exchangeEntry: '限时兑换',
      lotteryEntry: '抽奖',
      lotteryEntryDesc: '花乐豆转一次',
      couponTitle: '可领的券',
      stepsTitle: '步数兑换',
      stepsHint: '授权微信运动后，按档位兑换乐豆',
      checkinTitle: '签到领乐豆',
      checkinSub: '连续签到奖励会变多，断了就从第一档重新算',
      saleTitle: '限时兑换',
      couponIntro: '券只在限时兑换里抵乐豆，不能换成现金。同一张券用过之后可以再领。',
      checkinCardTitle: '连续奖励',
      checkinRule: '断签后从第 1 天重新计算。乐豆只用于本机兑换，不能提现。',
      mineNote: '照片、便签和心情都保存在这台手机。换手机或清缓存会丢失。这里还没有接入真实发货，兑换单会停在「待发货」。',
      ordersEmpty: '还没有兑换。乐豆够了可以去首页换纸巾或毛巾。',
      exchangeMenu: '纸巾湿巾毛巾'
    }
  }
}

async function ensureSchemaAsync() {
  if (schemaReady) return
  if (dbMod.DIALECT === 'mysql') {
    await dbMod.queryAsync(`CREATE TABLE IF NOT EXISTS ldd_doc (
      doc_key VARCHAR(64) NOT NULL PRIMARY KEY,
      body_json MEDIUMTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL
    )`)
    await dbMod.queryAsync(`CREATE TABLE IF NOT EXISTS ldd_lottery_draw (
      id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      client_id VARCHAR(64) NOT NULL,
      action_id VARCHAR(64) NOT NULL,
      prize_id VARCHAR(64) NOT NULL,
      prize_name VARCHAR(128) NOT NULL,
      prize_type VARCHAR(32) NOT NULL,
      prize_value INT NOT NULL DEFAULT 0,
      goods_id VARCHAR(64) NOT NULL DEFAULT '',
      created_at VARCHAR(40) NOT NULL,
      UNIQUE KEY uk_ldd_action (client_id, action_id),
      KEY idx_ldd_client (client_id, created_at)
    )`)
  } else {
    await dbMod.queryAsync(`CREATE TABLE IF NOT EXISTS ldd_doc (
      doc_key TEXT PRIMARY KEY,
      body_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
    await dbMod.queryAsync(`CREATE TABLE IF NOT EXISTS ldd_lottery_draw (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL,
      action_id TEXT NOT NULL,
      prize_id TEXT NOT NULL,
      prize_name TEXT NOT NULL,
      prize_type TEXT NOT NULL,
      prize_value INTEGER NOT NULL DEFAULT 0,
      goods_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE (client_id, action_id)
    )`)
  }
  const [rows] = await dbMod.queryAsync(`SELECT doc_key FROM ldd_doc WHERE doc_key=?`, [DOC_KEY])
  if (!rows || !rows.length) {
    await dbMod.queryAsync(
      `INSERT INTO ldd_doc (doc_key, body_json, updated_at) VALUES (?,?,?)`,
      [DOC_KEY, JSON.stringify(defaultDoc()), dbMod.nowIso()]
    )
  }
  schemaReady = true
}

function asDoc(row) {
  if (!row) return defaultDoc()
  try {
    const parsed = JSON.parse(row.body_json)
    return sanitize(parsed)
  } catch (_) {
    return defaultDoc()
  }
}

function num(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function sanitize(input) {
  const base = defaultDoc()
  const src = input && typeof input === 'object' ? input : {}
  const goods = (Array.isArray(src.goods) ? src.goods : base.goods).map((item, index) => ({
    id: String(item.id || `g${index + 1}`).trim().slice(0, 32),
    name: String(item.name || '').trim().slice(0, 40),
    spec: String(item.spec || '').trim().slice(0, 60),
    points: Math.max(0, Math.round(num(item.points, 0))),
    listPoints: Math.max(0, Math.round(num(item.listPoints, item.points || 0))),
    cover: ['paper', 'wipe', 'towel', 'kitchen'].includes(item.cover) ? item.cover : 'paper',
    stock: Math.max(0, Math.round(num(item.stock, 0))),
    cycleHours: Math.max(1, Math.round(num(item.cycleHours, 24))),
    scope: item.scope === 'towel' ? 'towel' : 'paper'
  })).filter((item) => item.id && item.name)
  const coupons = (Array.isArray(src.coupons) ? src.coupons : base.coupons).map((item, index) => ({
    id: String(item.id || `c${index + 1}`).trim().slice(0, 32),
    name: String(item.name || '').trim().slice(0, 40),
    off: Math.max(0, Math.round(num(item.off, 0))),
    min: Math.max(0, Math.round(num(item.min, 0))),
    scopeText: String(item.scopeText || '').trim().slice(0, 40),
    goods: Array.isArray(item.goods) ? item.goods.map((id) => String(id)).slice(0, 20) : []
  })).filter((item) => item.id && item.name)
  const checkinGains = (Array.isArray(src.checkinGains) ? src.checkinGains : base.checkinGains)
    .map((n) => Math.max(0, Math.round(num(n, 0))))
    .filter((n) => n > 0)
    .slice(0, 14)
  const lotterySrc = src.lottery && typeof src.lottery === 'object' ? src.lottery : base.lottery
  const prizes = (Array.isArray(lotterySrc.prizes) ? lotterySrc.prizes : base.lottery.prizes).map((item, index) => {
    const type = ['points', 'goods', 'empty'].includes(item.type) ? item.type : 'empty'
    return {
      id: String(item.id || `lp${index + 1}`).trim().slice(0, 32),
      name: String(item.name || '').trim().slice(0, 40),
      type,
      value: type === 'points' ? Math.max(0, Math.round(num(item.value, 0))) : 0,
      goodsId: type === 'goods' ? String(item.goodsId || '').trim().slice(0, 32) : '',
      weight: Math.max(0, Math.round(num(item.weight, 0))),
      stock: Math.round(num(item.stock, -1)),
      status: item.status === 'off' ? 'off' : 'on'
    }
  }).filter((item) => item.id && item.name)
  const themes = ['gold', 'red', 'ink']
  const banners = (Array.isArray(src.banners) ? src.banners : base.banners).map((item, index) => ({
    id: String(item.id || `b${index + 1}`).trim().slice(0, 32),
    kicker: String(item.kicker || '').trim().slice(0, 20),
    title: String(item.title || '').trim().slice(0, 40),
    sub: String(item.sub || '').trim().slice(0, 40),
    theme: themes.includes(item.theme) ? item.theme : 'red',
    url: String(item.url || '').trim().slice(0, 80)
  })).filter((item) => item.id && item.title)
  const steps = (Array.isArray(src.steps) ? src.steps : base.steps).map((item) => ({
    steps: Math.max(1, Math.round(num(item.steps, 0))),
    gain: Math.max(0, Math.round(num(item.gain, 0)))
  })).filter((item) => item.steps > 0 && item.gain > 0).slice(0, 8)
  const blessThemes = ['dawn', 'sun', 'night', 'rose', 'term', 'fest', 'birth', 'gift']
  const blessings = (Array.isArray(src.blessings) ? src.blessings : base.blessings).map((item, index) => ({
    id: String(item.id || `bl${index + 1}`).trim().slice(0, 32),
    cat: String(item.cat || '节日').trim().slice(0, 8),
    kicker: String(item.kicker || '').trim().slice(0, 20),
    title: String(item.title || '').trim().slice(0, 20),
    theme: blessThemes.includes(item.theme) ? item.theme : 'dawn',
    lines: (Array.isArray(item.lines) ? item.lines : String(item.lines || '').split('\n'))
      .map((line) => String(line || '').trim())
      .filter(Boolean)
      .slice(0, 8)
  })).filter((item) => item.id && item.title && item.lines.length)
  const moods = (Array.isArray(src.moods) ? src.moods : base.moods).map((item, index) => ({
    id: String(item.id || `mood${index + 1}`).trim().slice(0, 32),
    name: String(item.name || '').trim().slice(0, 8),
    color: /^#[0-9A-Fa-f]{6}$/.test(String(item.color || '')) ? item.color : '#F5F6F8'
  })).filter((item) => item.id && item.name)
  const homeSrc = src.home && typeof src.home === 'object' ? src.home : {}
  const home = {}
  Object.keys(base.home).forEach((key) => {
    if (key === 'welcomePoints') home[key] = Math.max(0, Math.round(num(homeSrc[key], base.home[key])))
    else home[key] = String(homeSrc[key] != null && String(homeSrc[key]).trim() ? homeSrc[key] : base.home[key]).trim().slice(0, 200)
  })
  return {
    goods: goods.length ? goods : base.goods,
    coupons: coupons.length ? coupons : base.coupons,
    checkinGains: checkinGains.length ? checkinGains : base.checkinGains,
    lottery: {
      title: String(lotterySrc.title || '乐豆抽奖').trim().slice(0, 20) || '乐豆抽奖',
      cost: Math.max(0, Math.round(num(lotterySrc.cost, 20))),
      dailyLimit: Math.max(1, Math.round(num(lotterySrc.dailyLimit, 3))),
      prizes: prizes.length ? prizes : base.lottery.prizes
    },
    banners: banners.length ? banners : base.banners,
    steps: steps.length ? steps.sort((a, b) => a.steps - b.steps) : base.steps,
    blessings: blessings.length ? blessings : base.blessings,
    moods: moods.length ? moods : base.moods,
    home
  }
}

function publicDoc(doc) {
  const lottery = doc.lottery
  return {
    goods: doc.goods,
    coupons: doc.coupons,
    checkinGains: doc.checkinGains,
    banners: doc.banners,
    steps: doc.steps,
    blessings: doc.blessings,
    moods: doc.moods,
    home: doc.home,
    lottery: {
      title: lottery.title,
      cost: lottery.cost,
      dailyLimit: lottery.dailyLimit,
      prizes: lottery.prizes.filter((item) => item.status === 'on').map((item) => ({
        id: item.id,
        name: item.name,
        type: item.type,
        value: item.value,
        goodsId: item.goodsId || ''
      }))
    }
  }
}

async function readDoc() {
  await ensureSchemaAsync()
  const [rows] = await dbMod.queryAsync(`SELECT body_json FROM ldd_doc WHERE doc_key=?`, [DOC_KEY])
  return asDoc(rows && rows[0])
}

async function saveDoc(input) {
  const doc = sanitize(input)
  const live = doc.lottery.prizes.filter((item) => item.status === 'on' && item.weight > 0 && item.stock !== 0)
  if (!live.length) return { ok: false, msg: '抽奖至少要有一个可中的奖，权重和库存不能都是 0' }
  await ensureSchemaAsync()
  await dbMod.queryAsync(
    `UPDATE ldd_doc SET body_json=?, updated_at=? WHERE doc_key=?`,
    [JSON.stringify(doc), dbMod.nowIso(), DOC_KEY]
  )
  return { ok: true, doc }
}

function prizeView(row) {
  return {
    id: row.prize_id,
    name: row.prize_name,
    type: row.prize_type,
    value: Number(row.prize_value) || 0,
    goodsId: row.goods_id || ''
  }
}

function pickPrize(prizes) {
  const pool = prizes.filter((item) => item.status === 'on' && item.weight > 0 && item.stock !== 0)
  const total = pool.reduce((sum, item) => sum + item.weight, 0)
  if (!total) return null
  let cursor = Math.random() * total
  for (const item of pool) {
    cursor -= item.weight
    if (cursor < 0) return item
  }
  return pool[pool.length - 1]
}

async function draw({ clientId, actionId }) {
  const client = String(clientId || '').trim()
  const action = String(actionId || '').trim()
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(client)) return { ok: false, msg: '用户标识不正确' }
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(action)) return { ok: false, msg: '抽奖单号不正确' }
  await ensureSchemaAsync()
  const [existRows] = await dbMod.queryAsync(
    `SELECT * FROM ldd_lottery_draw WHERE client_id=? AND action_id=? LIMIT 1`,
    [client, action]
  )
  const doc = await readDoc()
  if (existRows && existRows[0]) {
    return { ok: true, duplicate: true, cost: doc.lottery.cost, prize: prizeView(existRows[0]) }
  }
  const [start, end] = chinaDayRangeUtc(chinaDayKey())
  const [countRows] = await dbMod.queryAsync(
    `SELECT COUNT(*) AS n FROM ldd_lottery_draw WHERE client_id=? AND created_at>=? AND created_at<?`,
    [client, start, end]
  )
  const used = Number(countRows && countRows[0] && countRows[0].n) || 0
  if (used >= doc.lottery.dailyLimit) return { ok: false, msg: '今天的抽奖次数用完了' }
  const prize = pickPrize(doc.lottery.prizes)
  if (!prize) return { ok: false, msg: '奖池还没配好' }
  if (prize.stock > 0) prize.stock -= 1
  await dbMod.queryAsync(
    `UPDATE ldd_doc SET body_json=?, updated_at=? WHERE doc_key=?`,
    [JSON.stringify(doc), dbMod.nowIso(), DOC_KEY]
  )
  try {
    await dbMod.queryAsync(
      `INSERT INTO ldd_lottery_draw (client_id, action_id, prize_id, prize_name, prize_type, prize_value, goods_id, created_at)
       VALUES (?,?,?,?,?,?,?,?)`,
      [client, action, prize.id, prize.name, prize.type, prize.value || 0, prize.goodsId || '', dbMod.nowIso()]
    )
  } catch (err) {
    const [again] = await dbMod.queryAsync(
      `SELECT * FROM ldd_lottery_draw WHERE client_id=? AND action_id=? LIMIT 1`,
      [client, action]
    )
    if (again && again[0]) return { ok: true, duplicate: true, cost: doc.lottery.cost, prize: prizeView(again[0]) }
    throw err
  }
  return {
    ok: true,
    duplicate: false,
    cost: doc.lottery.cost,
    prize: {
      id: prize.id,
      name: prize.name,
      type: prize.type,
      value: prize.value || 0,
      goodsId: prize.goodsId || ''
    }
  }
}

async function listDraws(limit) {
  await ensureSchemaAsync()
  const size = Math.min(100, Math.max(1, Math.round(num(limit, 30))))
  const [rows] = await dbMod.queryAsync(
    `SELECT client_id, action_id, prize_id, prize_name, prize_type, prize_value, goods_id, created_at
     FROM ldd_lottery_draw ORDER BY id DESC LIMIT ${size}`
  )
  return rows || []
}

module.exports = {
  ensureSchemaAsync,
  readDoc,
  saveDoc,
  publicDoc,
  draw,
  listDraws
}
