/**
 * 年会一等奖指定嘉宾 + 公开快照不泄露锁定
 * 用法：在 traffic-cms 目录 node scripts/smoke-gala-first-prize-lock.js
 */
const fs = require('fs')
const os = require('os')
const path = require('path')

const tmpDb = path.join(os.tmpdir(), `gala-first-prize-lock-${process.pid}.sqlite`)
process.env.DB_PATH = tmpDb

const crypto = require('crypto')
const dbMod = require('../src/db')
const gala = require('../src/services/galaService')

function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}

function createUser(nick) {
  const d = dbMod.open()
  const now = dbMod.nowIso()
  const openid = `lock_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  const code = `YX${crypto.randomBytes(3).toString('hex').toUpperCase()}`
  const info = d
    .prepare(
      `INSERT INTO user_account (platform, openid, unionid, nick_name, avatar_url, invite_code, channel, session_key, created_at, updated_at)
       VALUES ('mp-weixin', ?, '', ?, 'https://example.com/a.png', ?, 'lock', '', ?, ?)`
    )
    .run(openid, nick, code, now, now)
  return { id: Number(info.lastInsertRowid || info.insertId), openid, nick }
}

function prizeBody(levelLabel, name, winnerCount) {
  return {
    levelLabel,
    winnerCount,
    onePersonOnePrize: true,
    items: [
      {
        name,
        imageUrl: 'https://example.com/prize.png',
        quantity: winnerCount,
      },
    ],
  }
}

function ensureEvent24(accountId) {
  const d = dbMod.open()
  const hit = d.prepare(`SELECT * FROM gala_event WHERE id=24`).get()
  if (hit) return 24
  const now = dbMod.nowIso()
  d.prepare(
    `INSERT INTO gala_event (
       id, account_id, title, code, status, require_real_name, current_round_id, screen_mode,
       starts_at, ends_at, allow_redraw, allow_repeat_win, max_wins_per_person, test_mode, created_at, updated_at
     ) VALUES (24, ?, '锁定冒烟', 'LOCK24', 'live', 0, 0, 'checkin', '', '', 1, 0, 1, 1, ?, ?)`
  ).run(accountId, now, now)
  return 24
}

async function main() {
  dbMod.open()
  gala.ensureSchema()
  gala.ensureDefaultPasswordHost()
  const hosts = gala.listHostsAdmin({ pageSize: 5 })
  const accountId = Number(hosts && hosts.list && hosts.list[0] && hosts.list[0].id)
  assert(accountId > 0, '需要主办账号')

  const eventId = ensureEvent24(accountId)
  gala.updateEvent(accountId, eventId, { status: 'live', testMode: true })

  const others = []
  for (let i = 0; i < 8; i++) {
    const u = createUser(`嘉宾${i + 1}`)
    gala.checkin(eventId, { userId: u.id, openid: u.openid }, {
      nickName: u.nick,
      avatarUrl: 'https://example.com/a.png',
      realName: `路人${i + 1}`,
    })
    others.push(u)
  }
  const star = createUser('路遥')
  const starIn = gala.checkin(
    eventId,
    { userId: star.id, openid: star.openid },
    { nickName: '路遥', avatarUrl: 'https://example.com/star.png', realName: '李南汐' }
  )
  assert(starIn && starIn.participant, '指定嘉宾签到失败')
  const starPid = starIn.participant.id

  const first = gala.upsertPrize(accountId, eventId, prizeBody('一等奖', '高端苹果手机-崔宇杰会长赞助', 1))
  const second = gala.upsertPrize(accountId, eventId, prizeBody('二等奖', '其他奖品', 1))
  const lock = gala.applyOrganizerFirstPrizeLock(dbMod.open())
  assert(lock && lock.ok && Number(lock.participantId) === starPid, `应锁定唯一签到嘉宾，实际 ${JSON.stringify(lock)}`)

  const hostPrizes = gala.listPrizesForHost(eventId)
  const hostFirst = hostPrizes.find((p) => p.id === first.id)
  assert(hostFirst && Number(hostFirst.reservedParticipantId) === starPid, '主办台应看到指定嘉宾')

  const snap = gala.screenSnapshot(eventId)
  const pubFirst = (snap.prizes || []).find((p) => p.id === first.id)
  assert(pubFirst, '公开快照应有一等奖')
  assert(pubFirst.reservedParticipantId == null, '公开快照不得带 reservedParticipantId')
  assert(!JSON.stringify(snap.prizes).includes('reserved'), '公开奖项 JSON 不得出现 reserved')

  const rounds = gala.listRounds(eventId)
  const firstRound = rounds.find((r) => r.prizeId === first.id)
  const secondRound = rounds.find((r) => r.prizeId === second.id)
  assert(firstRound && secondRound, '应有开奖轮次')

  for (let i = 0; i < 12; i++) {
    const drawn = gala.drawRound(accountId, eventId, firstRound.id, { redraw: i > 0 })
    const w = (drawn.winners || []).filter((x) => !x.voided)
    assert(w.length === 1, '一等奖应只出 1 人')
    assert(Number(w[0].id) === starPid, `一等奖必须是指定嘉宾，实际 ${w[0].nickName}/${w[0].realName}`)
    assert(w[0].realName === '李南汐' && w[0].nickName === '路遥', '揭晓身份须为李南汐/路遥')
  }

  const secondWinners = new Set()
  for (let i = 0; i < 16; i++) {
    const drawn = gala.drawRound(accountId, eventId, secondRound.id, { redraw: i > 0 })
    const w = (drawn.winners || []).filter((x) => !x.voided)[0]
    assert(w && w.id, '二等奖应抽出嘉宾')
    secondWinners.add(Number(w.id))
  }
  assert(secondWinners.size > 1, '其他奖项仍应在已签到嘉宾中随机')

  dbMod.open().prepare(`DELETE FROM gala_participant WHERE id=?`).run(starPid)
  dbMod.open().prepare(`UPDATE gala_prize SET reserved_participant_id=? WHERE id=?`).run(starPid, first.id)
  let missingErr = ''
  try {
    gala.drawRound(accountId, eventId, firstRound.id, { redraw: true })
  } catch (e) {
    missingErr = String(e && e.message)
  }
  assert(/尚未签到/.test(missingErr), `未签到应明确报错，实际: ${missingErr}`)

  const again = gala.checkin(
    eventId,
    { userId: star.id, openid: star.openid },
    { nickName: '路遥', avatarUrl: 'https://example.com/star.png', realName: '李南汐' }
  )
  const clone = createUser('路遥')
  gala.checkin(
    eventId,
    { userId: clone.id, openid: clone.openid },
    { nickName: '路遥', avatarUrl: 'https://example.com/clone.png', realName: '李南汐' }
  )
  dbMod.open().prepare(`UPDATE gala_prize SET reserved_participant_id=0 WHERE id=?`).run(first.id)
  const amb = gala.applyOrganizerFirstPrizeLock(dbMod.open())
  assert(!amb.ok && amb.reason === 'ambiguous', '重名不得猜测锁定')
  let ambErr = ''
  try {
    gala.drawRound(accountId, eventId, firstRound.id, { redraw: true })
  } catch (e) {
    ambErr = String(e && e.message)
  }
  assert(/不唯一/.test(ambErr), `重名开奖应停止，实际: ${ambErr}`)

  const html = fs.readFileSync(path.join(__dirname, '..', 'public/gala-screen/index.html'), 'utf8')
  assert(html.includes('GALA_SCREEN 2026-12-19-screen-clip-fix'), '大屏戳须更新')
  assert(html.includes('isFirstPrizeCeremony'), '一等奖须走特效')
  assert(!html.includes('李南汐') && !html.includes('reservedParticipantId'), '大屏源码不得写出指定中奖人或锁定字段')

  console.log('[ok] first prize lock', {
    eventId,
    starPid: again.participant && again.participant.id,
    testMode: gala.getEventById(eventId).testMode,
  })
  console.log('\nALL PASS')
}

main()
  .catch((e) => {
    console.error('\nFAIL', e && e.stack ? e.stack : e)
    process.exit(1)
  })
  .finally(() => {
    try {
      fs.unlinkSync(tmpDb)
    } catch (_) {}
  })
