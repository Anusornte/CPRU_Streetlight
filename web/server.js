// CPRU Solar Street Light website: PostgreSQL -> web page, and lamp edits back to PostgreSQL.
// Lamp reports are saved by Node-RED (tab 6 Storage), not here.
// Every page needs a sign-in (users and sessions tables). It also only answers to the host names in ALLOWED_HOSTS.
//   npm start          (or the "web" service in ../docker-compose.yml)
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const {
  PGHOST = '127.0.0.1', PGPORT = 5432, PGDATABASE = 'solar', PGUSER = 'solar_app', PGPASSWORD,
  PORT = 5180, LISTEN = '127.0.0.1',
} = process.env;
if (!PGPASSWORD) throw new Error('no database password: set PGPASSWORD (APP_DB_PASSWORD in ../.env)');
// Set 1 when the port is reachable only through the proxy (Caddy) and from this machine. Caddy writes these headers itself, so a visitor cannot fake them.
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const isHttps = req => TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https';
const clientIp = req => (TRUST_PROXY && req.headers['x-forwarded-for']?.split(',').pop().trim()) || req.socket.remoteAddress;
const ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS || `localhost:${PORT},127.0.0.1:${PORT}`).split(',').map(s => s.trim());

const db = new Pool({ host: PGHOST, port: +PGPORT, database: PGDATABASE, user: PGUSER, password: PGPASSWORD, connectionTimeoutMillis: 5000 });
db.on('error', e => console.error('database:', e.message));        // an idle connection was lost, the pool opens a new one
const log = (...a) => console.log(new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok' }), ...a);

// ─── Reading ─────────────────────────────────────────────────────────────────
// The lamps send no battery percentage, so it is estimated from the voltage for a 12 V lithium iron phosphate battery.
// The voltage is first corrected for the current: 0.06 ohm, measured on 175 lamps when the light dims. Between 12.8 and 13.4 V it is only a rough guide.
const LEVELS = [[10.8, 0], [12, 10], [12.8, 20], [12.9, 30], [13, 45], [13.1, 60], [13.2, 70], [13.3, 80], [13.4, 90], [13.6, 100]];   // volts at rest, %
const REST_V = '(battery_voltage - 0.06 * coalesce(battery_current_ma, 0) / 1000)';
const LEVEL = `coalesce(battery_percent, CASE WHEN ${REST_V} <= ${LEVELS[0][0]} THEN 0 ${LEVELS.slice(1).map(([v, p], i) => {
  const [v0, p0] = LEVELS[i];
  return `WHEN ${REST_V} <= ${v} THEN ${p0} + ${p - p0} * (${REST_V} - ${v0}) / ${+(v - v0).toFixed(2)}`;
}).join(' ')} WHEN ${REST_V} > ${LEVELS.at(-1)[0]} THEN 100 END)`;
const VALUES = ['battery', 'led', 'solar'].flatMap(p => [`avg(${p}_voltage) AS "${p}V"`, `avg(${p}_current_ma) AS "${p}Ma"`, `avg(${p}_power) AS "${p}W"`])
  .concat(`avg(${LEVEL})::float8 AS level`, 'max(charge_capacity) AS charge', 'max(discharge_capacity) AS discharge', 'avg(inner_temperature)::float8 AS "tIn"', 'avg(outer_temperature)::float8 AS "tOut"').join(', ');
const TODAY = `(now() AT TIME ZONE 'Asia/Bangkok')::date`;

// Every hour or day is returned, also the ones without readings, so gaps stay visible.
const historyDays = days => `SELECT extract(epoch FROM s)::float8 * 1000 AS t, ${VALUES}
        FROM generate_series(0, ${days - 1}) n, LATERAL (SELECT (${TODAY} - ${days - 1} + n)::timestamp AT TIME ZONE 'Asia/Bangkok' AS s) x
        LEFT JOIN readings r ON r.device_id = $1 AND r.reported_at >= s AND r.reported_at < s + interval '1 day' GROUP BY s ORDER BY s`;
const HISTORY = {
  hour: `SELECT extract(epoch FROM h)::float8 * 1000 AS t, ${VALUES}
         FROM generate_series(date_trunc('hour', now()) - interval '24 hours', date_trunc('hour', now()), '1 hour') h
         LEFT JOIN readings r ON r.device_id = $1 AND r.reported_at >= h AND r.reported_at < h + interval '1 hour' GROUP BY h ORDER BY h`,
  week: historyDays(7), day: historyDays(14), month: historyDays(30),
  // Chosen dates, both included: per day, or per hour when it is a short period.
  dates: `SELECT extract(epoch FROM s)::float8 * 1000 AS t, ${VALUES}
        FROM generate_series(0, $3::date - $2::date) n, LATERAL (SELECT ($2::date + n)::timestamp AT TIME ZONE 'Asia/Bangkok' AS s) x
        LEFT JOIN readings r ON r.device_id = $1 AND r.reported_at >= s AND r.reported_at < s + interval '1 day' GROUP BY s ORDER BY s`,
  dateHours: `SELECT extract(epoch FROM h)::float8 * 1000 AS t, ${VALUES}
        FROM generate_series($2::date::timestamp AT TIME ZONE 'Asia/Bangkok', least(now(), ($3::date + 1)::timestamp AT TIME ZONE 'Asia/Bangkok' - interval '1 hour'), '1 hour') h
        LEFT JOIN readings r ON r.device_id = $1 AND r.reported_at >= h AND r.reported_at < h + interval '1 hour' GROUP BY h ORDER BY h`,
};
const isDate = v => /^\d{4}-\d\d-\d\d$/.test(v || '') && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
// The query and its values for /api/history, or null when the request is wrong. At most 366 days.
function historyQuery(q) {
  const id = q.get('id'), unit = q.get('unit'), from = q.get('from'), to = q.get('to');
  if (!isId(id)) return null;
  if (unit !== 'dates') return ['hour', 'week', 'day', 'month'].includes(unit) ? [HISTORY[unit], [id]] : null;
  if (!isDate(from) || !isDate(to)) return null;
  const days = (Date.parse(to) - Date.parse(from)) / 864e5 + 1;
  return days >= 1 && days <= 366 ? [HISTORY[days <= 3 ? 'dateHours' : 'dates'], [id, from, to]] : null;
}
const energyDays = n => `SELECT extract(epoch FROM (${TODAY} - ${n - 1} + i)::timestamp AT TIME ZONE 'Asia/Bangkok')::float8 * 1000 AS t,
    sum(solar_wh) / 1000 AS made, sum(led_wh) / 1000 AS used
  FROM generate_series(0, ${n - 1}) i LEFT JOIN energy_daily ON day = ${TODAY} - ${n - 1} + i GROUP BY i ORDER BY i`;
const ENERGY = {
  week: energyDays(7), month: energyDays(30),
  year: `SELECT extract(epoch FROM m AT TIME ZONE 'Asia/Bangkok')::float8 * 1000 AS t, sum(solar_wh) / 1000 AS made, sum(led_wh) / 1000 AS used
         FROM generate_series(date_trunc('month', ${TODAY}::timestamp) - interval '11 months', date_trunc('month', ${TODAY}::timestamp), '1 month') m
         LEFT JOIN energy_daily ON day >= m AND day < m + interval '1 month' GROUP BY m ORDER BY m`,
};
const pick = (table, key) => (Object.hasOwn(table, key) ? table[key] : null);
const isId = v => /^\d{1,9}$/.test(v || '');

// ─── Writing ─────────────────────────────────────────────────────────────────
class BadRequest extends Error {}

// Checks the form of the add and edit dialogs. Returns the values for the devices table.
// The serial number is the lamp's identity: required for a new lamp, never changed by an edit. The IMEI is only needed for MQTT reports and control.
// The QR code is not on the website any more; it comes from Chaiyaphumi.md and edits keep it.
async function lampFields(b, isNew) {
  const text = (v, max) => { const s = typeof v === 'string' ? v.trim() : ''; if (s.length > max) throw new BadRequest('too long'); return s || null; };
  const f = {
    name: text(b.name, 60), serial: text(b.serial, 32), imei: text(b.imei, 15),
    note: text(b.note, 1000), area: text(b.area, 40),
  };
  if (!f.name) throw new BadRequest('name');
  if (isNew && !/^[A-Za-z0-9]{32}$/.test(f.serial || '')) throw new BadRequest('serial');
  if (f.imei && !/^\d{15}$/.test(f.imei)) throw new BadRequest('imei');
  const coord = (v, lim) => { if (v === '' || v === null || v === undefined) return null; const n = Number(v); if (!Number.isFinite(n) || Math.abs(n) > lim) throw new BadRequest('coordinates'); return n; };
  f.latitude = coord(b.latitude, 90); f.longitude = coord(b.longitude, 180);
  if ((f.latitude === null) !== (f.longitude === null)) throw new BadRequest('coordinates');
  f.area_id = null;
  if (f.area) {
    await db.query('INSERT INTO areas (name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [f.area]);
    f.area_id = (await db.query('SELECT id FROM areas WHERE name = $1', [f.area])).rows[0].id;
  }
  delete f.area;
  return f;
}
const COLS = ['name', 'serial', 'imei', 'area_id', 'latitude', 'longitude', 'note'];
const EDIT_COLS = COLS.filter(c => c !== 'serial');
// An edit can fill in a missing IMEI but never changes or clears one: the form hides it.
const EDIT_SET = EDIT_COLS.map((c, i) => (c === 'imei' ? `imei = COALESCE(imei, $${i + 2})` : `${c} = $${i + 2}`)).join(', ');

// ─── Lamp settings, G7 registers 200-231 (G7_20230414_EN.md) ─────────────────
// The lighting schedule and the load (LED) current can be changed from the website. Battery settings are shown but kept:
// a wrong value there can damage the battery. The controller takes a load up to 4 A; the owner set the limit
// to 3.2 A (2026-12-30). Every lamp read until then had 1.76 A. Too much current can burn the LED.
const LOAD_MAX_A = 3.2;
const SETTINGS = [
  { reg: 200, key: 'battery_type', unit: '', scale: 1, choices: ['lead-acid', 'lithium'] },
  { reg: 201, key: 'boost_V', unit: 'V', scale: 100 }, { reg: 202, key: 'float_V', unit: 'V', scale: 100 },
  { reg: 203, key: 'low_cutoff_V', unit: 'V', scale: 100 }, { reg: 204, key: 'recovery_V', unit: 'V', scale: 100 },
  { reg: 205, key: 'temp_comp', unit: 'mV/°C', scale: 100 }, { reg: 206, key: 'eco_mode', unit: '', scale: 1, choices: ['off', 'on'] },
  { reg: 207, key: 'saving_V', unit: 'V', scale: 100 }, { reg: 208, key: 'super_saving_V', unit: 'V', scale: 100 },
  { reg: 209, key: 'dusk_V', unit: 'V', scale: 10 }, { reg: 210, key: 'load_A', unit: 'A', scale: 1000, min: 0.15, max: LOAD_MAX_A, step: 0.01, edit: true },
  { reg: 211, key: 'output_mode', unit: '', scale: 1, choices: ['normal', 'motion'], edit: true },
  ...[1, 2, 3, 4, 5].flatMap(n => [
    { reg: 209 + n * 3, key: `p${n}_hours`, unit: 'h', scale: 100, min: 0, max: 9, step: 0.01, edit: true },
    { reg: 210 + n * 3, key: `p${n}_motion`, unit: '%', scale: 1, min: 0, max: 100, step: 1, edit: true },
    { reg: 211 + n * 3, key: `p${n}_nobody`, unit: '%', scale: 1, min: 0, max: 100, step: 1, edit: true },
  ]),
  { reg: 227, key: 'motion_hold_s', unit: 's', scale: 100, min: 0, max: 300, step: 1, edit: true },
  { reg: 228, key: 'morning', unit: '', scale: 1, choices: ['off', 'on'], edit: true },
  { reg: 229, key: 'morning_hours', unit: 'h', scale: 100, min: 0, max: 9, step: 0.01, edit: true },
  { reg: 230, key: 'morning_motion', unit: '%', scale: 1, min: 0, max: 100, step: 1, edit: true },
  { reg: 231, key: 'morning_nobody', unit: '%', scale: 1, min: 0, max: 100, step: 1, edit: true },
];
const fromRegister = (f, raw) => (f.choices ? raw : Math.round(raw / f.scale * 1000) / 1000);
// The 32 registers to write: the last ones read from the lamp, with the changed lighting values.
async function newSettings(deviceId, values) {
  const row = (await db.query("SELECT registers FROM device_settings WHERE device_id = $1 AND read_at > now() - interval '1 day'", [deviceId])).rows[0];
  if (!row) throw new BadRequest('readFirst');
  const params = changeSettings(row.registers, values);
  if (!Object.keys(params.changes).length) throw new BadRequest('noChange');
  return params;
}
function changeSettings(registers, values) {
  if (!values || typeof values !== 'object') throw new BadRequest('values');
  const regs = [...registers], changes = {};
  for (const [key, v] of Object.entries(values)) {
    const f = SETTINGS.find(x => x.key === key && x.edit);
    if (!f || typeof v !== 'number' || !Number.isFinite(v)) throw new BadRequest(key);
    if (regs[f.reg - 200] === Math.round(v * f.scale)) continue;             // the lamp has this value already
    if (f.choices ? !Number.isInteger(v) || v < 0 || v >= f.choices.length : v < f.min || v > f.max) throw new BadRequest(key);
    const raw = Math.round(v * f.scale);
    regs[f.reg - 200] = raw; changes[key] = v;
  }
  return { registers: regs, changes };
}

// ─── The same lighting values to many lamps (Settings page) ──────────────────
// Each lamp: read its settings, write them back with the changed values, read again and compare. So every lamp keeps its own
// battery values. Lamps go one by one until the first change is proven, then BATCH_LANES at a time.
// A refused or wrong write stops the batch. It lives in memory: a restart of the website ends it (the commands stay in the table).
const BATCH_LANES = 5;
let batch = null;   // { user, at, values, finished, stop, halted, proven, lamps: [{ id, name, state }] }
const pause = ms => new Promise(ok => setTimeout(ok, ms));
// Sends one command through the commands table and returns its finished row.
async function runCommand(id, userId, action, params = {}) {
  for (let n = 0; n < 130; n++) {                                       // one at a time for each lamp
    const { rows } = await db.query(`INSERT INTO commands (device_id, user_id, action, params) SELECT $1, $2, $3, $4
      WHERE NOT EXISTS (SELECT FROM commands WHERE device_id = $1 AND status IN ('pending', 'sent') AND created_at > now() - interval '2 minutes') RETURNING id`, [id, userId, action, params]);
    if (rows.length) {
      for (let m = 0; m < 270; m++) {
        await pause(1000);
        const c = (await db.query('SELECT status, result FROM commands WHERE id = $1', [rows[0].id])).rows[0];
        if (!['pending', 'sent'].includes(c.status)) return c;
      }
      return { status: 'failed' };
    }
    await pause(1000);
  }
  return { status: 'failed' };
}
async function readRegisters(id, userId) {
  const c = await runCommand(id, userId, 'refresh_params'), regs = c.result?.raw_200_231;
  return c.status === 'confirmed' && Array.isArray(regs) && regs.length === SETTINGS.length ? regs : null;
}
// ok | same (nothing to change) | noAnswer (not changed) | unsure (sent, but not checked) | refused | wrong | stopped
async function batchLamp(b, lamp) {
  lamp.state = 'reading';
  const before = await readRegisters(lamp.id, b.user.id);
  if (!before) return 'noAnswer';
  const params = changeSettings(before, b.values);
  if (!Object.keys(params.changes).length) return 'same';
  if (b.stop) return 'stopped';
  lamp.state = 'writing';
  const sent = await runCommand(lamp.id, b.user.id, 'set_params', params);
  if (sent.result?.outcome === 'REFUSED') return 'refused';
  lamp.state = 'checking';
  const after = await readRegisters(lamp.id, b.user.id);
  if (!after) return 'unsure';
  return after.every((v, i) => v === params.registers[i]) ? 'ok' : after.every((v, i) => v === before[i]) ? 'refused' : 'wrong';
}
async function runBatch(b) {
  const left = [...b.lamps];
  const next = async () => {
    const lamp = left.shift();
    try { lamp.state = await batchLamp(b, lamp); } catch (e) { log('settings batch:', lamp.name, e.message); lamp.state = lamp.state === 'reading' ? 'noAnswer' : 'unsure'; }
    if (lamp.state === 'ok') b.proven = true;
    if (['refused', 'wrong'].includes(lamp.state) || (lamp.state === 'unsure' && !b.proven)) b.stop = b.halted = true;
  };
  while (left.length && !b.stop && !b.proven) await next();
  await Promise.all(Array.from({ length: BATCH_LANES }, async () => { while (left.length && !b.stop) await next(); }));
  for (const lamp of left) lamp.state = 'stopped';
  b.finished = Date.now();
  log(`settings batch of ${b.user.email} finished:`, JSON.stringify(b.lamps.reduce((n, l) => ({ ...n, [l.state]: (n[l.state] || 0) + 1 }), {})));
}
const batchView = b => ({ batch: b && { by: b.user.name, at: b.at, values: b.values, finished: b.finished, stopping: b.stop && !b.finished, halted: b.halted, proven: b.proven, lamps: b.lamps } });

// ─── Repair orders: the Tiered Response System of the draft (repairs.js) ─────
// A light that reported before and has been silent for 24 hours is faulty (faults table). The faulty lights
// of one area share one open repair order; a light without an area gets its own. Its level:
//   depends on the number of lights and has a time limit, both set by an admin (repair_rules table).
//   At first: 1-2 lights -> level 1, 30 working days;  3-5 -> level 2, 15 days;  more -> level 3, 5 days.
//   3 lights in a line are always at least level 2.
// The database never lowers a level and only brings a due date forward. An order nobody has taken on yet
// closes by itself when all its lights report again; after that, people move it on from the Repairs page.
const DAY = 864e5, LINE_GAP_M = 40, LINE_LENGTH = 3;   // draft assumption: faulty lights this close together form a line
const STATUSES = ['order', 'checkin', 'repair', 'accept', 'done'];
const RULE_FIELDS = ['level2_from', 'level3_from', 'days1', 'days2', 'days3', 'working1', 'working2', 'working3', 'color1', 'color2', 'color3'];
const repairRules = async (c = db) => (await c.query(`SELECT ${RULE_FIELDS.join(', ')} FROM repair_rules`)).rows[0];
function checkRules(b) {
  const whole = (k, min, max) => { if (!Number.isInteger(b[k]) || b[k] < min || b[k] > max) throw new BadRequest(k); };
  whole('level2_from', 2, 999); whole('level3_from', b.level2_from + 1, 1000);
  for (const l of [1, 2, 3]) { whole('days' + l, 1, 365); if (typeof b['working' + l] !== 'boolean') throw new BadRequest('working' + l); }
  for (const k of ['color1', 'color2', 'color3']) if (b[k] !== null && !/^#[0-9a-f]{6}$/.test(b[k])) throw new BadRequest(k);   // null = standard colour
  return RULE_FIELDS.map(k => b[k]);
}
const levelByCount = (n, rules) => (n >= rules.level3_from ? 3 : n >= rules.level2_from ? 2 : 1);
// Skips Saturdays and Sundays (the container runs in Asia/Bangkok). Thai public holidays are not included.
function addWorkingDays(ts, days) {
  if (!Number.isFinite(ts)) throw new Error('addWorkingDays: not a time');
  const d = new Date(ts);
  while (days > 0) { d.setDate(d.getDate() + 1); if (d.getDay() % 6) days--; }
  return +d;
}
const deadline = (level, ts, rules) => (rules['working' + level] ? addWorkingDays(ts, rules['days' + level]) : ts + rules['days' + level] * DAY);
function metres(a, b) {
  const k = Math.PI / 180, x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k), y = (b.lat - a.lat) * k;
  return Math.hypot(x, y) * 6371000;
}
// Device id -> time its line reached LINE_LENGTH faulty lights. Lines may cross area boundaries.
function lineTimes(faulty) {
  const left = new Set(faulty.filter(d => d.lat !== null)), out = new Map();
  while (left.size) {
    const [first] = left, group = [first]; left.delete(first);
    for (const a of group) for (const b of left) if (metres(a, b) <= LINE_GAP_M) { group.push(b); left.delete(b); }
    if (group.length >= LINE_LENGTH) {
      const at = group.map(d => d.at).sort((a, b) => a - b)[LINE_LENGTH - 1];
      group.forEach(d => out.set(d.id, at));
    }
  }
  return out;
}
// Replays the faults in time order: the level a group has reached, and its due date.
function assess(lights, lines, rules) {
  const lineAt = Math.min(...lights.map(d => lines.get(d.id) ?? Infinity));
  const times = [...new Set([...lights.map(d => d.at), ...(lineAt < Infinity ? [lineAt] : [])])].sort((a, b) => a - b);
  let level = 0, due = Infinity;
  for (const at of times) {
    const n = lights.filter(d => d.at <= at).length;
    if (!n) continue;
    const next = Math.max(levelByCount(n, rules), at >= lineAt ? 2 : 1);
    if (next > level) { level = next; due = Math.min(due, deadline(level, at, rules)); }
  }
  return { level, due };
}
async function syncRepairs() {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    if (!(await c.query('SELECT pg_try_advisory_xact_lock(7301) AS ok')).rows[0].ok) return c.query('ROLLBACK');   // another run is busy
    await c.query(`UPDATE faults f SET cleared_at = now() FROM devices d WHERE d.id = f.device_id AND f.cleared_at IS NULL
      AND f.reason = 'offline' AND (d.removed_at IS NOT NULL OR d.last_report_at > now() - interval '24 hours')`);
    await c.query(`INSERT INTO faults (device_id, reason, detected_at)
      SELECT id, 'offline', last_report_at + interval '24 hours' FROM devices WHERE removed_at IS NULL AND last_report_at <= now() - interval '24 hours'
      ON CONFLICT (device_id, reason) WHERE cleared_at IS NULL DO NOTHING`);
    const { rows } = await c.query(`SELECT f.id AS fault, extract(epoch FROM f.detected_at)::float8 * 1000 AS at, d.id, d.name, d.area_id, d.latitude AS lat, d.longitude AS lng
      FROM faults f JOIN devices d ON d.id = f.device_id WHERE f.cleared_at IS NULL`);
    const rules = await repairRules(c), lines = lineTimes(rows), groups = new Map();
    for (const r of rows) { const k = r.area_id ? 'a' + r.area_id : 'd' + r.id; groups.set(k, [...(groups.get(k) || []), r]); }
    for (const lights of groups.values()) {
      const area = lights[0].area_id, device = area ? null : lights[0].id;
      const { level, due } = assess(lights, lines, rules);
      let o = (await c.query(`SELECT id, level FROM repair_orders WHERE status <> 'done' AND ${area ? 'area_id' : 'device_id'} = $1`, [area || device])).rows[0];
      if (!o) {
        o = (await c.query('INSERT INTO repair_orders (area_id, device_id, level, due_at) VALUES ($1, $2, $3, $4) RETURNING id, level', [area, device, level, new Date(due)])).rows[0];
        log(`repair order RO-${o.id}: level ${level}, ${lights.length} faulty (${lights.map(r => r.name).join(', ')})`);
      } else if (level > o.level) {
        await c.query('UPDATE repair_orders SET level = $2, due_at = $3, updated_by = NULL WHERE id = $1', [o.id, level, new Date(due)]);
        log(`repair order RO-${o.id}: raised to level ${level}, ${lights.length} faulty`);
      }
      await c.query('UPDATE faults SET repair_order_id = $1 WHERE id = ANY($2) AND repair_order_id IS DISTINCT FROM $1', [o.id, lights.map(r => r.fault)]);
    }
    const closed = await c.query(`UPDATE repair_orders o SET status = 'done', updated_by = NULL WHERE status = 'order'
      AND NOT EXISTS (SELECT FROM faults f WHERE f.repair_order_id = o.id AND f.cleared_at IS NULL) RETURNING id`);
    for (const r of closed.rows) log(`repair order RO-${r.id}: every light reports again, closed`);
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    log('repairs:', e.message);
  } finally { c.release(); }
}
const REPAIRS = `SELECT o.id, o.level, o.status, o.due_at, o.opened_at, o.closed_at, coalesce(a.name, d.name) AS area,
    coalesce((SELECT json_agg(json_build_object('id', x.id, 'name', x.name, 'reason', f.reason, 'since', f.detected_at, 'cleared', f.cleared_at) ORDER BY f.cleared_at DESC NULLS FIRST, x.name)
      FROM faults f JOIN devices x ON x.id = f.device_id WHERE f.repair_order_id = o.id), '[]') AS lights,
    coalesce((SELECT json_agg(json_build_object('at', e.at, 'level', e.level, 'status', e.status, 'user', u.name) ORDER BY e.at)
      FROM repair_order_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.repair_order_id = o.id), '[]') AS events
  FROM repair_orders o LEFT JOIN areas a ON a.id = o.area_id LEFT JOIN devices d ON d.id = o.device_id
  WHERE o.status <> 'done' OR o.closed_at > now() - interval '180 days' ORDER BY o.id`;

// ─── Accounts ────────────────────────────────────────────────────────────────
// Passwords: scrypt with a random salt, stored as $scrypt$N=16384,r=8,p=1$<salt>$<hash> (base64).
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw.normalize('NFKC'), salt, 32, SCRYPT, (e, k) => (e ? no(e) : ok(k))));
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `$scrypt$N=${SCRYPT.N},r=${SCRYPT.r},p=${SCRYPT.p}$${salt.toString('base64')}$${(await scrypt(pw, salt)).toString('base64')}`;
}
async function checkPassword(pw, stored) {
  const m = /^\$scrypt\$N=16384,r=8,p=1\$([^$]+)\$([^$]+)$/.exec(stored || '');
  const want = m ? Buffer.from(m[2], 'base64') : Buffer.alloc(32);
  const got = await scrypt(pw, m ? Buffer.from(m[1], 'base64') : Buffer.alloc(16));   // same work when the email is unknown
  return !!m && crypto.timingSafeEqual(got, want);
}
const sha256 = v => crypto.createHash('sha256').update(v).digest('hex');
const SESSION_DAYS = 7, COOKIE = 'cpru_session';

