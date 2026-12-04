/**
 * 准点兑换：24 小时整点档（可启停）+ 开兑窗口默认 5 分钟
 * 兑价：能量 / 现金可组合，至少填一项
 */
const dbMod = require('../db')
const mediaUrl = require('../mediaUrl')

const WINDOW_SEC_DEFAULT = 300
let schemaReady = false
let schemaReadyAsync = false
let windowMigrated = false

/** 旧默认 120 秒视为未迁移，统一升到 5 分钟；其它自定义窗口保留 */
function normalizeWindowSec(raw) {
  const n = Number(raw) || 0
  if (n <= 0 || n === 120) return WINDOW_SEC_DEFAULT
  return Math.max(30, n)
}

function endHmForHour(hour, windowSec) {
  const h = ((Number(hour) || 0) % 24 + 24) % 24
  const win = normalizeWindowSec(windowSec)
  const endMin = Math.min(59, Math.floor(win / 60))
  return `${String(h).padStart(2, '0')}:${String(endMin).padStart(2, '0')}`
}

function db() {
  return dbMod.open()
}
function now() {
  return dbMod.nowIso()
}

function payLabel(energy, cashCent) {
  const parts = []
  const e = Math.max(0, Number(energy) || 0)
  const c = Math.max(0, Number(cashCent) || 0)
  if (e > 0) parts.push(`${e}能量值`)
  if (c > 0) {
    const y = c / 100
    parts.push(`¥${y.toFixed(y % 1 ? 2 : 0)}`)
  }
  return parts.join('+') || ''
}

function productCard(productId, payEnergy, payCashCent) {
  // 准点绑物料中心 ID：优先任意渠道/物料价，兑好礼上架价仅作补充
  const offerSvc = require('./offerService')
  let offer = offerSvc.resolveOffer(productId)
  if (!offer.found) offer = offerSvc.resolveOffer(productId, 'gift')
  const energy = payEnergy != null && payEnergy !== '' ? Number(payEnergy) : offer.payPoints
  const cash = payCashCent != null && payCashCent !== '' ? Number(payCashCent) : offer.payCashCent
  const e = Math.max(0, Number(energy) || 0)
  const c = Math.max(0, Number(cash) || 0)
  return {
    productId: offer.productId,
    productName: offer.name,
    imageUrl: offer.imageUrl,
    payPoints: e,
    payCashCent: c,
    payCashYuan: c / 100,
    payLabel: payLabel(e, c) || offer.payLabel,
    stock: offer.stock,
    kind: offer.kind,
    product: offer,
  }
}

function ensureSchema() {
  if (schemaReady) return
  if (dbMod.DIALECT === 'mysql') {
    // DDL 仅 boot / ensureSchemaAsync
    schemaReady = true
    return
  }
  const d = db()
  const add = dbMod.addColumnIfMissing
  d.exec(`
      CREATE TABLE IF NOT EXISTS flash_slot (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        tag TEXT DEFAULT '',
        start_hm TEXT NOT NULL DEFAULT '00:00',
        end_hm TEXT NOT NULL DEFAULT '00:05',
        hour_num INTEGER NOT NULL DEFAULT 0,
        product_id TEXT NOT NULL DEFAULT '',
        pay_energy INTEGER NOT NULL DEFAULT 0,
        pay_cash_cent INTEGER NOT NULL DEFAULT 0,
        window_sec INTEGER NOT NULL DEFAULT 300,
        daily_stock INTEGER NOT NULL DEFAULT 9999,
        sort_order INTEGER DEFAULT 0,
        status TEXT DEFAULT 'off',
        updated_at TEXT
      );
      CREATE TABLE IF NOT EXISTS flash_redeem_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slot_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        product_id TEXT NOT NULL,
        day TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_flash_log_day ON flash_redeem_log(day, slot_id);
    `)
  ;[
    ['hour_num', 'INT NOT NULL DEFAULT 0', 'INTEGER NOT NULL DEFAULT 0'],
    ['pay_energy', 'INT NOT NULL DEFAULT 0', 'INTEGER NOT NULL DEFAULT 0'],
    ['pay_cash_cent', 'INT NOT NULL DEFAULT 0', 'INTEGER NOT NULL DEFAULT 0'],
    ['window_sec', 'INT NOT NULL DEFAULT 300', 'INTEGER NOT NULL DEFAULT 300'],
  ].forEach(([col, my, sq]) => add(d, 'flash_slot', col, my, sq))
  add(d, 'flash_redeem_log', 'order_no', "VARCHAR(64) NOT NULL DEFAULT ''", "TEXT NOT NULL DEFAULT ''")
  try {
    d.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS uk_flash_log_user_slot_day ON flash_redeem_log(user_id, slot_id, day)`
    )
  } catch (e) {
    console.warn('[flash] unique index', e && e.message)
  }
  ensureHourSlots()
  migrateLegacyWindowSec()
  schemaReady = true
}

/** 把库里残留的 120 秒窗口批量升到 5 分钟（进程内一次） */
function migrateLegacyWindowSec() {
  if (windowMigrated) return
  windowMigrated = true
  try {
    const d = db()
    const rows = d.prepare(`SELECT id, hour_num, window_sec FROM flash_slot WHERE window_sec=120`).all()
    if (!rows || !rows.length) return
    const t = now()
    const upd = d.prepare(`UPDATE flash_slot SET window_sec=?, end_hm=?, updated_at=? WHERE id=?`)
    for (const r of rows) {
      const h = Number(r.hour_num)
      const hour = Number.isFinite(h) ? h : 0
      upd.run(WINDOW_SEC_DEFAULT, endHmForHour(hour, WINDOW_SEC_DEFAULT), t, r.id)
    }
  } catch (e) {
    windowMigrated = false
    console.warn('[flash] migrate window_sec', e && e.message)
  }
}

async function migrateLegacyWindowSecAsync() {
  if (windowMigrated) return
  try {
    const [rows] = await dbMod.queryAsync(
      `SELECT id, hour_num, window_sec FROM flash_slot WHERE window_sec=120`
    )
    if (!rows || !rows.length) {
      windowMigrated = true
      return
    }
    const t = now()
    for (const r of rows) {
      const h = Number(r.hour_num)
      const hour = Number.isFinite(h) ? h : 0
      await dbMod.queryAsync(`UPDATE flash_slot SET window_sec=?, end_hm=?, updated_at=? WHERE id=?`, [
        WINDOW_SEC_DEFAULT,
        endHmForHour(hour, WINDOW_SEC_DEFAULT),
        t,
        r.id,
      ])
    }
    windowMigrated = true
  } catch (e) {
    console.warn('[flash] migrate window_sec async', e && e.message)
  }
}

/** 用户侧读取专用：纯 async 建表，禁止 Node20/异步路由进入 deasync。 */
async function ensureSchemaAsync() {
  if (schemaReadyAsync) {
    await migrateLegacyWindowSecAsync()
    return
  }
  const mysql = dbMod.DIALECT === 'mysql'
  const slotSql = mysql
    ? `CREATE TABLE IF NOT EXISTS flash_slot (
        id VARCHAR(64) NOT NULL PRIMARY KEY, title VARCHAR(128) NOT NULL,
        tag VARCHAR(32) NOT NULL DEFAULT '', start_hm VARCHAR(8) NOT NULL DEFAULT '00:00',
        end_hm VARCHAR(8) NOT NULL DEFAULT '00:05', hour_num INT NOT NULL DEFAULT 0,
        product_id VARCHAR(64) NOT NULL DEFAULT '', pay_energy INT NOT NULL DEFAULT 0,
        pay_cash_cent INT NOT NULL DEFAULT 0, window_sec INT NOT NULL DEFAULT 300,
        daily_stock INT NOT NULL DEFAULT 9999, sort_order INT NOT NULL DEFAULT 0,
        status VARCHAR(16) NOT NULL DEFAULT 'off', updated_at VARCHAR(40) NULL
      )`
    : `CREATE TABLE IF NOT EXISTS flash_slot (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, tag TEXT DEFAULT '',
        start_hm TEXT NOT NULL DEFAULT '00:00', end_hm TEXT NOT NULL DEFAULT '00:05',
        hour_num INTEGER NOT NULL DEFAULT 0, product_id TEXT NOT NULL DEFAULT '',
        pay_energy INTEGER NOT NULL DEFAULT 0, pay_cash_cent INTEGER NOT NULL DEFAULT 0,
        window_sec INTEGER NOT NULL DEFAULT 300, daily_stock INTEGER NOT NULL DEFAULT 9999,
        sort_order INTEGER DEFAULT 0, status TEXT DEFAULT 'off', updated_at TEXT
      )`
  const logSql = mysql
    ? `CREATE TABLE IF NOT EXISTS flash_redeem_log (
        id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, slot_id VARCHAR(64) NOT NULL,
        user_id INT NOT NULL, product_id VARCHAR(64) NOT NULL, day VARCHAR(16) NOT NULL,
        created_at VARCHAR(40) NOT NULL, order_no VARCHAR(64) NOT NULL DEFAULT '',
        KEY idx_flash_log_day (day, slot_id)
      )`
    : `CREATE TABLE IF NOT EXISTS flash_redeem_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT, slot_id TEXT NOT NULL, user_id INTEGER NOT NULL,
        product_id TEXT NOT NULL, day TEXT NOT NULL, created_at TEXT NOT NULL,
        order_no TEXT NOT NULL DEFAULT ''
      )`
  await dbMod.queryAsync(slotSql)
  await dbMod.queryAsync(logSql)
  await migrateLegacyWindowSecAsync()
  schemaReadyAsync = true
  schemaReady = true
}

/** 锁名额后需在该时长内完成下单 */
const LOCK_TTL_MS = 30 * 60 * 1000

function hourId(h) {
  return `fs_h${String(h).padStart(2, '0')}`
}

function hmToMin(hm) {
  const m = String(hm || '00:00').match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return 0
  return Number(m[1]) * 60 + Number(m[2])
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

/** 云托管常为 UTC：业务整点一律按 Asia/Shanghai */
function chinaParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const get = (type) => {
    const hit = parts.find((p) => p.type === type)
    return hit ? Number(hit.value) : 0
  }
  let hour = get('hour')
  if (hour === 24) hour = 0
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour,
    minute: get('minute'),
    second: get('second'),
  }
}

function chinaDateAt(year, month, day, hour = 0, minute = 0, second = 0) {
  return new Date(
    `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}+08:00`
  )
}

function todayStr(d = new Date()) {
  const p = chinaParts(d)
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`
}

