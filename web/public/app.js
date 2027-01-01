// SolarStreetLink website for CPRU, the same as the SolarStreetLink draft. Every value comes from PostgreSQL through server.js;
// lamps can be added, edited and removed. Lamp reports are saved by Node-RED.
(() => {
  const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const store = { get: (k, d) => { try { return localStorage.getItem('solar.' + k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('solar.' + k, v); } catch {} } };
  const state = { lang: store.get('lang', 'en'), theme: store.get('theme', 'auto'), q: '', area: '', status: '', page: 1, period: 'week', level: 0, done: false };
  const PAGE = 10, TZ = 'Asia/Bangkok';
  const t = (k, v = {}) => { const s = STRINGS[k]?.[state.lang === 'th' ? 1 : 0] ?? k;   // a missing text shows its key, never breaks the page
    return typeof s === 'string' ? s.replace(/\{(\w+)\}/g, (_, n) => v[n]) : s; };
  const loc = () => (state.lang === 'th' ? 'th-TH' : 'en-GB');
  const num = (v, d = 0) => (v === null || v === undefined ? '–' : v.toLocaleString(loc(), { minimumFractionDigits: d, maximumFractionDigits: d }));
  const unit = (v, d, u) => (v === null || v === undefined ? '–' : `${num(v, d)} ${u}`);
  const date = (ts, o) => new Date(ts).toLocaleString(loc(), { timeZone: TZ, ...o });
  const ago = ts => {
    if (!ts) return t('noData');
    const m = Math.round((ts - Date.now()) / 60e3), f = new Intl.RelativeTimeFormat(loc(), { numeric: 'auto' });
    return m > -60 ? f.format(Math.min(m, 0), 'minute') : m > -1440 ? f.format(Math.round(m / 60), 'hour') : f.format(Math.round(m / 1440), 'day');
  };
  const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  const applyTheme = () => { document.documentElement.dataset.theme = state.theme === 'auto' ? (darkQuery.matches ? 'dark' : 'light') : state.theme; };

  const PATHS = {
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    dashboard: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
    devices: '<path d="M9 18h6M10 21h4M8.5 14.5A6 6 0 1 1 15.5 14.5c-.8.7-.9 1.5-.9 1.5H9.4s-.1-.8-.9-1.5z"/>',
    analytics: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
    repairs: '<path d="M14.500 6.500a4.500 4.500 0 0 1 5.800-4l-2.800 2.800.4 2.200 2.200.4L22 6a4.500 4.500 0 0 1-6 5.200L7.500 20a2.100 2.100 0 0 1-3-3L13 8.500a4.500 4.500 0 0 1 1.500-2z"/>',
    settings: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="3"/><circle cx="8" cy="17" r="3"/>',
    details: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a5.5 5.5 0 0 1 3.5 6"/>',
    account: '<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="10" r="3.2"/><path d="M5.8 19a6.6 6.6 0 0 1 12.4 0"/>',
    signout: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 8l-4 4 4 4M6 12h10"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', cross: '<path d="M6 6l12 12M18 6L6 18"/>',
    // Device list actions, as in the SolarStreetLink draft
    adjust: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18M12 8h7.9M12 12h9M12 16h7.9"/>',
    edit: '<path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14-4.5L3 9M3 4v5h5M4 13a8 8 0 0 0 14 4.5l3-2.5M21 20v-5h-5"/>',
    del: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
    wait: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.500V12l3 2"/>',
    battery: '<rect x="3" y="8" width="15" height="9" rx="2"/><path d="M21 11v3M6.500 11v3M10 11v3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
  };
  const icon = n => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${PATHS[n]}</svg>`;

  // ---------- Data ----------
  let devices = null, orders = [], rules = null, serverOk = true, lastJson = '', user = null, firstRun = false;
  const isAdmin = () => user?.role === 'admin';
  const canControl = () => ['admin', 'operator'].includes(user?.role);   // viewer: monitor only
  // Signed out (session ended, switched off by an admin): back to the sign-in page.
  const signedOut = () => { user = null; devices = null; orders = []; lastJson = ''; if (dlg.open) dlg.close(); render(); };
  const getJson = async url => {
    const r = await fetch(url);
    if (r.status === 401) { signedOut(); throw new Error('signIn'); }
    if (!r.ok) throw new Error(url + ' ' + r.status);
    return r.json();
  };
  // Changes: the answer's JSON is returned, also for refusals, so the form can say what was wrong.
  const sendJson = async (method, url, body) => {
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && data.error === 'signIn') signedOut();
    return { ok: r.ok, status: r.status, ...data };
  };
  const toast = (m, ms = 3500) => { const el = $('#toast'); (dlg.open ? dlg : document.body).append(el); el.textContent = m; el.classList.add('show'); clearTimeout(toast.id); toast.id = setTimeout(() => el.classList.remove('show'), ms); };
  const ONLINE_FOR_MS = 65 * 60e3;
  const toDevice = d => {
    const updated = d.last_report_at ? +new Date(d.last_report_at) : null;
    return {
      ...d, zone: d.area || '', updated,
      state: !updated ? 'wait' : d.is_online && Date.now() - updated <= ONLINE_FOR_MS ? 'on' : 'off',
      warnings: names => names.filter((_, i) => (d.warning_flags >> i) & 1),
    };
  };
  // Repair orders come from server.js, which opens and raises them from the faults (see syncRepairs there).
  const toOrder = o => ({ ...o, code: 'RO-' + String(o.id).padStart(3, '0'), due: +new Date(o.due_at), open: o.lights.filter(l => !l.cleared) });
  async function load() {
    if (!user) return false;
    const before = serverOk;
    try {
      const [data, rep, ru] = await Promise.all([getJson('/api/devices'), getJson('/api/repairs'), getJson('/api/repairs/rules')]);
      serverOk = true;
      // last_checked_at changes with every message, also when nothing else did
      const json = JSON.stringify([data.devices, rep, ru], (k, v) => (k === 'last_checked_at' ? undefined : v));
      if (json !== lastJson) { lastJson = json; devices = data.devices.map(toDevice); orders = rep.map(toOrder); rules = ru; levelColors(); return true; }
      const recalculated = data.devices.map(toDevice);
      if (devices && recalculated.some((d, i) => d.state !== devices[i]?.state)) { devices = recalculated; return true; }
    } catch (e) { if (e.message === 'signIn') return false; serverOk = false; }
    return before !== serverOk;
  }

  const STATES = { on: ['online', 'check'], off: ['offline', 'cross'], wait: ['noData', ''] };
  const badge = d => { const [k, i] = STATES[d.state]; return `<span class="badge ${d.state}">${i ? icon(i) : ''}${t(k)}</span>`; };
  const areaName = z => z || t('noArea');
  const zones = () => [...new Set(devices.map(d => d.zone))].sort((a, b) => !a - !b || a.localeCompare(b, 'en', { numeric: true }));
  const byName = (a, b) => a.name.localeCompare(b.name, 'en', { numeric: true });
  // MQTT lamps send 0-31, the vendor 1-4.

  // ---------- Dialogs ----------
  const dlg = $('#dialog');
  let stale = false;
  function openDialog(title, body, actions = '', wide = true) {
    dlg.className = wide ? 'wide' : '';
    document.body.append($('#toast'));                                       // keep it when the content is replaced
    dlg.innerHTML = `<header><h2 id="dialog-title">${esc(title)}</h2><button class="icon-btn" data-close aria-label="${t('close')}">${icon('cross')}</button></header><div class="dialog-body">${body}</div><footer>${actions}<button class="btn${actions.includes('primary') ? '' : ' primary'}" data-close>${t('close')}</button></footer>`;
    $$('[data-close]', dlg).forEach(b => (b.onclick = () => dlg.close()));
    if (!dlg.open) dlg.showModal();
  }
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => { document.body.append($('#tip'), $('#toast')); dlg.innerHTML = ''; clearCharts(); if (stale) refresh(); });

  // The serial number is the lamp's identity. Pages show its last 8 characters; search and the add form use all 32.
  const sn = d => (d.serial || '').slice(-8);

  // Battery in the list. ≈ marks a level that server.js estimates from the voltage. The measured volts are in the details.
  const batCell = d => {
    const p = d.battery_percent ?? d.battery_level, own = d.battery_percent !== null;
    return p === null ? '–' : `<span class="meter ${p < 30 ? 'low' : ''}"><i style="width:${p}%"></i></span><span${own ? '' : ` title="${t('batLevel')}"`}>${own ? '' : '≈ '}${p}%</span>`;
  };

  // Device details, laid out as in the draft. Light control and lamp settings have their own dialogs (row buttons).
  function details(d) {
    const row = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
    const card = (h, c) => `<section class="mini"><h3>${h}</h3><dl>${c}</dl></section>`;
    const trio = p => row(t('voltage'), unit(d[p + '_voltage'], 2, 'V')) + row(t('current'), unit(d[p + '_current_ma'], 0, 'mA')) + row(t('power'), unit(d[p + '_power'], 1, 'W'));
    const has = d.battery_voltage !== null, warn = d.warnings(t('warnNames'));
    openDialog(d.name, `<div class="mini-grid">
      ${card(t('info'), row(t('status'), badge(d)) + row(t('area'), esc(areaName(d.zone))) + row(t('sn'), d.serial ? `<span class="mono" title="${esc(d.serial)}">${esc(sn(d))}</span>` : t('missing')) + row('IMEI', d.imei ? esc(d.imei) : t('missing'))
        + row(t('updated'), d.updated ? `<span title="${date(d.updated)}">${ago(d.updated)}</span>` : t('noData')) + row(t('signal'), d.state === 'on' ? num(d.signal_strength) : '–')
        + (has ? row(t('warningsH'), warn.length ? warn.map(esc).join('<br>') : t('noWarnings')) : ''))}
      ${has ? card(t('battery'), (d.battery_percent === null ? '' : row(t('level'), d.battery_percent + '%')) + trio('battery')) + card(t('solar'), trio('solar'))
        + card(t('light'), row(t('state'), t('states')[d.controller_status] ?? '–') + trio('led'))
        + card(t('temp'), row(t('outer'), unit(d.outer_temperature, 0, '°C')) + row(t('inner'), unit(d.inner_temperature, 0, '°C')))
        + card(t('runtime'), row(t('chargeToday'), unit(d.charge_capacity, 0, 'Wh')) + row(t('dischargeToday'), unit(d.discharge_capacity, 0, 'Wh')) + row(t('runDays'), num(d.run_day))) : ''}
      ${card(t('location'), d.latitude === null ? row(t('lat') + ' / ' + t('lng'), t('missing')) : row(t('lat'), d.latitude) + row(t('lng'), d.longitude) + `<div><a target="_blank" rel="noopener" href="${esc(d.map_url)}">${t('openMap')}</a></div>`)}
      ${d.note || d.edited_at ? card(t('noteH'), (d.note ? `<p class="note">${esc(d.note)}</p>` : '') + (d.edited_at ? row(t('editedAt'), date(d.edited_at, { dateStyle: 'medium', timeStyle: 'short' })) : '')) : ''}
      ${d.imei ? `<section class="mini"><h3>${t('alarmsH')}</h3><div id="alarms"><p class="empty">${t('loading')}</p></div></section>` : ''}
      </div>`, (d.imei ? `<button class="btn primary" id="adj" ${canControl() ? '' : `disabled title="${t('operatorOnly')}"`}>${t('adjust')}</button>` : '') + (isAdmin() ? `<button class="btn" id="edit">${t('uEdit')}</button>` : '') + (has ? `<button class="btn" id="graphs">${t('history')}</button>` : ''));
    if (has) $('#graphs').onclick = () => graphs(d);
    if (isAdmin()) $('#edit').onclick = () => lampDialog(d);
    if (d.imei) $('#adj').onclick = () => controlDialog(d);
    if (d.imei) getJson('/api/alarms?imei=' + d.imei).then(list => {
      const box = $('#alarms');
      if (!box) return;
      box.innerHTML = list.length ? `<ul class="alarms">${list.map(a => `<li><span class="badge ${a.event === 'offline' || a.event === 'warning' ? 'off' : 'on'}">${esc(t('ev_' + a.event))}</span> ${a.event === 'warning' || a.event === 'cleared' ? esc(a.detail || '') : ''}<small>${date(a.at, { dateStyle: 'medium', timeStyle: 'short' })}</small></li>`).join('')}</ul>` : `<p class="empty">${t('noAlarms')}</p>`;
    }).catch(() => { const box = $('#alarms'); if (box) box.innerHTML = `<p class="notice">${t('liveNoServer')}</p>`; });
  }

  // Adjust light: turn on, turn off, dim or back to the lamp's own schedule. Node-RED sends it over MQTT.
  // The window itself shows what happened to the command. Nothing is chosen at first, so one click cannot switch a light.
  function controlDialog(d) {
    let style = '', busy = false, again = false;
    const label = (s, power) => (s === 'dim' ? t('dimTo', { n: power }) : t({ on: 'cmdOn', off: 'cmdOff', auto: 'cmdAuto' }[s] || 'send'));
    openDialog(`${t('adjust')}: ${d.name}`, `<div class="adj">
      <p class="last">${t('lastReport')}: ${d.updated ? `<b>${t(d.is_lighting ? 'turnOn' : 'turnOff')}</b>, <span title="${date(d.updated)}">${ago(d.updated)}</span>` : t('noData')}</p>
      ${d.state === 'on' ? '' : `<p class="notice">${t('offWarnLive')}</p>`}
      <div class="segment" role="group" aria-label="${t('light')}">${[['on', 'cmdOn'], ['off', 'cmdOff'], ['dim', 'dim'], ['auto', 'cmdAuto']].map(([s, k]) => `<button data-style="${s}">${t(k)}</button>`).join('')}</div>
      <div class="adj-more">
        <p class="sub" id="adj-hint"></p>
        <label class="field" id="power-field"><span>${t('brightness')}: <output id="pv"></output></span><input type="range" id="power" min="10" max="90" step="10" value="50"></label>
        <fieldset class="how-long" id="how-long"><legend>${t('howLong')}</legend>
          <label><input type="radio" name="hold" value="" checked> ${t('hold5')}</label>
          <label><input type="radio" name="hold" value="1"> ${t('holdKeep')}</label></fieldset>
      </div>
      <div class="cmd-box"><p id="cmd-state" role="status" data-lamp="${d.id}"></p><p id="cmd-err" role="alert"></p></div></div>`,
      `<button class="btn primary" id="ok">${t('send')}</button>`, false);
    const box = $('#cmd-state'), ok = $('#ok'), power = $('#power');
    const say = (text, look = '') => { box.textContent = look === 'bad' ? '' : text; box.className = look; $('#cmd-err').textContent = look === 'bad' ? text : ''; };
    const sync = () => {
      $$('[data-style]', dlg).forEach(b => { b.setAttribute('aria-pressed', b.dataset.style === style); b.disabled = busy; });
      $('#power-field').hidden = style !== 'dim';
      $('#how-long').hidden = !style || style === 'auto';
      $('#how-long').disabled = power.disabled = busy;
      $('#adj-hint').textContent = style === 'auto' ? t('autoHint') : style ? '' : t('chooseHint');
      $('#pv').textContent = power.value + '%'; power.setAttribute('aria-valuetext', power.value + '%');
      ok.textContent = again ? t('tryAgain') : label(style, power.value);
      ok.disabled = busy || !style || !canControl();
    };
    const change = () => { again = false; say(''); sync(); };
    // Waits for the lamp's answer to one command and shows it here, or as a message when this window was closed.
    const follow = async (id, name) => {
      busy = true; say(t('cmdWaiting', { a: name }), 'wait'); sync();
      const c = await lampAnswer(d, id);
      if (!box.isConnected) return;
      busy = false; again = c?.status !== 'confirmed' && !!style;
      say(c?.status === 'confirmed' ? t('cmdAccepted', { a: name }) : answerText(c), c?.status === 'confirmed' ? 'good' : 'bad');
      sync();
      if (style) ok.focus();
    };
    $$('[data-style]', dlg).forEach(b => (b.onclick = () => { style = b.dataset.style; change(); }));
    power.oninput = change; $('#how-long').onchange = change;
    sync();
    $('[data-style]', dlg).focus();
    ok.onclick = async () => {
      const body = { device_id: d.id, action: style === 'dim' ? 'on' : style }, name = label(style, power.value);
      if (style !== 'auto') body.hold = !!$('[name=hold]:checked', dlg).value;
      if (body.action === 'on') body.brightness = style === 'dim' ? +power.value : 100;
      busy = true; say(t('cmdSending'), 'wait'); sync();
      const r = await sendJson('POST', '/api/commands', body).catch(() => ({ ok: false }));
      if (r.ok) return follow(r.id, name);
      if (!box.isConnected) return;
      busy = false; say(sendError(r), 'bad'); sync(); ok.focus();
    };
    // Opened again while the lamp still has a command to answer: keep showing that one.
    getJson('/api/commands?device=' + d.id).then(([c]) => {
      if (!box.isConnected || busy || !c || !['pending', 'sent'].includes(c.status) || Date.now() - new Date(c.created_at) > 12e4) return;
      follow(c.id, c.action === 'on' && c.params?.brightness < 100 ? label('dim', c.params.brightness) : ['on', 'off', 'auto'].includes(c.action) ? label(c.action) : t('cmdOther'));
    }).catch(() => {});
  }

  // Add (d empty) or edit one lamp. Every field of the devices table that a person keeps up to date.
  async function lampDialog(d) {
    const v = d || {};
    let areas = [];
    try { areas = await getJson('/api/areas'); } catch {}
    const field = (k, label, attrs = '', help = '') => `<label class="field"><span>${label}</span><input name="${k}" value="${esc(v[k] ?? '')}" autocomplete="off" spellcheck="false" ${attrs}>${help ? `<small>${help}</small>` : ''}<small class="error" data-err="${k}"></small></label>`;
    openDialog(t(d ? 'editLamp' : 'addLamp'), `<form id="lamp" novalidate><div class="form-grid">
      ${field('name', t('name'), 'required maxlength="60"')}
      <label class="field"><span>${t('area')}</span><input name="area" list="area-list" value="${esc(v.zone || '')}" maxlength="40" autocomplete="off"><datalist id="area-list">${areas.map(a => `<option value="${esc(a)}">`).join('')}</datalist><small>${t('areaHelp')}</small></label>
      ${d ? `<label class="field"><span>${t('serial')}</span><input value="${esc(sn(d))}" title="${esc(d.serial)}" readonly class="mono"><small>${t('serialLocked')}</small></label>` : field('serial', t('serial'), 'required maxlength="32" class="mono"', t('serialHelp32'))}
      ${v.imei ? '' : field('imei', 'IMEI', 'inputmode="numeric" maxlength="15" class="mono"', t('imeiHelp'))}
      ${field('latitude', t('lat'), 'inputmode="decimal"')}
      ${field('longitude', t('lng'), 'inputmode="decimal"', t('coordHelp'))}
      <label class="field wide"><span>${t('noteH')}</span><textarea name="note" rows="3" maxlength="1000">${esc(v.note || '')}</textarea></label>
      </div><p class="error" id="form-err"></p></form>`, `<button class="btn primary" form="lamp" id="ok">${t(d ? 'saveLamp' : 'addLamp')}</button>`);
    const f = $('#lamp'), el = n => f.elements[n];
    el('name').focus();
    f.onsubmit = async e => {
      e.preventDefault();
      $$('[data-err]', f).forEach(x => (x.textContent = '')); $('#form-err').textContent = '';
      const val = Object.fromEntries(new FormData(f));
      const errs = {};
      if (!val.name.trim()) errs.name = t('required');
      if (!d && !val.serial.trim()) errs.serial = t('required');
      else if (!d && !/^[A-Za-z0-9]{32}$/.test(val.serial.trim())) errs.serial = t('serialBad', { n: val.serial.trim().length });
      if (val.imei && !/^\d{15}$/.test(val.imei.trim())) errs.imei = t('imeiBad');
      const lat = val.latitude.trim(), lng = val.longitude.trim();
      if ((lat === '') !== (lng === '') || (lat && !(Math.abs(+lat) <= 90)) || (lng && !(Math.abs(+lng) <= 180))) errs.longitude = t('coordBad');
      const first = Object.keys(errs)[0];
      if (first) { for (const k in errs) $(`[data-err="${k}"]`, f).textContent = errs[k]; return el(first).focus(); }
      $('#ok').disabled = true;
      const r = d ? await sendJson('PUT', '/api/devices?id=' + d.id, val) : await sendJson('POST', '/api/devices', val).catch(() => ({ ok: false }));
      $('#ok').disabled = false;
      if (!r.ok) { $('#form-err').textContent = r.message ? t(r.message) : r.status === 400 ? t('formBad') : t('liveNoServer'); return; }
      dlg.close(); await load(); render(); toast(t(d ? 'lampSaved' : 'added', { d: val.name.trim() }));
    };
  }

  function removeDialog(d) {
    openDialog(t('delLamp'), `<p>${t('delLampAsk', { d: esc(d.name) })}</p><p class="error" id="form-err"></p>`, `<button class="btn danger" id="ok">${t('delLamp')}</button>`);
    $('#ok').onclick = async () => {
      $('#ok').disabled = true;
      const r = await sendJson('DELETE', '/api/devices?id=' + d.id).catch(() => ({ ok: false }));
      if (!r.ok) { $('#ok').disabled = false; $('#form-err').textContent = t('liveNoServer'); return; }
      dlg.close(); await load(); render(); toast(t('deleted', { d: d.name }));
    };
  }

  function graphs(d) {
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
    let span = 'hour', src = 'battery', from = new Date(Date.parse(today) - 2 * 864e5).toISOString().slice(0, 10), to = today, latest;
    openDialog(`${t('history')}: ${d.name}`, `<div class="toolbar"><div class="segment" role="group" aria-label="${t('period')}">${[['hour', 'last24'], ['week', 'last7'], ['day', 'last14'], ['month', 'last30'], ['dates', 'pickDates']].map(([u, k]) => `<button data-unit="${u}">${t(k)}</button>`).join('')}</div>
      <div class="segment" role="group" aria-label="${t('readings')}"><button data-src="battery">${t('battery')}</button><button data-src="led">${t('light')}</button><button data-src="solar">${t('solar')}</button></div>
      <div class="dates" id="dates" hidden><label>${t('dateFrom')} <input type="date" id="from" value="${from}" max="${today}"></label><label>${t('dateTo')} <input type="date" id="to" value="${to}" max="${today}"></label></div></div><div class="chart-grid" id="gg"></div>`);
    const box = $('#gg'), data = {};
    const paint = async () => {
      const picked = span === 'dates', want = picked ? `dates&from=${from}&to=${to}` : span;
      latest = want;
      $('#dates').hidden = !picked;
      $$('[data-unit]', dlg).forEach(b => b.setAttribute('aria-pressed', b.dataset.unit === span));
      $$('[data-src]', dlg).forEach(b => b.setAttribute('aria-pressed', b.dataset.src === src));
      if (picked && !(from && to && from <= to && to <= today && Date.parse(to) - Date.parse(from) < 366 * 864e5)) { box.innerHTML = `<p class="notice">${t('dateBad')}</p>`; clearCharts(); return; }
      try { data[want] ??= await getJson(`/api/history?id=${d.id}&unit=${want}`); } catch { if (want === latest) box.innerHTML = `<p class="notice">${t('liveNoServer')}</p>`; return; }
      if (!box.isConnected || want !== latest) return;               // closed or changed while loading
      const h = data[want], hour = h.length < 2 || h[1].t - h[0].t < 864e5, long = hour && h.length > 25;
      const defs = [[src + 'V', t('voltage'), 'V', 2], [src + 'Ma', t('current'), 'mA', 0], [src + 'W', t('power'), 'W', 1]];
      if (src === 'battery') defs.unshift(['level', t('batLevel'), '%', 0]);
      if (src === 'battery') defs.push(['charge', t('totalEnergy'), 'Wh', 0, [['charge', t('chargeToday')], ['discharge', t('dischargeToday')]]], ['tIn', t('temp'), '°C', 1, [['tIn', t('inner')], ['tOut', t('outer')]]]);
      box.innerHTML = defs.map(x => `<section class="mini"><h3>${x[1]} (${x[2]})</h3><div class="plot"></div></section>`).join('');
      clearCharts();
      $$('.plot', dlg).forEach((el, i) => {
        const [key, name, u, dec, lines = [[key, name]]] = defs[i];
        chart(el, { type: 'line', title: name, unit: u, height: 150, tableLabel: t('table'), empty: t('noReadings'), zero: !/V$|^t/.test(key), max: key === 'level' ? 100 : undefined, format: v => num(v, dec),
          labels: h.map(r => date(r.t, long ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : hour ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' })),
          longLabels: h.map(r => date(r.t, hour ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { weekday: 'short', day: 'numeric', month: 'short' })),
          series: lines.map(([k, n], j) => ({ name: n, color: css(`--series-${j + 1}`), values: h.map(r => r[k]) })) });
      });
    };
    $$('[data-unit]', dlg).forEach(b => (b.onclick = () => { span = b.dataset.unit; paint(); }));
    $('#from').onchange = e => { from = e.target.value; paint(); };
    $('#to').onchange = e => { to = e.target.value; paint(); };
    $$('[data-src]', dlg).forEach(b => (b.onclick = () => { src = b.dataset.src; paint(); }));
    paint();
  }

  // ---------- Pages ----------
  const head = (k, sub, extra = '') => `<div class="page-head"><div><h1 tabindex="-1">${t(k)}</h1><p>${sub}</p></div>${extra}</div>`;
  const kpi = (label, value, href, dot = '', look = '') => `<${href ? `a href="${href}"` : 'div'} class="kpi ${look}">${look ? `<i class="kpi-icon">${icon({ all: 'devices', on: 'check', off: 'cross', wait: 'wait', lit: 'sun' }[look.slice(2)])}</i>` : ''}<span>${dot}${label}</span><strong>${value}</strong></${href ? 'a' : 'div'}>`;
  const ratio = l => { const n = s => l.filter(d => d.state === s).length; return `<div class="ratio" aria-hidden="true"><i class="r-on" style="flex:${n('on')}"></i><i class="r-off" style="flex:${n('off')}"></i><i style="flex:${n('wait')}"></i></div>`; };
  const count = s => devices.filter(d => d.state === s).length;
  // ---------- Repairs ----------
  const openOrders = () => orders.filter(o => o.status !== 'done');
  // Background colours of the levels from the settings (null = standard). The text keeps the tint but is made dark or light enough to read.
  const inkFor = hex => {
    const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    const lum = c => c.map(v => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const bg = lum(rgb), dark = bg > 0.179, ratio = c => { const l = lum(c); return (Math.max(bg, l) + 0.05) / (Math.min(bg, l) + 0.05); };
    for (let m = 0.5; ; m += 0.1) {
      const c = rgb.map(v => Math.round(dark ? v * Math.max(0, 1 - m) : v + (255 - v) * Math.min(1, m)));
      if (m >= 1 || ratio(c) >= 6) return `rgb(${c.join(', ')})`;
    }
  };
  const levelColors = () => [1, 2, 3].forEach(l => {
    const c = rules['color' + l], s = document.documentElement.style;
    if (c) { s.setProperty(`--lv${l}-bg`, c); s.setProperty(`--lv${l}-ink`, inkFor(c)); } else { s.removeProperty(`--lv${l}-bg`); s.removeProperty(`--lv${l}-ink`); }
  });
  const levelBadge = l => `<span class="badge lv${l}">${t('level' + l)}</span>`;
  const day = ts => date(ts, { day: 'numeric', month: 'short', year: 'numeric' });
  const dueText = o => (o.status === 'done' ? t('closedOn', { d: day(o.closed_at) }) : t(o.due < Date.now() ? 'overdue' : 'due', { d: day(o.due) }));
  const lightCount = o => (o.status === 'done' ? new Set(o.lights.map(l => l.id)).size : o.open.length);
  // The conditions of a level in words, from the settings (rulesDialog).
  const span = (a, b) => (a === b ? `${a}` : `${a}–${b}`);
  const one = s => s.replace(/(^|\s)1 ((?:working )?(?:day|light))s\b/, (_, a, w) => `${a}1 ${w}`);   // English: 1 day, 1 light
  const condText = (l, r = rules) => one(l === 1 ? t('cond1', { n: span(1, r.level2_from - 1) }) : l === 2 ? t('cond2', { n: span(r.level2_from, r.level3_from - 1) }) : t('cond3', { n: r.level3_from - 1 }));
  const limText = l => one(t(rules['working' + l] ? 'limWork' : 'limDays', { n: rules['days' + l] }));
  const levelTiles = tag => [1, 2, 3].map(l => {
    const n = openOrders().filter(o => o.level === l).length;
    return tag === 'a' ? `<a class="tier lv${l}" href="#/repairs?level=${l}"><b>${t('level' + l)}</b><strong>${n}</strong><span>${limText(l)}</span></a>`
      : `<button class="tier lv${l}" data-level="${l}" aria-pressed="${state.level === l}"><b>${t('level' + l)}</b><strong>${n}</strong><span>${condText(l)}</span><span>${t('act' + l)}</span><em>${limText(l)}</em></button>`;
  }).join('');
  // The three sets of conditions (admin): from how many faulty lights a level starts, and its time limit.
  function rulesDialog() {
    const STD = { 1: ['--good-soft', '--good-ink'], 2: ['--warn-soft', '--warn-ink'], 3: ['--bad-soft', '--bad-ink'] }, own = {};   // own: level -> not the standard colour
    const numIn = (k, label, min, max) => `<label class="field"><span>${label}</span><input type="number" name="${k}" value="${rules[k]}" min="${min}" max="${max}" step="1" required inputmode="numeric"><small class="error" data-err="${k}"></small></label>`;
    const set = l => `<fieldset class="rule lv${l}"><legend>${t('level' + l)}</legend>
      ${l === 1 ? `<div class="field"><span>${t('ruleLights')}</span><output id="rule1"></output></div>` : numIn(`level${l}_from`, t('ruleFrom'), l, 1000)}
      ${numIn('days' + l, t('ruleDays'), 1, 365)}
      <label class="field"><span>${t('ruleCount')}</span><select name="working${l}"><option value="">${t('ruleAll')}</option><option value="1" ${rules['working' + l] ? 'selected' : ''}>${t('ruleWork')}</option></select></label>
      <div class="field"><span>${t('ruleColor')}</span><div class="color-in"><input type="color" name="color${l}" value="${rules['color' + l] || css(STD[l][0])}" aria-label="${t('ruleColor')}: ${t('level' + l)}"><button type="button" class="btn" data-std="${l}">${t('ruleStd')}</button></div><small class="error" data-err="color${l}"></small></div>
      ${l === 2 ? `<small>${t('ruleLine')}</small>` : ''}</fieldset>`;
    openDialog(t('ruleH'), `<form id="rf" novalidate><div class="rules">${[1, 2, 3].map(set).join('')}</div><p class="foot">${t('ruleNote')}</p><p class="error" id="form-err"></p></form>`,
      `<button class="btn primary" form="rf" id="ok">${t('saveLamp')}</button>`);
    const f = $('#rf'), first = () => { const n = +f.elements.level2_from.value; $('#rule1').textContent = Number.isInteger(n) && n > 1 ? span(1, n - 1) : '–'; };
    f.elements.level2_from.oninput = first; first();
    [1, 2, 3].forEach(l => {                                       // the level's name shows the colour before it is saved
      const el = f.elements['color' + l], box = el.closest('.rule'), btn = $(`[data-std="${l}"]`, f);
      const show = o => { own[l] = o; btn.disabled = !o; box.style.setProperty(`--lv${l}-bg`, o ? el.value : `var(${STD[l][0]})`); box.style.setProperty(`--lv${l}-ink`, o ? inkFor(el.value) : `var(${STD[l][1]})`); };
      el.oninput = () => show(true);
      btn.onclick = () => { el.value = css(STD[l][0]); show(false); };
      show(!!rules['color' + l]);
    });
    const body = val => Object.fromEntries(Object.entries(val).map(([k, v]) => [k, k.startsWith('color') ? (own[k.at(-1)] ? v : null) : k.startsWith('working') ? v === '1' : v.trim() === '' ? null : Number(v)]));
    dialogForm(f, val => {
      const b = body(val), errs = {}, bad = (k, min, max) => !Number.isInteger(b[k]) || b[k] < min || b[k] > max;
      if (bad('level2_from', 2, 999)) errs.level2_from = t('ruleRange', { a: 2, b: 999 });
      else if (bad('level3_from', b.level2_from + 1, 1000)) errs.level3_from = t('ruleRange', { a: b.level2_from + 1, b: 1000 });
      for (const l of [1, 2, 3]) if (bad('days' + l, 1, 365)) errs['days' + l] = t('ruleRange', { a: 1, b: 365 });
      return errs;
    }, val => sendJson('PUT', '/api/repairs/rules', body(val)), async () => { dlg.close(); await load(); render(); toast(t('ruleSaved')); });
  }
  function orderDialog(o) {
    const when = ts => date(ts, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    openDialog(`${o.code}: ${o.area}`, `<div class="order-top">${levelBadge(o.level)}<span>${t('st_' + o.status)}</span><span>${dueText(o)}</span></div>
      <section><h3>${t('lightsH')} (${lightCount(o)})</h3><ul class="plain">${o.lights.map(l => `<li><b>${esc(l.name)}</b><span>${l.cleared ? t('fFixed', { d: when(l.cleared) }) : t(l.reason === 'lamp' ? 'fLamp' : 'fOffline')}</span></li>`).join('')}</ul></section>
      <section><h3>${t('historyH')}</h3><ul class="plain">${o.events.map(e => `<li><b>${when(e.at)}</b><span>${t('level' + e.level)} · ${t('st_' + e.status)} · ${esc(e.user || t('bySystem'))}</span></li>`).join('')}</ul></section>
      <p class="error" id="form-err"></p>`, o.status !== 'done' && canControl() ? `<button class="btn primary" id="ok">${t('go_' + o.status)}</button>` : '');
    if ($('#ok')) $('#ok').onclick = async () => {
      $('#ok').disabled = true;
      const r = await sendJson('POST', '/api/repairs/next', { id: o.id, from: o.status }).catch(() => ({ ok: false }));
      if (!r.ok) { if ($('#ok')) $('#ok').disabled = false; $('#form-err').textContent = errorText(r); return; }
      dlg.close(); await load(); render(); toast(t('moved', { id: o.code, s: t('st_' + r.moved) }));
    };
  }
  // The five buttons of each row in the device list, as in the draft: details, adjust light, lamp settings, read now, remove.
  // A button the user may not use, or that needs an IMEI the lamp does not have, is shown disabled.
  const ROW_ACTIONS = {
    details: { label: 'details', ok: () => true, run: d => details(d) },
    adjust: { label: 'adjust', ok: d => !!d.imei && canControl(), run: d => controlDialog(d) },
    edit: { label: 'edit', ok: d => !!d.imei && canControl(), run: d => settingsDialog(d) },
    refresh: { label: 'refresh', ok: d => !!d.imei && canControl(), run: async d => {
      const r = await sendJson('POST', '/api/commands', { device_id: d.id, action: 'refresh' }).catch(() => ({ ok: false }));
      toast(r.ok ? t('cmdQueued') : sendError(r));
      if (r.ok) lampAnswer(d, r.id);
    } },
    del: { label: 'del', ok: () => isAdmin(), run: d => removeDialog(d) },
  };
  const rowActions = d => Object.entries(ROW_ACTIONS).map(([a, x]) => `<button class="icon-btn ${a === 'del' ? 'red' : a === 'adjust' ? 'named' : ''}" data-act="${a}" data-id="${d.id}" title="${t(x.label)}" aria-label="${t(x.label)}: ${esc(d.name)}" ${x.ok(d) ? '' : 'disabled'}>${icon(a)}${a === 'adjust' ? `<span>${t(x.label)}</span>` : ''}</button>`).join('');
  const openButtons = main => $$('[data-open]', main).forEach(b => (b.onclick = () => details(devices.find(d => d.id === +b.dataset.open))));
  let map, mapView, repaint = null;

  // ---------- Map: Google Maps when the server has a key, otherwise (or when Google refuses the key) OpenStreetMap ----------
  const mapPoints = () => devices.filter(d => d.latitude !== null).sort((a, b) => BULB[lampLook(a)].z - BULB[lampLook(b)].z);
  const HOME = [15.93, 102.015];
  // Bulb icons: glass and base colour, outline (white if not given), extra drawing, name, and which one lies on top where lamps overlap.
  const BULB = {
    offline: { glass: '#5d6975', base: '#36414d', extra: '<path d="M6 4l12 14" stroke="#fff" stroke-width="2"/>', name: 'offline', z: 3 },
    lit: { glass: '#f5a800', base: '#8a5a00', extra: '<path d="M8.6 9.5a3.5 3.5 0 0 1 3.200-3.500" fill="none" stroke="#fff" stroke-width="1.600" stroke-linecap="round"/>', name: 'turnOn', z: 2 },
    dark: { glass: '#ffffff', base: '#4a5866', edge: '#4a5866', extra: '', name: 'turnOff', z: 1 },
    wait: { glass: '#b9c1ca', base: '#7b8794', extra: '', name: 'noData', z: 0 },
  };
  const lampLook = d => (d.state === 'on' ? (d.is_lighting ? 'lit' : 'dark') : d.state === 'off' ? 'offline' : 'wait');
  const bulbUrl = Object.fromEntries(Object.entries(BULB).map(([k, b]) => {
    const glass = 'M12 2.5a7 7 0 0 0-4.200 12.600c.7.6 1.200 1.300 1.200 2.200h6c0-.9.5-1.600 1.200-2.200A7 7 0 0 0 12 2.500z', base = 'M9.200 18.800h5.600v1.200a2.800 2.300 0 0 1-5.600 0z';
    return [k, 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24"><path d="${glass}${base}" stroke="${b.edge || '#fff'}" stroke-width="2.600" stroke-linejoin="round"/><path d="${glass}" fill="${b.glass}"/><path d="${base}" fill="${b.base}"/>${b.extra}</svg>`)];
  }));
  const bulbSize = zoom => (zoom >= 17 ? 32 : zoom >= 15 ? 25 : 18);          // smaller when far away, where the lamps are close together
  const mapKey = () => `<ul class="map-key">${['lit', 'dark', 'offline', 'wait'].map(k => `<li><img src="${bulbUrl[k]}" alt="" width="20" height="20">${t(BULB[k].name)}</li>`).join('')}</ul>`;
  const dotTitle = d => `${d.name} · ${t(BULB[lampLook(d)].name)}`;
  const openLamp = id => { const d = devices?.find(x => x.id === id); if (d) details(d); };

  // Every new google.maps.Map is billed as one map load, so there is a single one per visit: it is kept when the page
  // changes and only its dots are updated.
  let gmap = null, googleLoad = null, googleOff = false;
  const loadGoogle = () => (googleLoad ??= new Promise((ok, no) => {
    window.googleMapsReady = ok;
    window.gm_authFailure = () => { googleOff = true; gmap = null; no(new Error('Google Maps refused the key')); if ($('#map')) { $('#map').replaceChildren(); drawMap(); } };
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(user.map_key)}&v=quarterly&loading=async&callback=googleMapsReady&auth_referrer_policy=origin&region=TH&language=${state.lang}`;
    s.onerror = () => no(new Error('Google Maps did not load'));
    document.head.append(s);
  }));
  function googleMap(el) {
    const G = google.maps, theme = document.documentElement.dataset.theme === 'dark' ? 'DARK' : 'LIGHT', pts = mapPoints();
    if (gmap?.theme !== theme) {                                     // Google sets the colours only when a map is made
      const old = gmap?.map, div = document.createElement('div');
      el.replaceChildren(div);                                       // on the page first, so Google knows its size
      gmap = { theme, div, dots: new Map(), map: new G.Map(div, {
        colorScheme: theme, center: old?.getCenter() || { lat: HOME[0], lng: HOME[1] }, zoom: old?.getZoom() || 14, mapTypeId: old?.getMapTypeId() || 'roadmap',
        gestureHandling: 'cooperative', mapTypeControl: true, mapTypeControlOptions: { style: el.offsetWidth < 360 ? 2 : 0 },   // 2: a menu, where two buttons do not fit
        streetViewControl: true, fullscreenControl: true, clickableIcons: false }) };
      gmap.map.addListener('zoom_changed', () => { if (gmap && devices && $('#map') === gmap.div.parentNode) googleDots(); });
      if (!old && pts.length) { const b = new G.LatLngBounds(); pts.forEach(d => b.extend({ lat: d.latitude, lng: d.longitude })); gmap.fit = b; }
    }
    if (gmap.div.parentNode !== el) el.replaceChildren(gmap.div);
    if (gmap.fit) { gmap.map.fitBounds(gmap.fit, 18); gmap.fit = null; }
    googleDots();
  }
  function googleDots() {
    const G = google.maps, seen = new Set(), size = bulbSize(gmap.map.getZoom());
    mapPoints().forEach(d => {
      seen.add(d.id);
      const kind = lampLook(d), look = [d.latitude, d.longitude, kind, size, dotTitle(d)].join('|'), had = gmap.dots.get(d.id);
      if (had?.look === look) return;
      const o = { position: { lat: d.latitude, lng: d.longitude }, title: dotTitle(d), zIndex: BULB[kind].z,
        icon: { url: bulbUrl[kind], scaledSize: new G.Size(size, size), anchor: new G.Point(size / 2, size / 2) } };
      if (had) { had.dot.setOptions(o); had.look = look; return; }
      const dot = new G.Marker({ ...o, map: gmap.map });
      dot.addListener('click', () => openLamp(d.id));
      gmap.dots.set(d.id, { dot, look });
    });
    gmap.dots.forEach((x, id) => { if (!seen.has(id)) { x.dot.setMap(null); gmap.dots.delete(id); } });
  }
  function osmMap(el) {
    if (!window.L) { el.innerHTML = `<p class="empty">${t('mapFail')}</p>`; return; }
    if (!map) {
      const pts = mapPoints();
      map = L.map(el, { scrollWheelZoom: false });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
      if (mapView) map.setView(mapView.center, mapView.zoom);
      else if (pts.length) map.fitBounds(pts.map(d => [d.latitude, d.longitude]), { padding: [18, 18] });
      else map.setView(HOME, 14);
      map.dots = L.layerGroup().addTo(map);
      map.on('zoomend', () => { if (map && devices) osmMap(el); });
    }
    map.dots.clearLayers();
    const size = bulbSize(map.getZoom());
    mapPoints().forEach(d => L.marker([d.latitude, d.longitude], { icon: L.icon({ iconUrl: bulbUrl[lampLook(d)], iconSize: [size, size] }), zIndexOffset: BULB[lampLook(d)].z * 1000, alt: dotTitle(d) }).addTo(map.dots)
      .bindTooltip(esc(dotTitle(d))).on('click', () => openLamp(d.id)));
  }
  function drawMap() {
    const el = $('#map');
    if (!el || !user) return;
    if (googleOff || !user.map_key) return osmMap(el);
    if (window.google?.maps?.Map) return googleMap(el);
    loadGoogle().then(drawMap, e => { console.warn(e.message); googleOff = true; if (!map) drawMap(); });
  }

  const pages = {
    dashboard(main) {
      const html = () => {
        const lit = devices.filter(d => d.state === 'on' && d.is_lighting).length, miss = devices.filter(d => d.latitude === null).length;
        const attn = [...devices.filter(d => d.state === 'off').map(d => [d, badge(d), ago(d.updated)]),
          ...devices.filter(d => d.state === 'on' && d.warning_flags).map(d => [d, `<span class="badge warn">${esc(d.warnings(t('warnNames'))[0])}</span>`, unit(d.battery_voltage, 2, 'V')])];
        return `<div class="hero">${head('dashboard', t('dashSub'))}${ART.strip()}</div>
          <div class="kpis five">${kpi(t('total'), num(devices.length), '#/devices?', '', 'k-all')}${kpi(t('online'), num(count('on')), '#/devices?status=on', '', 'k-on')}${kpi(t('offline'), num(count('off')), '#/devices?status=off', '', 'k-off')}${kpi(t('noData'), num(count('wait')), '#/devices?status=wait', '', 'k-wait')}${kpi(t('lit'), num(lit), '', '', 'k-lit')}</div>
          <section class="card"><h2>${t('repOpen')}</h2><div class="tiers">${levelTiles('a')}</div></section>
          <div class="dash">
            <section class="card map-card"><h2>${t('locations')}</h2><div id="map"></div>${mapKey()}${miss ? `<p class="foot">${t('noCoords', { n: miss })}</p>` : ''}</section>
            <section class="card"><h2>${t('attention')}</h2>${attn.length ? `<ul class="attn">${attn.map(([d, b, x]) => `<li><button data-open="${d.id}"><span>${esc(d.name)}</span>${b}<small>${x}</small></button></li>`).join('')}</ul>` : `<p>${t(count('on') ? 'reportingGood' : 'noReports')}</p>`}</section>
          </div>
          <section class="card"><h2>${t('byArea')}</h2><div class="areas">${zones().map(z => { const l = devices.filter(d => d.zone === z); return `<a href="#/devices?area=${encodeURIComponent(z || '-')}"><span>${esc(areaName(z))}</span><b>${l.filter(d => d.state === 'on').length}/${l.length}</b>${ratio(l)}</a>`; }).join('')}</div></section>`;
      };
      main.innerHTML = html();
      openButtons(main);
      drawMap();
      // New data: everything but the map is replaced, so the map keeps its place, zoom and full screen.
      repaint = () => {
        const fresh = document.createElement('div');
        fresh.innerHTML = html();
        [...fresh.children].forEach((n, i) => { if (!n.matches('.dash')) main.children[i].replaceWith(n); });
        const [mapCard, side] = $('.dash', main).children, [newMapCard, newSide] = $('.dash', fresh).children;
        side.replaceWith(newSide);
        $('.foot', mapCard)?.remove();
        if ($('.foot', newMapCard)) mapCard.append($('.foot', newMapCard));
        openButtons(main);
        drawMap();
      };
    },

    devices(main) {
      main.innerHTML = `${head('devices', t('devSub'), isAdmin() ? `<button class="btn primary" id="add">${icon('plus')}${t('add')}</button>` : '')}
        <section class="card flush dev"><div class="filters"><input type="search" id="q" placeholder="${t('searchLive')}" aria-label="${t('searchLive')}" value="${esc(state.q)}">
          <select id="f-area" aria-label="${t('area')}"><option value="">${t('allAreas')}</option>${zones().map(z => `<option value="${esc(z || '-')}">${esc(areaName(z))}</option>`).join('')}</select>
          <select id="f-status" aria-label="${t('status')}"><option value="">${t('allStatus')}</option>${Object.entries(STATES).map(([s, [k]]) => `<option value="${s}">${t(k)}</option>`).join('')}</select></div><div id="list"></div></section>`;
      $('#f-area').value = state.area; $('#f-status').value = state.status;
      const paint = () => {
        const q = state.q.trim().toLowerCase();
        const rows = devices.filter(d => (!q || [d.name, d.serial, d.imei].some(x => x?.toLowerCase().includes(q))) && (!state.area || (d.zone || '-') === state.area) && (!state.status || d.state === state.status))
          .sort((a, b) => (a.state === 'wait') - (b.state === 'wait') || byName(a, b));   // lamps with data first
        const pagesN = Math.max(1, Math.ceil(rows.length / PAGE)); state.page = Math.min(state.page, pagesN);
        const from = (state.page - 1) * PAGE;
        $('#list').innerHTML = !rows.length ? `<div class="empty"><p>${t('none')}</p><button class="btn" id="clear">${t('clear')}</button></div>` : `<table class="devices"><thead><tr><th>${t('device')}</th><th>${t('serial')}</th><th>${t('status')}</th><th>${t('battery')}</th><th>${t('updated')}</th><th class="act">${t('actions')}</th></tr></thead><tbody>
          ${rows.slice(from, from + PAGE).map(d => `<tr><td class="c-name"><div class="lamp"><span class="lamp-tile l-${lampLook(d)}"><img src="${bulbUrl[lampLook(d)]}" alt="" width="26" height="26"></span><div><b>${esc(d.name)}</b><small>${esc(areaName(d.zone))}${d.state === 'on' ? `<span class="glow"><i> · </i>${t('light')}: ${t(BULB[lampLook(d)].name)}</span>` : ''}</small></div></div></td><td class="c-serial mono" title="${esc(d.serial || '')}">${esc(sn(d))}</td><td class="c-status">${badge(d)}</td>
            <td class="c-bat">${batCell(d)}</td>
            <td class="c-upd">${ago(d.updated)}</td>
            <td class="act">${rowActions(d)}</td></tr>`).join('')}</tbody></table>
          <div class="pager"><span>${t('range', { a: from + 1, b: Math.min(from + PAGE, rows.length), n: rows.length })}</span><button class="btn" id="prev" ${state.page === 1 ? 'disabled' : ''}>${t('prev')}</button><span>${state.page} / ${pagesN}</span><button class="btn" id="next" ${state.page === pagesN ? 'disabled' : ''}>${t('next')}</button></div>`;
        $$('[data-act]', main).forEach(b => (b.onclick = () => ROW_ACTIONS[b.dataset.act].run(devices.find(d => d.id === +b.dataset.id))));
        if ($('#clear')) $('#clear').onclick = () => { Object.assign(state, { q: '', area: '', status: '', page: 1 }); render(); };
        if ($('#prev')) { $('#prev').onclick = () => { state.page--; paint(); }; $('#next').onclick = () => { state.page++; paint(); }; }
      };
      if ($('#add')) $('#add').onclick = () => lampDialog(null);
      $('#q').oninput = e => { state.q = e.target.value; state.page = 1; paint(); };
      $('#f-area').onchange = e => { state.area = e.target.value; state.page = 1; paint(); };
      $('#f-status').onchange = e => { state.status = e.target.value; state.page = 1; paint(); };
      repaint = paint;                                             // new data must not reset the search box
      paint();
    },

    repairs(main) {
      const list = orders.filter(o => (o.status === 'done') === state.done && (!state.level || o.level === state.level))
        .sort((a, b) => (state.done ? +new Date(b.closed_at) - +new Date(a.closed_at) : b.level - a.level || a.due - b.due));
      main.innerHTML = `${head('repairs', t('repSub'), `<div class="segment" role="group" aria-label="${t('status')}"><button data-done="" aria-pressed="${!state.done}">${t('stAll')}</button><button data-done="1" aria-pressed="${state.done}">${t('st_done')}</button></div>${isAdmin() ? `<button class="btn" id="rules">${icon('settings')}${t('ruleBtn')}</button>` : ''}`)}
        <div class="tiers full">${levelTiles('button')}</div>
        <section class="card flush">${list.length ? `<ul class="orders">${list.map(o => `<li><div class="o-main"><b>${esc(o.area)}</b><small>${o.code} · ${t('nLights', { n: lightCount(o) })}</small></div>${levelBadge(o.level)}<span class="o-st">${t('st_' + o.status)}</span><span class="o-due ${o.status !== 'done' && o.due < Date.now() ? 'error' : ''}">${dueText(o)}</span><button class="btn" data-o="${o.id}" aria-label="${t('viewOrder')} ${o.code}">${t('viewOrder')}</button></li>`).join('')}</ul>` : `<p class="empty">${t('noOrders')}</p>`}</section>
        <p class="foot">${t('repRule')}</p>`;
      if ($('#rules')) $('#rules').onclick = rulesDialog;
      const refocus = s => { render(); $(s)?.focus(); };
      $$('[data-level]', main).forEach(b => (b.onclick = () => { const l = +b.dataset.level; state.level = state.level === l ? 0 : l; refocus(`[data-level="${l}"]`); }));
      $$('[data-done]', main).forEach(b => (b.onclick = () => { state.done = !!b.dataset.done; refocus(`[data-done="${b.dataset.done}"]`); }));
      $$('[data-o]', main).forEach(b => (b.onclick = () => orderDialog(orders.find(o => o.id === +b.dataset.o))));
    },

    async analytics(main) {
      const period = state.period, withData = devices.filter(d => d.battery_voltage !== null).sort(byName);
      let rows;
      try { rows = await getJson('/api/energy?period=' + period); } catch { if (main.isConnected) main.innerHTML = `${head('analytics', t('anaSub'))}<p class="notice">${t('liveNoServer')}</p>`; return; }
      if (!main.isConnected || period !== state.period) return;
      // Lights that report a percentage are counted by it, as in the draft. These lamps report only volts, so then by voltage (12 V battery).
      const pct = devices.map(d => d.battery_percent).filter(v => v !== null), volts = devices.map(d => d.battery_voltage).filter(v => v !== null);
      const bat = pct.length ? { title: 'batDist', labels: ['0–19%', '20–39%', '40–59%', '60–79%', '80–100%'], values: [0, 1, 2, 3, 4].map(i => pct.filter(v => Math.min(4, Math.floor(v / 20)) === i).length) }
        : { title: 'batDistV', labels: ['< 12.0 V', '12.0–12.4 V', '12.5–12.9 V', '13.0–13.4 V', '≥ 13.5 V'], values: [0, 1, 2, 3, 4].map(i => (volts.length ? volts.filter(v => [12, 12.5, 13, 13.5].filter(e => v >= e).length === i).length : null)) };
      const sum = k => (rows.every(r => r[k] === null) ? null : rows.reduce((a, r) => a + (r[k] ?? 0), 0)), kwh = v => (v === null ? '–' : `${num(v, 2)} <small>kWh</small>`);
      main.innerHTML = `${head('analytics', t('anaSub'), `<div class="segment" role="group" aria-label="${t('period')}">${['week', 'month', 'year'].map(p => `<button data-p="${p}" aria-pressed="${p === period}">${t(p)}</button>`).join('')}</div>`)}
        <div class="kpis three">${kpi(t('total'), num(devices.length), '')}${kpi(t('made'), kwh(sum('made')), '')}${kpi(t('used'), kwh(sum('used')), '')}</div>
        <section class="card"><h2>${t('energy')}</h2><p class="sub">${t('energyNote')}</p><div id="c-energy"></div></section>
        <div class="two"><section class="card"><h2>${t(bat.title)}</h2><p class="sub">${t(bat.title + 'Sub')}</p><div id="c-bat"></div></section>
        <div class="stack"><section class="card"><h2>${t('statusNow')}</h2>${ratio(devices)}<p class="split"><span><i class="dot-on"></i>${t('online')} <b>${count('on')}</b></span><span><i class="dot-off"></i>${t('offline')} <b>${count('off')}</b></span><span><i class="dot-wait"></i>${t('noData')} <b>${count('wait')}</b></span></p>${count('wait') ? `<p class="foot">${t('noDataHelp')}</p>` : ''}</section>
        <section class="card"><h2>${t('perDevice')}</h2><p class="sub">${t('perSub')}</p>${withData.length ? `<form id="pick"><input list="names" name="d" required autocomplete="off" aria-label="${t('chooseDevice')}" placeholder="${t('chooseDevice')}"><datalist id="names">${withData.map(d => `<option value="${esc(d.name)}">`).join('')}</datalist><button class="btn primary">${t('graphs')}</button></form><p class="error" id="pick-err" role="alert"></p>` : `<p>${t('noData')}</p>`}</section></div></div>`;
      $$('[data-p]', main).forEach(b => (b.onclick = async () => { state.period = b.dataset.p; await pages.analytics(main); $(`[data-p="${state.period}"]`)?.focus(); }));
      const year = period === 'year';
      chart($('#c-energy'), { type: 'bar', height: 240, title: t('energy'), unit: 'kWh', tableLabel: t('table'), empty: t('noReadings'), format: v => num(v, 2),
        labels: rows.map(r => date(r.t, year ? { month: 'short' } : { day: 'numeric', month: 'short' })),
        longLabels: rows.map(r => date(r.t, year ? { month: 'long', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short' })),
        series: [{ name: t('madeS'), color: css('--series-1'), values: rows.map(r => r.made) }, { name: t('usedS'), color: css('--series-2'), values: rows.map(r => r.used) }] });
      chart($('#c-bat'), { type: 'bar', height: 210, direct: true, title: t(bat.title), tableLabel: t('table'), empty: t('noReadings'), format: v => num(v), labels: bat.labels, series: [{ name: t('count'), color: css('--series-1'), values: bat.values }] });
      if ($('#pick')) $('#pick').onsubmit = e => {
        e.preventDefault();
        const v = e.target.d.value.trim().toLowerCase(), d = withData.find(x => x.name.toLowerCase() === v);
        $('#pick-err').textContent = d ? '' : t('unknown');
        if (d) graphs(d);
      };
    },

    settings(main) {
      const seg = (name, opts) => `<div class="segment" role="group" aria-label="${t(name)}">${opts.map(([v, l]) => `<button data-set="${name}" data-v="${v}" aria-pressed="${v === (name === 'language' ? state.lang : state.theme)}">${l}</button>`).join('')}</div>`;
      main.innerHTML = `${head('settings', '')}<div class="two">
        <section class="card"><h2>${t('preferences')}</h2><div class="pref"><span>${t('language')}</span>${seg('language', [['en', 'English'], ['th', 'ไทย']])}</div><div class="pref"><span>${t('theme')}</span>${seg('theme', [['light', t('lightT')], ['dark', t('dark')], ['auto', t('auto')]])}</div></section>
        <section class="card"><h2>${t('myAccount')}</h2>${accountRows()}<div class="pref"><span>${t('pwChanged')}</span><b>${user.password_changed_at ? date(user.password_changed_at, { dateStyle: 'medium' }) : '–'}</b></div>
          <div class="btn-row"><button class="btn" id="me-edit">${t('editName')}</button><button class="btn" id="me-pw">${t('changePw')}</button></div></section>
        ${canControl() ? `<section class="card"><h2>${t('bulkH')}</h2><p class="muted">${t('bulkSub')}</p><p id="bulk-now" role="status"></p><div class="btn-row"><button class="btn primary" id="bulk">${t('bulkBtn')}</button><button class="btn" id="bulk-show" hidden>${t('bulkShow')}</button></div></section>` : ''}
        <section class="card"><h2>${t('system')}</h2><div class="pref"><span>${t('version')}</span><b>CPRU 0.4</b></div><div class="pref"><span>${t('source')}</span><b>${t('dataSource')}</b></div><div class="pref"><span>${t('inventory')}</span><b>${num(devices.length)}</b></div></section></div>`;
      $$('[data-set]', main).forEach(b => (b.onclick = () => {
        const key = b.dataset.set === 'language' ? 'lang' : 'theme';
        state[key] = b.dataset.v; store.set(key, b.dataset.v); applyTheme(); render();
        $(`[data-v="${b.dataset.v}"]`).focus();
        sendJson('PUT', '/api/me', { language: state.lang, theme: state.theme }).then(r => { if (r.user) user = r.user; }).catch(() => {});
      }));
      $('#me-edit').onclick = nameDialog;
      $('#me-pw').onclick = () => passwordDialog(null);
      if (canControl()) { $('#bulk').onclick = () => bulkDialog(); $('#bulk-show').onclick = () => bulkDialog(true); bulkCard(); }
    },

    // Admins only (the server checks too). Operators and viewers can be deleted; the history keeps their names.
    async users(main) {
      main.innerHTML = `${head('users', t('usersSub'), `<button class="btn primary" id="add-user">${t('addUser')}</button>`)}<section class="card"><div id="ulist"><p class="empty">${t('loading')}</p></div></section>`;
      $('#add-user').onclick = () => userDialog(null);
      let list;
      try { list = await getJson('/api/users'); } catch { if ($('#ulist')) $('#ulist').innerHTML = `<p class="notice">${t('liveNoServer')}</p>`; return; }
      if (!$('#ulist')) return;
      $('#ulist').innerHTML = `<div class="table-scroll"><table class="users"><thead><tr><th>${t('uName')}</th><th>${t('uRole')}</th><th>${t('status')}</th><th>${t('lastLogin')}</th><th class="act">${t('actions')}</th></tr></thead><tbody>
        ${list.map(u => `<tr${u.active ? '' : ' class="off"'}><td><b>${esc(u.name)}</b>${u.id === user.id ? ` <span class="badge wait">${t('you')}</span>` : ''}<small>${esc(u.email)}</small></td><td>${t(u.role)}</td>
          <td><span class="badge ${u.active ? 'on' : 'off'}">${t(u.active ? 'uActive' : 'uInactive')}</span></td><td>${u.last_login_at ? ago(+new Date(u.last_login_at)) : t('never')}</td>
          <td class="act"><button class="btn" data-edit="${u.id}">${t('uEdit')}</button> <button class="btn" data-pw="${u.id}">${t('setPw')}</button>${u.role === 'admin' ? '' : ` <button class="btn del" data-del="${u.id}">${t('uDel')}</button>`}</td></tr>`).join('')}</tbody></table></div>`;
      $$('[data-edit]', main).forEach(b => (b.onclick = () => userDialog(list.find(u => u.id === +b.dataset.edit))));
      $$('[data-pw]', main).forEach(b => (b.onclick = () => passwordDialog(list.find(u => u.id === +b.dataset.pw))));
      $$('[data-del]', main).forEach(b => (b.onclick = () => deleteUserDialog(list.find(u => u.id === +b.dataset.del))));
    },
  };

  // ---------- Light control ----------
  // Checks every 3 s until the lamp has answered a command (at most 3 minutes) and returns that command, or null.
  // The result is a message, except when the Adjust light window of this lamp is open: it shows the result itself.
  const following = new Map();
  const answerText = c => (c?.status === 'confirmed' ? t('cmdDone') : !c || c.status === 'not_confirmed' || /^no result/.test(c.vendor_message) ? t('cmdNoAnswer')
    : /^(not sent|still waiting)/.test(c.vendor_message) ? t('cmdNotSent') : t('cmdRefused'));
  const sendError = r => { const e = errorText(r); return e === t('liveNoServer') ? t('cmdNoServer') : e; };
  function lampAnswer(d, id) {
    if (!following.has(id)) following.set(id, waitAnswer(d, id).finally(() => following.delete(id)));
    return following.get(id);
  }
  async function waitAnswer(d, id) {
    let c = null;
    for (let n = 0; n < 60 && user; n++) {
      c = (await getJson('/api/commands?device=' + d.id).catch(() => [])).find(x => x.id === id);
      if (c && c.status !== 'pending' && c.status !== 'sent') break;
      c = null;
      await new Promise(r => setTimeout(r, 3000));
    }
    if (user && !$(`#cmd-state[data-lamp="${d.id}"]`)) toast(`${d.name}: ${answerText(c)}`, 8000);
    return c;
  }

  // Lamp settings, not for viewers: admins and operators can read them from the lamp and change the lighting schedule.
  const loadHelp = f => t('loadHelp', { a: num(f.min, 2), b: num(f.max, 2) });
  async function settingsDialog(d) {
    const box = () => $('#set-body');
    openDialog(`${t('lampSettings')}: ${d.name}`, `<div id="set-body"><p class="empty">${t('loading')}</p></div>`,
      canControl() ? `<button class="btn" id="read-set">${t('readSet')}</button><button class="btn primary" form="sf" id="ok" disabled>${t('saveSet')}</button>` : '');
    const draw = async () => {
      let s;
      try { s = await getJson('/api/settings?device=' + d.id); } catch { if (box()) box().innerHTML = `<p class="notice">${t('liveNoServer')}</p>`; return; }
      if (!box()) return;
      const fresh = s.read_at && Date.now() - new Date(s.read_at) < 864e5, editable = canControl() && fresh;
      const fields = Object.fromEntries(s.fields.map(f => [f.key, f]));
      const val = f => (f.value === null ? '–' : f.choices ? t('ch_' + f.choices[f.value]) : `${num(f.value, f.step === 0.01 || f.scale === 100 ? 2 : f.scale === 10 ? 1 : 0)} ${f.unit}`);
      const input = f => (f.choices ? `<select name="${f.key}" aria-label="${t('set_' + f.key)}">${f.choices.map((c, i) => `<option value="${i}" ${i === f.value ? 'selected' : ''}>${t('ch_' + c)}</option>`).join('')}</select>`
        : `<span class="num-in"><input type="number" name="${f.key}" value="${f.value}" min="${Math.min(f.min, f.value)}" max="${Math.max(f.max, f.value)}" step="${f.key === 'load_A' ? 'any' : f.step}" required><span>${f.unit}</span></span>`);
      const cell = f => (editable && f.edit ? input(f) : val(f));
      const rowOf = f => `<tr><th>${t('set_' + f.key)}</th><td>${cell(f)}</td></tr>`;
      const periods = [1, 2, 3, 4, 5].map(n => `<tr><th>${t('periodN', { n })}</th>${['hours', 'motion', 'nobody'].map(k => `<td>${cell(fields[`p${n}_${k}`])}</td>`).join('')}</tr>`).join('');
      box().innerHTML = `${!s.read_at ? `<p class="notice">${t(canControl() ? 'setNever' : 'setNeverView')}</p>` : `<p class="muted">${t('setReadAt', { a: date(s.read_at, { dateStyle: 'medium', timeStyle: 'short' }) })}${canControl() && !fresh ? ' ' + t('setOld') : ''}</p>`}
        ${s.read_at ? `<form id="sf" novalidate><div class="set-grid"><section><h3>${t('setLight')}</h3><table class="set">${rowOf(fields.output_mode)}${rowOf(fields.motion_hold_s)}${rowOf(fields.load_A)}</table>${editable ? `<p class="muted">${loadHelp(fields.load_A)}</p>` : ''}
          <table class="set periods"><thead><tr><th></th><th>${t('setHours')}</th><th>${t('setMotion')}</th><th>${t('setNobody')}</th></tr></thead><tbody>${periods}
          <tr><th>${t('periodN', { n: 6 })} ${cell(fields.morning)}</th>${['hours', 'motion', 'nobody'].map(k => `<td>${cell(fields['morning_' + k])}</td>`).join('')}</tr></tbody></table>
          ${editable ? `<p class="notice">${t('setWarn')}</p>` : ''}</section>
          <section><h3>${t('setBattery')}</h3><table class="set">${s.fields.filter(f => !f.edit).map(rowOf).join('')}</table><p class="muted">${t('setFixed')}</p></section></div><p class="error" id="form-err"></p></form>` : ''}`;
      if ($('#ok')) $('#ok').disabled = !editable;
      const f = $('#sf');
      if (f && editable) f.onsubmit = async e => {
        e.preventDefault();
        $('#form-err').textContent = '';
        if (!f.reportValidity()) return;
        const values = {};
        for (const el of f.elements) if (el.name) values[el.name] = +el.value;
        $('#ok').disabled = true;
        const r = await sendJson('POST', '/api/commands', { device_id: d.id, action: 'set_params', values }).catch(() => ({ ok: false }));
        if ($('#ok')) $('#ok').disabled = false;
        if (!r.ok) return ($('#form-err').textContent = errorText(r));
        toast(t('cmdQueued')); waitFor(r.id);
      };
    };
    // After a read or a write: show the lamp's answer when Node-RED has it.
    const waitFor = id => lampAnswer(d, id).then(() => { if (box()) draw(); });
    if ($('#read-set')) $('#read-set').onclick = async () => {
      const r = await sendJson('POST', '/api/commands', { device_id: d.id, action: 'refresh_params' }).catch(() => ({ ok: false }));
      if (!r.ok) return toast(errorText(r));
      toast(t('cmdQueued')); waitFor(r.id);
    };
    draw();
  }

  // ---------- The same settings to many lamps ----------
  // The server does the work (see "settings batch" in server.js), so this window or the browser may be closed meanwhile.
  const BULK = { waiting: '', reading: 'wait', writing: 'wait', checking: 'wait', ok: 'on', same: 'on', noAnswer: 'off', unsure: 'off', refused: 'off', wrong: 'off', stopped: '' };
  const bulkDone = b => b.lamps.filter(l => !['waiting', 'reading', 'writing', 'checking'].includes(l.state)).length;
  const bulkText = b => t(!b.finished ? (b.stopping ? 'bulkStopping' : b.proven ? 'bulkRun' : 'bulkFirst') : b.halted ? 'bulkHalted' : 'bulkEnd', { n: bulkDone(b), all: b.lamps.length, ok: b.lamps.filter(l => l.state === 'ok' || l.state === 'same').length });
  async function bulkCard() {
    const el = $('#bulk-now');
    const { batch } = await getJson('/api/settings/batch').catch(() => ({}));
    if (!el.isConnected || !batch) return;
    el.textContent = bulkText(batch); $('#bulk-show').hidden = false; $('#bulk').disabled = !batch.finished;
    if (!batch.finished) setTimeout(() => el.isConnected && bulkCard(), 4000);
  }
  async function bulkDialog(show) {
    openDialog(t('bulkH'), `<div id="bulk-box"><p class="empty">${t('loading')}</p></div>`);
    const box = $('#bulk-box');
    let all, now;
    try { [all, now] = await Promise.all([getJson('/api/settings/all'), getJson('/api/settings/batch')]); } catch { if (box.isConnected) box.innerHTML = `<p class="notice">${t('liveNoServer')}</p>`; return; }
    if (!box.isConnected) return;
    const fields = Object.fromEntries(all.fields.map(f => [f.key, f]));
    const show1 = (f, v) => (f.choices ? t('ch_' + f.choices[v]) : `${num(v, Number.isInteger(v) ? 0 : 2)} ${f.unit}`);
    const label = k => { const m = /^(p(\d)|morning)_(hours|motion|nobody)$/.exec(k); return m ? `${t('periodN', { n: m[2] || 6 })}: ${t({ hours: 'setHours', motion: 'setMotion', nobody: 'setNobody' }[m[3]])}` : t('set_' + k); };
    const changes = v => `<ul class="plain">${Object.entries(v).map(([k, x]) => `<li><b>${label(k)}</b><span>${show1(fields[k], x)}</span></li>`).join('')}</ul>`;

    const progress = b => {
      openDialog(t('bulkH'), `<div id="bulk-box"><p id="bulk-line" role="status"></p><progress id="bulk-bar" max="${b.lamps.length}"></progress><p class="notice" id="bulk-stop-why" hidden>${t('bulkHaltNote')}</p>
        <div class="set-grid"><section><h3>${t('bulkLamps')}</h3><ul class="plain bulk-list" id="bulk-list"></ul></section><section><h3>${t('bulkValues')}</h3>${changes(b.values)}<p class="muted">${t('bulkBy', { u: esc(b.by), a: date(b.at, { dateStyle: 'medium', timeStyle: 'short' }) })}</p></section></div><p class="error" id="form-err"></p></div>`,
        b.finished ? '' : `<button class="btn" id="bulk-stop">${t('bulkStop')}</button>`);
      const root = $('#bulk-box'), order = ['wrong', 'refused', 'unsure', 'noAnswer', 'writing', 'checking', 'reading', 'waiting', 'stopped', 'ok', 'same'];
      const draw = x => {
        b = x;
        $('#bulk-line').textContent = bulkText(b); $('#bulk-bar').value = bulkDone(b); $('#bulk-stop-why').hidden = !b.halted;
        $('#bulk-list').innerHTML = [...b.lamps].sort((m, n) => order.indexOf(m.state) - order.indexOf(n.state)).map(l => `<li><b>${esc(l.name)}</b><span class="badge ${BULK[l.state]}">${t('bk_' + l.state)}</span></li>`).join('');
        if ($('#bulk-stop')) { $('#bulk-stop').hidden = !!b.finished; $('#bulk-stop').disabled = b.stopping; }
      };
      draw(b);
      if ($('#bulk-stop')) $('#bulk-stop').onclick = async () => { const r = await sendJson('POST', '/api/settings/stop').catch(() => ({})); if (root.isConnected) r.batch ? draw(r.batch) : ($('#form-err').textContent = sendError(r)); };
      (async () => { while (!b.finished) { await new Promise(r => setTimeout(r, 2000)); if (!root.isConnected) return; const r = await getJson('/api/settings/batch').catch(() => null); if (!root.isConnected) return; if (r && !r.batch) { b.finished = 1; $('#form-err').textContent = t('bulkLost'); if ($('#bulk-stop')) $('#bulk-stop').hidden = true; } else if (r) draw(r.batch); }
        if ($('#bulk-now')) bulkCard(); })();
    };
    if (now.batch && (show || !now.batch.finished)) return progress(now.batch);

    const lamps = devices.filter(d => d.imei).sort(byName), areas = zones().filter(z => lamps.some(d => d.zone === z));
    let mode = 'groups';
    const input = f => (f.choices ? `<select name="${f.key}" aria-label="${label(f.key)}"><option value="">${t('bulkKeep')}</option>${f.choices.map((c, i) => `<option value="${i}">${t('ch_' + c)}</option>`).join('')}</select>`
      : `<span class="num-in"><input type="number" name="${f.key}" min="${f.min}" max="${f.max}" step="${f.step}" aria-label="${label(f.key)}"><span>${f.unit}</span></span>`);
    const row3 = (h, p) => `<tr><th>${h}</th>${['hours', 'motion', 'nobody'].map(k => `<td>${input(fields[p + k])}</td>`).join('')}</tr>`;
    openDialog(t('bulkH'), `<form id="bulk-box" novalidate><div id="bulk-edit" class="bulk"><section><h3>${t('bulkStep1')}</h3>
        <div class="segment" role="group" aria-label="${t('bulkStep1')}"><button type="button" data-mode="groups">${t('bulkGroups')}</button><button type="button" data-mode="lamps">${t('bulkLamps')}</button></div>
        <div data-pick="groups"><label class="check all"><input type="checkbox" data-all="groups"> ${t('bulkAll')}</label><div class="pick">${areas.map((z, i) => `<label class="check"><input type="checkbox" data-area="${i}"> <span>${esc(areaName(z))}</span><small>${lamps.filter(d => d.zone === z).length}</small></label>`).join('')}</div></div>
        <div data-pick="lamps" hidden><input type="search" id="bulk-q" placeholder="${t('bulkSearch')}" aria-label="${t('bulkSearch')}"><label class="check all"><input type="checkbox" data-all="lamps"> ${t('bulkAllShown')}</label>
          <div class="pick">${lamps.map(d => `<label class="check" data-find="${esc((d.name + ' ' + d.zone).toLowerCase())}"><input type="checkbox" data-lamp="${d.id}"> <span>${esc(d.name)}</span>${d.state === 'on' ? '' : `<small>${t(STATES[d.state][0])}</small>`}</label>`).join('')}</div></div>
        <p id="bulk-count" role="status"></p></section>
      <section><h3>${t('bulkStep2')}</h3>
        <div class="sets"><label class="field"><span>${t('setsH')}</span><select id="sets"></select></label><button type="button" class="btn" id="set-load">${t('setsLoad')}</button><button type="button" class="btn" id="set-del">${t('setsDel')}</button>
          <label class="field"><span>${t('setsName')}</span><input id="set-name" maxlength="60" autocomplete="off"></label><button type="button" class="btn" id="set-save">${t('setsSave')}</button><p id="set-msg" role="status"></p></div>
        <p class="muted">${t('bulkEmpty')}</p>
        <table class="set"><tr><th>${label('output_mode')}</th><td>${input(fields.output_mode)}</td></tr><tr><th>${label('motion_hold_s')}</th><td>${input(fields.motion_hold_s)}</td></tr><tr><th>${label('morning')}</th><td>${input(fields.morning)}</td></tr><tr><th>${label('load_A')}</th><td>${input(fields.load_A)}</td></tr></table><p class="muted">${loadHelp(fields.load_A)}</p>
        <div class="table-scroll"><table class="set periods"><thead><tr><th></th><th>${t('setHours')}</th><th>${t('setMotion')}</th><th>${t('setNobody')}</th></tr></thead><tbody>${[1, 2, 3, 4, 5].map(n => row3(t('periodN', { n }), `p${n}_`)).join('')}${row3(t('periodN', { n: 6 }), 'morning_')}</tbody></table></div></section></div>
      <div id="bulk-check" hidden></div><p class="error" id="form-err" role="alert"></p></form>`,
      `<button class="btn" id="bulk-back" hidden>${t('bulkBack')}</button><button class="btn primary" id="ok">${t('bulkReview')}</button>`);
    const f = $('#bulk-box'), ok = $('#ok'), err = m => ($('#form-err').textContent = m);
    const picked = () => (mode === 'groups' ? lamps.filter(d => $(`[data-area="${areas.indexOf(d.zone)}"]`, f).checked) : lamps.filter(d => $(`[data-lamp="${d.id}"]`, f).checked));
    const sync = () => {
      const p = picked(), off = p.filter(d => d.state !== 'on').length, known = p.map(d => all.lamps[d.id]).filter(Boolean);
      $$('[data-mode]', f).forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === mode));
      $$('[data-pick]', f).forEach(b => (b.hidden = b.dataset.pick !== mode));
      $$('[data-all]', f).forEach(a => { const l = $$('.pick label:not([hidden]) input', a.closest('[data-pick]')), n = l.filter(x => x.checked).length; a.checked = !!n && n === l.length; a.indeterminate = !!n && n < l.length; });
      $('#bulk-count').textContent = t('bulkCount', { n: p.length }) + (off ? ' ' + t('bulkOff', { n: off }) : '');
      // The value the chosen lamps have now, in grey; a dash when they differ.
      all.fields.forEach((x, i) => { const v = known.length ? known[0][i] : null, same = v !== null && known.every(k => k[i] === v), el = f.elements[x.key]; if (x.choices) el.options[0].textContent = t('bulkKeep') + (same ? ` (${show1(x, v)})` : ''); else el.placeholder = !known.length ? '' : same ? v : '–'; });
    };
    $$('[data-mode]', f).forEach(b => (b.onclick = () => { mode = b.dataset.mode; sync(); }));
    $$('[data-all]', f).forEach(a => (a.onchange = () => { $$('.pick label:not([hidden]) input', a.closest('[data-pick]')).forEach(x => (x.checked = a.checked)); sync(); }));
    $$('.pick input', f).forEach(x => (x.onchange = sync));
    $('#bulk-q').oninput = e => { const q = e.target.value.trim().toLowerCase(); $$('[data-find]', f).forEach(l => (l.hidden = !l.dataset.find.includes(q))); sync(); };
    sync();
    const entered = () => Object.fromEntries(all.fields.filter(x => f.elements[x.key].value !== '').map(x => [x.key, +f.elements[x.key].value]));
    // Saved parameters: replacing and deleting ask for a second press.
    const pickSet = $('#sets'), setName = $('#set-name'), say = (m, look = '') => { $('#set-msg').textContent = m; $('#set-msg').className = look; };
    let sets = [], sure = '';
    const buttons = () => { $('#set-load').disabled = $('#set-del').disabled = !pickSet.value; $('#set-save').textContent = t(sure === 'save' ? 'setsReplace' : 'setsSave'); $('#set-del').textContent = t(sure === 'del' ? 'setsDelSure' : 'setsDel'); };
    const calm = () => { sure = ''; say(''); buttons(); };
    const loadSets = async id => {
      try { sets = await getJson('/api/settings/sets'); } catch { if (f.isConnected) say(t('liveNoServer'), 'error'); }
      if (!f.isConnected) return;
      pickSet.innerHTML = `<option value="">${t(sets.length ? 'setsPick' : 'setsNone')}</option>` + sets.map(s => `<option value="${s.id}" ${s.id === id ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
      buttons();
    };
    pickSet.onchange = setName.oninput = calm;
    setName.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('#set-save').click(); } };
    $('#set-load').onclick = () => {
      const s = sets.find(x => x.id === +pickSet.value);
      for (const x of all.fields) f.elements[x.key].value = s.values[x.key] ?? '';
      calm(); setName.value = s.name; err(''); say(t('setsLoaded', { d: s.name }), 'good');
    };
    $('#set-save').onclick = async () => {
      const name = setName.value.trim(), values = entered(), replace = sure === 'save';
      calm();
      if (!f.reportValidity()) return;
      if (!Object.keys(values).length) return say(t('bulkNoValue'), 'error');
      if (!name) { say(t('setsNoName'), 'error'); return setName.focus(); }
      $('#set-save').disabled = true;
      const r = await sendJson('POST', '/api/settings/sets', { name, values, replace }).catch(() => ({ ok: false }));
      if (!f.isConnected) return;
      $('#set-save').disabled = false;
      if (r.message === 'setUsed') { sure = 'save'; buttons(); return say(t('setUsed'), 'error'); }
      if (!r.ok) return say(errorText(r), 'error');
      await loadSets(r.id); if (f.isConnected) say(t('setsSaved', { d: name }), 'good');
    };
    $('#set-del').onclick = async () => {
      const s = sets.find(x => x.id === +pickSet.value);
      if (sure !== 'del') { calm(); sure = 'del'; buttons(); return say(t('setsDelAsk', { d: s.name }), 'error'); }
      calm();
      const r = await sendJson('DELETE', '/api/settings/sets?id=' + s.id).catch(() => ({ ok: false }));
      if (!f.isConnected) return;
      if (!r.ok && r.status !== 404) return say(errorText(r), 'error');
      await loadSets(); if (f.isConnected) say(t('setsDeleted', { d: s.name }), 'good');
    };
    buttons(); loadSets();
    let ready = null;                                               // what the second page shows and sends
    const turn = r => { ready = r; $('#bulk-edit').hidden = !!r; $('#bulk-check').hidden = $('#bulk-back').hidden = !r; ok.textContent = r ? t('bulkSend', { n: r.devices.length }) : t('bulkReview'); };
    $('#bulk-back').onclick = () => { err(''); turn(null); ok.focus(); };
    f.onsubmit = e => { e.preventDefault(); if (!ready) ok.click(); };
    ok.onclick = async () => {
      err('');
      if (!ready) {
        const p = picked(), values = entered();
        if (!p.length) return err(t('bulkNoLamp'));
        if (!f.reportValidity()) return;
        if (!Object.keys(values).length) return err(t('bulkNoValue'));
        $('#bulk-check').innerHTML = `<div class="set-grid"><section><h3>${t('bulkValues')}</h3>${changes(values)}</section><section><h3>${t('bulkCount', { n: p.length })}</h3><p class="names">${p.map(d => esc(d.name)).join(', ')}</p></section></div><p class="notice">${t('bulkSafe')}</p>`;
        turn({ devices: p.map(d => d.id), values });
        return ok.focus();
      }
      ok.disabled = $('#bulk-back').disabled = true;
      const r = await sendJson('POST', '/api/settings/batch', ready).catch(() => ({ ok: false }));
      if (!f.isConnected) return;
      if (r.batch) { progress(r.batch); if ($('#bulk-now')) bulkCard(); return; }
      ok.disabled = $('#bulk-back').disabled = false; err(sendError(r));
    };
  }

  // ---------- Accounts ----------
  const pwField = (name, label, help = '', auto = 'new-password') => `<label class="field"><span>${label}</span><span class="pw"><input type="password" name="${name}" required autocomplete="${auto}" maxlength="200"><button type="button" class="eye">${t('show')}</button></span>${help ? `<small>${help}</small>` : ''}<small class="error" data-err="${name}"></small></label>`;
  const eyes = el => $$('.eye', el).forEach(b => (b.onclick = () => { const i = b.previousElementSibling, s = i.type === 'password'; i.type = s ? 'text' : 'password'; b.textContent = t(s ? 'hide' : 'show'); }));
  const FIELD_ERR = { name: 'required', email: 'emailBad', password: 'pwShort', current: 'pwWrong', role: 'formBad', readFirst: 'readFirst', noChange: 'noChange', brightness: 'formBad' };
  const errorText = r => (r.message ? t(r.message) : r.error && r.error !== 'used' && STRINGS[r.error] ? t(r.error) : r.status === 400 ? t(FIELD_ERR[r.field] || 'formBad') : t('liveNoServer'));
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  // One form: checks in the browser, sends, and shows the server's refusal next to its field.
  function dialogForm(f, check, sendIt, done) {
    eyes(f);
    f.onsubmit = async e => {
      e.preventDefault();
      $$('[data-err]', f).forEach(x => (x.textContent = '')); $('#form-err').textContent = '';
      const val = Object.fromEntries(new FormData(f)), errs = check(val), first = Object.keys(errs)[0];
      if (first) { for (const k in errs) $(`[data-err="${k}"]`, f).textContent = errs[k]; return f.elements[first].focus(); }
      $('#ok').disabled = true;
      const r = await sendIt(val).catch(() => ({ ok: false }));
      if ($('#ok')) $('#ok').disabled = false;
      if (!r.ok) {
        const box = r.field && $(`[data-err="${r.field}"]`, f);
        if (box) { box.textContent = errorText(r); f.elements[r.field]?.focus(); } else $('#form-err').textContent = errorText(r);
        return;
      }
      done(r, val);
    };
  }
  const checkPw = (val, errs = {}) => { if (val.password.length < 8) errs.password = t('pwShort'); else if (val.password !== val.password2) errs.password2 = t('pwSame'); return errs; };

  // Add (u empty) or edit an account.
  function userDialog(u) {
    const self = u?.id === user.id;
    openDialog(t(u ? 'editUser' : 'addUser'), `<form id="uf" novalidate><div class="form-grid user">
      <label class="field"><span>${t('uName')}</span><input name="name" value="${esc(u?.name || '')}" required maxlength="60" autocomplete="off"><small class="error" data-err="name"></small></label>
      <label class="field"><span>${t('email')}</span><input type="email" name="email" value="${esc(u?.email || '')}" required maxlength="120" autocomplete="off" spellcheck="false"><small>${t('emailHelp')}</small><small class="error" data-err="email"></small></label>
      <fieldset class="radio"><legend>${t('uRole')}</legend>${['viewer', 'operator', 'admin'].map(r => `<label><input type="radio" name="role" value="${r}" ${(u?.role || 'viewer') === r ? 'checked' : ''} ${self ? 'disabled' : ''}> ${t(r)}</label>`).join('')}<small>${t('roleHelp')}</small></fieldset>
      ${u ? `<label class="check"><input type="checkbox" name="active" ${u.active ? 'checked' : ''} ${self ? 'disabled' : ''}> ${t('uActiveBox')}</label>` : pwField('password', t('password'), t('pwHelp')) + pwField('password2', t('pwAgain'))}
      </div>${self ? `<p class="notice">${t('selfNote')}</p>` : ''}<p class="error" id="form-err"></p></form>`, `<button class="btn primary" form="uf" id="ok">${t(u ? 'saveLamp' : 'addUser')}</button>`);
    const f = $('#uf');
    f.elements.name.focus();
    dialogForm(f, val => {
      const errs = {};
      if (!val.name.trim()) errs.name = t('required');
      if (!EMAIL.test(val.email.trim())) errs.email = t('emailBad');
      return u ? errs : checkPw(val, errs);
    }, val => {
      const body = { name: val.name, email: val.email, role: self ? u.role : val.role, active: self ? true : u ? val.active === 'on' : true, password: val.password };
      return u ? sendJson('PUT', '/api/users?id=' + u.id, body) : sendJson('POST', '/api/users', body);
    }, (r, val) => {
      dlg.close();
      if (self) user = { ...user, name: val.name.trim(), email: val.email.trim().toLowerCase() };
      render(); toast(t(u ? 'lampSaved' : 'added', { d: val.name.trim() }));
    });
  }

  function deleteUserDialog(u) {
    openDialog(t('delUser'), `<p>${t('delUserAsk', { d: `<b>${esc(u.name || u.email)}</b>`, e: esc(u.email) })}</p><p class="error" id="form-err" role="alert"></p>`, `<button class="btn danger" id="ok">${t('delUser')}</button>`);
    $('#ok').onclick = async () => {
      $('#ok').disabled = true;
      const r = await sendJson('DELETE', '/api/users?id=' + u.id).catch(() => ({ ok: false }));
      if (!r.ok && r.status !== 404) { if ($('#ok')) { $('#ok').disabled = false; $('#form-err').textContent = errorText(r); } return; }   // 404: already deleted
      dlg.close(); render(); toast(t('deleted', { d: u.name || u.email }));
    };
  }

  // Own password (needs the current one) or, for an admin, a new password for someone else.
  function passwordDialog(u) {
    const own = !u || u.id === user.id;
    openDialog(own ? t('changePw') : t('setPwFor', { d: u.name }), `<form id="pf" novalidate><div class="form-grid one">
      ${own ? pwField('current', t('pwCurrent'), '', 'current-password') : `<p class="notice">${t('setPwNote')}</p>`}
      ${pwField('password', t('pwNew'), t('pwHelp'))}${pwField('password2', t('pwAgain'))}
      </div><p class="error" id="form-err"></p></form>`, `<button class="btn primary" form="pf" id="ok">${t('savePw')}</button>`);
    const f = $('#pf');
    $('input', f).focus();
    dialogForm(f, val => checkPw(val, own && !val.current ? { current: t('required') } : {}),
      val => (own ? sendJson('POST', '/api/me/password', { current: val.current, password: val.password }) : sendJson('POST', '/api/users/password?id=' + u.id, { password: val.password })),
      () => { dlg.close(); toast(t('pwSaved')); if (own) getJson('/api/session').then(s => { if (s.user) { user = s.user; render(); } }).catch(() => {}); });
  }

  const accountRows = () => `<div class="pref"><span>${t('uName')}</span><b>${esc(user.name)}</b></div><div class="pref"><span>${t('email')}</span><b>${esc(user.email)}</b></div><div class="pref"><span>${t('uRole')}</span><b>${t(user.role)}</b></div>`;
  // Opened from the name in the side bar.
  function accountDialog() {
    openDialog(t('myAccount'), `<div>${accountRows()}</div>`, `<button class="btn" id="acc-out">${icon('signout')}${t('signout')}</button>`, false);
    $('#acc-out').onclick = signOut;
  }
  function nameDialog() {
    openDialog(t('editName'), `<form id="nf" novalidate><label class="field"><span>${t('uName')}</span><input name="name" value="${esc(user.name)}" required maxlength="60"><small class="error" data-err="name"></small></label><p class="error" id="form-err"></p></form>`,
      `<button class="btn primary" form="nf" id="ok">${t('saveLamp')}</button>`);
    const f = $('#nf');
    f.elements.name.select();
    dialogForm(f, val => (val.name.trim() ? {} : { name: t('required') }), val => sendJson('PUT', '/api/me', { name: val.name }), r => { user = r.user; dlg.close(); render(); });
  }

  // Sign-in page from the draft, with real accounts instead of the preview choice. While there is no account at all it makes the first admin instead.
  function loginPage(app) {
    const setup = firstRun;
    app.innerHTML = `<main class="login"><div class="login-art">${ART.scene()}</div><div class="login-box"><div class="brand">${icon('sun')}<b>SolarStreetLink</b></div>
      <h1>${t(setup ? 'setupH' : 'welcome')}</h1><p>${t(setup ? 'setupSub' : 'signinSub')}</p>
      <form id="login" novalidate>${setup ? `<label class="field"><span>${t('uName')}</span><input name="name" required maxlength="60" autocomplete="name"><small class="error" data-err="name"></small></label>` : ''}
      <label class="field"><span>${t('email')}</span><input type="email" name="email" required maxlength="120" autocomplete="username" spellcheck="false"><small class="error" data-err="email"></small></label>
      ${pwField('password', t('password'), setup ? t('pwHelp') : '', setup ? 'new-password' : 'current-password')}${setup ? pwField('password2', t('pwAgain')) : ''}
      <button class="btn primary block" id="ok">${t(setup ? 'setupBtn' : 'signin')}</button><p class="error" id="form-err" role="alert"></p></form>
      <button class="link" id="lang">${state.lang === 'en' ? 'ภาษาไทย' : 'English'}</button></div></main>`;
    $('#lang').onclick = () => { state.lang = state.lang === 'en' ? 'th' : 'en'; store.set('lang', state.lang); render(); };
    const f = $('#login');
    $('input', f).focus();
    dialogForm(f, val => {
      const errs = {};
      if (setup && !val.name.trim()) errs.name = t('required');
      if (!EMAIL.test(val.email.trim())) errs.email = t('emailBad');
      if (setup) checkPw(val, errs); else if (!val.password) errs.password = t('required');
      return errs;
    }, val => sendJson('POST', setup ? '/api/setup' : '/api/login', { ...val, language: state.lang, theme: state.theme }), r => signedIn(r.user));
  }
  async function signedIn(u) {
    user = u; firstRun = false;
    state.lang = u.language; state.theme = u.theme; store.set('lang', u.language); store.set('theme', u.theme); applyTheme();
    if (!location.hash || location.hash === '#/') history.replaceState(null, '', '#/dashboard');
    devices = null; render(); await load(); render();
  }
  async function signOut() {
    await sendJson('POST', '/api/logout').catch(() => {});
    history.replaceState(null, '', location.pathname); signedOut();
  }

  // Bar at the top, only while the server or database does not answer (empty: not shown).
  function banner() {
    const el = $('#live'), text = serverOk ? '' : t('liveNoServer');
    if (el && el.textContent !== text) el.textContent = text;
  }

  function render() {
    document.documentElement.lang = state.lang;
    if (map) { mapView = { center: map.getCenter(), zoom: map.getZoom() }; map.remove(); map = null; }
    repaint = null; stale = false;
    const app = $('#app');
    if (!user) { loginPage(app); document.title = 'SolarStreetLink'; clearCharts(); return; }
    if (!devices) { app.innerHTML = `<p class="empty">${t(serverOk ? 'loading' : 'liveNoServer')}</p>`; return; }
    const [path, query] = location.hash.replace(/^#\/?/, '').split('?');
    if (query !== undefined) {
      const p = new URLSearchParams(query);
      Object.assign(state, { q: '', area: p.get('area') || '', status: p.get('status') || '', page: 1, level: +p.get('level') || 0, done: false });
      history.replaceState(null, '', '#/' + path);
    }
    // The draft's menu, then Users for admins.
    const allowed = ['dashboard', 'devices', 'repairs', 'analytics', 'settings', 'users'].filter(r => r !== 'users' || isAdmin());
    const route = allowed.includes(path) ? path : 'dashboard';
    app.innerHTML = `<div class="shell"><aside><div class="brand">${icon('sun')}<div><b>SolarStreetLink</b><small>${t('tagline')}</small></div></div>
      <nav>${allowed.map(r => `<a href="#/${r}" ${r === route ? 'aria-current="page"' : ''}>${icon(r)}<span>${t(r)}</span></a>`).join('')}</nav>
      <div class="account"><button class="me" id="account" title="${t('myAccount')}" aria-haspopup="dialog">${icon('account')}<span><b>${esc(user.name)}</b><small>${t(user.role)}</small></span></button><button class="icon-btn" id="signout" title="${t('signout')}" aria-label="${t('signout')}">${icon('signout')}</button></div></aside>
      <div class="content"><div class="server-down" id="live" role="status"></div><main id="main"></main></div></div>`;
    banner();
    $('#account').onclick = accountDialog;
    $('#signout').onclick = signOut;
    pages[route]($('#main'));
    document.title = `${t(route)} – SolarStreetLink`;
    clearCharts();
  }

  // Shows new data without losing the place: scroll, search box and open dialogs stay as they are.
  function refresh() {
    if (dlg.open) { stale = true; banner(); return; }
    if (repaint) { banner(); repaint(); return; }
    const y = scrollY; render(); scrollTo(0, y);
  }

  addEventListener('hashchange', () => { if (dlg.open) dlg.close(); render(); scrollTo(0, 0); $('h1')?.focus({ preventScroll: true }); });
  darkQuery.addEventListener('change', () => { if (state.theme === 'auto') { applyTheme(); if (!dlg.open && devices) render(); } });
  applyTheme();
  const poll = async () => { if (user) { const changed = await load(); if (changed && user) refresh(); else if (user) banner(); } setTimeout(poll, 10e3); };
  (async () => {
    $('#app').innerHTML = `<p class="empty">${t('loading')}</p>`;
    try {
      const s = await getJson('/api/session');
      firstRun = s.firstRun;
      if (s.user) await signedIn(s.user); else render();
    } catch { serverOk = false; $('#app').innerHTML = `<p class="empty">${t('liveNoServer')}</p>`; }
    setTimeout(poll, 10e3);
  })();
})();