// Five wrong passwords in 15 minutes for one email, or 30 from one address, wait until the 15 minutes are over.
// (Visitors in one office, or through the SSH tunnel, share one address, so that limit is higher.)
const failures = new Map();
const tooMany = key => { const f = failures.get(key); return f && f.until > Date.now() && f.n >= (key[0] === 'i' ? 30 : 5); };
const failed = key => { const f = failures.get(key); failures.set(key, f && f.until > Date.now() ? { n: f.n + 1, until: f.until } : { n: 1, until: Date.now() + 15 * 60e3 }); };
setInterval(() => { for (const [k, f] of failures) if (f.until < Date.now()) failures.delete(k); }, 60e3).unref();

const USER_COLS = 'id, name, email, role, language, theme, active, created_at, updated_at, password_changed_at, last_login_at';
async function startSession(ctx, user) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query(`INSERT INTO sessions (token_hash, user_id, expires_at, user_agent) VALUES ($1, $2, now() + interval '${SESSION_DAYS} days', left($3, 300))`,
    [sha256(token), user.id, ctx.req.headers['user-agent'] || null]);
  await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
  ctx.cookie = `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}${isHttps(ctx.req) ? '; Secure' : ''}`;
}
// The signed-in user of a request, or null. Also keeps the session alive for another SESSION_DAYS.
async function sessionUser(req) {
  const token = /(?:^|;\s*)cpru_session=([\w-]{43})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  if (!token) return null;
  const { rows } = await db.query(`UPDATE sessions s SET last_seen_at = now(), expires_at = now() + interval '${SESSION_DAYS} days'
    FROM users u WHERE s.token_hash = $1 AND s.expires_at > now() AND u.id = s.user_id AND u.active
    RETURNING ${USER_COLS.split(', ').map(c => 'u.' + c).join(', ')}, s.token_hash`, [sha256(token)]);
  return rows[0] || null;
}
setInterval(() => db.query('DELETE FROM sessions WHERE expires_at < now()').catch(() => {}), 3600e3).unref();

