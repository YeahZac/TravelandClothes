/**
 * 抽奖 + 年会签到墙冒烟：多用户并发签到、幂等复签、墙人数、实物库存预扣
 * 用法：在 traffic-cms 目录 node scripts/smoke-gala-lottery-audit.js
 */
const path = require('path')
require('dotenv').config({ path: path.join(__dirname, '..', '.env') })

const crypto = require('crypto')
const dbMod = require('../src/db')
const gala = require('../src/services/galaService')
const lottery = require('../src/services/lotteryService')
const currency = require('../src/services/currencyService')

function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}

function createUser(nick) {
  const d = dbMod.open()
  const now = dbMod.nowIso()
  const openid = `audit_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  const code = `YX${crypto.randomBytes(3).toString('hex').toUpperCase()}`
  const info = d
    .prepare(
      `INSERT INTO user_account (platform, openid, unionid, nick_name, avatar_url, invite_code, channel, session_key, created_at, updated_at)
       VALUES ('mp-weixin', ?, '', ?, 'https://example.com/a.png', ?, 'audit', '', ?, ?)`
    )
    .run(openid, nick, code, now, now)
  const id = Number(info.lastInsertRowid || info.insertId)
  d.prepare(
    `INSERT OR IGNORE INTO user_wallet (user_id, energy, points, coins, lottery_chance, updated_at)
     VALUES (?, 5000, 0, 0, 0, ?)`
  ).run(id, now)
  return { id, openid, nick }
}

function seedPhysicalPrize(skuId, stock) {
  const d = dbMod.open()
  const now = dbMod.nowIso()
  const prod = d.prepare(`SELECT id FROM product WHERE id=?`).get(skuId)
  if (!prod) {
    d.prepare(
      `INSERT INTO product (id, name, category, kind, price_cent, cost_cent, points_off, stock, stock_alarm, image_url, tag, status, sort_order, meta_json, updated_at)
       VALUES (?,?,'推荐','gift',0,100,0,?,10,'','','on',0,'{}',?)`
    ).run(skuId, '审计实物SKU', stock, now)
  } else {
    d.prepare(`UPDATE product SET stock=?, status='on', updated_at=? WHERE id=?`).run(stock, now, skuId)
  }
  const prizeId = 'p_audit_phys'
  const exist = d.prepare(`SELECT id FROM lottery_prize WHERE id=?`).get(prizeId)
  if (exist) {
    d.prepare(
      `UPDATE lottery_prize SET name=?, prize_type='physical', product_id=?, weight=1000, stock=-1, status='on', rarity='SSR', updated_at=? WHERE id=?`
    ).run('审计大奖', skuId, now, prizeId)
  } else {
    d.prepare(
      `INSERT INTO lottery_prize (id, name, prize_type, prize_value, product_id, weight, stock, status, rarity, pool_id, image_url, updated_at)
       VALUES (?,?,'physical',0,?,1000,-1,'on','SSR','default','',?)`
    ).run(prizeId, '审计大奖', skuId, now)
  }
  // 压低谢谢参与权重，方便测中实物（仍可能 emptyRate 强制谢谢）
  try {
    d.prepare(
      `UPDATE lottery_prize SET weight=0, prize_type='empty', updated_at=? WHERE id='p_empty' OR name LIKE '%谢谢%'`
    ).run(now)
  } catch (_) {}
  return prizeId
}

async function main() {
  dbMod.open()
  gala.ensureSchema()
  lottery.ensureSchema()

  gala.ensureDefaultPasswordHost()
  const hosts = gala.listHostsAdmin({ pageSize: 5 })
  const accountId = Number(hosts && hosts.list && hosts.list[0] && hosts.list[0].id)
  assert(accountId > 0, '需要主办账号')

  let ev = gala.createEvent(accountId, {
    title: `审计签到墙 ${Date.now()}`,
    requireRealName: false,
  })
  assert(ev && ev.id, '创建场次失败')
  ev = gala.updateEvent(accountId, ev.id, { status: 'live', testMode: true })
  const eventId = ev.id
  console.log('[ok] event', eventId, ev.code)

  const N = 24
  const users = Array.from({ length: N }, (_, i) => createUser(`嘉宾${i + 1}`))

  // 多用户「并发」签到（同步交错：模拟 SyncGate 间隙里的重复提交 + 多 openid）
  const results = users.map((u) =>
    gala.checkin(eventId, { userId: u.id, openid: u.openid }, {
      nickName: u.nick,
      avatarUrl: 'https://example.com/a.png',
      realName: '',
    })
  )
  assert(results.every((r) => r && r.ok && !r.already), '首次签到应全部成功')
  const count1 = gala.participantCount(eventId)
  assert(count1 === N, `签到人数应为 ${N}，实际 ${count1}`)

  // 同人双击：应 already，不增行
  const dup = gala.checkin(
    eventId,
    { userId: users[0].id, openid: users[0].openid },
    { nickName: users[0].nick, avatarUrl: 'https://example.com/a2.png', realName: '' }
  )
  assert(dup.ok && dup.already, '复签应 already')
  assert(gala.participantCount(eventId) === N, '复签不得增加人数')

  // openid 从 uid:N 升级为真实 openid：合并而非双行
  const mergeUser = createUser('合并人')
  const first = gala.checkin(
    eventId,
    { userId: mergeUser.id, openid: '' },
    { nickName: '合并人', avatarUrl: 'https://example.com/m.png' }
  )
  assert(first.ok && !first.already, '占位 openid 首签应成功')
  const second = gala.checkin(
    eventId,
    { userId: mergeUser.id, openid: mergeUser.openid },
    { nickName: '合并人', avatarUrl: 'https://example.com/m2.png' }
  )
  assert(second.ok && second.already, '真实 openid 应合并到已有行')
  assert(second.participant && second.participant.id === first.participant.id, '须同一 participant id')
  const afterMerge = gala.participantCount(eventId)
  assert(afterMerge === N + 1, `合并后人数应为 ${N + 1}，实际 ${afterMerge}`)

  // 墙 snapshot：人数不受 list limit 截断
  const d = dbMod.open()
  for (let i = 0; i < 100; i++) {
    const u = createUser(`墙压测${i}`)
    gala.checkin(eventId, { userId: u.id, openid: u.openid }, {
      nickName: u.nick,
      avatarUrl: 'https://example.com/a.png',
    })
  }
  const snap = gala.screenSnapshot(eventId)
  const realCount = gala.participantCount(eventId)
  assert(snap.checkinCount === realCount, `snapshot.checkinCount=${snap.checkinCount} ≠ COUNT ${realCount}`)
  assert(snap.participants.length <= 500, '上墙列表仍应有 limit')
  assert(snap.participants.length === Math.min(realCount, 500), '上墙列表应带回已签到嘉宾供轮播')
  assert(realCount > 120, '压测后应超过 120 以便验证截断 bug 已修')
  console.log('[ok] checkin wall count', realCount, 'list', snap.participants.length)

  // 抽奖实物库存：stock=1 时第二次不得再中同一 SKU（强制物理奖池）
  const sku = `sku_audit_${Date.now()}`
  seedPhysicalPrize(sku, 1)
  // 临时关掉谢谢参与占比：直接改 ops 困难，改用 draw 同步路径 + 反复抽直到库存见底
  // 将 emptyRate 影响降到最低：循环多次，统计 physical 中奖次数 ≤ 1
  const drawers = [createUser('抽A'), createUser('抽B'), createUser('抽C')]
  const aged = new Date(Date.now() - 72 * 3600 * 1000).toISOString()
  for (const u of drawers) {
    currency.ensureMerged(u.id)
    // 新号禁实物：回拨注册时间，否则 buildCandidates 会滤掉 physical
    d.prepare(`UPDATE user_account SET created_at=?, risk_flag=0, updated_at=? WHERE id=?`).run(
      aged,
      dbMod.nowIso(),
      u.id
    )
    d.prepare(`UPDATE user_wallet SET energy=99999, updated_at=? WHERE user_id=?`).run(dbMod.nowIso(), u.id)
  }
  // 测试账号绕过日限
  try {
    const tas = require('../src/services/testAccountService')
    for (const u of drawers) {
      tas.applyGrant(u.id, {
        bypassDrawLimit: true,
        bypassEnergyCost: true,
        lotteryBonusAdd: 100,
        energyDelta: 0,
      })
    }
  } catch (e) {
    console.warn('[warn] sandbox', e && e.message)
  }

  let physicalWins = 0
  for (const u of drawers) {
    for (let i = 0; i < 8; i++) {
      const r = lottery.draw(u.id, {
        actionId: `audit_${u.id}_${i}_${Date.now()}`,
        poolId: 'default',
        lotteryPage: {
          emptyRatePercent: 0,
          globalWinRate: 100,
          dailyWinUserCap: 0,
          dailyDrawLimit: 999,
          maxWinsPerUserPerDay: 99,
        },
        riskSnap: { allowLotteryPhysical: true, fused: false },
      })
      if (r && r.ok && r.prize && r.prize.prizeType === 'physical' && r.prize.productId === sku) {
        physicalWins += 1
      }
    }
  }
  const stockLeft = Number(d.prepare(`SELECT stock FROM product WHERE id=?`).get(sku).stock)
  assert(physicalWins <= 1, `实物中奖次数应 ≤1，实际 ${physicalWins}`)
  assert(stockLeft === 0 || physicalWins === 0, `库存应被预扣到 0（或未中），stock=${stockLeft} wins=${physicalWins}`)
  // 若 empty 配置仍挡掉全部，至少验证库存未被负超发
  assert(stockLeft >= 0, `库存不得为负: ${stockLeft}`)
  console.log('[ok] lottery physical wins', physicalWins, 'stockLeft', stockLeft)

  // grantActivityPhysicalClaim 幂等
  const gUser = createUser('凭证人')
  d.prepare(`UPDATE product SET stock=3, updated_at=? WHERE id=?`).run(dbMod.nowIso(), sku)
  const g1 = lottery.grantActivityPhysicalClaim({
    userId: gUser.id,
    source: 'checkin',
    sourceKey: 'audit_day',
    productId: sku,
    prizeName: '审计礼',
    actionId: `checkin_gift_${gUser.id}_audit`,
  })
  const g2 = lottery.grantActivityPhysicalClaim({
    userId: gUser.id,
    source: 'checkin',
    sourceKey: 'audit_day',
    productId: sku,
    prizeName: '审计礼',
    actionId: `checkin_gift_${gUser.id}_audit`,
  })
  assert(g1.ok && g2.ok && g2.idempotent, '二次 grant 应幂等')
  assert(g1.drawId === g2.drawId, '幂等应同一 drawId')
  console.log('[ok] grantActivityPhysicalClaim idempotent')

  console.log('\nALL PASS')
}

main().catch((e) => {
  console.error('\nFAIL', e && e.stack ? e.stack : e)
  process.exit(1)
})
