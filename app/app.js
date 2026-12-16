(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const qs = new URLSearchParams(window.location.search);

  const isGitHubPages = /\.github\.io$/i.test(window.location.hostname);
  const defaultServer = qs.get('server') || localStorage.getItem('ari_server_url') || (isGitHubPages ? '' : window.location.origin);
  const defaultToken = qs.get('token') || localStorage.getItem('ari_token') || '';
  if (qs.get('server')) localStorage.setItem('ari_server_url', qs.get('server').replace(/\/+$/, ''));
  if (qs.get('token')) localStorage.setItem('ari_token', qs.get('token'));

  const state = {
    server: defaultServer.replace(/\/+$/, ''),
    token: defaultToken,
    symbol: 'XAUUSD',
    tf: '15m',
    depth: 'standard',
    board: null,
    pilot: null,
    layers: { ema20: true, sma50: true, vwap: true, levels: true, structure: true, smc: true, plan: true },
    visible: 60,
    pan: 0,
    hoverIdx: null,
    sseCtrl: null,
    chatCid: null,
    chatBusy: false,
  };

  function digitsFor(sym, price) {
    const s = (sym || '').toUpperCase();
    if (s.endsWith('JPY')) return 3;
    return Math.abs(Number(price) || 0) < 10 ? 5 : 2;
  }

  function fmtPx(sym, v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    return n.toFixed(digitsFor(sym, n));
  }

  function toast(msg, ms = 2800) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hidden'), ms);
  }

  function headers(extra = {}) {
    const h = { 'X-Ari-Lang': 'fr', ...extra };
    if (state.token) h['Authorization'] = `Bearer ${state.token}`;
    return h;
  }

  function apiUrl(path, query) {
    if (!state.server) throw new Error('Configurez votre serveur ARI Pro dans l’onglet 📱 iPhone.');
    let u = `${state.server}${path}`;
    if (query) {
      const sp = new URLSearchParams(query);
      u += `?${sp.toString()}`;
    }
    return u;
  }

  async function apiGet(path, query) {
    const res = await fetch(apiUrl(path, query), { headers: headers() });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function apiSend(method, path, body) {
    const res = await fetch(apiUrl(path), {
      method,
      headers: headers({ 'Content-Type': 'application/json' }),
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        detail = j.detail || (j.error && j.error.message) || detail;
      } catch (_) {}
      throw new Error(detail);
    }
    return res.json();
  }

  // ---------- Navigation & Theme ----------
  function switchTab(tab) {
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tab}`));
    document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    if (tab === 'alerts') loadAlerts();
    if (tab === 'strats' && !$('strats-list').children.length) loadBotsCatalog();
    if (tab === 'board') requestAnimationFrame(drawChart);
  }

  document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $('btn-connect').addEventListener('click', () => switchTab('settings'));

  const savedTheme = localStorage.getItem('ari_theme') || 'dark';
  if (savedTheme === 'light') document.body.classList.add('light');
  $('btn-theme').addEventListener('click', () => {
    document.body.classList.toggle('light');
    localStorage.setItem('ari_theme', document.body.classList.contains('light') ? 'light' : 'dark');
    drawChart();
  });

  // iPhone Safari Install Banner
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (isIos && !isStandalone && !localStorage.getItem('ari_ios_banner_dismissed')) {
    $('ios-install-banner').classList.remove('hidden');
  }
  $('ios-banner-close').addEventListener('click', () => {
    $('ios-install-banner').classList.add('hidden');
    localStorage.setItem('ari_ios_banner_dismissed', '1');
  });

  if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // ---------- Connection & Health ----------
  $('srv-url').value = state.server;
  $('srv-token').value = state.token;

  async function checkHealth() {
    const dot = $('live-dot');
    const sub = $('conn-sub');
    if (!state.server) {
      dot.textContent = '● Serveur requis';
      dot.classList.add('off');
      sub.textContent = 'Touchez 📱 iPhone pour relier votre Mac / VPS';
      return false;
    }
    try {
      const t0 = performance.now();
      const h = await apiGet('/health');
      const ms = Math.round(performance.now() - t0);
      dot.textContent = `● Live ${ms}ms`;
      dot.classList.remove('off');
      sub.textContent = `v${h.version || '1.3.11'} · ${new URL(state.server).host}`;
      return true;
    } catch (e) {
      dot.textContent = '● Hors ligne';
      dot.classList.add('off');
      sub.textContent = `Serveur inaccessible (${e.message})`;
      return false;
    }
  }

  $('srv-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    state.server = $('srv-url').value.trim().replace(/\/+$/, '');
    state.token = $('srv-token').value.trim();
    localStorage.setItem('ari_server_url', state.server);
    localStorage.setItem('ari_token', state.token);
    const st = $('srv-status');
    st.classList.remove('hidden', 'ok');
    st.textContent = 'Test de connexion…';
    const ok = await checkHealth();
    if (ok) {
      st.classList.add('ok');
      st.textContent = 'Connexion établie ✓ Chargement du Superboard…';
      await loadSuperboard();
      switchTab('board');
    } else {
      st.textContent = 'Impossible de joindre le serveur. Vérifiez l’URL HTTPS, le pare-feu ou le jeton.';
    }
  });

  // ---------- Superboard ----------
  $('sym-select').addEventListener('change', (e) => {
    state.symbol = e.target.value;
    state.pan = 0;
    state.hoverIdx = null;
    state.pilot = null;
    $('pilot-box').classList.add('hidden');
    $('al-sym').value = state.symbol;
    loadSuperboard();
  });

  $('tf-group').querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      $('tf-group').querySelectorAll('button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.tf = b.dataset.tf;
      state.pan = 0;
      state.hoverIdx = null;
      loadSuperboard();
    });
  });

  $('depth-select').addEventListener('change', (e) => {
    state.depth = e.target.value;
    loadSuperboard();
  });
  $('btn-refresh').addEventListener('click', () => loadSuperboard());

  function stopSse() {
    if (state.sseCtrl) {
      state.sseCtrl.abort();
      state.sseCtrl = null;
    }
  }

  async function startLiveStream() {
    stopSse();
    if (!state.server) return;
    const ctrl = new AbortController();
    state.sseCtrl = ctrl;
    try {
      const res = await fetch(
        apiUrl('/ari/markets/candles/stream', { symbol: state.symbol, tf: state.tf, n: '3' }),
        { headers: headers({ Accept: 'text/event-stream' }), signal: ctrl.signal }
      );
      if (!res.ok || !res.body) return;
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          try {
            const payload = JSON.parse(line.slice(5));
            applyLiveTick(payload);
          } catch (_) {}
        }
      }
    } catch (_) {}
  }

  function applyLiveTick(r) {
    if (!state.board) return;
    let px = (r.quote && Number(r.quote.price)) || Number(r.price) || 0;
    if (!px && Array.isArray(r.candles) && r.candles.length) {
      const last = r.candles[r.candles.length - 1];
      px = Array.isArray(last) ? Number(last[4]) : Number(last.c || last.close || 0);
    }
    if (!px || px <= 0) return;
    const candles = state.board.candles || [];
    if (candles.length) {
      const c = candles[candles.length - 1];
      c.c = px;
      if (px > c.h) c.h = px;
      if (px < c.l) c.l = px;
    }
    const ref = candles.length > 1 ? Number(candles[candles.length - 2].c) : px;
    const chg = px - ref;
    const chgPct = ref > 0 ? (chg / ref) * 100 : 0;
    state.board.price = px;
    state.board.change = chg;
    state.board.change_pct = chgPct;
    $('hero-price').textContent = fmtPx(state.symbol, px);
    const hc = $('hero-chg');
    hc.textContent = `${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}%`;
    hc.className = `hero-chg ${chgPct >= 0 ? 'pos' : 'neg'}`;
    $('live-dot').textContent = '● SSE Live';
    $('live-dot').classList.remove('off');
    drawChart();
  }

  async function loadSuperboard() {
    const st = $('board-status');
    st.classList.add('hidden');
    if (!state.server) {
      st.textContent = 'Connectez votre moteur ARI Pro dans l’onglet 📱 iPhone (Mac via Cloudflare Tunnel, Wi-Fi LAN ou VPS).';
      st.classList.remove('hidden');
      return;
    }
    try {
      const d = await apiGet('/ari/markets/superboard', {
        symbol: state.symbol,
        tf: state.tf,
        mode: 'analysis',
        depth: state.depth,
      });
      if (!d.ok) throw new Error(d.error || 'Données indisponibles');
      state.board = d;
      renderBoard(d);
      startLiveStream();
    } catch (e) {
      st.textContent = `Erreur Superboard : ${e.message}`;
      st.classList.remove('hidden');
    }
  }

  function renderBoard(d) {
    const sym = d.symbol || state.symbol;
    const v = d.verdict || {};
    const p = d.trade_plan || {};
    const r = d.rating || {};
    const vp = d.volume_profile || {};
    const levels = d.key_levels || [];
    const smc = d.smc_zones || [];
    const news = d.news || {};

    $('hero-sym').textContent = `${sym} · ${state.tf.toUpperCase()}`;
    $('hero-price').textContent = fmtPx(sym, d.price);
    const pct = Number(d.change_pct || 0);
    const hc = $('hero-chg');
    hc.textContent = `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
    hc.className = `hero-chg ${pct >= 0 ? 'pos' : 'neg'}`;

    const bias = String(v.bias || 'Neutral');
    const hb = $('hero-bias');
    hb.textContent = bias;
    hb.className = `bias-badge ${bias === 'Bullish' ? 'bull' : bias === 'Bearish' ? 'bear' : ''}`;

    $('verdict-conf').textContent = v.confidence || '—';
    $('verdict-headline').textContent = v.headline || '—';
    $('verdict-callout').textContent = v.callout || '';
    $('verdict-bullets').innerHTML = (v.bullets || [])
      .map((b) => `<li><strong>${esc(b.title)}</strong> — ${esc(b.text)}</li>`)
      .join('');

    $('plan-side').textContent = p.side || '—';
    $('plan-metrics').innerHTML = `
      <div class="metric-box"><div class="metric-k">Risque</div><div class="metric-v neg">${esc(p.risk_pct)}%</div></div>
      <div class="metric-box"><div class="metric-k">Gain TP1</div><div class="metric-v pos">+${esc(p.reward1_pct)}%</div></div>
      <div class="metric-box"><div class="metric-k">R:R</div><div class="metric-v">1:${esc(p.rr1)} / 1:${esc(p.rr2)}</div></div>`;
    $('plan-rows').innerHTML = `
      <div class="kv-row"><span class="kv-k">Entrée (${esc(p.entry_type || '')})</span><span class="kv-v">${fmtPx(sym, p.entry)}</span></div>
      <div class="kv-row"><span class="kv-k neg">Stop Loss</span><span class="kv-v neg">${fmtPx(sym, p.stop)}</span></div>
      <div class="kv-row"><span class="kv-k pos">Take Profit 1</span><span class="kv-v pos">${fmtPx(sym, p.tp1)}</span></div>
      <div class="kv-row"><span class="kv-k pos">Take Profit 2</span><span class="kv-v pos">${fmtPx(sym, p.tp2)}</span></div>`;

    $('al-val').value = fmtPx(sym, p.entry || d.price);

    $('rating-summary').textContent = r.summary || 'Neutral';
    $('rating-counts').innerHTML = `<span class="neg">Vente ${r.sell || 0}</span><span>Neutre ${r.neutral || 0}</span><span class="pos">Achat ${r.buy || 0}</span>`;
    $('rating-list').innerHTML = (r.indicators || [])
      .map((ind) => `<div class="kv-row"><span class="kv-k">${esc(ind.name)}</span><span class="kv-v ${ind.signal === 'Buy' ? 'pos' : ind.signal === 'Sell' ? 'neg' : ''}">${esc(ind.value)} · ${esc(ind.signal)}</span></div>`)
      .join('');

    $('vp-poc').textContent = `POC ${fmtPx(sym, vp.poc)}`;
    $('vp-stats').innerHTML = `
      <div class="metric-box"><div class="metric-k">VAH</div><div class="metric-v">${fmtPx(sym, vp.vah)}</div></div>
      <div class="metric-box"><div class="metric-k">POC</div><div class="metric-v">${fmtPx(sym, vp.poc)}</div></div>
      <div class="metric-box"><div class="metric-k">VAL</div><div class="metric-v">${fmtPx(sym, vp.val)}</div></div>`;
    $('smc-list').innerHTML = smc.length
      ? smc.map((z) => `<div class="smc-item ${z.side === 'bear' ? 'bear' : 'bull'}"><span>${esc(z.label)}</span><span>${fmtPx(sym, z.low)}–${fmtPx(sym, z.high)} (${z.dist_pct >= 0 ? '+' : ''}${z.dist_pct}%)</span></div>`).join('')
      : '<div class="muted-sm">Aucune zone OB/FVG active sur cette UT.</div>';

    $('levels-list').innerHTML = levels.slice(0, 7)
      .map((lv) => `<div class="kv-row"><span class="kv-k">${esc(lv.label)}</span><span class="kv-v ${lv.kind === 'res' ? 'neg' : lv.kind === 'sup' ? 'pos' : ''}">${fmtPx(sym, lv.price)}</span></div>`)
      .join('');

    $('news-sent').textContent = news.sentiment || 'Mixed';
    $('news-list').innerHTML = (news.headlines || [])
      .map((h) => `<div class="news-item"><div class="news-t">${esc(h.title)}</div><div class="news-m">${esc(h.source)} · ${esc(h.age)}</div></div>`)
      .join('');

    drawChart();
    if (state.pilot) renderPilot(state.pilot);
  }

  // Trade Pilot instant pills
  function renderPilot(key) {
    const d = state.board;
    const box = $('pilot-box');
    if (!d || !key) {
      box.classList.add('hidden');
      return;
    }
    const sym = d.symbol || state.symbol;
    const p = d.trade_plan || {};
    const v = d.verdict || {};
    const vp = d.volume_profile || {};
    const r = d.rating || {};
    const smc = d.smc_zones || [];
    const levels = d.key_levels || [];
    const map = {
      brief: `<strong>Brief instantané — ${sym} (${state.tf})</strong><br>Biais : ${esc(v.bias)} (${esc(v.confidence)}) · Note : ${esc(r.summary)}<br>Prix ${fmtPx(sym, d.price)} vs POC ${fmtPx(sym, vp.poc)} · Value Area ${fmtPx(sym, vp.val)}–${fmtPx(sym, vp.vah)}.`,
      levels: `<strong>Niveaux & Liquidité</strong><br>${levels.slice(0, 4).map((l) => `• ${esc(l.label)} : ${fmtPx(sym, l.price)}`).join('<br>')}`,
      flow: `<strong>Order Flow</strong><br>• POC : ${fmtPx(sym, vp.poc)} · VAH : ${fmtPx(sym, vp.vah)} · VAL : ${fmtPx(sym, vp.val)}<br>• Zones SMC actives : ${smc.length} (${smc.filter((z) => z.side === 'bear').length} bear / ${smc.filter((z) => z.side === 'bull').length} bull).`,
      risks: `<strong>Risques & Invalidation</strong><br>• Invalidation stricte au-delà de ${fmtPx(sym, p.stop)} (${esc(p.risk_pct)}% risque).<br>• Ne jamais moyenner à la baisse si clôture au-delà du stop.`,
      guide: `<strong>Playbook ${sym}</strong><br>1. Attendre rejet / absorption autour de ${fmtPx(sym, p.entry)}.<br>2. Stop ${fmtPx(sym, p.stop)}, TP1 ${fmtPx(sym, p.tp1)} (1:${esc(p.rr1)}R), TP2 ${fmtPx(sym, p.tp2)} (1:${esc(p.rr2)}R).`,
      plan: `<strong>Plan ${esc(p.side)}</strong><br>• Entrée : ${fmtPx(sym, p.entry)}<br>• Stop : ${fmtPx(sym, p.stop)}<br>• TP1 : ${fmtPx(sym, p.tp1)} (${esc(p.rr1)}R) · TP2 : ${fmtPx(sym, p.tp2)} (${esc(p.rr2)}R)`,
    };
    box.innerHTML = map[key] || '';
    box.classList.remove('hidden');
  }

  $('pilot-pills').querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      const k = b.dataset.pilot;
      state.pilot = state.pilot === k ? null : k;
      $('pilot-pills').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x.dataset.pilot === state.pilot));
      renderPilot(state.pilot);
    });
  });

  // Plan quick SL/TP1 alerts -> real POST /ari/trading/alerts/pro
  $('btn-plan-alerts').addEventListener('click', async () => {
    const p = state.board && state.board.trade_plan;
    if (!p) return;
    const isShort = String(p.side || '').toUpperCase() === 'SHORT';
    try {
      await apiSend('POST', '/ari/trading/alerts/pro', {
        symbol: state.symbol, tf: state.tf, kind: 'price',
        direction: isShort ? 'above' : 'below', params: { price: Number(p.stop) },
        note: `PWA ${state.tf} SL (${p.side})`, repeat_mode: 'once',
      });
      await apiSend('POST', '/ari/trading/alerts/pro', {
        symbol: state.symbol, tf: state.tf, kind: 'price',
        direction: isShort ? 'below' : 'above', params: { price: Number(p.tp1) },
        note: `PWA ${state.tf} TP1 (${p.side})`, repeat_mode: 'once',
      });
      toast(`Alertes SL (${fmtPx(state.symbol, p.stop)}) & TP1 (${fmtPx(state.symbol, p.tp1)}) actives ✓`);
    } catch (e) {
      toast(`Erreur alerte : ${e.message}`);
    }
  });

  // ---------- Interactive Canvas Chart ----------
  $('layer-chips').querySelectorAll('button[data-layer]').forEach((b) => {
    b.addEventListener('click', () => {
      const k = b.dataset.layer;
      state.layers[k] = !state.layers[k];
      b.classList.toggle('on', state.layers[k]);
      drawChart();
    });
  });
  $('btn-zoom-in').addEventListener('click', () => { state.visible = Math.max(16, state.visible - 12); drawChart(); });
  $('btn-zoom-out').addEventListener('click', () => { state.visible = Math.min(180, state.visible + 16); drawChart(); });
  $('btn-zoom-reset').addEventListener('click', () => { state.visible = 60; state.pan = 0; state.hoverIdx = null; drawChart(); });

  const canvas = $('board-canvas');
  let dragStartX = null;
  let dragStartPan = 0;

  function chartSlice() {
    const all = (state.board && state.board.candles) || [];
    const total = all.length;
    const vis = Math.min(total, Math.max(12, state.visible));
    const maxPan = Math.max(0, total - vis);
    const pan = Math.min(maxPan, Math.max(0, state.pan));
    const end = total - pan;
    const start = Math.max(0, end - vis);
    return { slice: all.slice(start, end), start, end, total, maxPan };
  }

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    dragStartX = e.clientX;
    dragStartPan = state.pan;
    updateHover(e.clientX);
  });
  canvas.addEventListener('pointermove', (e) => {
    const { slice, maxPan } = chartSlice();
    if (!slice.length) return;
    if (dragStartX !== null) {
      const chartW = Math.max(1, canvas.clientWidth - 76);
      const pxPerBar = Math.max(3, chartW / slice.length);
      const deltaBars = Math.round((e.clientX - dragStartX) / pxPerBar);
      state.pan = Math.min(maxPan, Math.max(0, dragStartPan + deltaBars));
    }
    updateHover(e.clientX);
    drawChart();
  });
  canvas.addEventListener('pointerup', () => { dragStartX = null; });
  canvas.addEventListener('pointerleave', () => { dragStartX = null; state.hoverIdx = null; drawChart(); });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    state.visible = Math.min(180, Math.max(16, state.visible + (e.deltaY > 0 ? 8 : -8)));
    drawChart();
  }, { passive: false });

  function updateHover(clientX) {
    const { slice } = chartSlice();
    if (!slice.length) return;
    const rect = canvas.getBoundingClientRect();
    const chartW = Math.max(1, rect.width - 76);
    const x = clientX - rect.left;
    const idx = Math.max(0, Math.min(slice.length - 1, Math.floor((x / chartW) * slice.length)));
    state.hoverIdx = idx;
    const c = slice[idx];
    $('chart-ohlc').textContent = `O:${fmtPx(state.symbol, c.o)} H:${fmtPx(state.symbol, c.h)} L:${fmtPx(state.symbol, c.l)} C:${fmtPx(state.symbol, c.c)}`;
  }

  function drawChart() {
    if (!state.board) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w < 20 || h < 20) return;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const light = document.body.classList.contains('light');
    const textCol = light ? '#475569' : '#94a3b8';
    const gridCol = light ? 'rgba(15,23,42,0.08)' : 'rgba(148,163,184,0.12)';
    const { slice, start, end } = chartSlice();
    if (!slice.length) return;

    const plan = state.layers.plan ? (state.board.trade_plan || {}) : {};
    const smc = state.layers.smc ? (state.board.smc_zones || []) : [];
    const structure = state.layers.structure ? (state.board.structure || []) : [];

    let lo = Infinity, hi = -Infinity;
    for (const c of slice) {
      if (c.l < lo) lo = c.l;
      if (c.h > hi) hi = c.h;
    }
    const rawLo = lo, rawHi = hi;
    for (const k of ['stop', 'entry', 'tp1', 'tp2']) {
      const v = Number(plan[k]);
      if (v > 0) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    }
    if (hi <= lo) hi = lo + 1;
    const pad = (hi - lo) * 0.08;
    lo -= pad; hi += pad;

    const chartW = w - 76;
    const chartH = h - 22;
    const yOf = (p) => chartH - ((p - lo) / (hi - lo)) * chartH;
    const step = chartW / slice.length;

    // Grid + right Y-axis
    ctx.font = '600 10px -apple-system, sans-serif';
    ctx.strokeStyle = gridCol;
    ctx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const p = lo + ((hi - lo) * g) / 4;
      const y = yOf(p);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(chartW, y); ctx.stroke();
      ctx.fillStyle = textCol;
      ctx.fillText(fmtPx(state.symbol, p), chartW + 5, y + 3);
    }

    // SMC Zones
    for (const z of smc) {
      const y1 = yOf(Number(z.high)), y2 = yOf(Number(z.low));
      ctx.fillStyle = z.side === 'bear' ? 'rgba(239,68,68,0.13)' : 'rgba(16,185,129,0.13)';
      ctx.fillRect(0, Math.min(y1, y2), chartW, Math.abs(y2 - y1));
    }

    // Key Levels
    if (state.layers.levels && rawHi > rawLo) {
      const fib50 = rawLo + (rawHi - rawLo) * 0.5;
      const fib61 = rawLo + (rawHi - rawLo) * 0.618;
      [[rawHi, 'High', '#ef4444'], [fib61, '61.8%', '#f59e0b'], [fib50, '50%', '#3b82f6'], [rawLo, 'Low', '#10b981']].forEach(([val, lbl, col]) => {
        const y = yOf(val);
        ctx.strokeStyle = col;
        ctx.globalAlpha = 0.35;
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(chartW, y); ctx.stroke();
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = col;
        ctx.fillText(`${lbl} ${fmtPx(state.symbol, val)}`, 6, y - 3);
        ctx.globalAlpha = 1;
      });
    }

    // Candles + EMAs + VWAP
    const bw = Math.max(2, step * 0.62);
    const linePts = { ema20: [], sma50: [], vwap: [] };
    let cumPv = 0, cumV = 0;
    slice.forEach((c, i) => {
      const x = i * step + step / 2;
      const col = c.c >= c.o ? '#10b981' : '#ef4444';
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, yOf(c.h)); ctx.lineTo(x, yOf(c.l)); ctx.stroke();
      const top = yOf(Math.max(c.o, c.c)), bot = yOf(Math.min(c.o, c.c));
      ctx.fillStyle = col;
      ctx.fillRect(x - bw / 2, top, bw, Math.max(1.2, bot - top));

      const vol = Math.max(c.h - c.l, 0.0001);
      cumPv += ((c.h + c.l + c.c) / 3) * vol;
      cumV += vol;
      linePts.vwap.push([x, yOf(cumPv / cumV)]);
      if (c.ema20) linePts.ema20.push([x, yOf(c.ema20)]);
      if (c.sma50) linePts.sma50.push([x, yOf(c.sma50)]);
    });

    const drawLine = (pts, color) => {
      if (pts.length < 2) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.stroke();
    };
    if (state.layers.ema20) drawLine(linePts.ema20, '#a855f7');
    if (state.layers.sma50) drawLine(linePts.sma50, '#f59e0b');
    if (state.layers.vwap) drawLine(linePts.vwap, '#0ea5e9');

    // BOS / CHoCH / HH / HL structure labels
    for (const pt of structure) {
      const idx = Number(pt.idx) - start;
      if (idx < 0 || idx >= slice.length) continue;
      const x = idx * step + step / 2;
      const y = yOf(Number(pt.price));
      const lbl = String(pt.label || '');
      ctx.fillStyle = (lbl === 'BOS' || lbl === 'CHoCH') ? '#ec4899' : pt.kind === 'high' ? '#ef4444' : '#10b981';
      ctx.fillText(lbl, x - 10, pt.kind === 'high' ? Math.max(10, y - 4) : Math.min(chartH - 3, y + 11));
    }

    // Trade plan lines + pills
    [['stop', 'SL', '#ef4444'], ['entry', 'EN', '#2563eb'], ['tp1', `T1`, '#10b981'], ['tp2', `T2`, '#059669']].forEach(([k, tag, col]) => {
      const v = Number(plan[k]);
      if (!v || v <= 0) return;
      const y = yOf(v);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(chartW + 2, y); ctx.stroke();
      ctx.fillStyle = col;
      ctx.fillRect(chartW + 2, y - 8, 72, 16);
      ctx.fillStyle = '#fff';
      ctx.fillText(`${tag} ${fmtPx(state.symbol, v)}`, chartW + 5, y + 3);
    });

    // Crosshair
    if (state.hoverIdx !== null && state.hoverIdx >= 0 && state.hoverIdx < slice.length) {
      const hx = state.hoverIdx * step + step / 2;
      const hy = yOf(slice[state.hoverIdx].c);
      ctx.strokeStyle = textCol;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(hx, 0); ctx.lineTo(hx, chartH); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, hy); ctx.lineTo(chartW, hy); ctx.stroke();
      ctx.setLineDash([]);
    }

    // X-axis time
    ctx.fillStyle = textCol;
    const every = Math.max(1, Math.floor(slice.length / 5));
    for (let i = 0; i < slice.length; i += every) {
      const dt = new Date(Number(slice[i].t) * 1000);
      const lbl = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      ctx.fillText(lbl, Math.min(chartW - 34, i * step), h - 6);
    }
  }
  window.addEventListener('resize', drawChart);

  // ---------- Chat / Iris (SSE Streaming) ----------
  function appendMsg(role, who, text) {
    const div = document.createElement('div');
    div.className = `msg ${role}`;
    div.innerHTML = `<div class="msg-who">${esc(who)}</div><div class="msg-body"></div>`;
    div.querySelector('.msg-body').textContent = text;
    $('chat-messages').appendChild(div);
    div.scrollIntoView({ behavior: 'smooth', block: 'end' });
    return div.querySelector('.msg-body');
  }

  async function sendChat(text) {
    if (!text.trim() || state.chatBusy) return;
    state.chatBusy = true;
    appendMsg('user', 'Vous', text);
    const bodyEl = appendMsg('assistant', 'ARI Pro · Iris', '…');
    try {
      const payload = { content: text };
      if (state.chatCid) payload.conversation_id = state.chatCid;
      const res = await fetch(apiUrl('/tontolo/chat'), {
        method: 'POST',
        headers: headers({ 'Content-Type': 'application/json', Accept: 'text/event-stream' }),
        body: JSON.stringify(payload),
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '', acc = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          try {
            const ev = JSON.parse(line.slice(5));
            if (ev.type === 'conversation' && ev.id) state.chatCid = ev.id;
            if (ev.type === 'delta' && ev.text) {
              acc += ev.text;
              bodyEl.textContent = acc;
            } else if (ev.type === 'error') {
              acc += `\n[Erreur : ${ev.message || 'indisponible'}]`;
              bodyEl.textContent = acc;
            }
          } catch (_) {}
        }
      }
      if (!acc) bodyEl.textContent = 'Réponse terminée.';
    } catch (e) {
      bodyEl.textContent = `Erreur de connexion : ${e.message}`;
    } finally {
      state.chatBusy = false;
    }
  }

  $('chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('chat-input').value;
    $('chat-input').value = '';
    sendChat(v);
  });
  document.querySelectorAll('.chat-chips button').forEach((b) => {
    b.addEventListener('click', () => sendChat(b.dataset.prompt));
  });

  // ---------- Strategies & 70+ Robots ----------
  async function loadBotsCatalog() {
    const st = $('strats-status');
    st.classList.add('hidden');
    try {
      const d = await apiGet('/ari/trading/bots');
      const items = d.items || [];
      $('strats-list').innerHTML = items.slice(0, 40).map((b) => `
        <div class="strat-row">
          <div>
            <div class="strat-name">${esc(b.name || b.id)}</div>
            <div class="strat-meta">${esc(b.category || 'robot')} · ${b.mql5 ? 'cBot + MT5 EA' : 'Stratégie native'}</div>
          </div>
          <span class="chip">${esc(b.id)}</span>
        </div>`).join('');
    } catch (e) {
      st.textContent = `Catalogue indisponible : ${e.message}`;
      st.classList.remove('hidden');
    }
  }

  $('btn-rank-bots').addEventListener('click', async () => {
    const st = $('strats-status');
    st.classList.remove('hidden', 'ok');
    st.textContent = `Backtest de tous les robots sur ${state.symbol} (${state.tf})…`;
    try {
      const res = await apiSend('POST', '/ari/trading/bots/rank', {
        symbol: state.symbol, tf: state.tf, risk_pct: 1.0, limit: 1500,
      });
      const items = res.items || [];
      const pos = items.filter((x) => Number(x.net_profit_pct || 0) > 0).length;
      st.classList.add('ok');
      st.textContent = `${items.length} stratégies testées sur ${state.symbol} ${state.tf} · ${pos} positives (spread réel inclus)`;
      $('strats-list').innerHTML = items.slice(0, 50).map((x) => {
        const net = Number(x.net_profit_pct || 0);
        return `
          <div class="strat-row">
            <div>
              <div class="strat-name">${esc(x.name || x.id)}</div>
              <div class="strat-meta">${x.total_trades || 0} trades · Win ${Number(x.win_rate_pct || 0).toFixed(1)}% · PF ${Number(x.profit_factor || 0).toFixed(2)}</div>
            </div>
            <div class="strat-pnl ${net >= 0 ? 'pos' : 'neg'}">${net >= 0 ? '+' : ''}${net.toFixed(1)}%</div>
          </div>`;
      }).join('');
    } catch (e) {
      st.textContent = `Erreur backtest : ${e.message}`;
    }
  });

  // ---------- Pro Alerts 24/7 & Telegram ----------
  async function loadAlerts() {
    if (!state.server) return;
    try {
      const res = await apiGet('/ari/trading/alerts/pro');
      const cloud = res.cloud || {};
      const tgOk = cloud.telegram_configured === true;
      $('tg-badge').textContent = tgOk ? 'Telegram lié ✓' : 'Telegram non lié';
      if (cloud.telegram_chat_id) $('tg-chat').value = cloud.telegram_chat_id;
      const list = res.alerts || [];
      $('alerts-list').innerHTML = list.length
        ? list.map((a) => `
          <div class="alert-row">
            <div>
              <div class="strat-name">${esc(a.symbol)} · ${esc(a.kind)} (${esc(a.direction)})</div>
              <div class="strat-meta">${esc(a.note || JSON.stringify(a.params))}</div>
            </div>
            <button class="btn-sm" data-del-alert="${a.id}">✕</button>
          </div>`).join('')
        : '<div class="muted-sm">Aucune alerte active.</div>';
      $('alerts-list').querySelectorAll('button[data-del-alert]').forEach((b) => {
        b.addEventListener('click', async () => {
          await apiSend('DELETE', `/ari/trading/alerts/pro/${b.dataset.delAlert}`);
          toast('Alerte supprimée');
          loadAlerts();
        });
      });
    } catch (e) {
      $('alerts-list').innerHTML = `<div class="muted-sm">Erreur : ${esc(e.message)}</div>`;
    }
  }

  $('btn-alerts-reload').addEventListener('click', loadAlerts);

  $('alert-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const sym = $('al-sym').value.trim().toUpperCase();
    const kindSel = $('al-kind').value;
    const dir = $('al-dir').value;
    const val = Number($('al-val').value);
    const note = $('al-note').value.trim();
    let kind = 'price';
    let params = { price: val };
    if (kindSel === 'rsi') {
      kind = 'indicator';
      params = { indicator: 'rsi', period: 14, threshold: val, op: dir === 'below' ? '<' : '>' };
    } else if (kindSel === 'ema') {
      kind = 'indicator';
      params = { indicator: 'price_ema', period: 20, op: dir === 'below' ? 'cross_down' : 'cross_up' };
    }
    try {
      await apiSend('POST', '/ari/trading/alerts/pro', {
        symbol: sym, tf: state.tf, kind, direction: dir, params, note, repeat_mode: 'once',
      });
      toast('Alerte Pro 24/7 créée ✓');
      $('al-note').value = '';
      loadAlerts();
    } catch (err) {
      toast(`Erreur : ${err.message}`);
    }
  });

  $('tg-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { enabled: true, telegram_chat_id: $('tg-chat').value.trim() };
    if ($('tg-token').value.trim()) body.telegram_bot_token = $('tg-token').value.trim();
    try {
      const res = await apiSend('PUT', '/ari/trading/alerts/cloud-config', body);
      $('tg-status').textContent = res.telegram_configured ? 'Telegram enregistré et relié ✓' : 'Configuration enregistrée.';
      $('tg-token').value = '';
      loadAlerts();
    } catch (err) {
      $('tg-status').textContent = `Erreur : ${err.message}`;
    }
  });

  $('btn-tg-test').addEventListener('click', async () => {
    $('tg-status').textContent = 'Envoi du test Telegram…';
    try {
      const res = await apiSend('POST', '/ari/trading/alerts/cloud-test', {});
      const chans = res.channels || [];
      $('tg-status').textContent = chans.length ? `Notification reçue (${chans.join(', ')}) ✓` : 'Aucun canal livré — vérifiez Token et Chat ID.';
    } catch (err) {
      $('tg-status').textContent = `Erreur test : ${err.message}`;
    }
  });

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  // ---------- Boot ----------
  (async () => {
    const ok = await checkHealth();
    if (ok) {
      loadSuperboard();
    } else if (!state.server) {
      switchTab('settings');
    }
  })();
})();