// admin: everything. operator: control lights and change their settings. viewer: monitor only.
const ROLES = ['admin', 'operator', 'viewer'];
function userFields(b, { password } = {}) {
  const f = {
    name: typeof b.name === 'string' ? b.name.trim() : '',
    email: typeof b.email === 'string' ? b.email.trim().toLowerCase() : '',
    role: b.role, active: b.active,
  };
  if (!f.name || f.name.length > 60) throw new BadRequest('name');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email) || f.email.length > 120) throw new BadRequest('email');
  if (!ROLES.includes(f.role)) throw new BadRequest('role');
  if (typeof f.active !== 'boolean') f.active = true;
  if (password !== undefined) checkNewPassword(password);
  return f;
}
function checkNewPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8 || pw.length > 200) throw new BadRequest('password');
}
const publicUser = u => u && { ...Object.fromEntries(USER_COLS.split(', ').map(c => [c, u[c]])), map_key: process.env.GOOGLE_MAPS_KEY || null };
const activeAdmins = async (exceptId = 0) => +(await db.query("SELECT count(*) FROM users WHERE role = 'admin' AND active AND id <> $1", [exceptId])).rows[0].count;

// Who may use a route. Not listed: any signed-in user.
const PUBLIC = new Set(['GET /api/session', 'POST /api/login', 'POST /api/logout', 'POST /api/setup']);
const OPERATOR = new Set(['POST /api/commands', 'GET /api/settings/all', 'GET /api/settings/batch', 'POST /api/settings/batch', 'POST /api/settings/stop', 'GET /api/settings/sets', 'POST /api/settings/sets', 'DELETE /api/settings/sets', 'POST /api/repairs/next']);   // admin too
const ADMIN = new Set(['POST /api/devices', 'PUT /api/devices', 'DELETE /api/devices', 'GET /api/users', 'POST /api/users', 'PUT /api/users', 'DELETE /api/users', 'POST /api/users/password', 'PUT /api/repairs/rules']);

