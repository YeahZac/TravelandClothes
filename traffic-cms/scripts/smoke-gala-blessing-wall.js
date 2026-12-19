/**
 * 年会祝福 / 上墙轮播 / 抽奖滚动头像冒烟
 * 用法：在 traffic-cms 目录 node scripts/smoke-gala-blessing-wall.js
 */
const fs = require('fs')
const path = require('path')
require('dotenv').config({ path: path.join(__dirname, '..', '.env') })

const crypto = require('crypto')
const dbMod = require('../src/db')
const gala = require('../src/services/galaService')

function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}

function createUser(nick, openid) {
  const d = dbMod.open()
  const now = dbMod.nowIso()
  const oid = openid == null ? `bless_${Date.now()}_${Math.random().toString(36).slice(2, 8)}` : openid
  const code = `YX${crypto.randomBytes(3).toString('hex').toUpperCase()}`
  const info = d
    .prepare(
      `INSERT INTO user_account (platform, openid, unionid, nick_name, avatar_url, invite_code, channel, session_key, created_at, updated_at)
       VALUES ('mp-weixin', ?, '', ?, 'https://example.com/a.png', ?, 'bless', '', ?, ?)`
    )
    .run(oid, nick, code, now, now)
  return { id: Number(info.lastInsertRowid || info.insertId), openid: oid, nick }
}

function extractFn(html, name) {
  const start = html.indexOf(`function ${name}`)
  assert(start >= 0, `大屏缺少 ${name}`)
  let i = html.indexOf('{', start)
  let depth = 0
  for (; i < html.length; i++) {
    if (html[i] === '{') depth += 1
    else if (html[i] === '}') {
      depth -= 1
      if (depth === 0) return html.slice(start, i + 1)
    }
  }
  throw new Error(`无法提取 ${name}`)
}

function idsOf(list) {
  return list.map((p) => p && p.id)
}

async function main() {
  dbMod.open()
  gala.ensureSchema()
  gala.ensureDefaultPasswordHost()
  const hosts = gala.listHostsAdmin({ pageSize: 5 })
  const accountId = Number(hosts && hosts.list && hosts.list[0] && hosts.list[0].id)
  assert(accountId > 0, '需要主办账号')

  let ev = gala.createEvent(accountId, {
    title: `祝福墙冒烟 ${Date.now()}`,
    requireRealName: false,
  })
  ev = gala.updateEvent(accountId, ev.id, { status: 'live', testMode: true })

  const holder = createUser('占位祝福人', '')
  const first = gala.checkin(
    ev.id,
    { userId: holder.id, openid: '' },
    { nickName: holder.nick, avatarUrl: 'https://example.com/h.png' }
  )
  assert(first.ok && first.participant, '占位签到应成功')
  const realOpenid = `real_${Date.now()}`
  dbMod.open().prepare(`UPDATE user_account SET openid=? WHERE id=?`).run(realOpenid, holder.id)
  const dm = gala.postDanmaku(ev.id, { userId: holder.id, openid: realOpenid }, '新年快乐')
  assert(dm && dm.content === '新年快乐', 'openid 升级后仍应能发祝福')
  const snap1 = gala.screenSnapshot(ev.code)
  assert(
    (snap1.danmaku || []).some((d) => d.content === '新年快乐' && Number(d.participantId) === first.participant.id),
    'snapshot 应带上真实祝福'
  )

  const guests = []
  for (let i = 0; i < 8; i++) {
    const u = createUser(`墙上嘉宾${i + 1}`)
    gala.checkin(ev.id, { userId: u.id, openid: u.openid }, { nickName: u.nick, avatarUrl: `https://example.com/${i}.png` })
    guests.push(u)
  }
  const snap2 = gala.screenSnapshot(ev.id)
  assert(snap2.participants.length === 9, `应带回全部已签到嘉宾，实际 ${snap2.participants.length}`)
  assert(snap2.checkinCount === 9, '人数 COUNT 应对')
  const names = new Set(snap2.participants.map((p) => p.nickName))
  assert(names.has('占位祝福人') && names.has('墙上嘉宾1'), '先签到的人不能从轮播池消失')

  const html = fs.readFileSync(path.join(__dirname, '..', 'public/gala-screen/index.html'), 'utf8')
  assert(html.includes('GALA_SCREEN 2026-12-19-blessing-loop-reel'), '须更新 GALA_SCREEN 戳')
  assert(html.includes('function preferWallReplay'), '须保留历史轮播穿插')
  assert(html.includes('is-quiet'), '不得去掉低流量安静 HUD')
  assert(!html.includes('rollCursor + i * 3'), '蓝槽不得再用步长 3 取模')

  const pickSrc = extractFn(html, 'pickDistinctRollPeople')
  const pickDistinctRollPeople = new Function(`${pickSrc}; return pickDistinctRollPeople`)()
  const pool3 = [{ id: 1 }, { id: 2 }, { id: 3 }]
  const roll3 = pickDistinctRollPeople(pool3, 3, 0)
  assert(new Set(idsOf(roll3)).size === 3, '3 人池 3 格必须三人不同脸')
  const pool6 = [1, 2, 3, 4, 5, 6].map((id) => ({ id }))
  const roll5 = pickDistinctRollPeople(pool6, 5, 2)
  assert(new Set(idsOf(roll5)).size === 5, '池子足够时 5 格不得重复')
  const pool2 = [{ id: 11 }, { id: 12 }]
  const roll5small = pickDistinctRollPeople(pool2, 5, 0)
  assert(roll5small.length === 5, '池小于格数仍要填满')
  assert(new Set(idsOf(roll5small)).size === 2, '池小于格数才允许重复，且应轮到池内每一个人')

  const preferSrc = extractFn(html, 'preferWallReplay')
  const preferWallReplay = new Function(`${preferSrc}; return preferWallReplay`)()
  const fakeQ = { pendingCount: () => 2, ambientSize: () => 5 }
  assert(preferWallReplay(fakeQ, 2) === true, '有积压且有历史时应穿插回放')
  assert(preferWallReplay({ pendingCount: () => 0, ambientSize: () => 5 }, 2) === false, '无新人时走普通循环')
  assert(preferWallReplay({ pendingCount: () => 2, ambientSize: () => 0 }, 2) === false, '尚无历史时先首播')

  console.log('[ok] blessing lookup, wall pool, distinct reel, replay mix')
}

main().catch((e) => {
  console.error('[fail]', e && e.stack ? e.stack : e)
  process.exit(1)
})
