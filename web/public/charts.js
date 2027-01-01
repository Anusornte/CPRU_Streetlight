// Small SVG charts: one y-axis each, hover tooltip, and a data table for every chart.
(() => {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const tip = () => document.getElementById('tip');
  const show = (o, v) => (v === null ? '–' : o.format(v));   // null = no reading

  function ticks(min, max) {
    if (min === max) max = min + 1;
    const raw = (max - min) / 3, mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
    const out = [];
    for (let v = Math.floor(min / step) * step; v < max + step * 0.999; v += step) out.push(+v.toFixed(6));
    return out;
  }

  function showTip(host, x, y, label, rows) {
    const el = tip();
    // Inside an open dialog the tooltip must live in the same top layer.
    (host.closest('dialog') || document.body).append(el);
    el.innerHTML = `<b>${esc(label)}</b>` + rows.map(r => `<span><i style="background:${r.color}"></i>${esc(r.name)}<strong>${esc(r.value)}</strong></span>`).join('');
    el.style.display = 'block';
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = Math.max(8, Math.min(innerWidth - w - 8, x + 14)) + 'px';
    el.style.top = Math.max(8, y - h - 12) + 'px';
  }
  const hideTip = () => { tip().style.display = 'none'; };

  // opts: {type:'line'|'bar', labels, longLabels, series:[{name,color,values}], format, height, zero, max, title, tableLabel, direct}
  function draw(host, o) {
    const W = host.clientWidth, H = o.height || 170;
    if (!W) return;
    if (o.series.every(s => s.values.every(v => v === null))) { host.innerHTML = `<p class="empty">${esc(o.empty)}</p>`; return; }
    const all = o.series.flatMap(s => s.values).filter(v => v !== null), n = o.labels.length;
    const ys = ticks(o.type === 'bar' || o.zero ? Math.min(0, ...all) : Math.min(...all), o.max ?? Math.max(...all));
    const lo = ys[0], hi = ys[ys.length - 1];
    const L = Math.max(...ys.map(v => o.format(v).length)) * 7 + 10, R = 12, T = o.direct ? 22 : 10, B = 24;
    const iw = W - L - R, ih = H - T - B, y = v => T + ih * (1 - (v - lo) / (hi - lo));
    const band = iw / n, x = i => (o.type === 'bar' ? L + band * (i + 0.5) : L + (n < 2 ? iw / 2 : (iw * i) / (n - 1)));
    const every = Math.max(1, Math.ceil(n / Math.floor(iw / (Math.max(...o.labels.map(l => l.length)) * 7 + 14))));

    let g = ys.map(v => `<line class="${v === 0 ? 'base' : 'grid'}" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${o.format(v)}</text>`).join('');
    o.labels.forEach((l, i) => {
      if (i % every === 0) g += `<text x="${x(i)}" y="${H - 6}" text-anchor="${o.type === 'line' && i === n - 1 ? 'end' : 'middle'}">${esc(l)}</text>`;
    });
    if (o.type === 'line') {
      g += `<line class="cross" y1="${T}" y2="${T + ih}" visibility="hidden"/>`;
      for (const s of o.series) {
        const has = i => (s.values[i] ?? null) !== null;
        // a reading between two gaps has no line, so it gets a dot
        g += s.values.map((v, i) => (has(i) && !has(i - 1) && !has(i + 1) ? `<circle r="3" cx="${x(i)}" cy="${y(v)}" fill="${s.color}"/>` : '')).join('');
        g += `<path d="${s.values.map((v, i) => (has(i) ? `${has(i - 1) ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}` : '')).join('')}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
        g += `<circle class="dot" r="4.5" fill="${s.color}" visibility="hidden"/>`;
      }
    } else {
      const k = o.series.length, bw = Math.max(2, Math.min(28, (band * 0.72 - 2 * (k - 1)) / k)), total = bw * k + 2 * (k - 1);
      o.series.forEach((s, j) => s.values.forEach((v, i) => {
        if (v === null) return;
        const bx = x(i) - total / 2 + j * (bw + 2), top = y(v), h = y(0) - top, r = Math.min(4, bw / 2, h);
        if (h > 0) g += `<path data-i="${i}" fill="${s.color}" d="M${bx},${y(0)}v${-(h - r)}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}v${h - r}z"/>`;
        if (o.direct) g += `<text class="direct" x="${bx + bw / 2}" y="${top - 6}" text-anchor="middle">${o.format(v)}</text>`;
      }));
    }

    const legend = o.series.length > 1 ? `<div class="legend">${o.series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
    const open = host.querySelector('details')?.open;
    host.innerHTML = `${legend}<svg width="${W}" height="${H}" role="img" aria-label="${esc(o.title)}">${g}</svg>
      <details class="chart-table"${open ? ' open' : ''}><summary>${esc(o.tableLabel)}</summary><div><table><thead><tr><th></th>${o.series.map(s => `<th>${esc(s.name)}</th>`).join('')}</tr></thead>
      <tbody>${o.labels.map((l, i) => `<tr><th>${esc((o.longLabels || o.labels)[i])}</th>${o.series.map(s => `<td>${show(o, s.values[i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;

    const svg = host.querySelector('svg');
    svg.onpointermove = e => {
      const px = e.clientX - svg.getBoundingClientRect().left;
      const i = Math.max(0, Math.min(n - 1, o.type === 'bar' ? Math.floor((px - L) / band) : Math.round(((px - L) / iw) * (n - 1))));
      if (o.type === 'line') {
        const c = svg.querySelector('.cross');
        c.setAttribute('x1', x(i)); c.setAttribute('x2', x(i)); c.setAttribute('visibility', 'visible');
        svg.querySelectorAll('.dot').forEach((d, j) => { if (o.series[j].values[i] === null) return d.setAttribute('visibility', 'hidden'); d.setAttribute('cx', x(i)); d.setAttribute('cy', y(o.series[j].values[i])); d.setAttribute('visibility', 'visible'); });
      } else svg.querySelectorAll('[data-i]').forEach(p => p.setAttribute('opacity', +p.dataset.i === i ? 1 : 0.45));
      showTip(host, e.clientX, e.clientY, (o.longLabels || o.labels)[i], o.series.map(s => ({ name: s.name, color: s.color, value: show(o, s.values[i]) + (o.unit && s.values[i] !== null ? ' ' + o.unit : '') })));
    };
    svg.onpointerleave = () => {
      hideTip();
      svg.querySelectorAll('.cross,.dot').forEach(el => el.setAttribute('visibility', 'hidden'));
      svg.querySelectorAll('[data-i]').forEach(p => p.removeAttribute('opacity'));
    };
  }

  const mounted = new Map();
  const ro = new ResizeObserver(entries => entries.forEach(({ target, contentRect }) => {
    const m = mounted.get(target);
    if (m && m.width !== Math.round(contentRect.width)) { m.width = Math.round(contentRect.width); draw(target, m.opts); }
  }));
  window.chart = (host, opts) => { mounted.set(host, { opts, width: host.clientWidth }); draw(host, opts); ro.observe(host); };
  window.clearCharts = () => { hideTip(); for (const el of mounted.keys()) if (!el.isConnected) { ro.unobserve(el); mounted.delete(el); } };
  window.esc = esc;
})();