const api = {
  // ── sign-in ──
  'GET /api/session': async (q, b, ctx) => ({ user: publicUser(ctx.user), firstRun: !ctx.user && !+(await db.query('SELECT count(*) FROM users')).rows[0].count }),
  // The first account, made from the sign-in page while there is none. It is always an admin.
  'POST /api/setup': async (q, b, ctx) => {
    const f = userFields({ ...b, role: 'admin', active: true }, { password: b.password });
    const hash = await hashPassword(b.password);
    const { rows } = await db.query(`INSERT INTO users (name, email, role, password_hash, password_changed_at, language, theme)
      SELECT $1, $2, 'admin', $3, now(), $4, $5 WHERE NOT EXISTS (SELECT FROM users) RETURNING ${USER_COLS}`,
      [f.name, f.email, hash, b.language === 'en' ? 'en' : 'th', ['light', 'dark'].includes(b.theme) ? b.theme : 'auto']);
    if (!rows.length) return { status: 409, error: 'setupDone' };
    await startSession(ctx, rows[0]);
    log(`first admin ${f.email}`);
    return { user: publicUser(rows[0]) };
  },
  'POST /api/login': async (q, b, ctx) => {
    const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '', pw = typeof b.password === 'string' ? b.password : '';
    const ip = clientIp(ctx.req);
    if (tooMany('e:' + email) || tooMany('i:' + ip)) return { status: 429, error: 'tooMany' };
    const u = (await db.query(`SELECT ${USER_COLS}, password_hash FROM users WHERE email = $1 AND deleted_at IS NULL`, [email])).rows[0];
    const ok = await checkPassword(pw, u?.password_hash);
    if (!ok || !u.active) { failed('e:' + email); failed('i:' + ip); return { status: 401, error: ok ? 'inactive' : 'wrongLogin' }; }
    failures.delete('e:' + email);
    await startSession(ctx, u);
    log(`signed in ${email}`);
    return { user: publicUser(u) };
  },
  'POST /api/logout': async (q, b, ctx) => {
    if (ctx.user) await db.query('DELETE FROM sessions WHERE token_hash = $1', [ctx.user.token_hash]);
    ctx.cookie = `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
    return { ok: true };
  },

  // ── own account ──
  'PUT /api/me': async (q, b, ctx) => {
    const name = typeof b.name === 'string' ? b.name.trim() : ctx.user.name;
    if (!name || name.length > 60) throw new BadRequest('name');
    const language = ['th', 'en'].includes(b.language) ? b.language : ctx.user.language;
    const theme = ['light', 'dark', 'auto'].includes(b.theme) ? b.theme : ctx.user.theme;
    const { rows } = await db.query(`UPDATE users SET name = $2, language = $3, theme = $4, updated_at = CASE WHEN name <> $2 THEN now() ELSE updated_at END
      WHERE id = $1 RETURNING ${USER_COLS}`, [ctx.user.id, name, language, theme]);
    return { user: publicUser(rows[0]) };
  },
  // Signs out every other browser of this user.
  'POST /api/me/password': async (q, b, ctx) => {
    const { password_hash } = (await db.query('SELECT password_hash FROM users WHERE id = $1', [ctx.user.id])).rows[0];
    if (!(await checkPassword(typeof b.current === 'string' ? b.current : '', password_hash))) return { status: 400, error: 'bad', field: 'current' };
    checkNewPassword(b.password);
    await db.query('UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1', [ctx.user.id, await hashPassword(b.password)]);
    await db.query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [ctx.user.id, ctx.user.token_hash]);
    log(`password changed ${ctx.user.email}`);
    return { ok: true };
  },

  // ── user accounts (admin) ──
  'GET /api/users': async () => (await db.query(`SELECT ${USER_COLS} FROM users WHERE deleted_at IS NULL ORDER BY active DESC, name, email`)).rows,
  'POST /api/users': async (q, b, ctx) => {
    const f = userFields(b, { password: b.password });
    const { rows } = await db.query(`INSERT INTO users (name, email, role, active, password_hash, password_changed_at) VALUES ($1, $2, $3, $4, $5, now()) RETURNING id`,
      [f.name, f.email, f.role, f.active, await hashPassword(b.password)]);
    log(`${ctx.user.email} added user ${f.email} (${f.role})`);
    return { id: rows[0].id };
  },
  'PUT /api/users': async (q, b, ctx) => {
    const id = q.get('id');
    if (!isId(id)) return null;
    const f = userFields(b);
    // There must always be one active admin, and admins cannot lock themselves out.
    if (+id === ctx.user.id && (f.role !== 'admin' || !f.active)) return { status: 409, error: 'used', message: 'selfLock' };
    if ((f.role !== 'admin' || !f.active) && !(await activeAdmins(+id))) return { status: 409, error: 'used', message: 'lastAdmin' };
    const { rowCount } = await db.query(`UPDATE users SET name = $2, email = $3, role = $4, active = $5, updated_at = now() WHERE id = $1 AND deleted_at IS NULL`, [id, f.name, f.email, f.role, f.active]);
    if (!rowCount) return null;
    if (!f.active) await db.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    log(`${ctx.user.email} edited user ${f.email} (${f.role}${f.active ? '' : ', switched off'})`);
    return { id: +id };
  },
  // Operators and viewers only. The row stays hidden, so the history keeps the name; the email can be used again.
  'DELETE /api/users': async (q, b, ctx) => {
    const id = q.get('id');
    if (!isId(id)) return null;
    const { rows } = await db.query(`UPDATE users SET deleted_at = now(), active = false, updated_at = now()
      WHERE id = $1 AND role <> 'admin' AND deleted_at IS NULL RETURNING email`, [id]);
    if (!rows.length) return (await db.query('SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL', [id])).rowCount ? { status: 409, error: 'used', message: 'adminDelete' } : null;
    await db.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    log(`${ctx.user.email} deleted user ${rows[0].email}`);
    return { ok: true };
  },
  // A new password from the admin. The user is signed out everywhere.
  'POST /api/users/password': async (q, b, ctx) => {
    const id = q.get('id');
    if (!isId(id)) return null;
    checkNewPassword(b.password);
    const { rows } = await db.query('UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING email', [id, await hashPassword(b.password)]);
    if (!rows.length) return null;
    await db.query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [id, ctx.user.token_hash]);
    log(`${ctx.user.email} set a new password for ${rows[0].email}`);
    return { ok: true };
  },

  // ── light control and lamp settings (Node-RED sends them, see tab 2 "Website commands") ──
  'GET /api/commands': async q => {
    const id = q.get('device');
    if (!isId(id)) return null;
    return (await db.query(`SELECT c.id, c.action, c.params - 'registers' AS params, c.status, c.vendor_message, c.created_at, c.sent_at, c.finished_at,
        u.name AS user_name FROM commands c LEFT JOIN users u ON u.id = c.user_id WHERE c.device_id = $1 ORDER BY c.id DESC LIMIT 20`, [id])).rows;
  },
  'POST /api/commands': async (q, b, ctx) => {
    const id = b.device_id;
    if (!Number.isInteger(id)) throw new BadRequest('device_id');
    const dev = (await db.query('SELECT id, name, imei FROM devices WHERE id = $1 AND removed_at IS NULL', [id])).rows[0];
    if (!dev) return null;
    if (!dev.imei) return { status: 409, error: 'used', message: 'noImei' };
    // One at a time: the lamp answers one command, then the next can go.
    const busy = (await db.query("SELECT 1 FROM commands WHERE device_id = $1 AND status IN ('pending', 'sent') AND created_at > now() - interval '2 minutes'", [id])).rowCount;
    if (busy) return { status: 409, error: 'used', message: 'cmdBusy' };
    let params = {};
    const hold = b.hold === true;
    switch (b.action) {
      case 'on': {
        const level = b.brightness;
        if (!Number.isInteger(level) || level < 10 || level > 100) throw new BadRequest('brightness');
        params = { brightness: level, hold }; break;
      }
      case 'off': params = { hold }; break;
      case 'auto': case 'refresh': case 'refresh_params': break;
      case 'set_params': params = await newSettings(id, b.values); break;
      default: throw new BadRequest('action');
    }
    const { rows } = await db.query('INSERT INTO commands (device_id, user_id, action, params) VALUES ($1, $2, $3, $4) RETURNING id', [id, ctx.user.id, b.action, params]);
    log(`${ctx.user.email}: ${b.action} ${dev.name} ${JSON.stringify(params.changes || params)}`);
    return { id: rows[0].id };
  },
  'GET /api/settings': async q => {
    const id = q.get('device');
    if (!isId(id)) return null;
    const row = (await db.query('SELECT registers, read_at FROM device_settings WHERE device_id = $1', [id])).rows[0];
    return { read_at: row?.read_at || null, fields: SETTINGS.map(f => ({ ...f, value: row ? fromRegister(f, row.registers[f.reg - 200]) : null })) };
  },

  // The values that can be changed, and what every lamp had when it was last read.
  'GET /api/settings/all': async () => {
    const edit = SETTINGS.filter(f => f.edit), { rows } = await db.query('SELECT device_id, registers FROM device_settings');
    return { fields: edit, lamps: Object.fromEntries(rows.map(r => [r.device_id, edit.map(f => fromRegister(f, r.registers[f.reg - 200]))])) };
  },
  // Values saved by name. Saving under a used name needs replace: true.
  'GET /api/settings/sets': async () => (await db.query('SELECT id, name, settings AS values FROM parameter_sets ORDER BY lower(name)')).rows,
  'POST /api/settings/sets': async (q, b, ctx) => {
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!name || name.length > 60) throw new BadRequest('name');
    changeSettings(SETTINGS.map(() => null), b.values);                  // only checks the values
    if (!Object.keys(b.values).length) throw new BadRequest('noChange');
    const { rows } = await db.query(`INSERT INTO parameter_sets (name, settings, updated_by) VALUES ($1, $2, $3)
      ON CONFLICT (lower(name)) DO ${b.replace === true ? 'UPDATE SET name = EXCLUDED.name, settings = EXCLUDED.settings, updated_by = EXCLUDED.updated_by, updated_at = now()' : 'NOTHING'} RETURNING id`, [name, b.values, ctx.user.id]);
    if (!rows.length) return { status: 409, error: 'used', message: 'setUsed' };
    log(`${ctx.user.email} saved parameters "${name}" ${JSON.stringify(b.values)}`);
    return { id: rows[0].id };
  },
  'DELETE /api/settings/sets': async (q, b, ctx) => {
    if (!isId(q.get('id'))) return null;
    const { rows } = await db.query('DELETE FROM parameter_sets WHERE id = $1 RETURNING name', [q.get('id')]);
    if (!rows.length) return null;
    log(`${ctx.user.email} deleted parameters "${rows[0].name}"`);
    return { ok: true };
  },
  'GET /api/settings/batch': async () => batchView(batch),
  'POST /api/settings/batch': async (q, b, ctx) => {
    if (batch && !batch.finished) return { status: 409, error: 'used', message: 'batchBusy' };
    const ids = Array.isArray(b.devices) ? [...new Set(b.devices)] : [];
    if (!ids.length || ids.length > 1000 || !ids.every(n => Number.isInteger(n) && n > 0 && n < 1e9)) throw new BadRequest('devices');
    changeSettings(SETTINGS.map(() => null), b.values);                  // only checks the values
    if (!Object.keys(b.values).length) throw new BadRequest('noChange');
    const { rows } = await db.query('SELECT id, name, is_online FROM device_status WHERE id = ANY($1) AND imei IS NOT NULL ORDER BY is_online DESC NULLS LAST, name', [ids]);
    if (!rows.length) throw new BadRequest('devices');
    if (batch && !batch.finished) return { status: 409, error: 'used', message: 'batchBusy' };
    batch = { user: { id: ctx.user.id, name: ctx.user.name, email: ctx.user.email }, at: Date.now(), values: b.values, finished: null, stop: false, halted: false, proven: false,
      lamps: rows.map(d => ({ id: d.id, name: d.name, state: 'waiting' })) };
    log(`${ctx.user.email}: settings batch, ${rows.length} lamps ${JSON.stringify(b.values)}`);
    runBatch(batch).catch(e => { log('settings batch:', e.message); batch.finished = Date.now(); });
    return batchView(batch);
  },
  // Lamps that have started finish their check, the others are left as they are.
  'POST /api/settings/stop': async (q, b, ctx) => {
    if (batch && !batch.finished) { batch.stop = true; log(`${ctx.user.email}: settings batch stopped`); }
    return batchView(batch);
  },

  // ── repair orders ──
  'GET /api/repairs': async () => (await db.query(REPAIRS)).rows,
  'GET /api/repairs/rules': async () => repairRules(),
  // Used for new orders and when an order rises a level; dates already given stay.
  'PUT /api/repairs/rules': async (q, b, ctx) => {
    const { color1, color2, color3 } = await repairRules(), values = checkRules({ color1, color2, color3, ...b });   // a page opened before the colours existed sends none
    await db.query(`UPDATE repair_rules SET ${RULE_FIELDS.map((k, i) => `${k} = $${i + 1}`).join(', ')}, updated_at = now(), updated_by = $${RULE_FIELDS.length + 1}`, [...values, ctx.user.id]);
    log(`${ctx.user.email} set the repair conditions: ${RULE_FIELDS.map((k, i) => `${k}=${values[i]}`).join(' ')}`);
    return repairRules();
  },
  // Moves an order one step on: order -> checkin -> repair -> accept -> done. "from" is the step the person saw,
  // so two people pressing at once do not skip a step.
  'POST /api/repairs/next': async (q, b, ctx) => {
    if (!Number.isInteger(b.id)) throw new BadRequest('id');
    const o = (await db.query('SELECT id, status FROM repair_orders WHERE id = $1', [b.id])).rows[0];
    if (!o) return null;
    const next = STATUSES[STATUSES.indexOf(o.status) + 1];
    if (o.status !== b.from || !next) return { status: 409, error: 'used', message: 'orderMoved' };
    if (next === 'done' && (await db.query('SELECT 1 FROM faults WHERE repair_order_id = $1 AND cleared_at IS NULL', [o.id])).rowCount)
      return { status: 409, error: 'used', message: 'stillFaulty' };
    const { rowCount } = await db.query('UPDATE repair_orders SET status = $2, updated_by = $3 WHERE id = $1 AND status = $4', [o.id, next, ctx.user.id, o.status]);
    if (!rowCount) return { status: 409, error: 'used', message: 'orderMoved' };
    log(`${ctx.user.email}: repair order RO-${o.id} ${next}`);
    return { moved: next };
  },

  // ── lights ──
  'GET /api/devices': async () => ({ devices: (await db.query(`SELECT *, round((${LEVEL})::numeric)::int AS battery_level FROM device_status ORDER BY name`)).rows }),
  'GET /api/areas': async () => (await db.query('SELECT name FROM areas ORDER BY name')).rows.map(r => r.name),
  'GET /api/history': async q => {
    const h = historyQuery(q);
    return h && (await db.query(...h)).rows;
  },
  'GET /api/energy': async q => { const sql = pick(ENERGY, q.get('period')); return sql ? (await db.query(sql)).rows : null; },
  'GET /api/alarms': async q => {
    const imei = q.get('imei');
    return /^\d{15}$/.test(imei || '') ? (await db.query('SELECT at, event, detail FROM alarm_events WHERE imei = $1 ORDER BY at DESC LIMIT 50', [imei])).rows : null;
  },
  'POST /api/devices': async (q, body) => {
    const f = await lampFields(body, true);
    const { rows } = await db.query(`INSERT INTO devices (${COLS.join(', ')}, edited_at) VALUES (${COLS.map((_, i) => '$' + (i + 1)).join(', ')}, now()) RETURNING id`, COLS.map(c => f[c]));
    log(`added ${f.name}`);
    return { id: rows[0].id };
  },
  'PUT /api/devices': async (q, body) => {
    const id = q.get('id');
    if (!isId(id)) return null;
    const f = await lampFields(body, false);
    const { rowCount } = await db.query(`UPDATE devices SET ${EDIT_SET}, edited_at = now() WHERE id = $1 AND removed_at IS NULL`, [id, ...EDIT_COLS.map(c => f[c])]);
    if (rowCount) log(`edited ${f.name}`);
    return rowCount ? { id: +id } : null;
  },
  // History is kept: the lamp is only hidden. Its serial or IMEI can be used again after clearing removed_at.
  'DELETE /api/devices': async q => {
    const id = q.get('id');
    if (!isId(id)) return null;
    const { rows } = await db.query('UPDATE devices SET removed_at = now(), edited_at = now() WHERE id = $1 AND removed_at IS NULL RETURNING name', [id]);
    if (rows.length) log(`removed ${rows[0].name}`);
    return rows.length ? { id: +id } : null;
  },
};

// Database errors the person can fix in the form.
const DB_MESSAGES = {
  devices_serial_key: 'serialUsed', devices_imei_key: 'imeiUsed', devices_active_name: 'nameUsed', users_email_key: 'emailUsed',
};

// ─── HTTP ────────────────────────────────────────────────────────────────────
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp' };
const FILES = new Map();

async function readBody(req) {
  let size = 0; const parts = [];
  for await (const c of req) { size += c.length; if (size > 20000) throw new BadRequest('too large'); parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); } catch { throw new BadRequest('json'); }
}

const server = http.createServer(async (req, res) => {
  const send = (status, body, type = 'application/json') => {
    // Other sites get the domain only, never the page: OpenStreetMap and Google Maps need it to accept us.
    res.writeHead(status, { 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY', 'Content-Type': type + (type.startsWith('image/') ? '' : '; charset=utf-8'), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  };
  // Only the allowed host names: stops other websites from reading or changing the data through the browser.
  if (!ALLOWED_HOSTS.includes(req.headers.host)) return send(403, '{"error":"not allowed from this address"}');
  const url = new URL(req.url, 'http://localhost');
  try {
    const route = `${req.method} ${url.pathname}`;
    if (Object.hasOwn(api, route)) {
      let body;
      if (req.method !== 'GET') {
        // A change must come from this website's own page, as JSON.
        const origin = req.headers.origin;
        if (origin && !ALLOWED_HOSTS.includes(origin.replace(/^https?:\/\//, ''))) return send(403, '{"error":"wrong origin"}');
        if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return send(415, '{"error":"send JSON"}');
        body = await readBody(req);
      }
      const ctx = { req, user: await sessionUser(req), cookie: null };
      if (!PUBLIC.has(route) && !ctx.user) return send(401, '{"error":"signIn"}');
      if (ADMIN.has(route) && ctx.user.role !== 'admin') return send(403, '{"error":"adminOnly"}');
      if (OPERATOR.has(route) && !['admin', 'operator'].includes(ctx.user.role)) return send(403, '{"error":"operatorOnly"}');
      const data = await api[route](url.searchParams, body, ctx);
      if (ctx.cookie) res.setHeader('Set-Cookie', ctx.cookie);
      if (data?.status) { const { status, ...rest } = data; return send(status, JSON.stringify(rest)); }
      return data ? send(200, JSON.stringify(data)) : send(req.method === 'GET' ? 400 : 404, '{"error":"not found"}');
    }
    if (req.method !== 'GET') return send(405, '{"error":"method not allowed"}');
    const file = FILES.get(url.pathname === '/' ? '/index.html' : url.pathname);
    return file ? send(200, await fs.readFile(file), TYPES[path.extname(file)]) : send(404, '{"error":"not found"}');
  } catch (e) {
    if (e instanceof BadRequest) return send(400, JSON.stringify({ error: 'bad', field: e.message }));
    if (DB_MESSAGES[e.constraint]) return send(409, JSON.stringify({ error: 'used', message: DB_MESSAGES[e.constraint] }));
    if (/^(22|23)/.test(e.code || '')) return send(400, JSON.stringify({ error: 'bad', field: e.message }));
    log('web:', e.message || e.code);
    send(503, '{"error":"the database does not answer"}');
  }
});

(async () => {
  const dir = path.join(__dirname, 'public');
  for (const f of await fs.readdir(dir)) FILES.set('/' + f, path.join(dir, f));
  server.listen(+PORT, LISTEN, () => log(`Open http://localhost:${PORT}`));
  syncRepairs();
  setInterval(syncRepairs, 5 * 60e3).unref();
})();