function hourPeriodTag(h) {
  const n = ((Number(h) % 24) + 24) % 24
  if (n >= 5 && n < 12) return '上午'
  if (n >= 12 && n < 18) return '下午'
  if (n >= 18 && n <= 23) return '晚间'
  return '凌晨'
}

function fmtCountdown(sec) {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return `${pad2(h)}:${pad2(m)}:${pad2(r)}`
}

/** 把旧「时段」场次迁到 24 小时整点档，并补齐缺失小时 */
function ensureHourSlots() {
  const d = db()
  const t = now()
  const existing = d.prepare(`SELECT * FROM flash_slot`).all()
  const byHour = {}
  existing.forEach((r) => {
    let h = r.hour_num
    if (h == null || Number.isNaN(Number(h))) {
      h = Math.floor(hmToMin(r.start_hm) / 60) % 24
      try {
        d.prepare(`UPDATE flash_slot SET hour_num=? WHERE id=?`).run(h, r.id)
      } catch (_) {}
    }
    h = Number(h) % 24
    if (!byHour[h] || String(r.id).startsWith('fs_h')) byHour[h] = { ...r, hour_num: h }
  })

  // 旧默认三场 → 映射到整点（仅当整点档尚无商品时带入）
  const legacyMap = { fs_am: 10, fs_pm: 14, fs_night: 20 }
  Object.keys(legacyMap).forEach((lid) => {
    const row = existing.find((x) => x.id === lid)
    if (!row || !row.product_id) return
    const h = legacyMap[lid]
    const hourRow = existing.find((x) => x.id === hourId(h))
    if (hourRow && hourRow.product_id) return
    if (!byHour[h] || !byHour[h].product_id) {
      byHour[h] = {
        ...row,
        id: hourId(h),
        hour_num: h,
        status: 'on',
        start_hm: `${String(h).padStart(2, '0')}:00`,
        end_hm: endHmForHour(h, WINDOW_SEC_DEFAULT),
      }
    }
  })

  for (let h = 0; h < 24; h++) {
    const id = hourId(h)
    const prev = byHour[h]
    const startHm = `${String(h).padStart(2, '0')}:00`
    // 旧默认 120 秒 → 统一升到 5 分钟；已自定义窗口的场次保留
    const windowSec = normalizeWindowSec(prev && prev.window_sec)
    const endHm = endHmForHour(h, windowSec)
    const title = (prev && prev.title) || '准点兑换'
    const tag = (prev && prev.tag) || `${h}点`
    const productId = (prev && prev.product_id) || ''
    let payEnergy = Number((prev && prev.pay_energy) || 0)
    let payCash = Number((prev && prev.pay_cash_cent) || 0)
    // 旧场次无独立兑价时，从商品主数据带入
    if (productId && payEnergy <= 0 && payCash <= 0) {
      try {
        const offer = require('./offerService').resolveOffer(productId)
        payEnergy = Number(offer.payPoints) || 0
        payCash = Number(offer.payCashCent) || 0
      } catch (_) {}
    }
    const dailyStock = prev && prev.daily_stock != null ? prev.daily_stock : 9999
    const status =
      productId && (!prev || prev.status === 'on' || prev.status == null || prev.status === undefined)
        ? 'on'
        : 'off'
    const sortOrder = h
    const hit = d
      .prepare(`SELECT id, product_id, pay_energy, pay_cash_cent, status, window_sec FROM flash_slot WHERE id=?`)
      .get(id)
    if (!hit) {
      d.prepare(
        `INSERT INTO flash_slot
          (id,title,tag,start_hm,end_hm,hour_num,product_id,pay_energy,pay_cash_cent,window_sec,daily_stock,sort_order,status,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        id,
        title,
        tag,
        startHm,
        endHm,
        h,
        productId,
        payEnergy,
        payCash,
        windowSec,
        dailyStock,
        sortOrder,
        status,
        t
      )
    } else {
      // 整点档已存在：对齐 hour / 开兑窗；空商品时允许从旧场次灌入一次
      if (!hit.product_id && productId) {
        d.prepare(
          `UPDATE flash_slot SET title=?, tag=?, start_hm=?, end_hm=?, hour_num=?, product_id=?,
             pay_energy=?, pay_cash_cent=?, window_sec=?, daily_stock=?, sort_order=?, status=?, updated_at=?
           WHERE id=?`
        ).run(
          title,
          tag,
          startHm,
          endHm,
          h,
          productId,
          payEnergy,
          payCash,
          windowSec,
          dailyStock,
          sortOrder,
          status,
          t,
          id
        )
      } else {
        const win = normalizeWindowSec(hit.window_sec)
        const end = endHmForHour(h, win)
        d.prepare(
          `UPDATE flash_slot SET hour_num=?, start_hm=?, end_hm=?, window_sec=?, sort_order=?,
             tag=CASE WHEN tag IS NULL OR tag='' THEN ? ELSE tag END, updated_at=?
           WHERE id=?`
        ).run(h, startHm, end, win, sortOrder, tag, t, id)
      }
    }
  }
  // 关掉旧时段 id（fs_am/fs_pm/fs_night 等），避免与整点档重复出现在 C 端列表
  try {
    d.prepare(
      `UPDATE flash_slot SET status='off', updated_at=?
       WHERE id NOT LIKE 'fs_h%' AND status='on'`
    ).run(t)
  } catch (_) {}
}

function mapSlotAdminRow(r) {
  const energy = Number(r.pay_energy) || 0
  const cash = Number(r.pay_cash_cent) || 0
  const name = r.product_name || r.product_id || ''
  const imageUrl = mediaUrl.adminProxyUrl(r.product_image_url) || mediaUrl.clientMediaPath(r.product_image_url) || ''
  const dailyStock = r.daily_stock
  const usedToday = Number(r.used_today) || 0
  const productStock = r.product_stock != null ? Number(r.product_stock) : null
  return {
    id: r.id,
    hour: Number(r.hour_num) || 0,
    title: r.title || '准点兑换',
    tag: r.tag || `${Number(r.hour_num) || 0}点`,
    startHm: r.start_hm,
    endHm: r.end_hm,
    productId: r.product_id,
    productName: name,
    imageUrl,
    payEnergy: energy,
    payCashCent: cash,
    payCashYuan: cash / 100,
    payLabel: payLabel(energy, cash),
    windowSec: normalizeWindowSec(r.window_sec),
    dailyStock,
    usedToday,
    productStock,
    sortOrder: r.sort_order,
    status: r.status === 'on' ? 'on' : 'off',
    enabled: r.status === 'on',
  }
}

function listSlotsAdmin() {
  ensureSchema()
  return db()
    .prepare(
      `SELECT s.*, p.name AS product_name, p.image_url AS product_image_url
       FROM flash_slot s
       LEFT JOIN product p ON p.id=s.product_id
       WHERE s.id LIKE 'fs_h%'
       ORDER BY s.hour_num, s.id`
    )
    .all()
    .map(mapSlotAdminRow)
}

/**
 * 运营台进页/刷新：24 档日循环配置 + 今日已兑（一条 SQL，真数）。
 * 不按天重新配置；只读 flash_slot 列表，并用当日 log 聚合 used。
 */
async function listSlotsAdminAsync() {
  try {
    await ensureSchemaAsync()
  } catch (_) {}
  const day = todayStr()
  const [rows] = await dbMod.queryAsync(
    `SELECT s.*, p.name AS product_name, p.image_url AS product_image_url, p.stock AS product_stock,
            IFNULL(u.used_count, 0) AS used_today
     FROM flash_slot s
     LEFT JOIN product p ON p.id=s.product_id
     LEFT JOIN (
       SELECT slot_id, COUNT(*) AS used_count
       FROM flash_redeem_log WHERE day=?
       GROUP BY slot_id
     ) u ON u.slot_id=s.id
     WHERE s.id LIKE 'fs_h%'
     ORDER BY s.hour_num, s.id`,
    [day]
  )
  return (rows || []).map(mapSlotAdminRow)
}

function upsertSlot(body = {}) {
  ensureSchema()
  let hour = body.hour != null ? Number(body.hour) : null
  let id = String(body.id || '').trim()
  if (hour == null || Number.isNaN(hour)) {
    const m = id.match(/^fs_h(\d{1,2})$/)
    hour = m ? Number(m[1]) : Math.floor(hmToMin(body.startHm || '0:00') / 60)
  }
  hour = ((Number(hour) % 24) + 24) % 24
  id = hourId(hour)
  const productId = String(body.productId || '').trim()
  const payEnergy = Math.max(0, Number(body.payEnergy != null ? body.payEnergy : body.payPoints) || 0)
  const payCashCent = Math.max(
    0,
    Math.round(
      body.payCashCent != null
        ? Number(body.payCashCent)
        : body.payCashYuan != null
          ? Number(body.payCashYuan) * 100
          : 0
    ) || 0
  )
  const enabled = body.enabled === true || body.status === 'on'
  if (enabled) {
    if (!productId) return { ok: false, msg: '启用场次必须绑定物料' }
    try {
      const row = db().prepare(`SELECT id, status, stock, kind FROM product WHERE id=?`).get(productId)
      if (!row) return { ok: false, msg: '物料不存在，请到「物料中心」新建' }
      if (row.status !== 'on') return { ok: false, msg: '该物料未启用，请先在物料中心启用' }
      if (!(Number(row.stock) > 1)) return { ok: false, msg: '物料库存须大于 1 才能绑定准点兑' }
    } catch (e) {
      return { ok: false, msg: (e && e.message) || '校验物料失败' }
    }
    if (payEnergy <= 0 && payCashCent <= 0) {
      return { ok: false, msg: '能量值与现金至少填写一项' }
    }
  }
  const windowSec = normalizeWindowSec(
    body.windowSec != null && body.windowSec !== '' ? body.windowSec : WINDOW_SEC_DEFAULT
  )
  const dailyStock = body.dailyStock != null ? Number(body.dailyStock) : 9999
  const title = body.title || '准点兑换'
  const tag = body.tag || hourPeriodTag(hour)
  const startHm = `${String(hour).padStart(2, '0')}:00`
  const endHm = endHmForHour(hour, windowSec)
  const status = enabled ? 'on' : 'off'
  const t = now()
  const d = db()
  if (dbMod.DIALECT === 'mysql') {
    d.prepare(
      `INSERT INTO flash_slot
        (id,title,tag,start_hm,end_hm,hour_num,product_id,pay_energy,pay_cash_cent,window_sec,daily_stock,sort_order,status,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE
         title=VALUES(title), tag=VALUES(tag), start_hm=VALUES(start_hm), end_hm=VALUES(end_hm),
         hour_num=VALUES(hour_num), product_id=VALUES(product_id), pay_energy=VALUES(pay_energy),
         pay_cash_cent=VALUES(pay_cash_cent), window_sec=VALUES(window_sec), daily_stock=VALUES(daily_stock),
         sort_order=VALUES(sort_order), status=VALUES(status), updated_at=VALUES(updated_at)`
    ).run(
      id,
      title,
      tag,
      startHm,
      endHm,
      hour,
      productId,
      payEnergy,
      payCashCent,
      windowSec,
      dailyStock,
      hour,
      status,
      t
    )
  } else {
    d.prepare(
      `INSERT INTO flash_slot
        (id,title,tag,start_hm,end_hm,hour_num,product_id,pay_energy,pay_cash_cent,window_sec,daily_stock,sort_order,status,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         title=excluded.title, tag=excluded.tag, start_hm=excluded.start_hm, end_hm=excluded.end_hm,
         hour_num=excluded.hour_num, product_id=excluded.product_id, pay_energy=excluded.pay_energy,
         pay_cash_cent=excluded.pay_cash_cent, window_sec=excluded.window_sec, daily_stock=excluded.daily_stock,
         sort_order=excluded.sort_order, status=excluded.status, updated_at=excluded.updated_at`
    ).run(
      id,
      title,
      tag,
      startHm,
      endHm,
      hour,
      productId,
      payEnergy,
      payCashCent,
      windowSec,
      dailyStock,
      hour,
      status,
      t
    )
  }
  return { ok: true, id, hour }
}

function upsertBatch(list = []) {
  const results = []
  for (const row of list) {
    results.push(upsertSlot(row))
  }
  return { ok: results.every((r) => r.ok), results }
}

function usedCount(slotId, day) {
  return (
    db()
      .prepare(`SELECT COUNT(*) AS n FROM flash_redeem_log WHERE slot_id=? AND day=?`)
      .get(slotId, day).n || 0
  )
}

/** 当日场次是否还有可兑库存（场次日库存 + 商品库存） */
function slotHasStock(slot, day) {
  if (!slot || !slot.product_id) return false
  if (slot.__availabilityByDay && Object.prototype.hasOwnProperty.call(slot.__availabilityByDay, day)) {
    return !!slot.__availabilityByDay[day]
  }
  // async 预热路径禁止再打 SyncGate COUNT（否则会占死整站）
  if (slot.__noSyncStock) return true
  const daily = Number(slot.daily_stock)
  if (daily >= 0) {
    const used = usedCount(slot.id, day)
    if (used >= daily) return false
  }
  try {
    const card = slot.__card || productCard(slot.product_id, slot.pay_energy, slot.pay_cash_cent)
    const ps = Number(card.stock)
    // stock<0 表示不限；stock===0 已无货
    if (Number.isFinite(ps) && ps === 0) return false
  } catch (_) {}
  return true
}

/** 有效场次：启用 + 已绑礼品 + 能量/现金至少一项 */
function enabledSlots() {
  return db()
    .prepare(
      `SELECT * FROM flash_slot
       WHERE status='on' AND product_id!='' AND id LIKE 'fs_h%'
         AND (pay_energy>0 OR pay_cash_cent>0)
       ORDER BY hour_num`
    )
    .all()
}

/**
 * 下一场有效开兑（严格晚于 fromDate，按北京时间墙钟）
 * skipSoldOut=true 时跳过当日已兑完的场次
 */
function nextOpenAfter(slots, fromDate, { skipSoldOut = true } = {}) {
  if (!slots.length) return null
  const fromMs = fromDate.getTime()
  const start = chinaParts(fromDate)
  const noon0 = chinaDateAt(start.year, start.month, start.day, 12, 0, 0)
  for (let dayOffset = 0; dayOffset < 3; dayOffset++) {
    const dayAnchor = new Date(noon0.getTime() + dayOffset * 86400000)
    const p = chinaParts(dayAnchor)
    const day = `${p.year}-${pad2(p.month)}-${pad2(p.day)}`
    for (const s of slots) {
      const h = Number(s.hour_num) || 0
      const openAt = chinaDateAt(p.year, p.month, p.day, h, 0, 0)
      if (openAt.getTime() <= fromMs) continue
      if (skipSoldOut && !slotHasStock(s, day)) continue
      return { slot: s, openAt, day }
    }
  }
  // 兜底：不再因库存跳过，避免空卡片
  const s = slots[0]
  const h = Number(s.hour_num) || 0
  const tomorrow = new Date(noon0.getTime() + 86400000)
  const tp = chinaParts(tomorrow)
  return { slot: s, openAt: chinaDateAt(tp.year, tp.month, tp.day, h, 0, 0), day: todayStr(tomorrow) }
}

function slotPayload(slot, extra = {}) {
  const card = slot.__card || productCard(slot.product_id, slot.pay_energy, slot.pay_cash_cent)
  const h = Number(slot.hour_num) || 0
  const win = normalizeWindowSec(slot.window_sec)
  return {
    moduleTitle: '准点兑换',
    slotId: slot.id,
    hour: h,
    title: slot.title || '准点兑换',
    tag: hourPeriodTag(h),
    rangeText: `${pad2(h)}:00 开兑 · ${Math.max(1, Math.round(win / 60))}分钟`,
    openHm: `${pad2(h)}:00`,
    windowSec: win,
    ...card,
    ...extra,
  }
}

function emptyFlash() {
  return {
    moduleTitle: '准点兑换',
    status: 'idle',
    title: '准点兑换',
    canRedeem: false,
    countdown: '00:00:00',
    countdownSec: 0,
    soldoutMsg: '',
    productId: '',
    productName: '',
    imageUrl: '',
    payLabel: '',
    payPoints: 0,
    payCashCent: 0,
    payCashYuan: 0,
    hour: null,
    slotId: '',
    tag: '',
    rangeText: '',
    openHm: '',
  }
}

function buildCurrentFromSlots(slots, nowDate = new Date()) {
  const empty = emptyFlash()
  if (!slots.length) return empty

  const nowMs = nowDate.getTime()
  const parts = chinaParts(nowDate)
  const hour = parts.hour
  const elapsedInHour = parts.minute * 60 + parts.second
  const thisSlot = slots.find((s) => Number(s.hour_num) === hour)

  const day = todayStr(nowDate)

  // 1) 当前整点有效且仍在开兑窗口内
  if (thisSlot) {
    const win = normalizeWindowSec(thisSlot.window_sec)
    if (elapsedInHour < win) {
      const openAt = chinaDateAt(parts.year, parts.month, parts.day, hour, 0, 0)
      const windowEnd = new Date(openAt.getTime() + win * 1000)
      const available = slotHasStock(thisSlot, day)
      if (available) {
        const nextAfter = nextOpenAfter(slots, new Date(windowEnd.getTime() + 1))
        const cdTarget = nextAfter ? nextAfter.openAt : windowEnd
        const cdSec = Math.max(0, Math.floor((cdTarget.getTime() - nowMs) / 1000))
        return slotPayload(thisSlot, {
          status: 'open',
          canRedeem: true,
          soldoutMsg: '',
          countdown: fmtCountdown(cdSec),
          countdownSec: cdSec,
          windowLeftSec: win - elapsedInHour,
          nextHour: nextAfter ? Number(nextAfter.slot.hour_num) : null,
          nextOpenAt: nextAfter ? nextAfter.openAt.toISOString() : '',
          justSoldout: false,
          justMissed: false,
        })
      }
      // 本场已兑完 / 无货：卡片切到下一有货时段（不展示已兑完场次）
      const nextAfter = nextOpenAfter(slots, new Date(windowEnd.getTime() + 1), { skipSoldOut: true })
      if (nextAfter) {
        const waitSec = Math.max(0, Math.floor((nextAfter.openAt.getTime() - nowMs) / 1000))
        return slotPayload(nextAfter.slot, {
          status: 'waiting',
          canRedeem: false,
          // 提示上一场兑完，但卡片已是下一场信息
          soldoutMsg: `上一场已兑完 · 下一场 ${pad2(Number(nextAfter.slot.hour_num) || 0)}:00 开兑`,
          countdown: fmtCountdown(waitSec),
          countdownSec: waitSec,
          windowLeftSec: 0,
          nextHour: Number(nextAfter.slot.hour_num),
          nextOpenAt: nextAfter.openAt.toISOString(),
          justSoldout: true,
          justMissed: false,
        })
      }
    }
  }

  // 2) 未到开兑 / 窗口已过 → 只展示「下一场最近的有货礼品」
  //    绝不把「上一整点已过窗」误标成「当前礼物兑完」
  const next = nextOpenAfter(slots, nowDate, { skipSoldOut: true })
  if (!next) return empty
  const waitSec = Math.max(0, Math.floor((next.openAt.getTime() - nowMs) / 1000))
  return slotPayload(next.slot, {
    status: 'waiting',
    canRedeem: false,
    soldoutMsg: '',
    countdown: fmtCountdown(waitSec),
    countdownSec: waitSec,
    windowLeftSec: 0,
    nextHour: Number(next.slot.hour_num),
    nextOpenAt: next.openAt.toISOString(),
    justSoldout: false,
    justMissed: false,
  })
}

function current(nowDate = new Date()) {
  ensureSchema()
  return buildCurrentFromSlots(enabledSlots(), nowDate)
}

/** C 端短缓存 + single-flight：同秒并发只打一次库，不挡运营台真数读 */
let _currentCache = { at: 0, data: null }
let _currentFlight = null
const CURRENT_TTL_MS = Math.max(500, Number(process.env.FLASH_CURRENT_TTL_MS || 5000))

/** async 路由专用：建表、场次、商品与库存全走 queryAsync。 */
async function currentAsync(nowDate = new Date()) {
  const nowMs = Date.now()
  if (_currentCache.data && nowMs - _currentCache.at < CURRENT_TTL_MS) return _currentCache.data
  if (_currentFlight) return _currentFlight
  // 熔断时直接吐过期缓存，避免再打库放大风暴
  try {
    if (typeof dbMod.isCircuitOpen === 'function' && dbMod.isCircuitOpen() && _currentCache.data) {
      return _currentCache.data
    }
  } catch (_) {}
  _currentFlight = currentAsyncUncached(nowDate)
    .then((data) => {
      _currentCache = { at: Date.now(), data }
      return data
    })
    .catch((e) => {
      // 最多用 2 分钟内的旧场次，总比空白/「待配置」强
      if (_currentCache.data && Date.now() - _currentCache.at < 120000) return _currentCache.data
      throw e
    })
    .finally(() => {
      _currentFlight = null
    })
  return _currentFlight
}

async function currentAsyncUncached(nowDate = new Date()) {
  try {
    await ensureSchemaAsync()
  } catch (e) {
    console.warn('[flash] ensureSchemaAsync', e && e.message)
    return emptyFlash()
  }
  let slots = []
  const day0 = todayStr(nowDate)
  // nextOpenAfter 会扫今天+后两天；必须预热三日 used，禁止回落 sync COUNT
  const dayKeys = []
  {
    const start = chinaParts(nowDate)
    const noon0 = chinaDateAt(start.year, start.month, start.day, 12, 0, 0)
    for (let i = 0; i < 3; i++) {
      const p = chinaParts(new Date(noon0.getTime() + i * 86400000))
      dayKeys.push(`${p.year}-${pad2(p.month)}-${pad2(p.day)}`)
    }
  }
  try {
    const placeholders = dayKeys.map(() => '?').join(',')
    const [[slotRows], [usedRows]] = await Promise.all([
      dbMod.queryAsync(
        `SELECT s.*, p.name AS product_name, p.image_url AS product_image_url, p.stock AS product_stock
         FROM flash_slot s
         LEFT JOIN product p ON p.id=s.product_id
         WHERE s.status='on' AND s.product_id!='' AND s.id LIKE 'fs_h%'
           AND (s.pay_energy>0 OR s.pay_cash_cent>0)
         ORDER BY s.hour_num`
      ),
      dbMod.queryAsync(
        `SELECT slot_id, day, COUNT(*) AS used_count
         FROM flash_redeem_log WHERE day IN (${placeholders})
         GROUP BY slot_id, day`,
        dayKeys
      ),
    ])
    const usedMap = new Map()
    for (const u of usedRows || []) {
      usedMap.set(`${u.slot_id}|${u.day}`, Number(u.used_count) || 0)
    }
    slots = (slotRows || []).map((row) => {
      const energy = Math.max(0, Number(row.pay_energy) || 0)
      const cash = Math.max(0, Number(row.pay_cash_cent) || 0)
      const daily = Number(row.daily_stock)
      const productStock = Number(row.product_stock)
      const availability = {}
      for (const dk of dayKeys) {
        const used = usedMap.get(`${row.id}|${dk}`) || 0
        availability[dk] =
          !(Number.isFinite(daily) && daily >= 0 && used >= daily) &&
          !(Number.isFinite(productStock) && productStock === 0)
      }
      return {
        ...row,
        window_sec: normalizeWindowSec(row.window_sec),
        __noSyncStock: true,
        __availabilityByDay: availability,
        __card: {
          productId: row.product_id,
          productName: row.product_name || row.product_id,
          imageUrl: mediaUrl.clientMediaPath(row.product_image_url) || '',
          payPoints: energy,
          payCashCent: cash,
          payCashYuan: cash / 100,
          payLabel: payLabel(energy, cash),
          stock: productStock,
          kind: '',
          product: null,
        },
      }
    })
    void day0
  } catch (e) {
    console.warn('[flash] slots async', e && e.message)
    return emptyFlash()
  }
  if (!slots.length) return emptyFlash()
  try {
    return buildCurrentFromSlots(slots, nowDate)
  } catch (e) {
    console.warn('[flash] buildCurrent', e && e.message)
    // 降级：不做库存跳过，至少返回下一整点场次信息
    try {
      const next = nextOpenAfter(slots, nowDate, { skipSoldOut: false })
      if (!next) return emptyFlash()
      const waitSec = Math.max(0, Math.floor((next.openAt.getTime() - Date.now()) / 1000))
      return {
        ...emptyFlash(),
        slotId: next.slot.id,
        hour: Number(next.slot.hour_num) || 0,
        title: next.slot.title || '准点兑换',
        status: 'waiting',
        countdown: fmtCountdown(waitSec),
        countdownSec: waitSec,
        productId: next.slot.product_id || '',
      }
    } catch (_) {
      return emptyFlash()
    }
  }
}

function redeem(userId, { slotId, actionId } = {}) {
  ensureSchema()
  if (!userId) return { ok: false, msg: '未登录' }
  const cur = current()
  if (!cur.productId) return { ok: false, msg: '本场礼品未配置，请联系运营' }
  if (!cur.canRedeem) {
    if (cur.status === 'soldout') {
      return { ok: false, msg: cur.soldoutMsg || '当前礼物已经被兑换完毕', ...cur }
    }
    if (cur.status === 'waiting') return { ok: false, msg: '尚未开兑，请稍候', ...cur }
    return { ok: false, msg: '当前不在开兑时段', ...cur }
  }
  if (slotId && slotId !== cur.slotId) return { ok: false, msg: '场次已切换，请刷新', ...cur }
  if ((cur.payPoints || 0) <= 0 && (cur.payCashCent || 0) <= 0) {
    return { ok: false, msg: '兑价未配置', ...cur }
  }

  const d = db()
  const day = todayStr()
  const dup = d
    .prepare(`SELECT id FROM flash_redeem_log WHERE user_id=? AND slot_id=? AND day=?`)
    .get(userId, cur.slotId, day)
  if (dup) return { ok: false, msg: '本场您已兑换过' }

  let logId = 0
  try {
    const info = d
      .prepare(
        `INSERT INTO flash_redeem_log (slot_id,user_id,product_id,day,created_at) VALUES (?,?,?,?,?)`
      )
      .run(cur.slotId, userId, cur.productId, day, now())
    logId = Number(info.lastInsertRowid || info.insertId || 0)
  } catch (e) {
    if (e && (e.code === 'ER_DUP_ENTRY' || /UNIQUE|Duplicate/i.test(e.message || ''))) {
      return { ok: false, msg: '本场您已兑换过' }
    }
    throw e
  }

  // 先写后核：并发抢最后几个名额时，超出场次日库存的请求撤回自己的记录
  const slot = d.prepare(`SELECT daily_stock FROM flash_slot WHERE id=?`).get(cur.slotId)
  const daily = Number(slot && slot.daily_stock)
  if (Number.isFinite(daily) && daily >= 0 && usedCount(cur.slotId, day) > daily) {
    d.prepare(`DELETE FROM flash_redeem_log WHERE id=?`).run(logId)
    return { ok: false, msg: '当前礼物已经被兑换完毕' }
  }

  return {
    ok: true,
    msg: '已锁定名额，请确认兑换',
    needAddress: true,
    productId: cur.productId,
    slotId: cur.slotId,
    payPoints: cur.payPoints || 0,
    payCashCent: cur.payCashCent || 0,
    orderType: 'gift',
    channel: 'flash',
  }
}

/** 下单校验：该用户对该礼品有未使用、未过期的准点名额，返回服务端场次价 */
function findOpenLock(userId, productId) {
  ensureSchema()
  if (!userId || !productId) return null
  const since = new Date(Date.now() - LOCK_TTL_MS).toISOString()
  const row = db()
    .prepare(
      `SELECT l.id, l.slot_id, s.product_id AS slot_product_id, s.pay_energy, s.pay_cash_cent
       FROM flash_redeem_log l
       JOIN flash_slot s ON s.id=l.slot_id
       WHERE l.user_id=? AND l.product_id=? AND IFNULL(l.order_no,'')='' AND l.created_at > ?
       ORDER BY l.id DESC LIMIT 1`
    )
    .get(userId, productId, since)
  if (!row) return null
  const card = productCard(row.slot_product_id || productId, row.pay_energy, row.pay_cash_cent)
  return {
    id: row.id,
    slotId: row.slot_id,
    payPoints: Number(card.payPoints) || 0,
    payCashCent: Number(card.payCashCent) || 0,
  }
}

/** 名额与订单一对一绑定；返回 false 表示名额已被并发请求用掉 */
function bindLockToOrder(lockId, orderNo) {
  const r = db()
    .prepare(`UPDATE flash_redeem_log SET order_no=? WHERE id=? AND IFNULL(order_no,'')=''`)
    .run(String(orderNo || ''), lockId)
  return !!(r && r.changes)
}

/** 取消未支付订单时解开准点名额，便于窗口内重下单 */
function releaseLockByOrder(orderNo) {
  const no = String(orderNo || '').trim()
  if (!no) return false
  const r = db().prepare(`UPDATE flash_redeem_log SET order_no='' WHERE order_no=?`).run(no)
  return !!(r && r.changes)
}

function maskNick(nick) {
  const s = String(nick || '用户').trim() || '用户'
  if (s.length <= 1) return '*'
  if (s.length === 2) return `${s[0]}*`
  return `${s[0]}*${s[s.length - 1]}`
}

function mapFlashHistoryRows(rows, page, pageSize, total) {
  return {
    total: Number(total) || 0,
    page: Number(page),
    pageSize,
    list: (rows || []).map((r) => ({
      id: r.id,
      day: r.day,
      slotTitle: r.slot_tag || r.slot_title || r.slot_id,
      productName: r.product_name || r.product_id,
      nickMask: maskNick(r.nick_name),
      createdAt: require('./chinaDay').formatChinaDateTime(r.created_at),
    })),
  }
}

function history({ page = 1, pageSize = 20 } = {}) {
  ensureSchema()
  const d = db()
  const total = d.prepare(`SELECT COUNT(*) AS n FROM flash_redeem_log`).get().n
  const offset = (Math.max(1, page) - 1) * pageSize
  const rows = d
    .prepare(
      `SELECT l.*, u.nick_name, p.name AS product_name, s.title AS slot_title, s.tag AS slot_tag, s.hour_num
       FROM flash_redeem_log l
       LEFT JOIN user_account u ON u.id=l.user_id
       LEFT JOIN product p ON p.id=l.product_id
       LEFT JOIN flash_slot s ON s.id=l.slot_id
       ORDER BY l.id DESC LIMIT ? OFFSET ?`
    )
    .all(pageSize, offset)
  return mapFlashHistoryRows(rows, page, pageSize, total)
}

async function historyAsync({ page = 1, pageSize = 20 } = {}) {
  ensureSchema()
  const ps = Math.min(50, Math.max(1, Number(pageSize) || 20))
  const pg = Math.max(1, Number(page) || 1)
  const offset = (pg - 1) * ps
  const [[countRows], [rows]] = await Promise.all([
    dbMod.queryAsync(`SELECT COUNT(*) AS n FROM flash_redeem_log`),
    dbMod.queryAsync(
      `SELECT l.*, u.nick_name, p.name AS product_name, s.title AS slot_title, s.tag AS slot_tag, s.hour_num
       FROM flash_redeem_log l
       LEFT JOIN user_account u ON u.id=l.user_id
       LEFT JOIN product p ON p.id=l.product_id
       LEFT JOIN flash_slot s ON s.id=l.slot_id
       ORDER BY l.id DESC LIMIT ? OFFSET ?`,
      [ps, offset]
    ),
  ])
  const total = Number((countRows && countRows[0] && countRows[0].n) || 0)
  return mapFlashHistoryRows(rows || [], pg, ps, total)
}

/** 小程序「兑换记录」：按整点列出已启用场次礼品（兑好礼列表同款卡片数据） */
function mapSlotGiftCard(r) {
  const hour = Number(r.hour_num) || 0
  const energy = Number(r.pay_energy) || 0
  const cash = Number(r.pay_cash_cent) || 0
  const win = normalizeWindowSec(r.window_sec)
  const winMin = Math.max(1, Math.round(win / 60))
  const openHm = r.start_hm || `${String(hour).padStart(2, '0')}:00`
  const imageUrl = mediaUrl.clientMediaPath(r.product_image_url) || ''
  return {
    id: r.product_id || r.id,
    slotId: r.id,
    hour,
    openHm,
    windowSec: win,
    name: r.product_name || '准点礼品',
    imageUrl,
    tag: r.tag || `${hour}点`,
    desc: `每天 ${openHm} 开兑 · 限时${winMin}分钟`,
    payPoints: energy,
    payCashCent: cash,
    payCashYuan: cash / 100,
    payLabel: payLabel(energy, cash),
    payMode: energy > 0 && cash > 0 ? 'mix' : cash > 0 ? 'cash' : 'points',
    status: r.status === 'on' ? 'on' : 'off',
  }
}

/**
 * 从「当前最近开兑点」起按 24h 环形排序；同小时只保留一条（优先 fs_hXX）。
 * 已过本场开兑窗则从下一整点起排。
 */
function sortSlotGiftsFromNow(cards, nowDate = new Date()) {
  const list = Array.isArray(cards) ? cards.slice() : []
  if (!list.length) return list
  // 同小时去重：优先整点规范 id
  const byHour = new Map()
  for (const c of list) {
    const h = ((Number(c.hour) % 24) + 24) % 24
    const prev = byHour.get(h)
    const prefer =
      !prev ||
      (String(c.slotId || '').startsWith('fs_h') && !String(prev.slotId || '').startsWith('fs_h'))
    if (prefer) byHour.set(h, { ...c, hour: h, openHm: `${pad2(h)}:00` })
  }
  const uniq = [...byHour.values()]
  const parts = chinaParts(nowDate)
  let pivot = parts.hour
  const atPivot = uniq.find((c) => Number(c.hour) === pivot)
  if (atPivot) {
    const win = Math.max(1, Number(atPivot.windowSec) || WINDOW_SEC_DEFAULT)
    const elapsed = parts.minute * 60 + parts.second
    if (elapsed >= win) pivot = (pivot + 1) % 24
  } else {
    // 本小时无配置：找下一个已配置小时
    let found = false
    for (let i = 0; i < 24; i++) {
      const h = (pivot + i) % 24
      if (byHour.has(h)) {
        pivot = h
        found = true
        break
      }
    }
    if (!found) return uniq
  }
  uniq.sort((a, b) => {
    const da = (Number(a.hour) - pivot + 24) % 24
    const db = (Number(b.hour) - pivot + 24) % 24
    return da - db
  })
  return uniq
}

function listSlotGiftsPublic() {
  ensureSchema()
  const rows = db()
    .prepare(
      `SELECT s.*, p.name AS product_name, p.image_url AS product_image_url
       FROM flash_slot s
       LEFT JOIN product p ON p.id=s.product_id
       WHERE s.status='on'
         AND s.product_id IS NOT NULL AND TRIM(s.product_id)!=''
         AND (s.pay_energy>0 OR s.pay_cash_cent>0)
         AND s.id LIKE 'fs_h%'
       ORDER BY s.hour_num ASC, s.id ASC`
    )
    .all()
  const list = sortSlotGiftsFromNow((rows || []).map(mapSlotGiftCard))
  return { list, windowSecDefault: WINDOW_SEC_DEFAULT }
}

async function listSlotGiftsPublicAsync() {
  ensureSchema()
  const [rows] = await dbMod.queryAsync(
    `SELECT s.*, p.name AS product_name, p.image_url AS product_image_url
     FROM flash_slot s
     LEFT JOIN product p ON p.id=s.product_id
     WHERE s.status='on'
       AND s.product_id IS NOT NULL AND TRIM(s.product_id)!=''
       AND (s.pay_energy>0 OR s.pay_cash_cent>0)
       AND s.id LIKE 'fs_h%'
     ORDER BY s.hour_num ASC, s.id ASC`
  )
  const list = sortSlotGiftsFromNow((rows || []).map(mapSlotGiftCard))
  return { list, windowSecDefault: WINDOW_SEC_DEFAULT }
}

function mergeActivityFeed(flash, lottery, orders, n, allowDemo) {
  const formatChinaDateTime = require('./chinaDay').formatChinaDateTime
  let merged = [...(flash || []), ...(lottery || []), ...(orders || [])]
    .sort((a, b) => String(b.time).localeCompare(String(a.time)))
    .slice(0, n)
    .map((item) => ({ ...item, time: formatChinaDateTime(item.time) }))

  if (!merged.length && allowDemo) {
    merged = [
      { id: 'd1', nickMask: '阿*柚', actionText: '成功兑换', giftName: '便携化妆镜', avatarUrl: '', time: '' },
      { id: 'd2', nickMask: '小*林', actionText: '抽中', giftName: '趣味冰箱贴', avatarUrl: '', time: '' },
      { id: 'd3', nickMask: 'M*mo', actionText: '兑到', giftName: '香囊挂件', avatarUrl: '', time: '' },
    ]
  }
  return { items: merged, demo: !!(allowDemo && merged.length && merged[0].id === 'd1') }
}

function activityFeed(limit = 50, { allowDemo = false } = {}) {
  ensureSchema()
  const d = db()
  const mediaUrl = require('../mediaUrl')
  const n = Math.min(50, Math.max(1, Number(limit) || 50))
  const flash = d
    .prepare(
      `SELECT l.id, l.created_at, u.nick_name, u.avatar_url, p.name AS gift_name
       FROM flash_redeem_log l
       LEFT JOIN user_account u ON u.id=l.user_id
       LEFT JOIN product p ON p.id=l.product_id
       ORDER BY l.id DESC LIMIT ?`
    )
    .all(n)
    .map((r) => ({
      id: `f${r.id}`,
      nickMask: maskNick(r.nick_name),
      avatarUrl: mediaUrl.clientMediaPath(r.avatar_url) || '',
      actionText: '成功兑换',
      giftName: r.gift_name || '礼品',
      time: r.created_at,
    }))

  let lottery = []
  try {
    lottery = d
      .prepare(
        `SELECT h.id, h.created_at, u.nick_name, u.avatar_url, h.prize_name
         FROM lottery_draw h
         LEFT JOIN user_account u ON u.id=h.user_id
         WHERE h.prize_type='physical'
         ORDER BY h.id DESC LIMIT ?`
      )
      .all(n)
      .map((r) => ({
        id: `l${r.id}`,
        nickMask: maskNick(r.nick_name),
        avatarUrl: mediaUrl.clientMediaPath(r.avatar_url) || '',
        actionText: '抽中',
        giftName: r.prize_name || '奖品',
        time: r.created_at,
      }))
  } catch (_) {}

  let orders = []
  try {
    orders = d
      .prepare(
        `SELECT r.order_no, r.created_at, r.product_name, u.nick_name, u.avatar_url
         FROM redeem_order r
         LEFT JOIN user_account u ON u.id=r.user_id
         WHERE IFNULL(r.status,'') NOT IN ('unpaid','cancelled','canceled')
           AND IFNULL(r.pay_status,'') NOT IN ('unpaid')
         ORDER BY r.created_at DESC LIMIT ?`
      )
      .all(n)
      .map((r) => ({
        id: `o${r.order_no}`,
        nickMask: maskNick(r.nick_name),
        avatarUrl: mediaUrl.clientMediaPath(r.avatar_url) || '',
        actionText: '兑到',
        giftName: r.product_name || '礼品',
        time: r.created_at,
      }))
  } catch (_) {}

  return mergeActivityFeed(flash, lottery, orders, n, allowDemo)
}

async function activityFeedAsync(limit = 50, { allowDemo = false } = {}) {
  ensureSchema()
  const mediaUrl = require('../mediaUrl')
  const n = Math.min(50, Math.max(1, Number(limit) || 50))
  const [flashRows, lotteryRows, orderRows] = await Promise.all([
    dbMod
      .queryAsync(
        `SELECT l.id, l.created_at, u.nick_name, u.avatar_url, p.name AS gift_name
         FROM flash_redeem_log l
         LEFT JOIN user_account u ON u.id=l.user_id
         LEFT JOIN product p ON p.id=l.product_id
         ORDER BY l.id DESC LIMIT ?`,
        [n]
      )
      .then((r) => r[0] || [])
      .catch(() => []),
    dbMod
      .queryAsync(
        `SELECT h.id, h.created_at, u.nick_name, u.avatar_url, h.prize_name
         FROM lottery_draw h
         LEFT JOIN user_account u ON u.id=h.user_id
         WHERE h.prize_type='physical'
         ORDER BY h.id DESC LIMIT ?`,
        [n]
      )
      .then((r) => r[0] || [])
      .catch(() => []),
    dbMod
      .queryAsync(
        `SELECT r.order_no, r.created_at, r.product_name, u.nick_name, u.avatar_url
         FROM redeem_order r
         LEFT JOIN user_account u ON u.id=r.user_id
         WHERE IFNULL(r.status,'') NOT IN ('unpaid','cancelled','canceled')
           AND IFNULL(r.pay_status,'') NOT IN ('unpaid')
         ORDER BY r.created_at DESC LIMIT ?`,
        [n]
      )
      .then((r) => r[0] || [])
      .catch(() => []),
  ])
  const flash = (flashRows || []).map((r) => ({
    id: `f${r.id}`,
    nickMask: maskNick(r.nick_name),
    avatarUrl: mediaUrl.clientMediaPath(r.avatar_url) || '',
    actionText: '成功兑换',
    giftName: r.gift_name || '礼品',
    time: r.created_at,
  }))
  const lottery = (lotteryRows || []).map((r) => ({
    id: `l${r.id}`,
    nickMask: maskNick(r.nick_name),
    avatarUrl: mediaUrl.clientMediaPath(r.avatar_url) || '',
    actionText: '抽中',
    giftName: r.prize_name || '奖品',
    time: r.created_at,
  }))
  const orders = (orderRows || []).map((r) => ({
    id: `o${r.order_no}`,
    nickMask: maskNick(r.nick_name),
    avatarUrl: mediaUrl.clientMediaPath(r.avatar_url) || '',
    actionText: '兑到',
    giftName: r.product_name || '礼品',
    time: r.created_at,
  }))
  return mergeActivityFeed(flash, lottery, orders, n, allowDemo)
}

module.exports = {
  ensureSchema,
  ensureSchemaAsync,
  listSlotsAdmin,
  listSlotsAdminAsync,
  upsertSlot,
  upsertBatch,
  current,
  currentAsync,
  redeem: (userId, opts) =>
    require('./userLock').withUserLock('flash_redeem', userId, () => redeem(userId, opts)),
  findOpenLock,
  bindLockToOrder,
  releaseLockByOrder,
  history,
  historyAsync,
  listSlotGiftsPublic,
  listSlotGiftsPublicAsync,
  activityFeed,
  activityFeedAsync,
  maskNick,
  productCard,
  WINDOW_SEC_DEFAULT,
}
