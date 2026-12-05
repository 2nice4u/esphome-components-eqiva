// Eqiva Smart Lock – Web-App für die ESPHome-Web-GUI
// Version 3.9.0 (2026-12-05) – alle Dateien mit gleicher Version gehören zusammen (inkl. eqiva_components)
// Wird über "web_server: js_include: eqiva-smart-lock-app.js" in die Firmware eingebettet (gzip, ca. 15 KB).
// Liest alle Werte live über /events (Server-Sent Events) und bedient über die REST-Schnittstelle
// des ESP (POST /<domain>/<Name>/<aktion>). Läuft ohne Internet. Die ESPHome-Tabelle bleibt als
// "Expertenansicht" erreichbar (die lädt ESPHome bei local: false aus dem Internet).
// Fehlt ein Paket (Fingerprint, Zeitplan, …), blendet die App den Bereich einfach aus.
(function () {
  'use strict';
  const APP_VERSION = '3.9.0';
  const REPO = '2nice4u/esphome-components-eqiva';   // eigener Fork: nur diese Zeile ändern
  const GUIDE_URL = 'https://github.com/' + REPO + '/blob/main/docs/ANLEITUNG.md';
  const RELEASES_URL = 'https://github.com/' + REPO + '/releases';

  // ---------------------------------------------------------------- Zustand
  const E = {};                      // "domain/Name" -> letzter JSON-Stand vom ESP
  const S = {
    tab: 'start', title: '', conn: 'connecting', expert: false,
    theme: load('eqa-theme', 'auto'),
    flashHide: load('eqa-flashhide', '') === '1',
    anim: load('eqa-anim', 'auto'),  // Animationen auf diesem Gerät: auto / on / slow / off
    sc: load('eqa-sc', ''),          // zuletzt gesehene Zustandsfarben (gegen Farbsprung beim Neuladen)
    bedit: null,                     // Batteriesatz bearbeiten (Formular)
    imp: null,                       // Sicherung einspielen: geprüfte Datei mit Änderungen
    wiz: null,                       // Anlern-/Zuordnungs-Assistent
    pair: null,                      // Pairing-Assistent (Card Key nur im Speicher der Seite)
    sheet: null,                     // geöffnetes Detailfenster (Finger, Person, Platz)
    confirm: '',                     // Schlüssel einer Aktion, die auf "wirklich?" wartet
    acc: null,                       // Web-Zugang ändern: { user, pass, pass2, wait, seq } (nur im Speicher der Seite)
    wifi: null,                      // WLAN wechseln: { ssid, pass, wait, seq }
    upd: null,                       // Firmware-Upload: { file, name, pct, state, msg }
    latestOta: '',                   // Download-Link der .ota.bin im neuesten Release (falls vorhanden)
    busy: false, toast: '',
    live: false,                     // echte Werte vom ESP da (Startpaket nach dem Verbinden durch)
    cached: false,                   // gemerkter Stand aus dem Browser angezeigt (bis live)
    t0: Date.now(),                  // Seitenstart (Hinweis "Verbinde …" erst nach 0,5 s)
    latest: ''                       // neueste Release auf GitHub (Browser fragt höchstens alle 12 h)
  };
  function load(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* privat/gesperrt */ } }

  const has = (id) => Object.prototype.hasOwnProperty.call(E, id);
  const val = (id, d) => (has(id) && E[id].value !== undefined && E[id].value !== null ? E[id].value : d);
  const txt = (id, d) => { const v = val(id, null); return v === null || v === '' ? (d === undefined ? '' : d) : String(v); };
  const on = (id) => val(id, false) === true || txt(id) === 'ON';
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const stripTime = (s) => String(s || '').replace(/^\d\d:\d\d /, '');
  const seq = (id) => (has(id) ? E[id]._seq || 0 : 0);

  // ---------------------------------------------------------------- Update-Prüfung
  // Der Browser (nicht der ESP) fragt GitHub bei jedem Laden der Seite sofort nach der neuesten veröffentlichten
  // Release (kein Zwischenspeicher mehr). Der zuletzt bekannte Stand wird nur kurz gezeigt, bis die frische
  // Antwort da ist; ohne Internet bleibt es einfach bei diesem letzten Stand.
  const vcmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); } return 0; };
  async function checkUpdate() {
    let c = null;
    try { c = JSON.parse(load('eqa-upd', 'null')); } catch (e) { /* kaputt */ }
    if (c && c.v && c.v !== S.latest) { S.latest = c.v; S.latestOta = c.ota || ''; draw(); }
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10000);
    try {
      const r = await fetch('https://api.github.com/repos/' + REPO + '/releases/latest', { credentials: 'omit', signal: ctl.signal });
      if (!r.ok) return;
      const j = await r.json();
      const v = String(j.tag_name || '').replace(/^v/, '');
      if (!/^\d+\.\d+\.\d+$/.test(v)) return;
      // Fertiges Image: Release enthält eine .ota.bin für das Update per Upload in der Web-App
      const a = (j.assets || []).find((x) => /\.ota\.bin$/i.test(x.name || ''));
      const ota = a && /^https:\/\/github\.com\//.test(a.browser_download_url || '') ? a.browser_download_url : '';
      save('eqa-upd', JSON.stringify({ t: Date.now(), v, ota }));
      if (v !== S.latest || ota !== S.latestOta) { S.latest = v; S.latestOta = ota; draw(); }
    } catch (e) { /* offline oder GitHub nicht erreichbar */ } finally { clearTimeout(t); }
  }

  // ---------------------------------------------------------------- ESP-Zugriff
  async function post(id, action, params) {
    const i = id.indexOf('/');
    let url = '/' + id.slice(0, i) + '/' + encodeURIComponent(id.slice(i + 1)) + '/' + action;
    if (params) url += '?' + new URLSearchParams(params).toString();
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);   // nie endlos warten
    try {
      const r = await fetch(url, { method: 'POST', credentials: 'same-origin', signal: ctl.signal });
      if (!r.ok) throw new Error(id + ' ' + action + ': HTTP ' + r.status);
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Keine Antwort vom ESP – bitte nochmal versuchen');
      throw e;
    } finally {
      clearTimeout(t);
    }
  }
  async function run(steps, okText) {
    if (S.busy) return;
    if (!S.live) { toast('Einen Moment – der Stand wird noch aktualisiert'); return; }
    S.busy = true; draw();
    try {
      for (const st of steps) await post(st[0], st[1], st[2]);
      if (okText) toast(okText);
    } catch (e) {
      toast(/^Keine Antwort/.test(e.message) ? e.message : 'Fehler: ' + e.message);
    } finally {
      S.busy = false; draw();
    }
  }
  function toast(t) {
    S.toast = t; draw();
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { S.toast = ''; draw(); }, 3500);
  }

  // Gemerkter Stand: Beim Laden sofort die zuletzt gesehenen Werte zeigen (abgedunkelt, Bedienung gesperrt), bis das
  // Startpaket des ESP durch ist (1–2 s). Nur im eigenen Browser, je Gerät (Adresse). Eingabefelder und Knöpfe nur als
  // "vorhanden" (immer leer) – die Seitenwahl (z. B. Einrichtung) hängt an ihnen; Rückmeldungen gar nicht.
  const CACHE_KEY = 'eqa-cache:' + location.host;
  const cacheable = (id) => id !== 'text_sensor/Zugang Rückmeldung';
  const emptyOnly = (id) => /^(text|button)\//.test(id);
  function cacheLoad() {
    try {
      const c = JSON.parse(load(CACHE_KEY, 'null'));
      if (!c || !c.e || Date.now() - (c.t || 0) > 30 * 86400000) return;
      for (const id in c.e) if (cacheable(id) && !has(id)) E[id] = emptyOnly(id) ? { id, value: '', state: '', _seq: 0, _cached: true }
        : { id, value: c.e[id][0], state: c.e[id][1], _seq: 0, _cached: true };
      if (Object.keys(c.e).length) { S.cached = true; if (c.title) S.title = c.title; }
    } catch (e) { /* kaputt oder gesperrt */ }
  }
  function cacheSave() {
    if (!S.live) return;
    const e = {};
    for (const id in E) if (cacheable(id) && !E[id]._cached) e[id] = emptyOnly(id) ? ['', ''] : [E[id].value, E[id].state];
    save(CACHE_KEY, JSON.stringify({ t: Date.now(), title: S.title, e }));
  }
  // Startpaket durch = 350 ms lang keine neue Meldung (spätestens nach 4 s ab der ersten Meldung)
  function markLive() {
    clearTimeout(markLive.t);
    if (!markLive.first) markLive.first = Date.now();
    const go = () => { if (S.live) return; S.live = true; S.cached = false;
      for (const id in E) if (E[id]._cached) delete E[id];   // nicht mehr gemeldete Werte nicht stehen lassen
      cacheSave(); draw(); };
    if (Date.now() - markLive.first > 4000) go(); else markLive.t = setTimeout(go, 350);
  }

  function connect() {
    const es = new EventSource('/events');
    es.addEventListener('open', () => { S.conn = 'ok'; draw(); });
    es.addEventListener('error', () => { S.conn = 'lost'; draw(); });
    es.addEventListener('ping', (ev) => {
      try { const j = JSON.parse(ev.data); if (j.title) S.title = j.title; } catch (e) { /* leer */ }
      S.conn = 'ok'; draw();
    });
    es.addEventListener('state', (ev) => {
      let j;
      try { j = JSON.parse(ev.data); } catch (e) { return; }
      if (!j || !j.id) return;
      const prev = E[j.id] && !E[j.id]._cached ? E[j.id] : {};
      E[j.id] = Object.assign(prev, j);
      E[j.id]._seq = (E[j.id]._seq || 0) + 1;   // jede Meldung zählt, auch mit gleichem Text
      if (!S.live) markLive();
      draw();
    });
  }

  // ---------------------------------------------------------------- Daten aufbereiten
  const LOCK = {
    LOCKED: { label: 'Verriegelt', cls: 'st-locked', icon: 'lock' },
    UNLOCKED: { label: 'Aufgeschlossen', cls: 'st-unlocked', icon: 'unlock' },
    OPENED: { label: 'Geöffnet', cls: 'st-opened', icon: 'door' },
    MOVING: { label: 'Motor läuft …', cls: 'st-moving', icon: 'spin' },
    UNKNOWN: { label: 'Unbekannt / blockiert', cls: 'st-unknown', icon: 'alert' }
  };
  // Neon-Glasschloss im Platinen-Stil (Startseite). Geometrie einmal berechnen; Lichtimpulse, Leuchten und
  // Bügelfahrt laufen per CSS. Damit das ständige Neuzeichnen der App die Animationen nicht neu startet, hängen
  // alle Verzögerungen an der Variable --ph (aktuelle Zeit, wird bei jedem draw() gesetzt).
  const LOCK_ART = (() => {
    const lines = [];
    const bus = (n, start, dirOut, dirSide, step, L1, end) => {
      for (let i = 0; i < n; i++) {
        const k = i - (n - 1) / 2, a = Math.abs(k), sg = Math.sign(k);
        const p0 = [start[0] + step[0] * i, start[1] + step[1] * i], l1 = L1 + (n / 2 - a) * 8, d = sg === 0 ? 0 : 6 + a * 12;
        const p1 = [p0[0] + dirOut[0] * l1, p0[1] + dirOut[1] * l1];
        const p2 = [p1[0] + (dirOut[0] + dirSide[0] * sg) * d, p1[1] + (dirOut[1] + dirSide[1] * sg) * d];
        lines.push([p0, p1, p2, end(p2)]);
      }
    };
    bus(7, [98, 172], [-1, 0], [0, 1], [0, 10], 10, (q) => [14 + ((q[1] * 7) % 22), q[1]]);
    bus(7, [202, 172], [1, 0], [0, 1], [0, 10], 10, (q) => [286 - ((q[1] * 5) % 22), q[1]]);
    bus(7, [114, 244], [0, 1], [1, 0], [12, 0], 6, (q) => [q[0], 286 - ((q[0] * 3) % 14)]);
    let base = '', puls = '', vias = '';
    lines.forEach((pts, i) => {
      const d = 'M' + pts.map((q) => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join(' L');
      base += '<path d="' + d + '"/>';
      puls += '<path pathLength="100" d="' + d + '" style="animation-delay:calc(var(--ph,0ms) - ' + (i * 370) + 'ms)"/>';
      const e = pts[3];
      vias += '<circle class="v" cx="' + e[0] + '" cy="' + e[1] + '" r="4.6"/><circle class="vd" cx="' + e[0] + '" cy="' + e[1] + '" r="1.4"/>';
      if (i % 3 === 1) vias += '<circle class="v" cx="' + pts[2][0] + '" cy="' + pts[2][1] + '" r="3.4"/>';
    });
    let seed = 23, sp = '';
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 18; i++) sp += '<circle cx="' + (104 + rnd() * 92).toFixed(1) + '" cy="' + (166 + rnd() * 72).toFixed(1) + '" r="' + (rnd() * 1.4 + 0.4).toFixed(2) + '" opacity="' + (rnd() * 0.7 + 0.2).toFixed(2) + '"/>';
    return '<defs><filter id="eqnL" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
      '<filter id="eqnD" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
      '<filter id="eqnS" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="14"/></filter>' +
      '<linearGradient id="eqnG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/></linearGradient>' +
      '<clipPath id="eqnC"><rect x="0" y="0" width="300" height="164"/></clipPath></defs>' +
      '<circle class="ncore" cx="150" cy="200" r="70" filter="url(#eqnS)"/>' +
      '<g class="ntr"><g class="nbase">' + base + '</g><g class="nvia">' + vias + '</g><g class="npuls ne">' + puls + '</g></g>' +
      '<g clip-path="url(#eqnC)"><g class="nshk">' +
      '<path class="nshk-f" d="M120 210 V124 A30 30 0 0 1 180 124 V166"/>' +
      '<path class="nshk-e ne" d="M112 210 V124 A38 38 0 0 1 188 124 V166 H172 V124 A22 22 0 0 0 128 124 V210"/></g></g>' +
      '<rect class="nbg" x="98" y="160" width="104" height="84" rx="12"/>' +
      '<rect class="nbody ne" x="98" y="160" width="104" height="84" rx="12"/>' +
      '<rect class="nhl" x="100" y="162" width="100" height="80" rx="10" fill="url(#eqnG)"/>' +
      '<g class="nsp">' + sp + '</g>' +
      '<path class="nkey" d="M150 186 a10 10 0 0 1 6 18 l4 20 h-20 l4 -20 a10 10 0 0 1 6 -18 Z"/>';
  })();
  // Animationen: Einstellung pro Gerät. "Automatisch" läuft normal, bei "weniger Bewegung" im System langsam statt aus.
  const ANIM = [['auto', 'Automatisch'], ['on', 'An'], ['slow', 'Langsam'], ['off', 'Aus']];
  const animMode = () => S.anim !== 'auto' ? S.anim : (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'slow' : 'on');
  // Bügel: zu 0, halb -15 (unbekannt), offen -30 px; Wechsel als kurze Fahrt (700 ms), auch über Neuzeichnen hinweg
  const SHK_Y = { closed: 0, half: -15, open: -30 };
  function lockArt(state, pos) {
    const now = performance.now();
    if (S.lockPos && S.lockPos !== pos) S.lockAnim = { from: SHK_Y[S.lockPos], to: SHK_Y[pos], t: now };
    S.lockPos = pos;
    const a = S.lockAnim, el = a ? now - a.t : 1e9, am = animMode(), dur = am === 'slow' ? 1400 : 700;
    const shk = el < dur && am !== 'off' ?
      'style="--y0:' + a.from + 'px;--y1:' + a.to + 'px;animation:eqshk ' + dur + 'ms cubic-bezier(.3,.7,.3,1) both;animation-delay:-' + Math.round(el) + 'ms"' :
      'style="transform:translateY(' + SHK_Y[pos] + 'px)"';
    return '<div class="nlock s-' + state + '"><svg viewBox="0 46 300 254" aria-hidden="true">' + LOCK_ART.replace('<g class="nshk">', '<g class="nshk" ' + shk + '>') + '</svg></div>';
  }
  const ACTIONS = ['Standard', 'Umschalten', 'Aufschließen', 'Zuschließen', 'Öffnen', 'Nur Klingel', 'Gesperrt'];
  const ACTION_HINT = ['nutzt die Standard-Aktion', 'zu → öffnen, offen → zuschließen', 'nur aufschließen',
    'nur zuschließen', 'aufschließen und Falle ziehen', 'keine Schlossaktion, nur Klingel', 'vorübergehend deaktiviert'];
  // Beschreibung passend zu "Türgriff außen": bei Türklinke schließen Umschalten/Öffnen nur auf
  const knauf = () => txt('select/Türgriff außen') !== 'Türklinke';
  const actionHint = (i) => i === 1 ? (knauf() ? 'zu → öffnen (Falle ziehen), offen → zuschließen' : 'zu → aufschließen, offen → zuschließen') :
    i === 4 ? (knauf() ? 'aufschließen und Falle ziehen' : 'nur aufschließen (Türgriff außen = Türklinke)') : ACTION_HINT[i];
  const FINGERS = ['Daumen', 'Zeigefinger', 'Mittelfinger', 'Ringfinger', 'Kleiner Finger'];
  const FSHORT = ['Daumen', 'Zeige', 'Mittel', 'Ring', 'Klein'];
  const HANDS = ['Links', 'Rechts'];
  const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

  function events() {
    const raw = txt('text_sensor/Ereignisse');
    if (!raw || raw === '–') return [];
    return raw.split(' · ').map((e) => {
      const m = e.match(/^(?:(\d\d\.\d\d\.) )?(?:(\d\d:\d\d) )?(.*)$/) || [];
      let t = m[3] || e, kind = 'info', rt = NaN;
      const d = t.match(/^(.*) \((\d+),(\d) s\)$/);    // Reaktionszeit am Ende, z. B. "🔒 HA/Web (2,4 s)"
      if (d) { t = d[1]; rt = +(d[2] + '.' + d[3]); }
      let label = t;
      const rules = [
        [/^🖐\s*🔒/, 'locked', 'Zu · von Hand'], [/^🖐\s*🔓/, 'unlocked', 'Auf · von Hand'], [/^🖐\s*🚪/, 'opened', 'Geöffnet · von Hand'],
        [/^🔒\s*/, 'locked', 'Zu · '], [/^🔓\s*/, 'unlocked', 'Auf · '], [/^🚪\s*/, 'opened', 'Geöffnet · '],
        [/^🔔\s*/, 'bell', 'Klingel · '], [/^⛔\s*/, 'deny', 'Abgewiesen · '], [/^❓\s*/, 'deny', 'Unbekannter Finger'],
        [/^⚠️?\s*/, 'alert', ''], [/^✗\s*/, 'alert', 'Nicht ausgeführt · '], [/^✓\s*/, 'ok', ''], [/^⚙️?\s*/, 'info', ''], [/^🔗\s*/, 'info', '']
      ];
      for (const [re, k, pre] of rules) {
        if (re.test(t)) {
          kind = k;
          const rest = t.replace(re, '');
          label = /von Hand|Unbekannter/.test(pre) ? pre : pre + rest;
          break;
        }
      }
      return { day: m[1] || '', time: m[2] || '', kind, label, rt };
    });
  }

  // "FP2|Namen|Platz:PHFA,…|ohne Zuordnung" -> Personen mit Fingern
  function fpData() {
    const raw = txt('text_sensor/Fingerprint Zuordnung');
    const res = { persons: [], unmapped: [], count: 0, bytes: 0, ok: false };
    if (!raw || !/^FP[12]\|/.test(raw)) return res;
    const parts = raw.split('|');
    const names = parts[1] ? parts[1].split(',') : [];
    res.bytes = (parts[0] + '|' + parts[1] + '|' + (parts[2] || '')).length + 1;
    const per = names.map((n, i) => ({ idx: i, name: n, fingers: [] }));
    (parts[2] || '').split(',').filter(Boolean).forEach((t) => {
      const m = t.match(/^(\d+):([0-9A-F])([LR])(\d)(\d)$/);
      if (!m) return;
      const p = per[parseInt(m[2], 16)];
      if (!p) return;
      p.fingers.push({ slot: +m[1], hand: m[3] === 'R' ? 1 : 0, finger: +m[4], action: +m[5] });
      res.count++;
    });
    res.persons = per.filter((p) => p.name && p.fingers.length);
    res.persons.forEach((p) => p.fingers.sort((a, b) => b.hand - a.hand || a.finger - b.finger));
    res.unmapped = (parts[3] || '').split(',').filter(Boolean).map(Number);
    res.ok = true;
    return res;
  }

  function daysMask(s) {
    s = String(s || '').toLowerCase().replace(/\s/g, '');
    if (!s) return 0;
    if (/^(täglich|taeglich|alle)$/.test(s)) return 0x7F;
    const n = ['mo', 'di', 'mi', 'do', 'fr', 'sa', 'so'];
    let mask = 0;
    for (const tok of s.split(',').filter(Boolean)) {
      const [a, b] = tok.split('-');
      const ia = n.indexOf(a), ib = b === undefined ? ia : n.indexOf(b);
      if (ia < 0 || ib < 0) return -1;
      for (let i = ia; ; i = (i + 1) % 7) { mask |= 1 << i; if (i === ib) break; }
    }
    return mask;
  }
  function daysText(mask) {
    if (mask === 0x7F) return 'Mo-So';
    const out = [];
    for (let i = 0; i < 7;) {
      if (!(mask & (1 << i))) { i++; continue; }
      let j = i;
      while (j + 1 < 7 && (mask & (1 << (j + 1)))) j++;
      out.push(j - i >= 2 ? DAYS[i] + '-' + DAYS[j] : (j > i ? DAYS[i] + ',' + DAYS[j] : DAYS[i]));
      i = j + 1;
    }
    return out.join(',');
  }

  // ---------------------------------------------------------------- Symbole (Linien-SVG)
  const P = {
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/>',
    door: '<path d="M6 21V4h12v17"/><path d="M3 21h18"/><path d="M14 12h.5"/>',
    lockF: '<rect x="5" y="11" width="14" height="10" rx="2" fill="currentColor"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    spin: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/>',
    alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v4"/><path d="M12 17v.5"/>',
    finger: '<path d="M6.5 6.3A8 8 0 0 1 20 12v1.5"/><path d="M4 12a8 8 0 0 1 1-3.9"/><path d="M4.5 16.5c.3-1 .5-2 .5-3.5"/><path d="M8 12a4 4 0 0 1 8 0v1.5a13 13 0 0 1-1.2 5.5"/><path d="M12 12v1.5a9 9 0 0 1-2.4 6.2"/><path d="M19.5 17a16 16 0 0 0 .4-2"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7"/><path d="M12 17.5v.01"/>',
    ext: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    check: '<path d="M5 12l5 5L20 7"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    download: '<path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>',
    upload: '<path d="M12 20V9"/><path d="M7 14l5-5 5 5"/><path d="M5 4h14"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
    bt: '<path d="M7 7l10 10-5 5V2l5 5L7 17"/>',
    moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/>',
    table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/>',
    hand: '<path d="M18 11V6a2 2 0 0 0-4 0v5"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-6-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>',
    battery: '<rect x="3" y="7" width="16" height="10" rx="2"/><path d="M21 10v4"/><path d="M6 10v4M9 10v4"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    wifi: '<path d="M2 9a15 15 0 0 1 20 0"/><path d="M5 12.5a10 10 0 0 1 14 0"/><path d="M8.5 16a5 5 0 0 1 7 0"/><path d="M12 19.5h.01"/>'
  };
  // "1|seit|Motorläufe|Verbindungen;Start|Ende|Motorläufe|Verbindungen;…" (Unix-Sekunden, 0 = unbekannt)
  function battInfo() {
    const raw = txt('text_sensor/Batterie-Info');
    if (!/^1\|/.test(raw)) return null;
    const parts = raw.split(';'), h = parts[0].split('|').map(Number);
    return { since: h[1], motor: h[2], conn: h[3], hist: parts.slice(1).map((x) => { const v = x.split('|').map(Number); return { start: v[0], end: v[1], motor: v[2], conn: v[3] }; }) };
  }
  const fmtInt = (v) => Math.round(Number(v) || 0).toLocaleString('de-DE');
  const days = (a, b) => { if (!a || !b || b < a) return '–'; const d = Math.floor((b - a) / 86400); return d === 1 ? '1 Tag' : d + ' Tage'; };
  const fmtDate = (t, y) => t ? new Date(t * 1000).toLocaleDateString('de-DE', y ? { day: '2-digit', month: '2-digit', year: 'numeric' } : { day: '2-digit', month: '2-digit' }) : '?';
  const icon = (n, size, label) => '<svg width="' + (size || 22) + '" height="' + (size || 22) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"' +
    (label ? ' role="img" aria-label="' + esc(label) + '"' : ' aria-hidden="true"') + '>' + P[n] + '</svg>';

  // ---------------------------------------------------------------- Bausteine
  const btn = (a, label, cls, x, extra) => '<button type="button" class="' + (cls || 'b') + '" data-a="' + a + '"' +
    (x !== undefined ? ' data-x="' + esc(x) + '"' : '') + (S.busy ? ' disabled' : '') + (extra || '') + '>' + label + '</button>';
  const card = (inner, cls) => '<section class="card ' + (cls || '') + '">' + inner + '</section>';
  const row = (k, v) => '<div class="row"><span>' + esc(k) + '</span><span class="v">' + esc(v) + '</span></div>';

  function toggle(id, label) {
    if (!has(id)) return '';
    const v = on(id);
    return '<div class="row"><span>' + esc(label || E[id].name || id) + '</span>' +
      '<button type="button" class="sw' + (v ? ' on' : '') + '" role="switch" aria-checked="' + v + '" aria-label="' + esc(label || id) +
      '" data-a="sw" data-x="' + esc(id) + '"' + (S.busy ? ' disabled' : '') + '><span></span></button></div>';
  }
  function choice(id, label) {
    if (!has(id)) return '';
    const opts = E[id].option || [];
    const cur = txt(id);
    if (opts.length && opts.length <= 3) {
      return '<div class="fld"><span class="lbl">' + esc(label || E[id].name) + '</span><div class="seg">' +
        opts.map((o) => '<button type="button" class="' + (o === cur ? 'sel' : '') + '" data-a="opt" data-x="' + esc(id) + '" data-v="' + esc(o) + '">' + esc(o) + '</button>').join('') +
        '</div></div>';
    }
    return '<label class="fld"><span class="lbl">' + esc(label || E[id].name) + '</span><select data-c="opt" data-x="' + esc(id) + '">' +
      (opts.length ? opts : [cur]).map((o) => '<option' + (o === cur ? ' selected' : '') + '>' + esc(o) + '</option>').join('') + '</select></label>';
  }
  function num(id, label) {
    if (!has(id)) return '';
    const e = E[id];
    return '<label class="row"><span>' + esc(label || e.name) + '</span><span class="numw"><input type="number" inputmode="decimal" data-c="num" data-x="' + esc(id) +
      '" data-k="' + esc(id) + '" value="' + esc(val(id, '')) + '" min="' + esc(e.min_value || '') + '" max="' + esc(e.max_value || '') + '" step="' + esc(e.step || 1) + '">' +
      '<span class="uom">' + esc(e.uom || '') + '</span></span></label>';   // feste Breite, auch ohne Einheit: Felder bündig
  }

  // ---------------------------------------------------------------- Ansichten
  const rtClass = (v) => v <= 4 ? 'g' : v <= 8 ? 'y' : 'r';
  // Reaktionszeit, Variante B: jede Bedienung in der Ereignisliste bekommt Kapseln mit Lücke – Verbindung (violett),
  // Fingerprint (grau: Finger lesen + Statusabfrage, nur ab 0,1 s) und Motor (grün: Befehl gesendet → Motor dreht),
  // darunter die Anteile ausgeschrieben. Oben drei Kacheln: Ø gesamt · Ø Verbindung · Max gesamt.
  // "Reaktionszeiten" je Eintrag: Aktion|Gesamt-s|Verbindung-s|Motor-s|Quelle|Zeit, durch ";" getrennt (älteste zuerst).
  // Zeit = Unix-Sekunden (ab 3.6.1, 0 = unbekannt); ältere Firmware schickt sie nicht.
  function reactionRows() {
    if (!has('text_sensor/Reaktionszeiten')) return [];
    return txt('text_sensor/Reaktionszeiten').split(/;\s*/).map((s) => s.split('|'))
      .filter((p) => p.length >= 5 && /^[zao]$/.test(p[0]) && [1, 2, 3].every((i) => isFinite(Number(p[i]))))
      .map((p) => { const total = Number(p[1]), conn = Number(p[2]), lock = Number(p[3]);
        const t = p.length >= 6 && /^\d+$/.test(p[p.length - 1]) ? Number(p.pop()) : 0;
        return { act: p[0], total, conn, lock, fp: Math.max(0, +(total - conn - lock).toFixed(1)), src: p.slice(4).join('|'), t }; });
  }
  // Zeitpunkt einer Messung: innerhalb einer Woche Wochentag + Uhrzeit, sonst Datum + Uhrzeit
  function whenText(t) {
    if (!t) return '';
    const d = new Date(t * 1000), hm = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    if (Date.now() / 1000 - t < 6.5 * 86400) return d.toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', '') + ' ' + hm;
    return fmtDate(t) + ' ' + hm;
  }
  function reactionHead(rows) {
    if (!rows.length) return '';
    const f = (v) => v.toFixed(1).replace('.', ',') + ' s';
    const avg = rows.reduce((a, r) => a + r.total, 0) / rows.length;
    const mx = Math.max(...rows.map((r) => r.total));
    // Max gesamt: wann und wodurch (bei Gleichstand die neueste Messung)
    let mr = rows[0];
    rows.forEach((r) => { if (r.total >= mr.total) mr = r; });
    const mxInfo = [whenText(mr.t), mr.src].filter(Boolean).join(' · ');
    // Ø Verbindung nur über Messungen mit echtem Verbindungsaufbau (sonst drücken die 0-Werte den Schnitt)
    const cn = connStats(rows);
    const st = [['Ø gesamt', f(avg), rtClass(avg), ''],
      ['Ø Verbindung', cn.n ? f(cn.avg) : '–', 'cn', cn.n ? 'aus ' + cn.n + ' von ' + rows.length : 'immer verbunden'],
      ['Max gesamt', f(mx), rtClass(mx), mxInfo]];
    return '<p class="muted small">Reaktionszeit: Auslöser → Motor dreht · letzte ' + rows.length + ' Messungen</p>' +
      '<div class="rtst">' + st.map((x) => '<div class="' + x[2] + '"><span>' + x[0] + '</span><b>' + x[1] + '</b>' +
        (x[3] ? '<small>' + x[3] + '</small>' : '') + '</div>').join('') + '</div>';
  }
  const SLOW_CONN_S = 6;   // ab diesem Ø Verbindungsaufbau: Hinweis in der Bluetooth-Kachel
  function connStats(rows) {
    const c = rows.filter((r) => r.conn >= 0.05);
    return { n: c.length, avg: c.length ? c.reduce((a, r) => a + r.conn, 0) / c.length : 0 };
  }
  // Ereignis mit Reaktionszeit der passenden Messung zuordnen (gleiche Aktion, Gesamtzeit und Quelle; neueste zuerst)
  function matchReactions(ev, rows) {
    const used = new Set();
    const act = { locked: 'z', unlocked: 'a', opened: 'o' };
    return ev.map((e) => {
      if (!isFinite(e.rt) || !act[e.kind]) return null;
      const src = e.label.replace(/^(Zu|Auf|Geöffnet) · /, '');
      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i];
        if (used.has(i) || Math.abs(r.total - e.rt) > 0.05 || !src.startsWith(r.src)) continue;
        if (r.act !== act[e.kind] && !(r.act === 'o' && e.kind === 'unlocked')) continue;
        used.add(i); return r;
      }
      return null;
    });
  }
  function reactionBar(r, rt, top) {
    const f = (v) => v.toFixed(1).replace('.', ',') + ' s';
    const parts = r ? [['cn', 'Verbindung', r.conn, 0.05], ['fp', 'Fingerprint', r.fp, 0.1], ['mo', 'Motor', r.lock, 0.05]].filter((p) => p[2] >= p[3]) : [];
    if (!parts.length) parts.push(['mo', 'Motor', rt, 0]);   // ohne Aufschlüsselung (z. B. Messung vor einem Neustart): eine Kapsel
    const w = Math.max(10, rt / top * 100);
    return '<span class="evcap" style="width:' + w + '%">' + parts.map((p) => '<i class="' + p[0] + '" style="flex:' + Math.max(p[2], 0.01) + '"></i>').join('') + '</span>' +
      (r ? '<span class="evparts">' + parts.map((p) => '<span class="' + p[0] + '"><i></i>' + p[1] + ' <b>' + f(p[2]) + '</b></span>').join('') +
        (r.conn < 0.05 ? '<span class="was">· war verbunden</span>' : '') + '</span>' : '');
  }
  function viewStart() {
    const st = txt('text_sensor/Lock Status', '');
    const unpaired = /^[①②]/.test(txt('text_sensor/Einrichtungsstatus'));
    const L = unpaired ? { label: 'Nicht gekoppelt', cls: 'st-unknown', icon: 'unlock' } :
      (st ? (LOCK[st] || LOCK.UNKNOWN) : { label: 'Lade …', cls: 'st-moving', icon: 'spin' });
    const ble = txt('text_sensor/Lock BLE State');
    const eco = /Sparsam/.test(txt('select/Energiemodus'));
    const sub = unpaired ? 'Bitte zuerst das Schloss koppeln' : st === 'MOVING' ? 'Befehl wird ausgeführt' :
      st === 'UNKNOWN' ? 'Position unbekannt (z. B. nach Pairing oder halber Drehung) – einmal Zu oder Auf drücken' :
      has('text_sensor/Bluetooth') ? '' :   // Verbindung zeigt die Kachel "Bluetooth"
      (ble === 'ESTABLISHED' ? 'Verbunden' : (eco ? 'Sparsam – verbindet bei Bedarf' : 'Keine Verbindung (' + (ble || '–') + ')'));
    // Wie aktuell ist der Zustand? Ohne Verbindung und ab 5 min: "Stand: vor … min" mit Knopf zum Abfragen
    // Wie aktuell ist der Zustand? Immer „Stand: vor … min“ mit Aktualisieren; gelb, wenn ohne Verbindung älter als 5 min
    let stand = '';
    const lsT = Date.parse(txt('text_sensor/Letzte Statusmeldung'));
    if (!unpaired && isFinite(lsT)) {
      const m = Math.max(0, Math.floor((Date.now() - lsT) / 60000));
      const age = m < 1 ? 'gerade eben' : m < 60 ? 'vor ' + m + ' min' : m < 1440 ? 'vor ' + Math.floor(m / 60) + ' h ' + (m % 60) + ' min' :
        'seit ' + new Date(lsT).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      const old = ble !== 'ESTABLISHED' && m >= 5;
      stand = '<div class="hstand"><span class="hchip ' + (old ? 'cold' : 'c' + ({ LOCKED: 'lk', UNLOCKED: 'ul', OPENED: 'op' }[st] || 'n')) + '">' +
        icon('clock', 14) + 'Stand: ' + esc(age) + '</span>' +
        (has('button/Status abfragen') ? btn('press', icon('spin', 14) + 'Aktualisieren', 'href', 'button/Status abfragen') : '') + '</div>';
    }
    // Schloss: Farbe nach Zustand, Bügel offen bei auf/geöffnet, halb bei unbekannt; beim Motorlauf bleibt er stehen
    // Vor dem ersten echten Zustand (Neuladen): neutral grau und geschlossen, ohne Farbsprung
    const ls = unpaired ? 'np' : ({ LOCKED: 'lk', UNLOCKED: 'ul', OPENED: 'ul', MOVING: 'mv' }[st] || (st ? 'wr' : 'ld'));
    const pos = unpaired ? 'half' : st === 'LOCKED' ? 'closed' : (st === 'UNLOCKED' || st === 'OPENED') ? 'open' : (st === 'MOVING' || !st) ? (S.lockPos || 'closed') : 'half';
    const short = unpaired ? 'Bitte zuerst koppeln' : st === 'MOVING' ? 'Befehl wird ausgeführt' : st === 'UNKNOWN' ? 'Einmal Zu oder Auf drücken' : '';
    const long = st === 'UNKNOWN' && !unpaired ? 'Position unbekannt – z. B. nach dem Pairing, einer halben Drehung oder wenn der Riegel klemmt.' :
      (sub && !short ? sub : '');
    const lbl = st === 'UNKNOWN' && !unpaired ? 'Unbekannt' : L.label.replace(/ …$/, '');
    const hero = card(
      stand + lockArt(ls, pos) +
      '<div class="nlbl s-' + ls + '"><b>' + esc(lbl) + '</b>' + (short ? '<small>' + esc(short) + '</small>' : '') + '</div>' +
      (long ? '<p class="hnote">' + esc(long) + '</p>' : '') +
      (unpaired ? '' : '<div class="hacts">' +
        btn('lock', icon('lockF', 20) + 'Zu', 'hp zu' + (st === 'LOCKED' ? ' on' : '')) +
        btn('unlock', icon('unlock', 20) + 'Auf', 'hp auf' + (st === 'UNLOCKED' ? ' on' : '')) +
        btn('open', icon('door', 20) + 'Öffnen', 'hp op' + (st === 'OPENED' ? ' on' : '')) + '</div>') +
      (txt('select/Türgriff außen') === 'Türklinke' ? '<p class="note">Türgriff außen = Türklinke: „Öffnen“ schließt nur auf.</p>' :
        txt('select/Türgriff außen') === 'Knauf' ? '<div class="knauf">' + icon('alert', 22) + '<div><b>Türgriff außen = Knauf</b><span>„Öffnen“ und der Finger (Umschalten/Öffnen) ziehen die Falle – die Tür wird komplett geöffnet. „Auf“ schließt nur auf.</span></div></div>' : ''), 'hcard');
    const tiles = [];
    if (has('binary_sensor/Batterie schwach')) tiles.push(['Batterie', on('binary_sensor/Batterie schwach') ? 'Schwach' : 'OK', on('binary_sensor/Batterie schwach') ? 'warn' : '']);
    if (has('sensor/Schloss Signal')) { const v = Number(val('sensor/Schloss Signal', NaN)); tiles.push(['Signal', isFinite(v) ? Math.round(v) + ' dBm' : '–', '']); }
    // Zähler seit dem letzten Batteriewechsel
    const bat = battInfo(), seit = bat && bat.since ? 'seit ' + new Date(bat.since * 1000).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' · ' + days(bat.since, Date.now() / 1000) : '';
    if (has('sensor/Motorläufe')) tiles.push(['Motorläufe', fmtInt(val('sensor/Motorläufe', 0)), 'cnt', 'gear', seit]);
    if (has('sensor/Verbindungsaufbauten')) tiles.push(['Verbindungen', fmtInt(val('sensor/Verbindungsaufbauten', 0)), 'cnt', 'link', seit]);
    if (has('select/Energiemodus')) tiles.push(['Energie', txt('select/Energiemodus'), '']);
    if (has('text_sensor/Bluetooth')) {   // immer Bluetooth-Symbol, Zustand über Farbe und Text
      const b = txt('text_sensor/Bluetooth');
      const retry = / – neuer Versuch …$/.test(b), b0 = b.replace(/ – neuer Versuch …$/, '');   // Fehler, nächster Versuch läuft
      const c = ({ 'Verbunden': 'g', 'Verbindungsaufbau': 'bl', 'Idle': 'n', 'Schloss nicht gefunden': 'y', 'Verbindungsfehler': 'r' }[b0] || 'n') + (retry ? ' rt' : '');
      const cn = connStats(reactionRows()), slow = cn.n >= 2 && cn.avg > SLOW_CONN_S;   // Ø Verbindung über 6 s (mind. 2 Messungen)
      tiles.push(['Bluetooth', b0 || '–', 'bt ' + c + (slow && !retry ? ' slow' : ''), 'bt',
        retry ? 'neuer Versuch …' : slow ? 'Verbindung langsam – Batterie oder Empfang prüfen' : b === 'Idle' && eco ? 'verbindet bei Bedarf' : '']);
    }
    const tilesHtml = tiles.length ? '<div class="tiles">' + tiles.map((t) => '<div class="tile ' + t[2] + '"><span>' + (t[3] ? icon(t[3], 14) : '') + esc(t[0]) + '</span><b>' + esc(t[1]) + '</b>' +
      (t[4] ? '<small>' + esc(t[4]) + '</small>' : '') + '</div>').join('') + '</div>' : '';
    const ev = events(), rtRows = reactionRows(), rtHead = reactionHead(rtRows), rtMatch = matchReactions(ev, rtRows);
    const f1 = (v) => v.toFixed(1).replace('.', ',') + ' s';
    const evTop = Math.max(5, ...ev.filter((e) => isFinite(e.rt)).map((e) => e.rt));   // Balkenlänge relativ, mind. 5 s Skala
    const withRt = has('text_sensor/Reaktionszeiten');   // Titel bleibt gleich, auch ohne Messung (z. B. nach Neustart)
    const evHtml = has('text_sensor/Ereignisse') || withRt ? card('<h2>' + (withRt ? 'Ereignisse und Reaktionszeit' : 'Ereignisse') + '</h2>' + rtHead +
      (withRt && !rtHead && ev.length ? '<p class="muted small">Reaktionszeit: noch keine Messung seit dem Start.</p>' : '') +
      (ev.length ? '<ul class="ev evrt">' + ev.map((e, i) => {
        // Liste = Diagramm: jede Bedienung mit Messung bekommt Kapseln mit Anteilen, Handbedienung ✋, sonst nur der Eintrag
        const hand = /von Hand/.test(e.label);
        const pic = /^Zu/.test(e.label) ? 'lockF' : /^Auf/.test(e.label) ? 'unlock' : /^Geöffnet/.test(e.label) ? 'door' :
          e.kind === 'bell' ? 'bell' : e.kind === 'deny' ? 'x' : e.kind === 'ok' ? 'check' : e.kind === 'info' ? 'sliders' : 'alert';
        const head = '<span class="evpic k-' + e.kind + '">' + icon(pic, 16) + '</span><span class="et">' + esc(e.label.replace(/ · von Hand$/, '')) +
          '<small>' + esc((e.day ? e.day + ' ' : '') + e.time) + '</small></span>';
        if (isFinite(e.rt)) return '<li class="w">' + head + '<span class="rtv ' + rtClass(e.rt) + '">' + f1(e.rt) + '</span><span class="wb">' + reactionBar(rtMatch[i], e.rt, evTop) + '</span></li>';
        const side = hand ? '<span class="evhand">' + icon('hand', 15) + 'von Hand</span>' : '';
        return '<li' + (side ? '' : ' class="nobar"') + '>' + head + side + '<span class="rtv"></span></li>'; }).join('') + '</ul>'
        : '<p class="muted">' + (withRt && !rtHead ? 'Noch keine Ereignisse und Messungen seit dem Start.' : 'Noch keine Ereignisse seit dem Start.') + '</p>')) : '';
    const setup = txt('text_sensor/Einrichtungsstatus');
    const setupHtml = setup && !/^✅/.test(setup) && !/TESTMODUS/.test(setup) ? card('<span class="lbl">Einrichtung</span><p>' + esc(setup) + '</p>' +
      (has('button/BLE Pair _Start_') && /^[①②]/.test(setup) ? '<div class="foot">' + btn('pair', 'Jetzt koppeln', 'b pri') + '</div>' :
        (/User ID/.test(setup) ? '<div class="foot">' + btn('tab', 'Zur Einrichtung', 'b pri', 'more') + '</div>' : '')), /nicht erreichbar/.test(setup) ? 'warnc' : 'info') : '';
    return '<div class="grid2"><div class="col">' + hero + tilesHtml + setupHtml + '</div><div class="col">' + evHtml + '</div></div>';
  }

  function personChip(p) {
    return '<article class="card person"><div class="ph"><span class="av">' + esc(p.name.slice(0, 2)) + '</span><div class="pn"><b>' + esc(p.name) + '</b><span class="muted">' +
      p.fingers.length + ' Finger</span></div>' +
      '<button type="button" class="ib" data-a="sheet-person" data-x="' + esc(p.name) + '" aria-label="' + esc(p.name) + ' bearbeiten">' + icon('edit', 18) + '</button></div>' +
      '<div class="chips">' + p.fingers.map((f) =>
        '<button type="button" class="chip" data-a="sheet-finger" data-x="' + esc(p.name + '|' + f.hand + '|' + f.finger + '|' + f.action + '|' + f.slot) + '">' +
        '<b>' + (f.hand ? 'R-' : 'L-') + FSHORT[f.finger] + '</b><span class="badge a' + f.action + '">' + ACTIONS[f.action] + '</span><span class="muted">#' + f.slot + '</span></button>').join('') +
      '</div></article>';
  }

  function viewFinger() {
    if (S.wiz) return viewWizard();
    const d = fpData();
    let h = '';
    if (on('binary_sensor/Fingerprint gesperrt')) h += card('<div class="rowx"><span><b>Fingerprint gesperrt</b> – zu viele Fehlversuche</span>' + btn('press', 'Aufheben', 'b sm', 'button/Fingerprint Sperre aufheben') + '</div>', 'warnc');
    h += '<div class="headrow"><div><h2>Personen &amp; Finger</h2><span class="muted">' + (d.ok ? d.count + ' Finger · noch ca. ' + Math.max(0, Math.floor((512 - d.bytes) / 8)) + ' möglich' : 'Zuordnung wird geladen …') + '</span></div>' +
      btn('wiz', '+ Anlernen', 'b pri') + '</div>';
    if (d.ok && !d.persons.length && !d.unmapped.length) h += card('<p class="muted">Noch keine Finger angelernt. Mit „+ Anlernen“ geht es los.</p>');
    h += '<div class="cards">' + d.persons.map(personChip).join('') + '</div>';
    if (d.unmapped.length) {
      h += card('<h3>Im Sensor ohne Zuordnung</h3><p class="muted">Abdrücke, zu denen keine Person gespeichert ist.</p><div class="chips">' +
        d.unmapped.map((s) => '<button type="button" class="chip" data-a="sheet-slot" data-x="' + s + '"><b>Platz ' + s + '</b></button>').join('') + '</div>');
    }
    if (has('text_sensor/Fingerprint: Letzte Aktion')) h += card('<span class="lbl">Letzte Aktion</span><p class="la">' + esc(txt('text_sensor/Fingerprint: Letzte Aktion', '–')) + '</p>');
    if (has('switch/Fingerprint aktiv')) h += card(toggle('switch/Fingerprint aktiv', 'Fingerprint aktiv'));
    return h;
  }

  // Assistent: mode 'enroll' (anlernen) oder 'assign' (vorhandenen Abdruck zuordnen)
  function viewWizard() {
    const w = S.wiz;
    const d = fpData();
    const title = w.mode === 'assign' ? 'Platz ' + w.slot + ' zuordnen' : 'Finger anlernen';
    const total = 4;
    let body = '';
    if (w.step === 1) {
      body = '<p class="q">Wer?</p><div class="chips">' + d.persons.map((p) =>
        '<button type="button" class="pick' + (w.person === p.name ? ' sel' : '') + '" data-a="w-person" data-x="' + esc(p.name) + '">' + esc(p.name) + '</button>').join('') + '</div>' +
        '<label class="fld"><span class="lbl">Neue Person (Kürzel empfohlen, max. 15 Zeichen)</span><input type="text" maxlength="15" data-c="w-newperson" data-k="w-newperson" value="' +
        esc(d.persons.some((p) => p.name === w.person) ? '' : w.person) + '" placeholder="z. B. Kind2"></label>';
    } else if (w.step === 2) {
      body = '<p class="q">Welcher Finger?</p><div class="seg">' + HANDS.map((h, i) =>
        '<button type="button" class="' + (w.hand === i ? 'sel' : '') + '" data-a="w-hand" data-x="' + i + '">' + h + '</button>').join('') + '</div>' +
        '<div class="chips">' + FINGERS.map((f, i) => {
          const taken = d.persons.some((p) => p.name === w.person && p.fingers.some((x) => x.hand === w.hand && x.finger === i));
          return '<button type="button" class="pick' + (w.finger === i ? ' sel' : '') + '" data-a="w-finger" data-x="' + i + '">' + f + (taken ? ' <small>(vorhanden)</small>' : '') + '</button>';
        }).join('') + '</div>';
    } else if (w.step === 3) {
      body = '<p class="q">Was soll der Finger tun?</p><div class="list">' + ACTIONS.map((a, i) =>
        '<button type="button" class="opt' + (w.action === i ? ' sel' : '') + '" data-a="w-action" data-x="' + i + '"><b>' + a + '</b><span>' + actionHint(i) + '</span></button>').join('') + '</div>';
    } else if (w.step === 4 && w.mode === 'assign') {
      body = '<div class="live"><div class="ring2 rs-blue">' + icon('finger', 44) + '</div>' +
        '<p><b>Jetzt den Finger von Platz ' + w.slot + ' auflegen</b></p>' +
        '<p class="muted">Am besten vorher „Fingerprint aktiv“ ausschalten, damit am Schloss nichts passiert. „Letzte Aktion“ muss „Platz ' + w.slot + ' (ohne Zuordnung)“ zeigen.</p>' +
        '<p class="la">' + esc(stripTime(txt('text_sensor/Fingerprint: Letzte Aktion', '–'))) + '</p>' +
        (has('switch/Fingerprint aktiv') ? toggle('switch/Fingerprint aktiv', 'Fingerprint aktiv') : '') + '</div>';
    } else if (w.step === 4) {
      body = '<div class="sum">' + row('Person', w.person) + row('Finger', HANDS[w.hand] + ', ' + FINGERS[w.finger]) + row('Aktion', ACTIONS[w.action]) + '</div>' +
        num('number/Anlern-Scans', 'Anzahl Bilder (Kinderfinger: 4)') +
        '<p class="muted">Nach dem Start zuerst einmal zur Prüfung auflegen (Ring blau), dann die Bilder (Ring lila).</p>';
    } else {
      body = liveEnroll(w);
    }
    const canNext = (w.step === 1 && w.person) || w.step === 2 || w.step === 3;
    let foot = '';
    if (w.step <= 4) {
      foot = btn(w.step === 1 ? 'w-close' : 'w-back', w.step === 1 ? 'Abbrechen' : 'Zurück', 'b') +
        (w.step < 4 ? btn('w-next', 'Weiter', 'b pri' + (canNext ? '' : ' dis'), undefined, canNext ? '' : ' aria-disabled="true"') :
          (w.mode === 'assign' ? btn('w-assign', 'Zuordnen', 'b pri') : btn('w-start', 'Anlernen starten', 'b pri')));
    } else {
      foot = w.result ? btn('w-close', 'Fertig', 'b pri') + (w.result !== 'ok' ? btn('w-retry', 'Nochmal', 'b') : '') : btn('w-cancel', 'Anlernen abbrechen', 'b');
    }
    return card('<div class="headrow"><h2>' + title + '</h2><span class="muted">Schritt ' + Math.min(w.step, total) + ' von ' + total + '</span></div>' +
      '<div class="prog"><div style="width:' + (Math.min(w.step, total) / total * 100) + '%"></div></div>' + body + '<div class="foot">' + foot + '</div>', 'wiz');
  }

  // Live-Anzeige während das ESP anlernt – liest "Fingerprint: Letzte Aktion"
  function liveEnroll(w) {
    const msg = stripTime(txt('text_sensor/Fingerprint: Letzte Aktion'));
    const fresh = seq('text_sensor/Fingerprint: Letzte Aktion') > w.seenSeq;
    let phase = 'wait', head = 'Wird gestartet …', ring = 'rs-blue', pct = 0;
    if (fresh || w.result) {
      let m;
      if (/^Prüfung:/.test(msg)) { phase = 'check'; head = 'Finger einmal zur Prüfung auflegen'; }
      else if (/^Nicht erkannt/.test(msg)) { phase = 'check'; head = 'Nicht erkannt – abheben und noch einmal auflegen'; }
      else if ((m = msg.match(/Bild (\d+) von (\d+)/))) { phase = 'img'; ring = 'rs-purple'; pct = +m[1] / +m[2] * 100; head = /Muster/.test(msg) ? 'Muster wird erstellt …' : 'Bild ' + m[1] + ' von ' + m[2] + ' ok – abheben, erneut auflegen'; }
      else if (/Finger ist neu|Gleicher Finger|^Anlernen:|^Neu anlernen:/.test(msg)) { phase = 'img'; ring = 'rs-purple'; head = 'Finger auflegen (Ring lila)'; }
      else if (/^(⚠️ )?Angelernt/.test(msg)) { w.result = 'ok'; }
      else if (/^Abgebrochen: dieser Finger|^Doppelt:/.test(msg)) { w.result = 'dup'; }
      else if (/^Anlernen abgebrochen/.test(msg)) { w.result = 'cancel'; }
      else if (/fehlgeschlagen|^Kein |^Bitte /.test(msg)) { w.result = 'fail'; }
    }
    if (w.result === 'ok') return '<div class="live"><div class="ring2 rs-ok">' + icon('check', 48) + '</div><p class="hl2">Angelernt</p><p>' + esc(msg) + '</p></div>';
    if (w.result) return '<div class="live"><div class="ring2 rs-err">' + icon(w.result === 'cancel' ? 'x' : 'alert', 44) + '</div><p class="hl2">' +
      (w.result === 'dup' ? 'Schon angelernt' : (w.result === 'cancel' ? 'Abgebrochen' : 'Hat nicht geklappt')) + '</p><p>' + esc(msg) + '</p></div>';
    return '<div class="live"><div class="ring2 ' + ring + (phase !== 'wait' ? ' pulse' : '') + '">' + icon('finger', 44) + '</div><p class="hl2">' + esc(head) + '</p>' +
      (phase === 'img' ? '<div class="prog"><div style="width:' + pct + '%"></div></div>' : '') +
      '<p class="muted">' + esc(msg || '…') + '</p></div>';
  }

  function viewSheet() {
    const s = S.sheet;
    if (!s) return '';
    let h = '';
    if (s.type === 'finger') {
      h = '<h2>' + esc(s.person) + ' · ' + HANDS[s.hand] + ', ' + FINGERS[s.finger] + '</h2><p class="muted">Speicherplatz ' + s.slot + '</p>' +
        '<p class="q">Aktion</p><div class="list">' + ACTIONS.map((a, i) =>
          '<button type="button" class="opt' + (s.action === i ? ' sel' : '') + '" data-a="f-action" data-x="' + i + '"><b>' + a + '</b><span>' + actionHint(i) + '</span></button>').join('') + '</div>' +
        '<div class="foot">' + btn('f-reenroll', 'Neu anlernen', 'b') +
        (S.confirm === 'del' ? btn('f-delete', 'Wirklich löschen', 'b danger') : btn('ask-del', 'Löschen', 'b')) + '</div>';
    } else if (s.type === 'person') {
      h = '<h2>' + esc(s.person) + ' umbenennen</h2><p class="muted">Finger, Plätze und Aktionen bleiben. Gibt es den neuen Namen schon, werden beide Personen nach Rückfrage zusammengeführt.</p>' +
        '<label class="fld"><span class="lbl">Neuer Name</span><input type="text" maxlength="15" data-c="p-new" data-k="p-new" value="' + esc(s.newName || '') + '"></label>' +
        '<p class="la">' + esc(stripTime(txt('text_sensor/Fingerprint: Letzte Aktion'))) + '</p>' +
        '<div class="foot">' + btn('p-rename', /existiert bereits/.test(txt('text_sensor/Fingerprint: Letzte Aktion')) ? 'Zusammenführen bestätigen' : 'Umbenennen', 'b pri') + '</div>';
    } else if (s.type === 'sched') {
      h = sheetSched(s);
    } else if (s.type === 'slot') {
      h = '<h2>Platz ' + s.slot + '</h2><p class="muted">Im Sensor gespeichert, aber keiner Person zugeordnet.</p>' +
        '<div class="foot">' + btn('s-assign', 'Zuordnen …', 'b pri') +
        (S.confirm === 'slot' ? btn('s-delete', 'Wirklich löschen', 'b danger') : btn('ask-slot', 'Löschen', 'b')) + '</div>';
    }
    return '<div class="scrim" data-a="sheet-close"></div><div class="sheet" role="dialog" aria-modal="true">' +
      '<button type="button" class="ib close" data-a="sheet-close" aria-label="Schließen">' + icon('x', 20) + '</button>' + h + '</div>';
  }

  // Zeitplan-Zeile "an 22:00 Mo-Fr zu" (gleiche Regeln wie im ESP)
  const SCHED_N = 6;
  function parseSched(t) {
    const r = { empty: false, valid: false, on: true, time: '', mask: 0x7F, act: 2, rdir: '', rmin: 0 };
    const days = [];
    const toks = String(t || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!toks.length) { r.empty = true; return r; }
    for (const k of toks) {
      let m;
      if (/^(an|ein|on)$/.test(k)) r.on = true;
      else if (/^(aus|off)$/.test(k)) r.on = false;
      else if (/^(zu|zuschlie(ß|ss)en|lock)$/.test(k)) r.act = 2;
      else if (/^(auf|aufschlie(ß|ss)en|unlock)$/.test(k)) r.act = 1;
      // Zufall: +N nur später, -N nur früher, ±N oder +-N beides (N = 0…60, 0 = aus)
      else if ((m = k.match(/^(±|\+-|\+|-)(\d{1,2})$/)) && +m[2] <= 60) { r.rmin = +m[2]; r.rdir = !r.rmin ? '' : m[1] === '+' ? 'p' : m[1] === '-' ? 'm' : 'b'; }
      else if ((m = k.match(/^(\d{1,2}):(\d{1,2})(:00)?$/)) && +m[1] < 24 && +m[2] < 60) r.time = String(+m[1]).padStart(2, '0') + ':' + String(+m[2]).padStart(2, '0');
      else days.push(k);
    }
    const d = days.join(',').replace(/,-|-,/g, '-');
    r.mask = !d || /^(mo-so)$/.test(d) ? 0x7F : daysMask(d);
    r.valid = !!r.time && r.mask > 0;
    return r;
  }
  const RSYM = { p: '+', m: '-', b: '±' };
  const buildSched = (o) => (o.on ? 'an' : 'aus') + ' ' + o.time + ' ' + daysText(o.mask) + ' ' + (o.act === 1 ? 'auf' : 'zu') + (o.rdir && o.rmin ? ' ' + RSYM[o.rdir] + o.rmin : '');
  const schedId = (n) => 'text/Zeitplan ' + n;

  function viewPlan() {
    let h = '<div class="headrow"><h2>Zeitplan</h2></div>';
    if (has('text_sensor/Zeitplan')) h += '<p class="muted">' + esc(txt('text_sensor/Zeitplan')) + '</p>';
    const list = [];
    let free = 0, firstFree = 0;
    for (let n = 1; n <= SCHED_N; n++) {
      if (!has(schedId(n))) continue;
      const raw = txt(schedId(n)), p = parseSched(raw);
      if (p.empty) { free++; if (!firstFree) firstFree = n; continue; }
      list.push({ n, raw, p });
    }
    list.sort((a, b) => (b.p.valid - a.p.valid) || a.p.time.localeCompare(b.p.time) || a.n - b.n);
    h += '<div class="slist">';
    for (const { n, raw, p } of list) {
      if (!p.valid) {
        h += '<div class="srow bad"><button type="button" class="smain" data-a="sched-edit" data-x="' + n + '">' +
          '<span class="sic warn">' + icon('alert', 20) + '</span><span class="sbad"><b>Zeitplan ' + n + ' ungültig</b><small>„' + esc(raw) + '“ – antippen zum Korrigieren</small></span></button></div>';
        continue;
      }
      const what = p.act === 1 ? 'Aufschließen' : 'Zuschließen';
      if (S.confirm === 'sdel' + n) {
        h += '<div class="srow ask"><span class="sq">Zeitplan ' + p.time + ' löschen?</span>' + btn('sched-nodel', 'Abbrechen', 'b sm') + btn('sched-del', 'Löschen', 'b sm danger', n) + '</div>';
        continue;
      }
      h += '<div class="srow' + (p.on ? '' : ' off') + '"><button type="button" class="smain" data-a="sched-edit" data-x="' + n + '" aria-label="Zeitplan ' + n + ': ' + p.time + ' ' + daysText(p.mask) + ' ' + what + ' – bearbeiten">' +
        '<span class="sic ' + (p.act === 1 ? 'unl' : 'lck') + '">' + icon(p.act === 1 ? 'unlock' : 'lock', 20) + '</span>' +
        '<span class="stime">' + p.time + (p.rdir ? '<small class="srnd">' + RSYM[p.rdir] + p.rmin + ' min</small>' : '') + '</span><span class="sdays" aria-hidden="true">' +
        'MDMDFSS'.split('').map((d, i) => '<span' + (p.mask & (1 << i) ? ' class="on"' : '') + '>' + d + '</span>').join('') + '</span></button>' +
        '<button type="button" class="sw' + (p.on ? ' on' : '') + '" role="switch" aria-checked="' + p.on + '" aria-label="Zeitplan ' + n + ' aktiv" data-a="sched-tog" data-x="' + n + '"' + (S.busy ? ' disabled' : '') + '><span></span></button>' +
        '<button type="button" class="sdel" data-a="sched-askdel" data-x="' + n + '" aria-label="Zeitplan ' + n + ' löschen"' + (S.busy ? ' disabled' : '') + '>' + icon('trash', 18) + '</button></div>';
    }
    if (!list.length) h += '<p class="muted">Noch kein Zeitplan angelegt.</p>';
    if (free) h += '<button type="button" class="sadd" data-a="sched-new" data-x="' + firstFree + '">+ Zeitplan (' + list.length + ' von ' + (list.length + free) + ')</button>';
    return h + '</div>';
  }
  // Klartext unter der Zufallsauswahl, z. B. "Zuschließen zufällig zwischen 21:50 und 22:10 Uhr …"
  function rndPreview(s) {
    const what = s.act === 1 ? 'Aufschließen' : 'Zuschließen';
    if (!s.rdir || !s.time) return what + ' genau um ' + esc(s.time || '–') + ' Uhr.';
    const [h, m] = s.time.split(':').map(Number), t = h * 60 + m;
    const lo = Math.max(0, t - (s.rdir === 'p' ? 0 : s.rmin)), hi = Math.min(1439, t + (s.rdir === 'm' ? 0 : s.rmin));
    const f = (x) => String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0');
    return what + ' zufällig zwischen <b>' + f(lo) + '</b> und <b>' + f(hi) + '</b> Uhr, jeden Tag neu ausgewürfelt.';
  }
  function sheetSched(s) {
    const days = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
    const pre = [[0x1F, 'Mo–Fr'], [0x60, 'Sa+So'], [0x7F, 'Täglich']];
    return '<h2>Zeitplan ' + s.n + (s.isNew ? ' anlegen' : ' bearbeiten') + '</h2>' +
      '<input type="time" class="bigtime stbig" data-c="sc-time" data-k="sc-time" value="' + esc(s.time) + '" aria-label="Uhrzeit">' +
      '<div class="fld"><span class="lbl">Aktion</span><div class="seg">' +
      [[2, 'lock', 'Zuschließen'], [1, 'unlock', 'Aufschließen']].map((a) => '<button type="button" class="' + (s.act === a[0] ? 'sel' : '') + '" data-a="sc-act" data-x="' + a[0] + '" aria-pressed="' + (s.act === a[0]) + '">' + icon(a[1], 16) + ' ' + a[2] + '</button>').join('') + '</div></div>' +
      '<div class="fld"><span class="lbl">Wochentage</span><div class="days">' +
      days.map((d, i) => '<button type="button" class="' + (s.mask & (1 << i) ? 'sel' : '') + '" data-a="sc-day" data-x="' + i + '" aria-pressed="' + !!(s.mask & (1 << i)) + '">' + d + '</button>').join('') + '</div>' +
      '<div class="presets">' + pre.map((p) => '<button type="button" class="chip' + (s.mask === p[0] ? ' sel' : '') + '" data-a="sc-pre" data-x="' + p[0] + '">' + p[1] + '</button>').join('') + '</div></div>' +
      (s.mask ? '' : '<p class="note">Mindestens einen Wochentag wählen.</p>') +
      '<div class="fld"><span class="lbl">Zufällige Abweichung</span><div class="seg">' +
      [['', 'Genau'], ['m', 'Früher'], ['p', 'Später'], ['b', 'Beides']].map((d) => '<button type="button" class="' + (s.rdir === d[0] ? 'sel' : '') + '" data-a="sc-rdir" data-x="' + d[0] + '" aria-pressed="' + (s.rdir === d[0]) + '">' + d[1] + '</button>').join('') + '</div>' +
      (s.rdir ? '<div class="rstep"><button type="button" class="b sm" data-a="sc-rmin" data-x="' + (s.rmin - 1) + '" aria-label="1 Minute weniger"' + (s.rmin <= 1 ? ' disabled' : '') + '>−</button>' +
        '<label><span>' + RSYM[s.rdir] + '</span><input type="number" inputmode="numeric" min="1" max="60" data-c="sc-rmin" data-k="sc-rmin" value="' + s.rmin + '" aria-label="Minuten"><span>min</span></label>' +
        '<button type="button" class="b sm" data-a="sc-rmin" data-x="' + (s.rmin + 1) + '" aria-label="1 Minute mehr"' + (s.rmin >= 60 ? ' disabled' : '') + '>+</button></div>' : '') +
      '<p class="muted small rprev">' + rndPreview(s) + '</p></div>' +
      '<div class="foot">' + (s.isNew ? '' : (S.confirm === 'sched' ? btn('sc-del', 'Wirklich löschen', 'b danger') : btn('ask-sched', 'Löschen', 'b'))) +
      '<button type="button" class="b pri" data-a="sc-save"' + (s.mask && s.time && !S.busy ? '' : ' disabled') + '>Speichern</button></div>';
  }

  // QR-Text der Keycard: M<MAC 12 Hex>K<Card Key 32 Hex><Seriennummer>
  function parseCardKey(raw) {
    const k = String(raw || '').replace(/\s+/g, '');
    const m = k.match(/^M([0-9A-Fa-f]{12})K([0-9A-Fa-f]{32})(.*)$/);
    if (!m) return null;
    return { key: k, mac: m[1].toUpperCase().match(/../g).join(':'), sn: m[3] || '?' };
  }
  function choiceMap(id, label, names) {
    if (!has(id)) return '';
    const cur = txt(id);
    return '<div class="fld"><span class="lbl">' + esc(label) + '</span><div class="seg">' +
      (E[id].option || Object.keys(names)).map((o) => '<button type="button" class="' + (o === cur ? 'sel' : '') + '" data-a="opt" data-x="' + esc(id) +
        '" data-v="' + esc(o) + '">' + esc(names[o] || o) + '</button>').join('') + '</div></div>';
  }
  function viewSetup() {
    let h = '';
    if (has('button/BLE Pair _Start_')) {
      const st = txt('text_sensor/Einrichtungsstatus', '–');
      const uid = (txt('text_sensor/Einrichtungsstatus').match(/gekoppelt wurde User (\d+)/) || [])[1];
      h += card('<h3>Einrichtung</h3>' + row('Status', st) + (has('text_sensor/Pairing-Info') ? row('Pairing', txt('text_sensor/Pairing-Info', '–')) : '') +
        (uid !== undefined ? '<p class="note">Die eingestellte User-ID passt nicht zum Pairing.</p><div class="foot">' + btn('fixuid', 'User ' + uid + ' übernehmen', 'b pri', uid) + '</div>' : '') +
        '<div class="foot">' + btn('pair', 'Schloss koppeln (Pairing)', 'b' + (/^[①②]/.test(st) ? ' pri' : '')) + '</div>' +
        (has('button/Kopplung entfernen') && !/^①/.test(st) ?
          (S.confirm === 'unpair'
            ? '<p class="note">Der ESP vergisst Schlüssel und MAC-Adresse und verbindet sich nicht mehr mit dem Schloss. ' +
              'Im Schloss bleibt er als Benutzer angelernt – dort per Eqiva-App (Benutzerverwaltung) oder Werksreset austragen.</p>' +
              '<div class="foot">' + btn('unpair', 'Wirklich entfernen', 'b danger') + '</div>'
            : '<div class="foot">' + btn('ask-unpair', 'Kopplung entfernen', 'b') + '</div>') : ''));
    }
    if (has('button/Lock Settings _Apply_')) {
      const many = (S.lsApply || []).filter((t) => Date.now() - t < 15 * 60e3).length >= 2;
      h += card('<h3>Schlossantrieb einstellen</h3><p class="muted">Nach einem Werksreset oder Umbau nötig. Das Schloss muss verbunden sein. ' +
        'Alle drei Werte werden zusammen ans Schloss geschickt – falsche Werte vertauschen Auf/Zu oder lassen den Motor lange laufen.</p>' +
        choiceMap('select/Lock Settings Close Direction', 'Schließrichtung', { Left: 'Links', Right: 'Rechts' }) +
        '<p class="muted small">Richtung, in die der Knauf zum Zuschließen gedreht wird (von innen gesehen).</p>' +
        choiceMap('select/Lock Settings Key Position', 'Schlüsselposition', { Vertical: 'Senkrecht', Horizontal: 'Waagerecht' }) +
        '<p class="muted small">Stellung des Schlüssels, in der er sich abziehen lässt.</p>' +
        choiceMap('select/Lock Settings Turns', 'Umdrehungen', { 1: '1', 2: '2', 3: '3', 4: '4' }) +
        '<p class="muted small">Volle Umdrehungen von ganz auf bis ganz zu.</p>' +
        '<div class="knauf sm">' + icon('alert', 18) + '<span><b>Danach kalibrieren:</b> im eingebauten Zustand einmal über die Tasten am Schloss zu- und wieder ' +
        'aufschließen. Erst dann kennt das Schloss seine Endpunkte wieder.</span></div>' +
        (many ? '<div class="knauf sm">' + icon('alert', 18) + '<span><b>Mehrfach übernommen.</b> Das Schloss kann dabei durcheinanderkommen – Werte prüfen, ' +
          'einmal übernehmen und dann über die Tasten am Schloss zu- und aufschließen.</span></div>' : '') +
        '<div class="foot">' + btn('press', 'Am Schloss übernehmen', 'b pri', 'button/Lock Settings _Apply_') + '</div>');
    }
    return h;
  }
  function viewPair() {
    const w = S.pair;
    const ck = parseCardKey(w.key);
    let body = '', foot = '';
    const uidNow = (txt('text_sensor/Pairing-Info').match(/User (\d+)/) || [])[1];
    if (w.step === 'mode') {
      body = '<p class="q">Wie soll gekoppelt werden?</p>' +
        '<div class="pick"><b>Schloss behalten (ohne Reset)</b><span>Der ESP wird als weiterer Benutzer angelernt. Alles andere im Schloss bleibt: Einstellungen, ' +
        'Eqiva-App auf den Handys, weitere Benutzer. Das Schloss vergibt den nächsten freien Platz (es hat 8, User 0–7).' +
        (uidNow !== undefined ? ' Bisher gekoppelt: <b>User ' + esc(uidNow) + '</b> – dieser Platz bleibt im Schloss belegt, bis er in der Eqiva-App (Benutzerverwaltung) gelöscht wird.' : '') +
        '</span><div class="foot">' + btn('p-keep', 'Ohne Reset koppeln', 'b pri') + '</div></div>' +
        '<div class="pick"><b>Schloss zurücksetzen (Werksreset)</b><span>Für ein gebrauchtes Schloss, wenn alle Plätze belegt sind oder sich das Schloss falsch verhält. ' +
        '<b>Alle Benutzer und Einstellungen im Schloss werden gelöscht</b> – auch die Eqiva-App auf den Handys muss danach neu gekoppelt werden. Die Keycard bleibt gültig.</span>' +
        '<div class="foot">' + btn('p-reset', 'Mit Werksreset', 'b') + '</div></div>';
      foot = btn('p-close', 'Abbrechen', 'b');
    } else if (w.step === 'reset') {
      body = '<p class="q">Werksreset am Schloss</p>' +
        '<ol class="steps"><li>Batteriedeckel abziehen und <b>eine</b> Batterie herausnehmen.</li>' +
        '<li>Taste <b>Verriegeln</b> gedrückt halten und dabei die Batterie wieder einsetzen. Halten, bis die LED <b>schnell orange blinkt</b> (ca. 4 s), dann loslassen.</li>' +
        '<li><b>Verriegeln</b> erneut ca. 4 s halten, bis die LED <b>grün</b> leuchtet.</li>' +
        '<li>Das Schloss fährt einmal auf „offen“ und startet neu.</li></ol>' +
        '<div class="knauf sm">' + icon('alert', 18) + '<span><b>Nach dem Koppeln:</b> unter „Schlossantrieb einstellen“ Richtung, Schlüsselposition und Umdrehungen ' +
        'übernehmen und danach einmal über die Tasten am Schloss zu- und aufschließen (Kalibrierung).</span></div>';
      foot = btn('p-mode', 'Zurück', 'b') + btn('p-resetdone', 'Reset erledigt – weiter', 'b pri');
    } else if (w.step === 0) {
      body = '<p class="q">Schloss ist bereits gekoppelt</p><div class="sum">' + row('Pairing', txt('text_sensor/Pairing-Info', '–')) + '</div>' +
        '<p>Erneut koppeln legt im Schloss einen <b>weiteren Benutzer</b> an (das Schloss hat nur wenige Plätze, User 0–7).</p>' +
        '<p class="muted">Für ein <b>anderes Schloss</b> vorher „Kopplung entfernen“. Scheitert das neue Pairing, bleibt die bisherige Kopplung erhalten.</p>';
      foot = btn('p-close', 'Abbrechen', 'b') + btn('p-force', 'Trotzdem koppeln', 'b pri');
    } else if (w.step === 1) {
      body = '<p class="q">Card Key eintragen</p>' +
        '<ol class="steps"><li>QR-Code auf der Keycard mit der Handy-Kamera oder Google Lens scannen.</li><li>Den Text (beginnt mit <b>M001A…</b>) kopieren.</li><li>Hier einfügen (lange tippen → Einfügen).</li></ol>' +
        '<label class="fld"><span class="lbl">QR-Text der Keycard</span><textarea rows="3" data-c="pair-key" data-k="pair-key" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="M001A…">' + esc(w.key) + '</textarea></label>' +
        (ck ? '<div class="sum">' + row('MAC-Adresse', ck.mac) + row('Seriennummer', ck.sn) + '</div>' :
          (w.key.trim() ? '<p class="note">Das ist kein vollständiger QR-Text – er beginnt mit „M“, enthält ein „K“ an Stelle 14 und ist mindestens 46 Zeichen lang.</p>' : ''));
      foot = btn('p-close', 'Abbrechen', 'b') + btn('p-next', 'Weiter', 'b pri' + (ck ? '' : ' dis'), undefined, ck ? '' : ' aria-disabled="true"');
    } else if (w.step === 2) {
      body = '<p class="q">Schloss in den Pairing-Modus bringen</p>' +
        '<div class="live"><div class="ring2 rs-orange pulse">' + icon('lock', 44) + '</div>' +
        '<p>Am Schloss die Taste <b>Öffnen</b> ca. <b>5 s</b> halten, bis die LED <b>schnell orange blinkt</b>.</p>' +
        '<p class="muted">Dann sofort „Pairing starten“ drücken (der Pairing-Modus endet nach kurzer Zeit).</p></div>';
      foot = btn('p-back', 'Zurück', 'b') + btn('p-start', 'Pairing starten', 'b pri');
    } else {
      const info = txt('text_sensor/Pairing-Info'), st = txt('text_sensor/Einrichtungsstatus');
      const age = Date.now() - w.started;
      const ev = txt('text_sensor/Ereignisse'), top = ev.split(' · ')[0];
      const evNew = seq('text_sensor/Ereignisse') > w.seenEvSeq;
      const done = (info && info !== w.seenInfo) || (evNew && /🔗 Gekoppelt/.test(top));
      if (done && !w.result) { w.result = 'ok'; w.key = ''; }
      if (!w.result && evNew && /✗ Pairing nicht bestätigt/.test(top)) { w.result = 'timeout'; w.kept = /bisherige Kopplung bleibt/.test(top); }
      if (!w.result && evNew && /✗ Pairing gesperrt/.test(top)) w.result = 'locked';
      if (!w.result && age > 70000) w.result = 'timeout';
      if (w.result === 'ok') {
        const uid = (st.match(/gekoppelt wurde User (\d+)/) || [])[1];
        body = '<div class="live"><div class="ring2 rs-ok">' + icon('check', 48) + '</div><p class="hl2">Gekoppelt</p><p>' + esc(info) + '</p>' +
          '<p class="muted">' + esc(st) + '</p>' +
          '<p class="muted small">Ein neu gekoppeltes Schloss meldet „unbekannt“, bis es sich einmal bewegt hat – dann einmal Zu oder Auf drücken.</p></div>' +
          (w.reset ? '<div class="knauf sm">' + icon('alert', 18) + '<span><b>Jetzt noch:</b> „Schlossantrieb einstellen“ (unter Einstellungen) übernehmen und einmal über die Tasten am Schloss zu- und aufschließen.</span></div>' : '') +
          (uid !== undefined ? '<p class="note">Die eingestellte User-ID passt nicht – bitte übernehmen.</p>' + '<div class="foot">' + btn('fixuid', 'User ' + uid + ' übernehmen', 'b pri', uid) + '</div>' : '');
        foot = btn('p-close', 'Fertig', 'b pri');
      } else if (w.result === 'locked') {
        body = '<div class="live"><div class="ring2 rs-err">' + icon('shield', 44) + '</div><p class="hl2">Pairing gesperrt</p>' +
          '<p>Koppeln geht erst, wenn für die Web-App Benutzer und Passwort eingerichtet sind.</p></div>';
        foot = btn('p-close', 'Schließen', 'b pri');
      } else if (w.result === 'timeout') {
        body = '<div class="live"><div class="ring2 rs-err">' + icon('alert', 44) + '</div><p class="hl2">Pairing nicht bestätigt</p>' +
          '<p>Vermutlich war der Pairing-Modus schon vorbei. Öffnen-Taste erneut ca. 5 s halten, bis die LED schnell orange blinkt, und <b>sofort</b> „Pairing starten“ drücken. Der ESP sollte nah am Schloss sein.</p>' +
          (w.kept ? '<p class="muted">Die bisherige Kopplung ist erhalten geblieben.</p>' : '') +
          '<p class="muted">' + esc(st) + '</p></div>';
        foot = btn('p-close', 'Schließen', 'b') + btn('p-retry', 'Nochmal versuchen', 'b pri');
      } else {
        body = '<div class="live"><div class="ring2 pulse">' + icon('spin', 44) + '</div><p class="hl2">Pairing läuft …</p>' +
          '<p class="muted">' + esc(st || '…') + '</p><p class="muted small">' + Math.round(age / 1000) + ' s</p></div>';
        foot = has('button/Pairing abbrechen') ? btn('p-cancel', 'Pairing abbrechen', 'b') : btn('p-close', 'Ausblenden', 'b');
      }
    }
    const sn = typeof w.step === 'number' ? w.step : 0;
    return card('<div class="headrow"><h2>Schloss koppeln</h2><span class="muted">' + (sn ? 'Schritt ' + sn + ' von 3' : '') + '</span></div>' +
      '<div class="prog"><div style="width:' + (sn / 3 * 100) + '%"></div></div>' + body + '<div class="foot">' + foot + '</div>', 'wiz');
  }

  // Batterie: aktueller Satz (seit wann, Zähler) mit "Bearbeiten", "Batterien gewechselt" mit Rückfrage,
  // Verlauf der letzten 3 Wechsel (nur löschen, nicht nachtragen/bearbeiten). Befehle über den Text "Batterie-Befehl".
  const isoDay = (t) => { const d = new Date(t * 1000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  // Datum (JJJJ-MM-TT) → Unix-Zeit: heute = jetzt, sonst 12:00 Uhr Ortszeit; ungültig/Zukunft → 0
  function dayToUnix(v) {
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v || '');
    if (!m) return 0;
    const now = Date.now() / 1000;
    if (v === isoDay(now)) return Math.floor(now);
    const t = Math.floor(new Date(+m[1], +m[2] - 1, +m[3], 12).getTime() / 1000);
    return t > now || t < 1600000000 ? 0 : t;
  }
  function beDaysText(v) {
    const t = dayToUnix(v);
    if (!t) return v ? 'Datum in der Zukunft?' : '';
    const d = Math.floor((Date.now() / 1000 - t) / 86400);
    return d <= 0 ? '= heute' : d === 1 ? '= vor 1 Tag' : '= vor ' + d + ' Tagen';
  }
  function viewBattery() {
    if (!has('button/Batterien gewechselt')) return '';
    const b = battInfo() || { since: 0, motor: 0, conn: 0, hist: [] };
    const now = Date.now() / 1000, low = on('binary_sensor/Batterie schwach');
    const m = has('sensor/Motorläufe') ? val('sensor/Motorläufe', b.motor) : b.motor, c = has('sensor/Verbindungsaufbauten') ? val('sensor/Verbindungsaufbauten', b.conn) : b.conn;
    let h = '<div class="headrow"><h3>Batterie</h3>' + (S.bedit ? '' : btn('be-open', icon('edit', 15) + 'Bearbeiten', 'href')) + '</div>' +
      '<p class="since">' + (b.since ? 'Aktuelle Batterien seit <b>' + fmtDate(b.since, true) + '</b> · ' + days(b.since, now) + ' im Gerät' : 'Gezählt ab dem ersten Start mit Uhrzeit') +
      (has('binary_sensor/Batterie schwach') ? ' · Zustand <b class="' + (low ? 'bad' : 'ok') + '">' + (low ? 'schwach' : 'OK') + '</b>' : '') + '</p>';
    if (S.bedit) {
      const e = S.bedit;
      h += '<div class="bedit"><b>Aktuellen Batteriesatz bearbeiten</b><span class="muted small">Z. B. wenn die Batterien schon vor dem Update drin waren. Der ESP zählt von diesen Werten aus weiter.</span>' +
        '<label class="fld"><span class="lbl">Eingelegt am</span><span class="bedate"><input type="date" data-c="be-date" data-k="be-date" value="' + esc(e.date) + '" max="' + isoDay(now) + '">' +
          '<span class="bedays">' + esc(beDaysText(e.date)) + '</span></span></label>' +
        '<label class="fld"><span class="lbl">Motorläufe bisher</span><input type="number" inputmode="numeric" min="0" step="1" data-c="be-motor" data-k="be-motor" value="' + esc(e.motor) + '"></label>' +
        '<label class="fld"><span class="lbl">Verbindungen bisher <i>(optional)</i></span><input type="number" inputmode="numeric" min="0" step="1" data-c="be-conn" data-k="be-conn" value="' + esc(e.conn) +
          '" placeholder="leer = bleibt bei ' + esc(fmtInt(c)) + '"></label>' +
        '<div class="foot">' + btn('be-cancel', 'Abbrechen', 'b') + btn('be-save', 'Speichern', 'b pri') + '</div></div>';
    } else {
      h += '<div class="bcur"><div><span>Motorläufe</span><b>' + fmtInt(m) + '</b></div><div><span>Verbindungen</span><b>' + fmtInt(c) + '</b></div><div><span>Tage</span><b>' +
        (b.since ? Math.max(0, Math.floor((now - b.since) / 86400)) : '–') + '</b></div></div>';
      h += S.confirm === 'batt' ?
        '<div class="bconf"><b>Batterien gewechselt?</b><span>Die Zähler werden auf 0 gesetzt, der jetzige Satz kommt in den Verlauf (' + (b.since ? fmtDate(b.since) + '–' + fmtDate(now, true) + ' · ' : '') +
          fmtInt(m) + ' Motorläufe · ' + fmtInt(c) + ' Verbindungen).</span><div class="foot">' + btn('no-batt', 'Abbrechen', 'b') + btn('batt', 'Ja, gewechselt', 'b pri') + '</div></div>' :
        btn('ask-batt', icon('battery', 18) + 'Batterien gewechselt', 'b bwide');
    }
    if (b.hist.length) {
      const span = (x) => (x.start ? fmtDate(x.start, x.end && new Date(x.start * 1000).getFullYear() !== new Date(x.end * 1000).getFullYear()) : '?') + ' – ' + fmtDate(x.end, true);
      h += '<h4 class="bh">Letzte Batteriewechsel</h4><div class="bhist">' + b.hist.map((x, i) => S.confirm === 'bdel' + i ?
        '<div class="ask"><span class="sq">Wechsel ' + esc(span(x)) + ' löschen?</span>' + btn('batt-nodel', 'Abbrechen', 'b sm') + btn('batt-del', 'Löschen', 'b sm danger', i) + '</div>' :
        '<div><span class="bht"><b>' + span(x) + (x.start && x.end ? ' · ' + days(x.start, x.end) : '') + '</b><span><strong>' + fmtInt(x.motor) + '</strong> Motorläufe · <strong>' +
          fmtInt(x.conn) + '</strong> Verbindungen</span></span>' +
          '<button type="button" class="sdel" data-a="batt-askdel" data-x="' + i + '" aria-label="Batteriewechsel ' + esc(span(x)) + ' löschen"' + (S.busy ? ' disabled' : '') + '>' + icon('trash', 18) + '</button></div>').join('') + '</div>';
    }
    return card(h);
  }
  // Sicherung: Einstellungen als Datei exportieren und wieder einspielen – OHNE Schlüssel (User Key, Card Key)
  // und ohne Kopplungsdaten. Damit lässt sich mit der Datei keine Tür öffnen; nach einem neuen Pairing
  // (z. B. ESP getauscht oder Speicher neu aufgeteilt) stellt sie alles andere wieder her.
  const BK_SKIP = /^(text\/(BLE |Batterie-Befehl$|Person$|Neuer Name$|Web-Zugang setzen$|WLAN setzen$)|select\/(Hand|Finger|Aktion dieses Fingers|Log-Stufe)$|number\/(BLE Settings User ID|Speicherplatz \(Nr\.\))$|(switch|number)\/Simulation)/;
  const BK_DOMAINS = ['select', 'number', 'switch', 'text'];
  const bkValue = (id) => { const d = id.slice(0, id.indexOf('/'));
    return d === 'switch' ? on(id) : d === 'number' ? Number(val(id, NaN)) : txt(id); };
  function bkCollect() {
    const set = {};
    Object.keys(E).sort().forEach((id) => {
      if (!BK_DOMAINS.includes(id.slice(0, id.indexOf('/'))) || BK_SKIP.test(id)) return;
      const v = bkValue(id);
      if (typeof v === 'number' && !isFinite(v)) return;
      set[id] = v;
    });
    const b = battInfo();
    return { format: 'eqiva-smart-lock-settings', version: 1, app: APP_VERSION, device: S.title || '', exported: new Date().toISOString(),
      note: 'Ohne Schlüssel und Kopplungsdaten – Schloss danach neu pairen', settings: set,
      battery: b ? { since: b.since, motor: Math.round(Number(val('sensor/Motorläufe', b.motor))), conn: Math.round(Number(val('sensor/Verbindungsaufbauten', b.conn))), hist: b.hist } : null };
  }
  function bkExport() {
    const d = bkCollect(), day = isoDay(Date.now() / 1000);
    const name = (S.title || 'eqiva-smart-lock').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-einstellungen-' + day + '.json';
    const url = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast(Object.keys(d.settings).length + ' Einstellungen gesichert (ohne Schlüssel)');
  }
  // Datei prüfen und Änderungen gegenüber dem jetzigen Stand ermitteln (nur geänderte Werte werden geschickt)
  function bkPrepare(text) {
    let d;
    try { d = JSON.parse(text); } catch (e) { return { err: 'Die Datei ist keine gültige Sicherung (kein JSON).' }; }
    if (!d || d.format !== 'eqiva-smart-lock-settings' || typeof d.settings !== 'object') return { err: 'Die Datei ist keine Sicherung dieser Web-App.' };
    const changes = [], missing = [];
    Object.keys(d.settings).forEach((id) => {
      if (BK_SKIP.test(id) || !BK_DOMAINS.includes(id.slice(0, id.indexOf('/')))) return;   // Schlüssel o. Ä. nie übernehmen
      if (!has(id)) { missing.push(id); return; }
      const v = d.settings[id], cur = bkValue(id), dom = id.slice(0, id.indexOf('/'));
      if (dom === 'switch' ? !!v === cur : dom === 'number' ? Number(v) === cur : String(v) === cur) return;
      if (dom === 'select' && E[id].option && E[id].option.length && !E[id].option.includes(String(v))) { missing.push(id); return; }
      changes.push({ id, v, cur });
    });
    const b = d.battery && d.battery.since > 1600000000 ? d.battery : null;
    return { d, changes, missing, batt: !!b, battData: b };
  }
  function bkSteps(imp) {
    const st = imp.changes.map((c) => { const dom = c.id.slice(0, c.id.indexOf('/'));
      return dom === 'switch' ? [c.id, c.v ? 'turn_on' : 'turn_off'] : dom === 'select' ? [c.id, 'set', { option: String(c.v) }] : [c.id, 'set', { value: String(c.v) }]; });
    const b = imp.battData;
    if (imp.batt && b && has('text/Batterie-Befehl')) {
      st.push(['text/Batterie-Befehl', 'set', { value: 'set|' + b.since + '|' + Math.max(0, Math.round(b.motor || 0)) + '|' + Math.max(0, Math.round(b.conn || 0)) }]);
      (b.hist || []).slice(0, 3).forEach((x) => { if (x && x.end > 1600000000)
        st.push(['text/Batterie-Befehl', 'set', { value: 'hist|' + (x.start || 0) + '|' + x.end + '|' + Math.max(0, Math.round(x.motor || 0)) + '|' + Math.max(0, Math.round(x.conn || 0)) }]); });
    }
    return st;
  }
  function viewBackup() {
    const label = (id) => id.slice(id.indexOf('/') + 1);
    const fmt = (v) => v === true ? 'an' : v === false ? 'aus' : v === '' ? '(leer)' : String(v);
    let h = '<h3>Sicherung</h3><p class="muted small">Exportiert alle Einstellungen, Zeitpläne und den Batterie-Verlauf als Datei – <b>ohne Schlüssel</b> und ohne Kopplung. ' +
      'Mit der Datei lässt sich also keine Tür öffnen. Nach dem Einspielen das Schloss bei Bedarf neu pairen; die Finger bleiben im Sensor gespeichert.</p>';
    const imp = S.imp;
    if (imp && imp.err) {
      h += '<div class="bconf"><b>Einspielen nicht möglich</b><span>' + esc(imp.err) + '</span><div class="foot">' + btn('imp-cancel', 'OK', 'b') + '</div></div>';
    } else if (imp) {
      const b = imp.battData, other = imp.d.device && S.title && imp.d.device !== S.title;
      h += '<div class="bedit"><b>Sicherung einspielen?</b><span class="muted small">Vom ' + esc(new Date(imp.d.exported).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })) +
        (imp.d.device ? ' · ' + esc(imp.d.device) : '') + (imp.d.app ? ' · App ' + esc(imp.d.app) : '') + '</span>' +
        (other ? '<div class="knauf sm">' + icon('alert', 18) + '<span>Die Sicherung stammt von „' + esc(imp.d.device) + '“, dieses Gerät heißt „' + esc(S.title) + '“.</span></div>' : '') +
        (imp.changes.length ? '<div class="bkl">' + imp.changes.map((c) => '<div><span>' + esc(label(c.id)) + '</span><span><s>' + esc(fmt(c.cur)) + '</s> → <b>' + esc(fmt(c.v)) + '</b></span></div>').join('') + '</div>' :
          '<span>Alle Einstellungen sind schon auf diesem Stand.</span>') +
        (b ? '<div class="row"><span>Batterie-Daten übernehmen<small class="muted"> seit ' + esc(fmtDate(b.since, true)) + ' · ' + esc(fmtInt(b.motor)) + ' Motorläufe · ' + ((b.hist || []).length) + ' Wechsel</small></span>' +
          '<button type="button" class="sw' + (imp.batt ? ' on' : '') + '" role="switch" aria-checked="' + imp.batt + '" aria-label="Batterie-Daten übernehmen" data-a="imp-batt"><span></span></button></div>' : '') +
        (imp.missing.length ? '<span class="muted small">' + imp.missing.length + ' Einträge gibt es auf diesem Gerät nicht (z. B. Paket nicht aktiv) – werden übersprungen.</span>' : '') +
        '<div class="foot">' + btn('imp-cancel', 'Abbrechen', 'b') + btn('imp-apply', 'Einspielen', 'b pri', undefined, (imp.changes.length || (b && imp.batt)) ? '' : ' disabled') + '</div></div>';
    } else {
      h += '<div class="foot">' + btn('bk-export', icon('download', 18) + 'Exportieren', 'b') + btn('imp-pick', icon('upload', 18) + 'Einspielen', 'b') + '</div>' +
        '<input type="file" accept=".json,application/json" data-c="imp-file" hidden>';
    }
    return card(h);
  }
  // Darstellung auf diesem Gerät (im Browser gespeichert)
  function viewDisplay() {
    const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const hint = { auto: reduced ? 'Dein Gerät wünscht weniger Bewegung – die Animationen laufen deshalb langsam.' : 'Normale Geschwindigkeit. Wünscht das Gerät weniger Bewegung, laufen sie langsam statt gar nicht.',
      on: 'Immer normale Geschwindigkeit, auch wenn das Gerät weniger Bewegung wünscht.', slow: 'Etwa ein Drittel der normalen Geschwindigkeit.', off: 'Keine Lichtimpulse und kein Leuchten, der Bügel springt ohne Fahrt.' }[S.anim] || '';
    return card('<h3>Darstellung auf diesem Gerät</h3><div class="fld"><span class="lbl">Animationen (Schloss)</span><div class="seg seg4">' +
      ANIM.map((o) => '<button type="button" class="' + (S.anim === o[0] ? 'sel' : '') + '" data-a="anim" data-x="' + o[0] + '" aria-pressed="' + (S.anim === o[0]) + '">' + o[1] + '</button>').join('') +
      '</div></div><p class="muted small">' + esc(hint) + ' Gilt nur für diesen Browser.</p>');
  }
  // ---------------------------------------------------------------- Zugang, WLAN, Update (ab 3.8.0)
  // Web-Zugang: "YAML" (fest in der Gerätedatei), "an (Benutzer …)" oder "aus" (dann nur die Einrichtungsseite)
  const accMode = () => { if (!has('text_sensor/Web-Zugang')) return ''; const t = txt('text_sensor/Web-Zugang');
    return t === 'YAML' ? 'yaml' : /^an\b/.test(t) ? 'on' : t === 'aus' ? 'off' : ''; };
  const accUser = () => (txt('text_sensor/Web-Zugang').match(/Benutzer ([^)]+)\)/) || [])[1] || '';
  const reply = () => { const t = txt('text_sensor/Zugang Rückmeldung'); const i = t.indexOf('|'); return i < 0 ? t : t.slice(i + 1); };
  const pwInput = (c, label, v, ac) => '<label class="fld"><span class="lbl">' + esc(label) + '</span><input type="password" maxlength="64" autocomplete="' + ac +
    '" data-c="' + c + '" data-k="' + c + '" value="' + esc(v || '') + '"></label>';
  const txInput = (c, label, v, max, ac) => '<label class="fld"><span class="lbl">' + esc(label) + '</span><input type="text" maxlength="' + max + '" autocomplete="' + ac +
    '" autocapitalize="none" spellcheck="false" data-c="' + c + '" data-k="' + c + '" value="' + esc(v || '') + '"></label>';
  // Laufende App-Partition in KB (aus "Speicheraufteilung"); 0 = unbekannt. Ab v3.9.0 ist die große Aufteilung (1984 KB) Pflicht.
  const LARGE_FROM = '3.9.0', LARGE_KB = 1984, FLASH_GUIDE = GUIDE_URL + '#12a-auf-die-große-speicheraufteilung-umstellen-usb';
  function layoutKb() {
    const t = txt('text_sensor/Speicheraufteilung');
    if (/^groß/.test(t)) return LARGE_KB;
    const m = t.match(/(\d+) KB/); return m ? +m[1] : 0;
  }
  const smallFlash = () => { const kb = layoutKb(); return kb > 0 && kb < LARGE_KB; };
  const flashSteps = () => '<ol class="steps"><li><b>Sicherung herunterladen</b> (Einstellungen → Sicherung → Exportieren).</li>' +
    '<li><b>Einmal per USB flashen</b> mit großer Speicheraufteilung – dabei wird der Speicher des ESP gelöscht.</li>' +
    '<li><b>Sicherung einspielen</b> und das Schloss <b>neu anlernen</b> (ohne Werksreset). Den Schlüssel zum Schloss enthält die Sicherung nicht.</li></ol>';
  // Netzliste aus der Suche beim Start ("SSID: -54dB" je Zeile): doppelte Namen nur einmal (stärkstes Signal), stärkstes oben
  function wifiNets() {
    const m = new Map(), cur = txt('text_sensor/WLAN');
    txt('text_sensor/WLAN Netze').split('\n').forEach((z) => {
      const r = z.match(/^(.*): (-?\d+) ?dB/);
      if (r && r[1] && (!m.has(r[1]) || m.get(r[1]) < +r[2])) m.set(r[1], +r[2]);
    });
    if (m.size && cur && cur !== '–' && !m.has(cur)) m.set(cur, null);
    return [...m.entries()].sort((a, b) => (b[1] ?? -200) - (a[1] ?? -200));
  }
  function accCheck(a) {
    if (!/^[A-Za-z0-9._-]{1,32}$/.test(a.user || '')) return 'Benutzername: 1–32 Zeichen, nur Buchstaben, Ziffern, Punkt, Unterstrich, Minus.';
    if ((a.pass || '').length < 8 || a.pass.length > 64 || /["\\]|[^\x20-\x7E]/.test(a.pass)) return 'Passwort: 8–64 Zeichen, ohne Umlaute, Anführungszeichen und Backslash.';
    if (a.pass !== a.pass2) return 'Die beiden Passwörter sind nicht gleich.';
    return '';
  }
  // Formular Benutzer/Passwort mit Rückmeldung vom ESP; nach Erfolg lädt die Seite neu (Browser fragt dann nach der Anmeldung)
  function accForm(first) {
    const a = S.acc || (S.acc = { user: first ? 'admin' : accUser(), pass: '', pass2: '', first });
    if (a.wait && seq('text_sensor/Zugang Rückmeldung') !== a.seq) {
      const m = reply(); a.wait = 0;
      if (m === 'ok') { a.done = true; a.pass = a.pass2 = ''; setTimeout(() => location.reload(), 1800); } else a.err = m;
    }
    if (a.wait && Date.now() - a.wait > 8000) { a.wait = 0; a.err = 'Keine Rückmeldung vom ESP – bitte nochmal versuchen.'; }
    if (a.done) return '<div class="live"><div class="ring2 rs-ok">' + icon('check', 44) + '</div><p class="hl2">Zugang gespeichert</p>' +
      '<p class="muted">Die Seite lädt neu – dann mit Benutzer „' + esc(a.user) + '“ und dem neuen Passwort anmelden.</p></div>';
    const bad = accCheck(a);
    return txInput('acc-user', 'Benutzername', a.user, 32, 'username') + pwInput('acc-pass', 'Passwort (8–64 Zeichen)', a.pass, 'new-password') +
      pwInput('acc-pass2', 'Passwort wiederholen', a.pass2, 'new-password') +
      (a.err ? '<p class="note">' + esc(a.err) + '</p>' : (a.pass && bad ? '<p class="muted small">' + esc(bad) + '</p>' : '')) +
      '<div class="foot">' + (first ? '' : btn('acc-close', 'Abbrechen', 'b')) + btn('acc-save', a.wait ? 'Speichere …' : 'Zugang speichern', 'b pri' + (bad || a.wait ? ' dis' : ''), undefined, bad || a.wait ? ' aria-disabled="true"' : '') + '</div>';
  }
  // Pflicht: ohne Web-Zugang nur diese Seite (Bedienung, Pairing und Update erst nach dem Einrichten)
  function viewAccessSetup() {
    return '<div class="cards">' + card('<div class="live"><div class="ring2 rs-orange">' + icon('shield', 44) + '</div><p class="hl2">Zugang einrichten</p>' +
      '<p>Lege zuerst Benutzername und Passwort für diese Web-App fest. Ohne Zugangsschutz könnte jeder im Netz das Schloss bedienen, ' +
      'den ESP koppeln oder eine fremde Firmware aufspielen – deshalb geht vorher nichts anderes.</p></div>' + accForm(true) +
      '<p class="muted small">Passwort vergessen? In Home Assistant „Web-Zugangsschutz zurücksetzen“ drücken oder am ESP die BOOT-Taste 10 s halten – danach erscheint wieder diese Seite.</p>', 'wiz') + '</div>';
  }
  function viewAccess() {
    const m = accMode();
    if (!m && !has('text_sensor/WLAN')) return '';
    let h = '<h3>Zugang und WLAN</h3>';
    if (m === 'yaml') h += row('Web-Zugang', 'aus der Gerätedatei (YAML)') + '<p class="muted small">Benutzer und Passwort stehen in der Gerätedatei unter <code>web_server: auth:</code> und werden dort geändert. ' +
      'Ohne diesen Eintrag lassen sie sich hier in der Web-App setzen.</p>';
    else if (m === 'on') {
      h += row('Web-Zugang', 'an · Benutzer ' + accUser());
      h += S.acc ? accForm(false) : '<div class="foot">' + btn('acc-open', icon('shield', 18) + 'Benutzer/Passwort ändern', 'b') + '</div>';
      h += '<p class="muted small">Passwort vergessen? In Home Assistant „Web-Zugangsschutz zurücksetzen“ oder BOOT-Taste am ESP 10 s halten.</p>';
    }
    if (has('text_sensor/WLAN') && has('text/WLAN setzen')) h += row('WLAN', txt('text_sensor/WLAN', '–') || '– (Ersatz-WLAN)') + wifiForm(false);
    return card(h);
  }
  // WLAN-Formular (Einstellungen und Ersteinrichtung): Netzliste, Name, Passwort, Rückmeldung vom ESP
  function wifiForm(first) {
    if (first && !S.wifi) S.wifi = { ssid: '', pass: '' };
    const w = S.wifi;
    if (w && w.wait) {
      const r = seq('text_sensor/Zugang Rückmeldung') !== w.seq ? reply() : '';
      if (r === 'wifi_ok') { S.wifi = null; toast('WLAN gewechselt'); }
      else if (r === 'wifi_first') { w.first = true; }
      else if (r === 'wifi_fail') { w.wait = 0; w.err = 'Das neue WLAN war nicht erreichbar – der ESP ist zurück im bisherigen WLAN.'; }
      else if (r && r !== 'wifi_try') { w.wait = 0; w.err = r; }
    }
    const host = txt('text_sensor/Gerätename');
    if (S.wifi && S.wifi.wait && S.wifi.first) return '<div class="live"><div class="ring2 rs-ok">' + icon('wifi', 40) + '</div><p class="hl2">WLAN „' + esc(w.ssid) + '“ gespeichert</p>' +
      '<p>Der ESP startet neu und verbindet sich mit deinem WLAN. Das Ersatz-WLAN verschwindet dann – verbinde dein Handy wieder mit deinem WLAN und öffne' +
      (host ? ' <b>http://' + esc(host) + '.local/</b>' : ' die Web-App') + ' (oder die IP-Adresse aus der Geräteliste deines Routers).</p>' +
      '<p class="muted small">Klappt die Verbindung nicht (falsches Passwort?), ist das Ersatz-WLAN nach etwa 30 s wieder da – dann nochmal versuchen.</p></div>';
    if (S.wifi && S.wifi.wait) return '<div class="live"><div class="ring2 pulse">' + icon('wifi', 40) + '</div><p class="hl2">Verbinde mit „' + esc(w.ssid) + '“ …</p>' +
      '<p class="muted">Die Web-App verliert dabei die Verbindung. Im neuen WLAN bekommt der ESP meist eine andere IP-Adresse (siehe Router bzw. Home Assistant). ' +
      'Klappt es nicht, ist er nach etwa einer Minute wieder im bisherigen WLAN.</p></div>';
    if (!S.wifi) return '<div class="foot">' + btn('wf-open', icon('wifi', 18) + 'WLAN wechseln', 'b') + '</div>';
    const bad = !w.ssid || w.ssid.length > 32 ? 'WLAN-Name fehlt' : (w.pass && (w.pass.length < 8 || w.pass.length > 63) ? 'WLAN-Passwort: 8–63 Zeichen (leer = offenes WLAN)' : '');
    const nets = wifiNets();
    let h = '';
    if (nets.length) h += '<p class="muted small">Gefundene Netze' + (first ? '' : ' (Suche beim letzten Start)') + ' – antippen oder unten den Namen eingeben:</p><div class="chips">' +
      nets.slice(0, 12).map(([n, r]) => '<button type="button" class="pick' + (w.ssid === n ? ' sel' : '') + '" data-a="wf-pick" data-x="' + esc(n) + '">' + esc(n) +
        ' <small>' + (r == null ? 'verbunden' : r + ' dBm' + (n === txt('text_sensor/WLAN') ? ' · verbunden' : '')) + '</small></button>').join('') + '</div>';
    else if (has('text_sensor/WLAN Netze') && first) h += '<p class="muted small">Noch keine Netze gefunden – „Netze suchen“ tippen oder den Namen unten eingeben.</p>';
    else if (has('text_sensor/WLAN Netze')) h += '<p class="muted small">Keine Netzliste vorhanden (beim Start wurde nicht gesucht, z. B. mit <code>fast_connect</code>) – Namen bitte eingeben.</p>';
    if (first && has('button/WLAN-Netze suchen')) h += '<div class="foot">' + btn('wf-scan', icon('wifi', 18) + (S.scanAt && Date.now() - S.scanAt < 8000 ? 'Suche …' : 'Netze suchen'), 'b' + (S.scanAt && Date.now() - S.scanAt < 8000 ? ' dis' : '')) + '</div>' +
      '<p class="muted small">Während der Suche (einige Sekunden) kann die Verbindung zum Handy kurz hängen.</p>';
    h += txInput('wf-ssid', 'WLAN-Name (SSID)', w.ssid, 32, 'off') + pwInput('wf-pass', 'WLAN-Passwort', w.pass, 'off') +
      (w.err ? '<p class="note">' + esc(w.err) + '</p>' : '') +
      (first ? '<p class="muted small">Groß-/Kleinschreibung beachten. Nach „Speichern“ startet der ESP neu und verbindet sich mit diesem WLAN.</p>'
        : '<p class="muted small">Groß-/Kleinschreibung beachten. Bei eigenen Builds mit WLAN in der YAML gilt das neue WLAN bis zum nächsten Install mit geänderter Konfiguration – dauerhaft in der <code>secrets.yaml</code> ändern.</p>') +
      '<div class="foot">' + (first ? '' : btn('wf-close', 'Abbrechen', 'b')) + btn('wf-save', first ? 'Speichern und verbinden' : 'Verbinden', 'b pri' + (bad ? ' dis' : ''), undefined, bad ? ' aria-disabled="true"' : '') + '</div>';
    return h;
  }
  // Hardware (Fingerprint, Status-LED) – im fertigen Image ab Werk aus
  const fpOff = () => has('switch/Fingerprint angeschlossen') && !on('switch/Fingerprint angeschlossen');
  function hwRows() {
    let h = '';
    if (has('switch/Fingerprint angeschlossen')) h += toggle('switch/Fingerprint angeschlossen', 'Fingerprint (R503) angeschlossen') +
      '<p class="muted small">Aus: Der Sensor wird nicht abgefragt, der Bereich Fingerprint ist ausgeblendet. War der Sensor beim Start nicht angeschlossen, startet der ESP beim Einschalten neu.</p>';
    if (has('switch/Status-LED vorhanden')) h += toggle('switch/Status-LED vorhanden', 'Status-LED (WS2812) vorhanden') +
      '<p class="muted small">Nur einschalten, wenn am LED-Pin eine WS2812 hängt – viele C3-Boards haben keine.</p>';
    return h;
  }
  function viewHardware() { const h = hwRows(); return h ? card('<h3>Hardware</h3>' + h) : ''; }
  // Home Assistant: Zustand der API-Verbindung, im fertigen Image mit Schalter
  function haRows() {
    let h = '';
    if (has('text_sensor/Home Assistant')) h += row('Home Assistant', txt('text_sensor/Home Assistant', '–'));
    if (has('switch/Home Assistant verwenden') && S.confirm === 'ha-off') h += '<div class="knauf sm">' + icon('alert', 18) + '<span><b>Kopplung mit Home Assistant löschen?</b> ' +
      'Der ESP löscht den Schlüssel von Home Assistant und startet neu. Danach nimmt er keine HA-Verbindung mehr an – in HA erscheint das Gerät als „nicht verfügbar“ (dort löschen). ' +
      'Später wieder einschalten: neu in HA hinzufügen.</span></div><div class="foot">' + btn('ha-cancel', 'Abbrechen', 'b') + btn('ha-off', 'Kopplung löschen', 'b danger') + '</div>';
    else if (has('switch/Home Assistant verwenden')) h += toggle('switch/Home Assistant verwenden', 'Home Assistant verwenden') +
      '<p class="muted small">An: In Home Assistant unter Geräte &amp; Dienste → ESPHome hinzufügen (wird meist automatisch gefunden). HA übergibt dabei den Schlüssel, danach ist die Verbindung ' +
      'verschlüsselt. Möglich in den ersten 30 Minuten nach dem Start, sonst ESP neu starten. Aus: Ohne Schlüssel nimmt die HA-Schnittstelle keine Verbindung an – Bedienung nur hier in der Web-App. ' +
      'War HA schon hinzugefügt, kommt nur dieses HA mit seinem Schlüssel herein (zum Trennen in HA löschen).</p>';
    return h;
  }
  function viewHa() { const h = haRows(); return h ? card('<h3>Home Assistant</h3>' + h) : ''; }
  // Ersteinrichtung im Ersatz-WLAN (noch kein WLAN verbunden): Hardware, Home Assistant, dann WLAN (startet neu)
  const apMode = () => has('text/WLAN setzen') && has('text_sensor/WLAN') && !txt('text_sensor/WLAN') && !S.setupSkip;
  function viewFirstSetup() {
    const hw = hwRows(), ha = haRows();
    let h = '<div class="cards">' + card('<div class="live"><div class="ring2 rs-blue">' + icon('wifi', 44) + '</div><p class="hl2">Einrichtung</p>' +
      '<p>Der ESP ist noch mit keinem WLAN verbunden. Stell zuerst die Hardware ein, dann verbinde ihn mit deinem WLAN.</p></div>', 'wiz');
    if (hw) h += card('<h3>1. Hardware</h3>' + hw);
    if (ha) h += card('<h3>' + (hw ? '2' : '1') + '. Home Assistant</h3>' + ha);
    h += card('<h3>' + (1 + !!hw + !!ha) + '. WLAN</h3>' + wifiForm(true));
    h += '<div class="links">' + btn('setup-skip', 'Später – erst die Web-App ansehen', 'b lnk') + '</div>';
    return h + '</div>';
  }
  // Firmware-Update per Datei (.ota.bin), Weg über den Browser: Release herunterladen, hier hochladen
  function viewUpdate() {
    const fw = txt('text_sensor/Konfiguration Version'), u = S.upd || {};
    const newer = !!(fw && S.latest && /^\d+\.\d+\.\d+$/.test(fw) && vcmp(S.latest, fw) > 0);
    let h = '<h3>Firmware-Update</h3>' + row('Installiert', fw ? 'v' + fw : '–') + row('Neueste Version', S.latest ? 'v' + S.latest : 'unbekannt (kein Internet?)');
    if (smallFlash()) h += '<div class="knauf sm">' + icon('alert', 18) + '<span>Standard-Speicheraufteilung (' + layoutKb() + ' KB): Ab v' + LARGE_FROM +
      ' passt die Firmware nicht mehr – Update per Datei geht dann nicht. Einmalig per USB umstellen:</span></div>' + flashSteps() +
      '<div class="foot"><a class="b lnk" href="' + FLASH_GUIDE + '" target="_blank" rel="noopener">' + icon('book', 18) + 'Anleitung: per USB umstellen</a></div>';
    if (newer) h += S.latestOta
      ? '<p class="note">Neue Version v' + esc(S.latest) + ': Datei herunterladen und unten hochladen.</p><div class="foot"><a class="b lnk" href="' + esc(S.latestOta) + '" rel="noopener">' + icon('download', 18) + 'v' + esc(S.latest) + ' herunterladen (.ota.bin)</a></div>'
      : '<p class="muted small">Neue Version v' + esc(S.latest) + ' – bei eigenem Build im ESPHome Builder „Install“ drücken.</p>';
    if (u.state === 'run') h += '<div class="live"><div class="ring2 pulse">' + icon('upload', 40) + '</div><p class="hl2">Lade hoch … ' + (u.pct || 0) + ' %</p>' +
      '<div class="prog"><div style="width:' + (u.pct || 0) + '%"></div></div><p class="muted small">Seite offen lassen, ESP nicht vom Strom trennen.</p></div>';
    else if (u.state === 'ok') h += '<div class="live"><div class="ring2 rs-ok">' + icon('check', 44) + '</div><p class="hl2">Update erfolgreich</p><p class="muted">Der ESP startet neu, die Seite verbindet sich danach von selbst.</p></div>';
    else {
      h += (u.msg ? '<p class="note">' + esc(u.msg) + '</p>' : '') +
        (u.name ? row('Datei', u.name) : '') +
        '<div class="foot">' + btn('up-pick', icon('upload', 18) + 'Datei wählen', 'b') + (u.file ? btn('up-go', 'Hochladen und installieren', 'b pri') : '') + '</div>' +
        '<input type="file" accept=".bin,application/octet-stream" data-c="up-file" hidden>' +
        '<p class="muted small">Nur die <b>.ota.bin</b> für dieses Gerät verwenden (nicht die .factory.bin). Einstellungen, Kopplung und Finger bleiben erhalten.</p>';
    }
    return card(h);
  }
  async function upPick(f) {
    const u = S.upd = { name: f.name, file: null, msg: '' };
    if (/factory/i.test(f.name)) u.msg = 'Das ist eine .factory.bin – für das Update die .ota.bin nehmen.';
    else if (!/\.bin$/i.test(f.name) || f.size < 100000 || f.size > LARGE_KB * 1024) u.msg = 'Das ist keine passende Firmware-Datei (.ota.bin, höchstens ' + LARGE_KB + ' KB).';
    else if (layoutKb() && f.size > layoutKb() * 1024) u.msg = 'Die Datei (' + Math.ceil(f.size / 1024) + ' KB) ist zu groß für die Speicheraufteilung dieses Geräts (' + layoutKb() +
      ' KB). Erst einmalig per USB auf die große Aufteilung umstellen – vorher Sicherung herunterladen, danach neu anlernen (Anleitung Abschnitt 12a).';
    else {
      const b = new Uint8Array(await f.slice(0, 1).arrayBuffer());
      if (b[0] !== 0xE9) u.msg = 'Die Datei ist keine ESP32-Firmware.'; else u.file = f;
    }
    draw();
  }
  function upGo() {
    const u = S.upd; if (!u || !u.file) return;
    u.state = 'run'; u.pct = 0; draw();
    const fd = new FormData(); fd.append('update', u.file, u.name);
    const x = new XMLHttpRequest();
    x.open('POST', '/update');
    x.upload.onprogress = (e) => { if (e.lengthComputable) { const p = Math.round(e.loaded / e.total * 100); if (p !== u.pct) { u.pct = p; draw(); } } };
    x.onload = () => { if (x.status === 200 && /Success/i.test(x.responseText)) { u.state = 'ok'; u.file = null; } else { u.state = ''; u.msg = 'Update fehlgeschlagen (' + (x.responseText || 'HTTP ' + x.status) + ').'; } draw(); };
    x.onerror = () => { u.state = ''; u.msg = 'Verbindung beim Hochladen abgebrochen.'; draw(); };
    x.send(fd);
  }

  function viewMore() {
    if (S.pair) return viewPair();
    const grp = (title, items) => { const inner = items.filter(Boolean).join(''); return inner ? card('<h3>' + title + '</h3>' + inner) : ''; };
    let h = '<h2>Einstellungen</h2><div class="cards">';
    h += viewSetup();
    h += viewAccess();
    h += viewHardware();
    h += viewHa();
    if (has('switch/Simulation: Schloss erreichbar')) h += grp('Testmodus (Simulation)', [toggle('switch/Simulation: Schloss erreichbar', 'Schloss erreichbar'),
      num('number/Simulation: Fahrzeit', 'Fahrzeit'), has('button/Simulation: von Hand drehen') ? '<div class="foot">' + btn('press', 'Von Hand drehen', 'b', 'button/Simulation: von Hand drehen') + '</div>' : '']);
    const EM = { 'Schnell': 'Dauerverbindung – das Schloss reagiert sofort. Höchster Batterieverbrauch im Schloss.',
      'Ausgewogen': 'Dauerverbindung mit längerem Abstand – etwas langsamer, spart Batterie.',
      'Sparsam': 'Verbindet nur bei Bedarf – der erste Befehl dauert ca. 3–5 s, weil erst die Verbindung aufgebaut wird. Handbedienung sieht der ESP erst bei der nächsten Statusabfrage.' };
    const emHint = EM[txt('select/Energiemodus')] ? '<p class="muted small">' + EM[txt('select/Energiemodus')] + '</p>' : '';
    const scHint = has('select/Zustandsfarben') ? '<p class="muted small">Farben für verriegelt und aufgeschlossen in der App, an der Status-LED und am Fingerprint-Ring. Grün und Rot für gut und schlecht (z. B. Reaktionszeit, Bluetooth) bleiben.</p>' : '';
    h += grp('Schloss', [choice('select/Energiemodus', 'Energiemodus'), emHint, choice('select/Zustandsfarben', 'Zustandsfarben'), scHint, choice('select/Türgriff außen', 'Türgriff außen'),
      (!has('select/Türgriff außen') ? '' : knauf() ? '<div class="knauf sm">' + icon('alert', 18) + '<span>„Öffnen“ und „Umschalten“ per Finger ziehen die Falle. Der Motor dreht über „auf“ hinaus, bis die Tür frei ist – ohne eingebautes Schloss läuft er dabei lange.</span></div>' :
        '<p class="muted small">„Öffnen“ und „Umschalten“ schließen nur auf, die Klinke drückt man selbst.</p>'),
      num('number/Ausgewogen: Verbindungsabstand', 'Ausgewogen: Abstand'), num('number/Sparsam: Trennen nach Leerlauf', 'Sparsam: trennen nach'),
      num('number/Sparsam: Status-Abfrage alle', 'Sparsam: Status alle')]);
    h += viewBattery();
    h += viewDisplay();
    if (!fpOff()) h += grp('Fingerprint', [choice('select/Standard-Aktion (Finger ohne Zuordnung)', 'Standard-Aktion'), toggle('switch/Klingel bei unbekanntem Finger', 'Klingel bei unbekanntem Finger'),
      toggle('switch/Bei Berührung vorab verbinden', 'Bei Berührung vorab verbinden (Sparmodus)'),
      has('switch/Bei Berührung vorab verbinden') ? '<p class="muted small">Baut schon beim Auflegen die Verbindung zum Schloss auf – der Befehl geht dann schneller raus. Höchstens einmal pro Minute.</p>' : '',
      choice('select/Klingel-Anzeige', 'Klingel-Anzeige'), num('number/Klingel-Verzögerung', 'Klingel-Verzögerung'), num('number/Klingel-Pause', 'Klingel-Pause'),
      toggle('switch/Ring-Anzeige bei Bedienung ohne Finger', 'Ring bei Bedienung ohne Finger'), num('number/Max. Fehlversuche', 'Max. Fehlversuche'),
      num('number/Sperrzeit nach Fehlversuchen', 'Sperrzeit'), num('number/Min. Übereinstimmung', 'Min. Übereinstimmung'),
      num('number/Scan-Pause nach Aktion', 'Scan-Pause nach Aktion'), num('number/Anlern-Scans', 'Anlern-Scans')]);
    if (!fpOff()) h += grp('Sabotage-Erkennung', ['Sensor antwortet nicht', 'Belegung verändert', 'Fremder Sensor', 'Unmöglicher Treffer', 'Berührungsleitung dauerhaft',
      'Alarm bei Fehlversuch-Sperre'].map((n) => toggle('switch/Sabotage: ' + n, n)).concat([toggle('switch/Bei Sabotage Fingerprint sperren', 'Bei Sabotage Fingerprint sperren'),
      num('number/Sabotage-Prüfintervall', 'Prüfintervall'), num('number/Max. Berührungsdauer', 'Max. Berührungsdauer')]));
    const diag = [];
    const add = (id, label, f) => { if (!has(id)) return; const v = val(id, null); diag.push(row(label, f && v !== null && isFinite(Number(v)) ? f(v) : (txt(id) || '–'))); };
    diag.push(row('App', APP_VERSION));
    add('text_sensor/Konfiguration Version', 'Firmware');
    add('text_sensor/ESPHome Version', 'ESPHome');
    add('text_sensor/Speicheraufteilung', 'Speicheraufteilung');
    add('text_sensor/Lock BLE State', 'Bluetooth');
    add('sensor/Schloss Signal', 'Schloss Signal', (v) => Math.round(v) + ' dBm');
    add('sensor/WLAN Signal', 'WLAN Signal', (v) => Math.round(v) + ' dBm');
    add('sensor/ESP Temperatur', 'ESP Temperatur', (v) => (+v).toFixed(1) + ' °C');
    add('sensor/Uptime', 'Laufzeit', (v) => { v = +v; const d = Math.floor(v / 86400), hh = Math.floor(v % 86400 / 3600), mm = Math.floor(v % 3600 / 60); return (d ? d + ' T ' : '') + hh + ' h ' + mm + ' min'; });
    add('text_sensor/Pairing-Info', 'Pairing');
    add('sensor/Fingerabdrücke gespeichert', 'Fingerabdrücke', (v) => Math.round(v));
    h += viewBackup();
    h += viewUpdate();
    h += card('<h3>Diagnose</h3>' + diag.join(''));
    h += '<div class="links"><a class="b lnk" href="' + GUIDE_URL + '" target="_blank" rel="noopener">' + icon('book', 18) + 'Anleitung</a>' +
      btn('expert', icon('table', 18) + 'Expertenansicht', 'b lnk') + '</div>';
    if (has('button/ESP Restart')) h += card('<h3>ESP</h3><p class="muted">Startet den ESP neu (ca. 15 s). Einstellungen und Finger bleiben erhalten.</p><div class="foot">' +
      (S.confirm === 'restart' ? btn('restart', 'Wirklich neu starten', 'b danger') : btn('ask-restart', 'ESP neu starten', 'b')) + '</div>');
    h += '<p class="muted small">BLE-Einstellungen von Hand und Log-Stufe: Expertenansicht (ESPHome-Tabelle, braucht Internet).</p>';
    return h + '</div>';
  }

  // ---------------------------------------------------------------- Gesamtseite
  function tabs() {
    const t = [['start', 'lock', 'Schloss']];
    if (has('text_sensor/Fingerprint: Letzte Aktion') && !fpOff()) t.push(['finger', 'finger', 'Fingerprint']);
    if (has('text/Zeitplan 1')) t.push(['plan', 'clock', 'Zeitplan']);
    t.push(['more', 'sliders', 'Einstellungen']);
    return t;
  }

  function page() {
    const T = tabs();
    if (!T.some((x) => x[0] === S.tab)) S.tab = 'start';
    const nav = T.map((x) => '<button type="button" class="' + (S.tab === x[0] ? 'act' : '') + '" data-a="tab" data-x="' + x[0] + '"' + (S.tab === x[0] ? ' aria-current="page"' : '') + '>' +
      icon(x[1], 22) + '<span>' + x[2] + '</span></button>').join('');
    const fw = txt('text_sensor/Konfiguration Version');
    // Noch keine echten Werte: mit gemerktem Stand abgedunkelt + Hinweis, sonst (nach 0,5 s) die Karte "Verbinde mit dem ESP"
    const waiting = !S.live && !S.cached;
    const conn = S.conn === 'lost' ? '<div class="ban warn">Verbindung zum ESP unterbrochen – verbinde neu …</div>' : '';
    const stale = !S.live && S.cached ? '<div class="stale-chip"><span>' + icon('spin', 13) + 'Stand von vorhin · aktualisiere …</span></div>' : '';
    const sab = on('binary_sensor/Fingerprint Sabotage') ? '<div class="ban sab">' + icon('alert', 22) + '<div><b>Sabotage-Alarm</b><span>' +
      esc(stripTime(txt('text_sensor/Fingerprint: Letzte Aktion')).replace(/^⚠️ /, '')) + '</span></div>' + btn('press', 'Quittieren', 'b ghost', 'button/Sabotage quittieren') + '</div>' : '';
    const ver = fw && fw !== APP_VERSION ? '<div class="ban warn">Firmware v' + esc(fw) + ' – App v' + APP_VERSION + ': Dateien passen nicht zusammen.</div>' : '';
    const fl = smallFlash() && accMode() !== 'off' && !S.flashHide ? '<div class="ban info">' + icon('alert', 22) + '<div><b>Ab v' + LARGE_FROM +
      ' ist die große Speicheraufteilung nötig</b><span>Dieses Gerät hat noch die Standard-Aufteilung (' + layoutKb() + ' KB). Einmalig per USB umstellen – vorher Sicherung herunterladen, danach neu anlernen.</span>' +
      '<span class="bbtn">' + btn('bk-export', icon('download', 16) + 'Sicherung', 'b ghost') + '<a class="b ghost" href="' + FLASH_GUIDE + '" target="_blank" rel="noopener">' + icon('book', 16) + 'Anleitung</a>' +
      btn('flash-hide', 'Ausblenden', 'b ghost') + '</span></div></div>' : '';
    const sim = has('switch/Simulation: Schloss erreichbar') ? '<span class="pill sim">Testmodus</span>' : '';
    const views = { start: viewStart, finger: viewFinger, plan: viewPlan, more: viewMore };
    // Kopfzeile: Schloss-Symbol und Zustand links, Darstellung und Uhrzeit des ESP rechts
    const lst = txt('text_sensor/Lock Status', ''), unp = /^[①②]/.test(txt('text_sensor/Einrichtungsstatus'));
    const LS = waiting ? { label: 'Verbinde …', icon: 'spin' } : unp ? { label: 'Nicht gekoppelt', icon: 'unlock' } : (LOCK[lst] || (lst ? LOCK.UNKNOWN : { label: 'Lade …', icon: 'spin' }));
    const sk = waiting ? 'nt' : unp ? 'wr' : ({ LOCKED: 'lk', UNLOCKED: 'ul', OPENED: 'op', MOVING: 'mv' }[lst] || (lst ? 'wr' : 'mv'));
    // Versions-Chip: Firmware-Version, Link zur Release-Übersicht; leuchtet, wenn es eine neuere Release gibt
    const newer = !!(fw && S.latest && /^\d+\.\d+\.\d+$/.test(fw) && vcmp(S.latest, fw) > 0);
    const verChip = fw ? '<a class="hver' + (newer ? ' new' : '') + '" href="' + RELEASES_URL + '" target="_blank" rel="noopener" title="' +
      (newer ? 'Neue Version v' + esc(S.latest) + ' verfügbar' : 'Releases auf GitHub') + '">v' + esc(fw) + (newer ? '<i></i>' : '') + icon('ext', 11) + '</a>' : '';
    const TH = [['auto', 'auto', 'Darstellung automatisch'], ['light', 'sun', 'Hell'], ['dark', 'moon', 'Dunkel']];
    const seg = '<div class="hseg" role="group" aria-label="Darstellung">' + TH.map((t) => '<button type="button" class="' + (S.theme === t[0] ? 'sel' : '') +
      '" data-a="theme" data-x="' + t[0] + '" aria-label="' + t[2] + '" aria-pressed="' + (S.theme === t[0]) + '">' + icon(t[1], 17) + '</button>').join('') + '</div>';
    let clock = '';
    if (has('text_sensor/ESP Uhrzeit')) {
      const tm = txt('text_sensor/ESP Uhrzeit'), ok = /^\d\d:\d\d$/.test(tm);
      clock = '<span class="hclock' + (ok ? '' : ' bad') + '" title="' + (ok ? 'Uhrzeit des ESP' : 'ESP kennt keine Uhrzeit – Zeitplan pausiert') + '">' +
        icon(ok ? 'clock' : 'alert', 14) + (ok ? tm : '--:--') + '</span>';
    }
    return '<header><span class="hlock k' + sk + '" title="' + esc(LS.label) + '">' + icon(LS.icon, 25) + '</span>' +
      '<div class="brand"><h1>' + esc(S.title || 'Schloss') + '</h1><div class="hsub"><span class="hstate t' + sk + '">' + esc(LS.label) + '</span>' + verChip + '</div></div>' + sim +
      '<nav class="top" aria-label="Bereiche">' + nav + '</nav><div class="hright">' + seg + clock + '</div></header>' + conn + (waiting ? '' : sab + ver + fl) + stale +
      '<main' + (stale ? ' class="stale"' : '') + '>' + (waiting ? viewConnecting() : accMode() === 'off' || (S.acc && S.acc.first && (S.acc.wait || S.acc.done)) ? viewAccessSetup() :
        apMode() || (S.wifi && S.wifi.first) ? viewFirstSetup() : views[S.tab]()) + '</main><nav class="bottom" aria-label="Bereiche">' + nav + '</nav>' +
      viewSheet() + (S.toast ? '<div class="toast" role="status">' + esc(S.toast) + '</div>' : '');
  }

  // Ohne gemerkten Stand: erst nach 0,5 s etwas zeigen (meist sind die Werte vorher da), nach 10 s Hinweis auf Erreichbarkeit
  function viewConnecting() {
    const t = Date.now() - S.t0;
    const later = (ms) => { if (!viewConnecting.t) viewConnecting.t = setTimeout(() => { viewConnecting.t = 0; draw(); }, ms); };
    if (t < 500) { later(520 - t); return ''; }
    if (t < 10000) later(10050 - t);
    return '<div class="cards">' + card('<div class="live"><div class="ring2 conn-ring">' + icon('wifi', 40) + '</div><p class="hl2">Verbinde mit dem ESP …</p>' +
      (S.title ? '<p class="muted">' + esc(S.title) + '</p>' : '') +
      (t >= 10000 ? '<p class="muted small">Das dauert länger als üblich – ist der ESP eingeschaltet und im selben Netz erreichbar?</p>' : '') + '</div>') + '</div>';
  }

  let root, pending = false, held = false;
  function draw() {
    if (!root || pending) return;
    // Offene Auswahlliste / Zeitwähler nicht durch Neuzeichnen schließen – nach dem Verlassen nachholen
    const ae = document.activeElement;
    if (ae && root.contains(ae) && (ae.tagName === 'SELECT' || ae.type === 'time' || ae.type === 'date')) { held = true; return; }
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      // Fokus und Cursor im gerade bearbeiteten Feld behalten
      const a = document.activeElement;
      const key = a && root.contains(a) && a.dataset ? a.dataset.k : null;
      const sel = key && a.selectionStart !== undefined ? [a.selectionStart, a.selectionEnd] : null;
      const keepVal = key ? a.value : null;
      const sy = root.scrollTop;
      // Zustandsfarben merken: beim Neuladen kommt der Zustand oft vor der Farbwahl – dann die zuletzt gesehene nehmen
      const sc = txt('select/Zustandsfarben');
      if (sc && sc !== S.sc) { S.sc = sc; save('eqa-sc', sc); }
      root.classList.toggle('swapc', (sc || S.sc) === 'Verriegelt rot');
      const am = animMode();
      root.classList.toggle('an-slow', am === 'slow'); root.classList.toggle('an-off', am === 'off');
      root.style.setProperty('--ph', -Math.round(performance.now() % 600000) + 'ms');   // Animationen laufen über Neuzeichnen hinweg weiter
      root.innerHTML = page();
      root.scrollTop = sy;
      if (key) {
        const n = root.querySelector('[data-k="' + CSS.escape(key) + '"]');
        if (n) { n.value = keepVal; n.focus(); try { if (sel) n.setSelectionRange(sel[0], sel[1]); } catch (e) { /* time/number */ } }
      }
    });
  }

  // ---------------------------------------------------------------- Bedienung
  const fpSetup = (person, hand, finger, action) => {
    const st = [['text/Person', 'set', { value: person }], ['select/Hand', 'set', { option: HANDS[hand] }], ['select/Finger', 'set', { option: FINGERS[finger] }]];
    if (action !== undefined) st.push(['select/Aktion dieses Fingers', 'set', { option: ACTIONS[action] }]);
    return st;
  };

  function onClick(e) {
    const b = e.target.closest('[data-a]');
    if (!b || !root.contains(b) || b.disabled) return;
    const a = b.dataset.a, x = b.dataset.x, w = S.wiz;
    if (!/^(ask-del|ask-slot|f-delete|s-delete|ask-restart|restart|ask-unpair|unpair)$/.test(a)) S.confirm = '';
    switch (a) {
      case 'tab': S.tab = x; S.sheet = null; root.scrollTop = 0; break;
      case 'lock': return run([['lock/Schloss', 'lock']]);
      case 'unlock': return run([['lock/Schloss', 'unlock']]);
      case 'open': return run([['lock/Schloss', 'open']]);
      case 'press':
        if (x === 'button/Lock Settings _Apply_') S.lsApply = (S.lsApply || []).filter((t) => Date.now() - t < 15 * 60e3).concat(Date.now());
        return run([[x, 'press']]);
      case 'sw':
        if (x === 'switch/Home Assistant verwenden' && on(x) && /^(verbunden|eingerichtet)/.test(txt('text_sensor/Home Assistant'))) { S.confirm = 'ha-off'; break; }
        return run([[x, 'toggle']]);
      case 'ha-cancel': S.confirm = ''; break;
      case 'ha-off': S.confirm = ''; return run([['switch/Home Assistant verwenden', 'turn_off']], 'Kopplung wird gelöscht – ESP startet neu');
      case 'opt': return run([[x, 'set', { option: b.dataset.v }]]);
      case 'sched-edit': case 'sched-new': {
        const n = +x, p = parseSched(txt(schedId(n))), isNew = a === 'sched-new' || p.empty;
        S.confirm = '';
        S.sheet = { type: 'sched', n, isNew, on: isNew ? true : p.on, time: p.time || '22:00', act: p.act, mask: p.mask > 0 ? p.mask : 0x7F, rdir: p.rdir || '', rmin: p.rmin || 10 };
        break;
      }
      case 'sched-tog': {
        const n = +x, p = parseSched(txt(schedId(n)));
        if (!p.valid) return;
        p.on = !p.on;
        return run([[schedId(n), 'set', { value: buildSched(p) }]], 'Zeitplan ' + (p.on ? 'eingeschaltet' : 'ausgeschaltet'));
      }
      case 'sc-act': S.sheet.act = +x; break;
      case 'sc-rdir': S.sheet.rdir = x; break;
      case 'sc-rmin': S.sheet.rmin = Math.min(60, Math.max(1, +x || 1)); break;
      case 'sc-day': S.sheet.mask ^= 1 << +x; break;
      case 'sc-pre': S.sheet.mask = +x; break;
      case 'ask-sched': S.confirm = 'sched'; break;
      case 'ask-batt': S.confirm = 'batt'; break;
      case 'no-batt': S.confirm = ''; break;
      case 'batt': S.confirm = ''; return run([['button/Batterien gewechselt', 'press']], 'Batterien gewechselt – Zähler auf 0');
      case 'be-open': {
        const bi = battInfo() || { since: 0, motor: 0 };
        S.bedit = { date: bi.since ? isoDay(bi.since) : isoDay(Date.now() / 1000), motor: String(has('sensor/Motorläufe') ? Math.round(val('sensor/Motorläufe', bi.motor)) : bi.motor || 0), conn: '' };
        break;
      }
      case 'be-cancel': S.bedit = null; break;
      case 'be-save': {
        const e = S.bedit, t = dayToUnix(e.date), mo = String(e.motor).trim(), co = String(e.conn).trim();
        if (!t) { toast('Bitte ein Datum bis heute wählen'); return; }
        if (!/^\d{1,7}$/.test(mo) || (co && !/^\d{1,7}$/.test(co))) { toast('Bitte ganze Zahlen ab 0 eintragen'); return; }
        S.bedit = null;
        return run([['text/Batterie-Befehl', 'set', { value: 'set|' + t + '|' + (+mo) + '|' + (co ? +co : '') }]], 'Batteriesatz gespeichert');
      }
      case 'batt-askdel': {   // wie bei den Zeitplänen: Zeile fragt nach, springt nach 5 s ohne Antwort zurück
        S.confirm = 'bdel' + x; const c = S.confirm;
        clearTimeout(S.sdelT); S.sdelT = setTimeout(() => { if (S.confirm === c) { S.confirm = ''; draw(); } }, 5000);
        break;
      }
      case 'batt-nodel': S.confirm = ''; break;
      case 'batt-del': {
        const bi = battInfo(), hx = bi && bi.hist[+x];
        S.confirm = '';
        if (!hx) return draw();
        return run([['text/Batterie-Befehl', 'set', { value: 'del|' + (+x) + '|' + hx.start + '|' + hx.end }]], 'Batteriewechsel gelöscht');
      }
      case 'anim': S.anim = x; save('eqa-anim', x); break;
      case 'bk-export': bkExport(); return;
      case 'flash-hide': S.flashHide = 1; save('eqa-flashhide', '1'); break;
      case 'imp-pick': { const f = root.querySelector('input[data-c="imp-file"]'); if (f) f.click(); return; }
      case 'imp-cancel': S.imp = null; break;
      case 'imp-batt': if (S.imp) S.imp.batt = !S.imp.batt; break;
      case 'imp-apply': {
        const imp = S.imp, st = imp ? bkSteps(imp) : [];
        S.imp = null;
        if (!st.length) break;
        return run(st, 'Sicherung eingespielt (' + imp.changes.length + ' Einstellungen' + (imp.batt && imp.battData ? ', Batterie-Daten' : '') + ')');
      }
      case 'sched-askdel': {   // Mülleimer: Zeile fragt nach, springt nach 5 s ohne Antwort zurück
        S.confirm = 'sdel' + x; const c = S.confirm;
        clearTimeout(S.sdelT); S.sdelT = setTimeout(() => { if (S.confirm === c) { S.confirm = ''; draw(); } }, 5000);
        break;
      }
      case 'sched-nodel': S.confirm = ''; break;
      case 'sched-del': S.confirm = ''; return run([[schedId(+x), 'set', { value: '' }]], 'Zeitplan gelöscht');
      case 'sc-del': { const s = S.sheet; S.sheet = null; S.confirm = ''; return run([[schedId(s.n), 'set', { value: '' }]], 'Zeitplan gelöscht'); }
      case 'sc-save': {
        const s = S.sheet;
        if (!s.mask || !s.time) return;
        S.sheet = null;
        return run([[schedId(s.n), 'set', { value: buildSched(s) }]], 'Zeitplan gespeichert: ' + s.time + ' ' + daysText(s.mask) + ' ' + (s.act === 1 ? 'aufschließen' : 'zuschließen'));
      }
      case 'theme': S.theme = x; save('eqa-theme', x); applyTheme(); break;
      // Zugang, WLAN, Update
      case 'acc-open': S.acc = null; accForm(false); break;
      case 'acc-close': S.acc = null; break;
      case 'acc-save': {
        const a = S.acc; if (!a || a.wait || accCheck(a)) return;
        a.err = ''; a.wait = Date.now(); a.seq = seq('text_sensor/Zugang Rückmeldung');
        return run([['text/Web-Zugang setzen', 'set', { value: a.user + '\n' + a.pass }]]);
      }
      case 'wf-open': S.wifi = { ssid: '', pass: '' }; break;
      case 'wf-close': S.wifi = null; break;
      case 'setup-skip': S.setupSkip = true; S.wifi = null; break;
      case 'wf-scan':
        if (S.scanAt && Date.now() - S.scanAt < 8000) return;
        S.scanAt = Date.now(); setTimeout(draw, 8100);
        return run([['button/WLAN-Netze suchen', 'press']]);
      case 'wf-pick': if (S.wifi && !S.wifi.wait) { S.wifi.ssid = x; S.wifi.err = ''; } break;
      case 'wf-save': {
        const w = S.wifi; if (!w || !w.ssid || w.wait) return;
        w.err = ''; w.wait = Date.now(); w.seq = seq('text_sensor/Zugang Rückmeldung');
        return run([['text/WLAN setzen', 'set', { value: w.ssid + '\n' + (w.pass || '') }]]);
      }
      case 'up-pick': { const f = root.querySelector('input[data-c="up-file"]'); if (f) f.click(); return; }
      case 'up-go': upGo(); return;
      case 'expert': setExpert(true); return;
      // Pairing
      case 'pair': {
        const st = txt('text_sensor/Einrichtungsstatus');
        const paired = st && !/^[①②]/.test(st) && !/TESTMODUS/.test(st);
        S.tab = 'more'; S.pair = { step: 'mode', paired, key: '' }; root.scrollTop = 0; break;
      }
      case 'p-keep': S.pair.step = S.pair.paired ? 0 : 1; break;
      case 'p-reset': S.pair.step = 'reset'; break;
      case 'p-resetdone': S.pair.reset = true; S.pair.step = 1; break;
      case 'p-mode': S.pair.step = 'mode'; break;
      case 'p-force': S.pair.step = 1; break;
      case 'p-cancel': S.pair = null; draw(); return run([['button/Pairing abbrechen', 'press']], 'Pairing abgebrochen – bisherige Kopplung bleibt');
      case 'p-next': if (!parseCardKey(S.pair.key)) return; S.pair.step = 2; break;
      case 'p-back': S.pair.step = 1; break;
      case 'p-close': S.pair = null; break;
      case 'p-retry': S.pair.step = 2; S.pair.result = null; break;
      case 'p-start': {
        const w = S.pair, ck = parseCardKey(w.key);
        if (!ck) return;
        Object.assign(w, { step: 3, result: null, kept: false, started: Date.now(), seenInfo: txt('text_sensor/Pairing-Info'), seenEvSeq: seq('text_sensor/Ereignisse') });
        return run([['text/BLE Pair Card Key', 'set', { value: ck.key }], ['button/BLE Pair _Start_', 'press']]);
      }
      case 'fixuid': return run([['number/BLE Settings User ID', 'set', { value: x }], ['button/BLE Settings _Save_', 'press']], 'User-ID ' + x + ' übernommen');
      case 'ask-restart': S.confirm = 'restart'; break;
      case 'ask-unpair': S.confirm = 'unpair'; break;
      case 'unpair': S.confirm = ''; return run([['button/Kopplung entfernen', 'press']], 'Kopplung entfernt – Benutzer im Schloss per Eqiva-App oder Werksreset austragen');
      case 'restart': S.confirm = ''; return run([['button/ESP Restart', 'press']], 'ESP startet neu …');
      // Assistent
      case 'wiz': S.wiz = { mode: 'enroll', step: 1, person: '', hand: 1, finger: 0, action: 1 }; break;
      case 'w-person': w.person = x; break;
      case 'w-hand': w.hand = +x; break;
      case 'w-finger': w.finger = +x; break;
      case 'w-action': w.action = +x; break;
      case 'w-next': if (w.step === 1 && !w.person) return; w.step++; break;
      case 'w-back': w.step--; break;
      case 'w-close': S.wiz = null; break;
      case 'w-retry': Object.assign(w, { step: 4, result: null }); break;
      case 'w-start':
        w.seenSeq = seq('text_sensor/Fingerprint: Letzte Aktion'); w.result = null; w.step = 5;
        return run(fpSetup(w.person, w.hand, w.finger, w.action).concat([['button/Finger anlernen', 'press']]));
      case 'w-cancel': S.wiz = null; draw(); return run([['button/Anlernen abbrechen', 'press']], 'Anlernen abgebrochen');
      case 'w-assign': {
        const p = w.person, hh = w.hand, ff = w.finger;
        S.wiz = null;
        return run(fpSetup(p, hh, ff, w.action).concat([['button/Letzten Finger zuordnen', 'press']]), 'Zugeordnet: ' + p + ' ' + (hh ? 'R-' : 'L-') + FSHORT[ff]);
      }
      // Detailfenster
      case 'sheet-close': S.sheet = null; break;
      case 'sheet-finger': { const v = x.split('|'); S.sheet = { type: 'finger', person: v[0], hand: +v[1], finger: +v[2], action: +v[3], slot: +v[4] }; break; }
      case 'sheet-person': S.sheet = { type: 'person', person: x, newName: '' }; break;
      case 'sheet-slot': S.sheet = { type: 'slot', slot: +x }; break;
      case 'f-action': { const s = S.sheet; s.action = +x; return run(fpSetup(s.person, s.hand, s.finger, s.action).concat([['button/Aktion übernehmen', 'press']]), 'Aktion geändert: ' + ACTIONS[s.action]); }
      case 'f-reenroll': { const s = S.sheet; S.sheet = null; S.wiz = { mode: 'enroll', step: 4, person: s.person, hand: s.hand, finger: s.finger, action: s.action }; break; }
      case 'ask-del': S.confirm = 'del'; break;
      case 'f-delete': { const s = S.sheet; S.sheet = null; S.confirm = ''; return run(fpSetup(s.person, s.hand, s.finger).concat([['button/Finger löschen', 'press']]), 'Gelöscht'); }
      case 'p-rename': { const s = S.sheet; const n = (s.newName || '').trim(); if (!n) { toast('Bitte einen neuen Namen eintragen'); return; }
        return run([['text/Person', 'set', { value: s.person }], ['text/Neuer Name', 'set', { value: n }], ['button/Person umbenennen', 'press']]); }
      case 'ask-slot': S.confirm = 'slot'; break;
      case 's-delete': { const s = S.sheet; S.sheet = null; S.confirm = ''; return run([['number/Speicherplatz (Nr.)', 'set', { value: s.slot }], ['button/Speicherplatz löschen', 'press']], 'Platz ' + s.slot + ' gelöscht'); }
      case 's-assign': { const s = S.sheet; S.sheet = null; S.wiz = { mode: 'assign', slot: s.slot, step: 1, person: '', hand: 1, finger: 0, action: 1 }; break; }
      default: return;
    }
    draw();
  }

  function onInput(e) {
    const n = e.target;
    if (!n.dataset) return;
    if (n.dataset.c === 'w-newperson' && S.wiz) { S.wiz.person = n.value.replace(/[,|]/g, ' ').trim(); draw(); }
    if (n.dataset.c === 'p-new' && S.sheet) S.sheet.newName = n.value;
    if (n.dataset.c === 'sc-time' && S.sheet && n.value) {   // nicht neu zeichnen (Zeitwähler bliebe sonst nicht offen)
      S.sheet.time = n.value.slice(0, 5);
      const pv = document.querySelector('#eqa .rprev'); if (pv) pv.innerHTML = rndPreview(S.sheet);
    }
    if (n.dataset.c === 'sc-rmin' && S.sheet && n.value) { S.sheet.rmin = Math.min(60, Math.max(1, Math.round(+n.value) || 1)); draw(); }
    if (n.dataset.c === 'pair-key' && S.pair) { S.pair.key = n.value; draw(); }
    if (/^acc-/.test(n.dataset.c || '') && S.acc) { S.acc[n.dataset.c.slice(4)] = n.value; S.acc.err = ''; draw(); }
    if (/^wf-/.test(n.dataset.c || '') && S.wifi) { S.wifi[n.dataset.c.slice(3)] = n.value; S.wifi.err = ''; draw(); }
    if (S.bedit && /^be-/.test(n.dataset.c || '')) {
      S.bedit[n.dataset.c.slice(3)] = n.value;
      if (n.dataset.c === 'be-date') { const d = document.querySelector('#eqa .bedays'); if (d) d.textContent = beDaysText(n.value); }
    }
  }
  function onChange(e) {
    const n = e.target, c = n.dataset && n.dataset.c;
    if (c === 'opt') run([[n.dataset.x, 'set', { option: n.value }]]);
    else if (c === 'num' && n.value !== '') run([[n.dataset.x, 'set', { value: n.value }]]);
    else if (c === 'time' && n.value) run([[n.dataset.x, 'set', { value: n.value.length === 5 ? n.value + ':00' : n.value }]]);
    else if (c === 'w-newperson') { n.blur(); draw(); }
    else if (c === 'up-file' && n.files && n.files[0]) upPick(n.files[0]);
    else if (c === 'imp-file' && n.files && n.files[0]) {
      const f = n.files[0];
      if (f.size > 200000) { S.imp = { err: 'Die Datei ist zu groß für eine Sicherung.' }; draw(); return; }
      f.text().then((t) => { S.imp = bkPrepare(t); draw(); }, () => { S.imp = { err: 'Die Datei konnte nicht gelesen werden.' }; draw(); });
    }
  }

  // ---------------------------------------------------------------- Darstellung, Expertenansicht
  function applyTheme() {
    document.documentElement.setAttribute('data-eqa-theme', S.theme);
    const dark = S.theme === 'dark' || (S.theme === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    let m = document.querySelector('meta[name="theme-color"]');
    if (!m) { m = document.createElement('meta'); m.name = 'theme-color'; document.head.appendChild(m); }
    m.content = dark ? '#171A21' : '#FFFFFF';
  }
  // Die ESPHome-Tabelle (<esp-app>) bleibt immer eingehängt und wird nur ausgeblendet. Ab 3.9.0 lädt die
  // Seite ihr Skript nicht mehr beim Aufruf (js_url leer) – sonst wartet der Browser ohne Internet (Ersatz-WLAN)
  // rund eine Minute, bevor die Web-App startet. Es wird erst beim Öffnen der Expertenansicht geholt
  // (braucht Internet); die Tabelle baut dann ihre eigene Verbindung zum ESP auf.
  const ESPHOME_JS = 'https://oi.esphome.io/v3/www.js';
  function setExpert(v) {
    S.expert = v;
    document.documentElement.classList.toggle('eqa-expert', v);
    save('eqa-expert', v ? '1' : '');
    if (v && !document.querySelector('esp-app')) document.body.insertBefore(document.createElement('esp-app'), document.body.firstChild);
    if (v && !window.customElements.get('esp-app') && !document.getElementById('eqa-esphome-js')) {
      const sc = document.createElement('script');
      sc.id = 'eqa-esphome-js'; sc.src = ESPHOME_JS;
      sc.onerror = () => { sc.remove(); setExpert(false); toast('Expertenansicht braucht Internet (ESPHome-Oberfläche nicht erreichbar)'); };
      document.body.appendChild(sc);
    }
  }

  const CSS_TEXT = `
#eqa{--bg:#E4E7EC;--card:#FFF;--fg:#111827;--muted:#4B5563;--line:#D3D8E0;--bline:#C7CCD4;--soft:#F3F4F6;--acc:#1D4ED8;--accs:#EFF6FF;--acci:#1E3A8A;
--lk:#15803D;--lkb:#DCFCE7;--ul:#B91C1C;--ulb:#FEE2E2;--op:#1D4ED8;--opb:#DBEAFE;--mv:#374151;--mvb:#E5E7EB;--wr:#92400E;--wrb:#FEF3C7;--pu:#6D28D9;--pub:#EDE9FE;
color-scheme:light;position:fixed;inset:0;overflow-y:auto;background:var(--bg);color:var(--fg);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;z-index:10;-webkit-tap-highlight-color:transparent}
@media (prefers-color-scheme:dark){html:not([data-eqa-theme=light]) #eqa{color-scheme:dark;--bg:#08090C;--card:#1B1F27;--fg:#E6E9EF;--muted:#9AA3B2;--line:#333A48;--soft:#20242D;--acc:#6EA0FF;--accs:#1E2F57;--acci:#D6E4FF;--bline:#46506A;
--lk:#4ADE80;--lkb:#12301F;--ul:#F87171;--ulb:#3A1717;--op:#7AA7FF;--opb:#172645;--mv:#CBD5E1;--mvb:#252A33;--wr:#FCD34D;--wrb:#3A2E10;--pu:#C4B5FD;--pub:#2A2142}}
html[data-eqa-theme=dark] #eqa{color-scheme:dark;--bg:#08090C;--card:#1B1F27;--fg:#E6E9EF;--muted:#9AA3B2;--line:#333A48;--soft:#20242D;--acc:#6EA0FF;--accs:#1E2F57;--acci:#D6E4FF;--bline:#46506A;
--lk:#4ADE80;--lkb:#12301F;--ul:#F87171;--ulb:#3A1717;--op:#7AA7FF;--opb:#172645;--mv:#CBD5E1;--mvb:#252A33;--wr:#FCD34D;--wrb:#3A2E10;--pu:#C4B5FD;--pub:#2A2142}
#eqa{--sl:var(--lk);--slb:var(--lkb);--su:var(--ul);--sub:var(--ulb);--hpon:#fff}
@media (prefers-color-scheme:dark){html:not([data-eqa-theme=light]) #eqa{--hpon:#0B0D12;--nedge:#E8FBFF;--npulse:#E8FBFF;--nglass:.42;--nglow:.42;--nkey:#0A1030;--nfilt:url(#eqnD)}}
html[data-eqa-theme=dark] #eqa{--hpon:#0B0D12;--nedge:#E8FBFF;--npulse:#E8FBFF;--nglass:.42;--nglow:.42;--nkey:#0A1030;--nfilt:url(#eqnD)}
#eqa.swapc{--sl:var(--ul);--slb:var(--ulb);--su:var(--lk);--sub:var(--lkb)}
html:not(.eqa-expert) esp-app{display:none}html.eqa-expert #eqa{display:none}
#eqa-back{position:fixed;right:16px;bottom:16px;z-index:20;display:none;min-height:44px;padding:0 16px;border:0;border-radius:12px;background:#1D4ED8;color:#fff;font:600 14px system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.25);cursor:pointer}
html.eqa-expert #eqa-back{display:block}
#eqa *{box-sizing:border-box}#eqa h1{margin:0;font-size:20px;font-weight:700}#eqa h2{margin:0 0 8px;font-size:17px;font-weight:700}#eqa h3{margin:0 0 10px;padding-bottom:8px;border-bottom:2px solid var(--accs);font-size:16px;font-weight:700;color:var(--acci)}
#eqa p{margin:6px 0}#eqa .muted{color:var(--muted)}#eqa .small{font-size:12px}#eqa .note{font-size:13px;color:var(--wr)}#eqa .card .pick{display:flex;flex-direction:column;gap:6px;margin:12px 0;padding:14px 16px;border:1px solid var(--line);border-radius:12px;background:var(--soft)}#eqa .pick b{font-size:15px}#eqa .pick span{font-size:14px;line-height:1.4;color:var(--muted)}#eqa .pick .foot{margin-top:4px}#eqa code{font:13px ui-monospace,monospace;background:var(--soft);padding:1px 4px;border-radius:4px}
#eqa .knauf{display:flex;gap:10px;align-items:flex-start;margin-top:14px;padding:12px 14px;border-radius:12px;background:var(--wrb);color:var(--wr);border:1.5px solid var(--wr)}#eqa .knauf b{display:block;font-size:15px;margin-bottom:2px}#eqa .knauf span{font-size:14px;line-height:1.35}#eqa .knauf svg{flex:none;margin-top:1px}#eqa .knauf.sm{margin-top:8px;padding:10px 12px}#eqa .knauf.sm span{font-size:13px}
#eqa header{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:12px;padding:14px 16px;background:var(--card);border-bottom:1px solid var(--line)}
#eqa .hlock{width:46px;height:46px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;flex:none}#eqa .hlock.klk{background:var(--slb);color:var(--sl)}#eqa .hlock.kul{background:var(--sub);color:var(--su)}#eqa .hlock.kop{background:var(--opb);color:var(--op)}#eqa .hlock.kmv{background:var(--mvb);color:var(--mv)}#eqa .hlock.kwr{background:var(--wrb);color:var(--wr)}#eqa .hstate{font:700 13px system-ui,sans-serif}#eqa .hstate.tlk{color:var(--sl)}#eqa .hstate.tul{color:var(--su)}#eqa .hstate.top{color:var(--op)}#eqa .hstate.tmv{color:var(--mv)}#eqa .hstate.twr{color:var(--wr)}#eqa .hright{display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex:none}#eqa .hseg{display:flex;gap:6px}#eqa .hseg button{width:36px;height:36px;border-radius:50%;border:1.5px solid var(--line);background:var(--card);color:var(--muted);display:inline-flex;align-items:center;justify-content:center;cursor:pointer}#eqa .hseg button.sel{border:2px solid var(--acc);background:var(--accs);color:var(--acci);box-shadow:0 0 0 3px var(--accs)}#eqa .hclock{display:inline-flex;align-items:center;gap:5px;font:700 13px system-ui,sans-serif;font-variant-numeric:tabular-nums;color:var(--muted)}#eqa .hclock.bad{color:var(--wr)}#eqa .tile.cnt b{font-size:22px;font-variant-numeric:tabular-nums}#eqa .tile.cnt span{display:flex;align-items:center;gap:5px}#eqa .tile.cnt small{font-size:11.5px;color:var(--muted)}#eqa .tile.bt{min-width:0}#eqa .tile.bt span{display:flex;align-items:center;gap:5px}#eqa .tile.bt span svg{flex:none}#eqa .tile.bt b{white-space:normal;font-size:13px;line-height:1.25;overflow-wrap:break-word}#eqa .tile.bt small{font-size:11px;color:var(--muted)}#eqa .tile.bt.g b,#eqa .tile.bt.g span svg{color:var(--lk)}#eqa .tile.bt.bl b{color:var(--op)}#eqa .tile.bt.bl span svg{color:var(--op);animation:eqpulse 1.2s ease-in-out infinite}@keyframes eqpulse{50%{opacity:.25}}#eqa .tile.bt.rt span svg{animation:eqpulse 1.2s ease-in-out infinite}#eqa .tile.bt.n b{color:var(--muted)}#eqa .tile.bt.y{background:var(--wrb);border-color:var(--wr)}#eqa .tile.bt.y b,#eqa .tile.bt.y span{color:var(--wr)}#eqa .tile.bt.r{background:var(--ulb);border-color:var(--ul)}#eqa .tile.bt.r b,#eqa .tile.bt.r span{color:var(--ul)}
#eqa .brand{display:flex;flex-direction:column;flex:1;min-width:0}#eqa .brand h1{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#eqa main{max-width:1100px;margin:0 auto;padding:16px 16px 96px}
#eqa nav.top{display:none;gap:4px}#eqa nav.bottom{position:fixed;left:0;right:0;bottom:0;z-index:5;display:flex;background:var(--card);border-top:1px solid var(--line);padding:4px 6px calc(6px + env(safe-area-inset-bottom))}
#eqa nav button{flex:1;min-height:54px;border:0;background:transparent;color:var(--muted);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font:600 11px system-ui,sans-serif;cursor:pointer;border-radius:10px}
#eqa nav button.act{color:var(--acc)}
@media (min-width:900px){#eqa nav.bottom{display:none}#eqa nav.top{display:flex;margin:0 8px 0 auto}#eqa .brand{flex:0 1 auto;min-width:200px}#eqa nav.top button{flex-direction:row;gap:8px;font-size:14px;padding:0 14px;min-height:44px}
#eqa nav.top button.act{background:var(--accs);color:var(--acci)}#eqa main{padding-bottom:32px}#eqa .grid2{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}#eqa .cards{grid-template-columns:repeat(2,minmax(0,1fr))}}
#eqa .grid2{display:grid;gap:16px}#eqa .col{display:flex;flex-direction:column;gap:16px;min-width:0}#eqa .cards{display:grid;gap:14px;margin-bottom:14px}
#eqa .card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:16px;min-width:0;overflow:hidden}
#eqa .card,#eqa .tile,#eqa .srow{box-shadow:0 1px 2px rgba(16,24,40,.06),0 4px 14px rgba(16,24,40,.07)}
#eqa .card>h2:first-child,#eqa .card>h3:first-child{margin:-16px -16px 14px;padding:12px 16px;background:var(--accs);color:var(--acci);border-bottom:1px solid var(--line);font-size:16px;font-weight:800}
#eqa .card.info{border-color:var(--op)}#eqa .card.warnc{background:var(--wrb);border-color:transparent;color:var(--wr);margin-bottom:14px}
#eqa .hcard{padding-top:14px}
#eqa .hsub{display:flex;align-items:center;gap:8px;min-width:0}#eqa .hsub .hstate{white-space:nowrap}
#eqa .hver{display:inline-flex;align-items:center;gap:3px;flex:none;padding:1px 8px;border:1px solid var(--line);border-radius:999px;background:var(--card);
color:var(--muted);font:600 12px system-ui,sans-serif;font-variant-numeric:tabular-nums;text-decoration:none;white-space:nowrap}
#eqa .hver:hover{color:var(--acc);border-color:var(--acc)}
#eqa .hver.new{border-color:var(--acc);color:var(--acc);animation:eqglow 2s ease-in-out infinite}
#eqa .hver i{width:6px;height:6px;border-radius:50%;background:var(--acc);margin-left:2px}
@keyframes eqglow{0%,100%{box-shadow:0 0 0 2px color-mix(in srgb,var(--acc) 25%,transparent)}50%{box-shadow:0 0 0 4px color-mix(in srgb,var(--acc) 30%,transparent),0 0 12px color-mix(in srgb,var(--acc) 55%,transparent)}}
@media (prefers-reduced-motion:reduce){#eqa .hver.new{animation:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--acc) 30%,transparent)}}
/* Neon-Glasschloss (Startseite) – ohne eigenen Hintergrund, Farben je Tag/Nacht über Variablen */
#eqa{--nedge:currentColor;--npulse:currentColor;--nglass:.24;--nglow:.22;--nkey:#0F172A;--nfilt:url(#eqnL);--nbase:.55}
#eqa .nlock{color:var(--sl);width:300px;max-width:100%;margin:6px auto 0}
#eqa .nlock svg{display:block;width:100%;height:auto;overflow:visible}
#eqa .s-ul{color:var(--su)}#eqa .s-mv{color:#D97706}#eqa .s-wr{color:#CA8A04}#eqa .s-np,#eqa .s-ld{color:#9CA3AF}
#eqa .nlock .ne{filter:var(--nfilt)}
#eqa .nlock .ncore{fill:currentColor;opacity:var(--nglow);animation:eqnglow 2.2s ease-in-out infinite;animation-delay:var(--ph,0ms)}
#eqa .nlock .ntr{fill:none;stroke-linecap:round;stroke-linejoin:round}
#eqa .nlock .nbase{stroke:currentColor;stroke-width:2.2;opacity:var(--nbase)}
#eqa .nlock .nvia .v{fill:var(--card);stroke:currentColor;stroke-width:2}#eqa .nlock .nvia .vd{fill:currentColor}
#eqa .nlock .npuls path{stroke:var(--npulse);stroke-width:2.6;stroke-dasharray:8 200;stroke-dashoffset:108;animation:eqflow 2.6s linear infinite}
#eqa .nlock.s-mv .npuls path{animation-duration:1.3s}
#eqa .nlock .nshk-f{fill:none;stroke:currentColor;stroke-width:15;stroke-opacity:.3}
#eqa .nlock .nshk-e{fill:none;stroke:var(--nedge);stroke-width:2.2;stroke-linejoin:round}
#eqa .nlock .nbg{fill:var(--card)}
#eqa .nlock .nbody{fill:currentColor;fill-opacity:var(--nglass);stroke:var(--nedge);stroke-width:2.4}
#eqa .nlock .nsp{fill:#fff}#eqa .nlock .nkey{fill:var(--nkey)}
@keyframes eqflow{from{stroke-dashoffset:108}to{stroke-dashoffset:-60}}
@keyframes eqnglow{0%,100%{opacity:calc(var(--nglow) * .4)}50%{opacity:var(--nglow)}}
@keyframes eqshk{from{transform:translateY(var(--y0))}to{transform:translateY(var(--y1))}}
/* Animationen je Gerät (Einstellung): langsam ≈ ⅓ Tempo, aus = keine Impulse/kein Leuchten */
#eqa.an-slow .nlock .npuls path{animation-duration:7.8s}#eqa.an-slow .nlock.s-mv .npuls path{animation-duration:3.9s}#eqa.an-slow .nlock .ncore{animation-duration:6.6s}
#eqa.an-off .nlock .npuls{display:none}#eqa.an-off .nlock .ncore{animation:none}
#eqa .nlbl{text-align:center;color:var(--sl);margin:2px 0 4px}#eqa .nlbl.s-ul{color:var(--su)}#eqa .nlbl.s-mv{color:#D97706}#eqa .nlbl.s-wr{color:#CA8A04}#eqa .nlbl.s-np,#eqa .nlbl.s-ld{color:#9CA3AF}
#eqa .nlbl b{display:block;font-size:26px;font-weight:800;letter-spacing:-.01em}#eqa .nlbl small{display:block;font-size:13px;color:var(--muted);margin-top:2px}
#eqa .hstand{display:flex;justify-content:center;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:2px}
#eqa .hchip{display:inline-flex;align-items:center;gap:6px;padding:5px 12px;border-radius:8px;font-size:13px;font-weight:600;background:var(--soft);color:var(--fg)}
#eqa .hchip svg{flex:none}
#eqa .hchip.clk{background:var(--slb);color:var(--sl)}#eqa .hchip.cul{background:var(--sub);color:var(--su)}#eqa .hchip.cop{background:var(--opb);color:var(--op)}
#eqa .hchip.cold{background:var(--wrb);color:var(--wr)}
#eqa .href{display:inline-flex;align-items:center;gap:5px;min-height:30px;padding:0 12px;border-radius:8px;border:1.5px solid var(--line);background:var(--card);color:var(--fg);font:600 13px system-ui,sans-serif;cursor:pointer}
#eqa .hnote{font-size:13px;color:var(--muted);text-align:center;margin:12px 8px 0}
#eqa .hacts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:12px;padding:4px}
#eqa .hp{min-height:58px;border:0;border-radius:999px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font:700 15px system-ui,sans-serif;cursor:pointer}
#eqa .hp.op{background:var(--opb);color:var(--op);box-shadow:0 0 0 2px var(--card),0 0 0 4px var(--op)}#eqa .hp.op.on{background:var(--op);color:var(--hpon)}
#eqa .hp.zu{background:var(--slb);color:var(--sl);box-shadow:0 0 0 2px var(--card),0 0 0 4px var(--sl)}
#eqa .hp.auf{background:var(--sub);color:var(--su);box-shadow:0 0 0 2px var(--card),0 0 0 4px var(--su)}
#eqa .hp.zu.on{background:var(--sl);color:var(--hpon)}#eqa .hp.auf.on{background:var(--su);color:var(--hpon)}
#eqa .hp:active{transform:scale(.97)}
#eqa .hcard .note{text-align:center;color:var(--muted);margin:12px 0 0}
#eqa button:disabled{opacity:.55;cursor:default}
#eqa .tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
#eqa .rtst{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:12px 0 6px}#eqa .rtst div{border-radius:14px;padding:10px 12px;display:flex;flex-direction:column;gap:2px;min-width:0}#eqa .rtst span{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#eqa .rtst b{font-size:22px;font-variant-numeric:tabular-nums}
#eqa .rtst .g{background:var(--lkb);color:var(--lk)}#eqa .rtst .y{background:var(--wrb);color:var(--wr)}#eqa .rtst .r{background:var(--ulb);color:var(--ul)}
#eqa .rtst .cn{background:var(--pub);color:var(--pu)}#eqa .rtst span{white-space:normal;line-height:1.2}#eqa .rtst small{font-size:11px;opacity:.85}
#eqa .tile.bt.slow small{color:var(--wr);font-weight:600}
/* Reaktionszeit je Ereignis (Variante B): Kapseln mit Lücke, jede an beiden Enden rund; Anteile darunter */
#eqa{--fpc:#9CA3AF}
#eqa ul.ev.evrt li.w{grid-template-columns:28px minmax(0,1fr) 52px}#eqa ul.ev.evrt li.w .wb{grid-column:2/4;display:flex;flex-direction:column;gap:4px;min-width:0;margin-top:-2px}
#eqa .evcap{display:flex;gap:4px;height:12px;max-width:100%}#eqa .evcap i{display:block;height:100%;border-radius:999px;min-width:12px}
#eqa .evcap .cn,#eqa .evparts .cn i{background:var(--pu)}#eqa .evcap .fp,#eqa .evparts .fp i{background:var(--fpc)}#eqa .evcap .mo,#eqa .evparts .mo i{background:var(--lk)}
#eqa .evparts{display:flex;flex-wrap:wrap;gap:2px 12px;font-size:12px;color:var(--muted)}#eqa .evparts>span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
#eqa .evparts i{display:inline-block;width:10px;height:7px;border-radius:999px}#eqa .evparts b{font-weight:600}
#eqa .evparts .cn{color:var(--pu)}#eqa .evparts .mo{color:var(--lk)}#eqa .evparts .fp{color:var(--muted)}
#eqa ul.ev.evrt li{display:grid;grid-template-columns:28px minmax(0,1.3fr) minmax(0,1fr) 48px;gap:8px;align-items:center}
#eqa ul.ev.evrt li.nobar .et{grid-column:2/4}#eqa .k-info{background:var(--muted)}
#eqa .evpic{width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff}
#eqa .evhand{display:flex;align-items:center;gap:5px;font-size:12px;color:var(--muted)}#eqa .evhand svg{flex:none}
#eqa .evrt{margin-top:12px}#eqa .evrt li{align-items:center}#eqa .evrt .et small{display:block;font-size:12px;color:var(--muted)}#eqa .evrt .rtv{font-weight:600;font-variant-numeric:tabular-nums;min-width:48px;text-align:right}#eqa .evrt .rtv.g{color:var(--lk)}#eqa .evrt .rtv.y{color:#B7791F}#eqa .evrt .rtv.r{color:var(--ul)}
#eqa .tile{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px;display:flex;flex-direction:column;min-width:0}
#eqa .tile span{font-size:12px;color:var(--muted)}#eqa .tile b{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#eqa .tile.g b{color:var(--lk)}#eqa .tile.y b{color:#B7791F}#eqa .tile.r b{color:var(--ul)}#eqa .tile.warn{background:var(--wrb);color:var(--wr)}#eqa .tile.warn span{color:inherit}
#eqa .ev{list-style:none;margin:0;padding:0}#eqa .ev li{display:flex;align-items:center;gap:12px;padding:10px 0;border-top:1px solid var(--line)}
#eqa .ev .et{flex:1;min-width:0}#eqa .ev .tm{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}
#eqa .dot{width:10px;height:10px;border-radius:50%;flex:none;background:var(--muted)}
#eqa .k-locked{background:var(--sl)}#eqa .k-unlocked{background:var(--su)}#eqa .k-opened{background:var(--op)}#eqa .k-bell{background:#D97706}#eqa .k-deny{background:var(--pu)}#eqa .k-alert{background:var(--ul);box-shadow:0 0 0 3px var(--ulb)}#eqa .k-ok{background:var(--lk)}
#eqa .ban{display:flex;align-items:center;gap:12px;padding:12px 16px;font-size:14px}#eqa .ban.warn{background:var(--wrb);color:var(--wr)}
#eqa .ban.info{background:var(--wrb);color:var(--wr);align-items:flex-start}#eqa .ban.info>div{flex:1;display:flex;flex-direction:column;gap:3px}#eqa .ban.info>div>span{font-size:13px}#eqa .ban .bbtn{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}#eqa .ban .bbtn .b{min-height:34px;padding:0 12px;font-size:13px;text-decoration:none;display:inline-flex;align-items:center;gap:6px;border:1px solid currentColor;border-radius:10px;background:transparent;color:var(--wr);font-weight:600;cursor:pointer}#eqa .ban.sab{background:#B91C1C;color:#fff}#eqa .ban.sab div{flex:1;display:flex;flex-direction:column}#eqa .ban.sab span{font-size:12px}
#eqa .b{min-height:44px;padding:0 16px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--fg);font:600 14px system-ui,sans-serif;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;text-decoration:none}
#eqa .b.pri{background:#1D4ED8;border-color:#1D4ED8;color:#fff}#eqa .b.pri.dis{opacity:.5}#eqa .b.danger{background:#B91C1C;border-color:#B91C1C;color:#fff}
#eqa .b.ghost{background:transparent;border-color:#fff;color:#fff}#eqa .b.sm{min-height:40px;padding:0 12px}
#eqa .ib{width:44px;height:44px;border:0;border-radius:10px;background:var(--soft);color:var(--fg);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:none}
#eqa .headrow,#eqa .rowx{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}#eqa .rowx{margin:0}
#eqa .person{display:flex;flex-direction:column;gap:10px}#eqa .ph{display:flex;align-items:center;gap:12px}
#eqa .av{width:40px;height:40px;border-radius:50%;background:var(--accs);color:var(--acci);display:flex;align-items:center;justify-content:center;font-weight:700;flex:none}
#eqa .pn{flex:1;display:flex;flex-direction:column;min-width:0}#eqa .pn .muted{font-size:12px}
#eqa .chips{display:flex;flex-wrap:wrap;gap:8px}
#eqa .chip{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:4px 10px;border:1px solid var(--line);border-radius:999px;background:var(--soft);color:var(--fg);font:13px system-ui,sans-serif;cursor:pointer}
#eqa .chip .muted{font-size:11px}
#eqa .badge{padding:1px 7px;border-radius:999px;font-size:11px;font-weight:600;background:var(--mvb);color:var(--mv)}
#eqa .a1{background:var(--accs);color:var(--acci)}#eqa .a2{background:var(--sub);color:var(--su)}#eqa .a3{background:var(--slb);color:var(--sl)}#eqa .a4{background:var(--opb);color:var(--op)}#eqa .a5{background:var(--wrb);color:var(--wr)}
#eqa .lbl{display:block;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--acci);margin-bottom:8px}#eqa .la{font-size:14px;margin:0}
#eqa .row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:50px;border-top:1px solid var(--line)}#eqa h3+.row,#eqa .sum .row:first-child{border-top:0}
#eqa .row>span:first-child{font-weight:600}#eqa .row .v{font-weight:400;color:var(--muted);text-align:right;overflow-wrap:anywhere}
#eqa .fld{display:block;padding:8px 0}
#eqa input[type=text],#eqa input[type=password],#eqa input[type=number],#eqa input[type=date],#eqa select{min-height:44px;padding:0 12px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--fg);font:15px system-ui,sans-serif;width:100%}
#eqa .numw{display:flex;align-items:center;gap:6px;flex:none}#eqa .numw input{width:96px;text-align:right}#eqa .uom{font-size:13px;color:var(--muted);width:2.6em;flex:none}
#eqa .seg{display:grid;grid-auto-columns:minmax(0,1fr);grid-auto-flow:column;gap:6px}
#eqa .seg button{min-height:42px;border:1px solid var(--bline);border-radius:10px;background:transparent;color:var(--fg);font:600 13px system-ui,sans-serif;cursor:pointer}
#eqa .seg button.sel,#eqa .pick.sel,#eqa .opt.sel,#eqa .days button.sel{border-color:var(--acc);box-shadow:0 0 0 1.5px var(--acc);background:var(--accs);color:var(--acci);font-weight:800}
#eqa .sw{flex:none;width:52px;height:30px;border:0;border-radius:999px;padding:3px;background:#9CA3AF;display:flex;cursor:pointer}
#eqa .sw span{width:24px;height:24px;border-radius:50%;background:#fff;display:block;transition:transform .15s}#eqa .sw.on{background:#1D4ED8}#eqa .sw.on span{transform:translateX(22px)}
#eqa .q{font-weight:700;font-size:16px;color:var(--acci);margin:4px 0 10px}
#eqa .pick{min-height:44px;padding:0 16px;border:1px solid var(--bline);border-radius:12px;background:var(--card);color:var(--fg);font:600 14px system-ui,sans-serif;cursor:pointer}
#eqa .pick small{font-weight:400}
#eqa .list{display:flex;flex-direction:column;gap:8px}
#eqa .opt{min-height:52px;padding:6px 14px;border:1px solid var(--bline);border-radius:12px;background:var(--card);color:var(--fg);text-align:left;display:flex;flex-direction:column;justify-content:center;font:14px system-ui,sans-serif;cursor:pointer}
#eqa .opt span{font-size:12px;opacity:.85}
#eqa .wiz .seg{margin-bottom:12px}#eqa .prog{height:6px;border-radius:999px;background:var(--line);overflow:hidden;margin:4px 0 16px}#eqa .prog div{height:6px;background:var(--acc);transition:width .3s}
#eqa .foot{display:flex;gap:10px;margin-top:16px;flex-wrap:wrap}#eqa .foot .b{flex:1}
#eqa .live{display:flex;flex-direction:column;align-items:center;text-align:center;gap:8px;padding:8px 0}#eqa .live .prog{width:100%}
#eqa .ring2{width:96px;height:96px;border-radius:50%;border:6px solid var(--acc);display:flex;align-items:center;justify-content:center;color:var(--acc)}
#eqa .rs-purple{border-color:var(--pu);color:var(--pu)}#eqa .rs-ok{border-color:var(--lk);background:var(--lkb);color:var(--lk)}#eqa .rs-err{border-color:var(--ul);background:var(--ulb);color:var(--ul)}
#eqa .pulse{animation:eqpulse 2s ease-in-out infinite}@keyframes eqpulse{50%{opacity:.45}}
#eqa .hl2{font-size:17px;font-weight:700;margin:0}
#eqa textarea{width:100%;min-height:76px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--fg);font:15px ui-monospace,Menlo,Consolas,monospace;resize:vertical;word-break:break-all}
#eqa .steps{margin:0 0 8px;padding-left:20px}#eqa .steps li{margin:4px 0}
#eqa .rs-orange{border-color:#EA8A0C;color:#EA8A0C}
#eqa .slist{display:flex;flex-direction:column;gap:10px;margin-top:12px}
#eqa .srow{display:flex;align-items:center;gap:8px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:6px 12px 6px 6px}
#eqa .srow.off .smain{opacity:.5}#eqa .srow.bad{border-color:var(--wr)}
#eqa .smain{flex:1;min-width:0;display:flex;align-items:center;gap:12px;border:0;background:transparent;color:var(--fg);padding:6px;border-radius:12px;cursor:pointer;text-align:left;font:inherit}
#eqa .sic{width:38px;height:38px;border-radius:12px;display:flex;align-items:center;justify-content:center;flex:none}
#eqa .sic.lck{background:var(--slb);color:var(--sl)}#eqa .sic.unl{background:var(--sub);color:var(--su)}#eqa .sic.warn{background:var(--wrb);color:var(--wr)}
#eqa .stime{font:700 24px system-ui,sans-serif;font-variant-numeric:tabular-nums;min-width:72px}
#eqa .sdays{display:flex;gap:2px;flex:1;min-width:0}#eqa .sdays span{width:17px;text-align:center;font:700 12px system-ui,sans-serif;color:var(--bline)}#eqa .sdays span.on{color:var(--acci)}
#eqa .sbad{display:flex;flex-direction:column;min-width:0}#eqa .sbad small{color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#eqa .sdel{flex:none;width:38px;height:38px;border-radius:10px;border:1.5px solid color-mix(in srgb,var(--ul) 35%,transparent);background:var(--ulb);color:var(--ul);display:flex;align-items:center;justify-content:center;cursor:pointer}
#eqa .srow.ask{background:var(--ulb);border-color:var(--ul);padding:8px 10px}#eqa .srow.ask .sq{flex:1;font-weight:700;color:var(--ul);padding-left:6px}
#eqa .since{font-size:13px;color:var(--muted);margin:0 0 8px}#eqa .since b.ok{color:var(--lk)}#eqa .since b.bad{color:var(--ul)}
#eqa .bcur{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:12px}#eqa .bcur div{background:var(--soft);border-radius:12px;padding:8px 10px}
#eqa .bcur span{display:block;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.03em;color:var(--muted)}#eqa .bcur b{font-size:20px;font-variant-numeric:tabular-nums}
#eqa .bwide{width:100%;justify-content:center;border-color:var(--acc);background:var(--accs);color:var(--acci)}#eqa .bconf{background:var(--wrb);border:1.5px solid #F59E0B;border-radius:12px;padding:10px 12px;color:var(--wr);font-size:13.5px}#eqa .bconf b{display:block}
#eqa .bh{font-size:14px;margin:16px 0 8px;color:var(--acci)}#eqa .bhist{display:flex;flex-direction:column;gap:8px}
#eqa .bhist>div{display:flex;align-items:center;gap:10px;border:1px solid var(--line);border-radius:12px;padding:8px 10px}#eqa .bhist .bht{flex:1;min-width:0}
#eqa .bhist>div.ask{background:var(--ulb);border-color:var(--ul)}#eqa .bhist .sq{flex:1;font-weight:700;color:var(--ul);font-size:13.5px}
#eqa .bedit{display:flex;flex-direction:column;gap:10px;background:var(--soft);border:1.5px solid var(--acc);border-radius:12px;padding:12px}#eqa .bedit .foot{margin-top:4px}
#eqa .bedit input{width:100%;box-sizing:border-box}#eqa .bedit .lbl i{font-style:normal;font-weight:400;color:var(--muted)}
#eqa .bedate{display:flex;align-items:center;gap:10px}#eqa .bedate input{flex:1;min-width:0}#eqa .bedays{flex:none;font-size:13px;font-weight:600;color:var(--acci)}
#eqa .bedit .row{min-height:44px;border-top:0}#eqa .bedit .row small{display:block;font-size:12px;font-weight:400}
#eqa .bkl{display:flex;flex-direction:column;max-height:260px;overflow:auto;border:1px solid var(--line);border-radius:10px;background:var(--card)}
#eqa .bkl div{display:flex;justify-content:space-between;gap:10px;padding:6px 10px;font-size:13px;border-top:1px solid var(--line)}#eqa .bkl div:first-child{border-top:0}
#eqa .bkl s{color:var(--muted)}#eqa .bkl span:last-child{text-align:right;flex:none;max-width:55%;overflow-wrap:anywhere}
#eqa .seg4 button{padding-left:4px;padding-right:4px;font-size:13.5px}#eqa .bhist b{display:block;font-size:13.5px}#eqa .bhist span{font-size:13px;color:var(--muted)}#eqa .bhist strong{color:var(--fg);font-variant-numeric:tabular-nums}
#eqa .sadd{min-height:52px;border:1.5px dashed var(--bline);border-radius:16px;background:transparent;color:var(--acci);font:700 15px system-ui,sans-serif;cursor:pointer}
#eqa .stbig{display:block;width:100%;text-align:center;font-size:44px;margin:4px 0 8px}
#eqa .presets{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}#eqa .presets .chip{min-height:34px;font-weight:600}
#eqa .srnd{display:block;font:600 11px system-ui,sans-serif;color:var(--muted)}#eqa .rprev{margin:10px 0 0}#eqa .rprev b{color:var(--fg)}
#eqa .rstep{display:flex;align-items:center;gap:10px;margin-top:10px}#eqa .rstep .b{min-width:48px;min-height:44px;font-size:20px}#eqa .rstep label{display:flex;align-items:center;gap:6px;font:700 18px system-ui,sans-serif}#eqa .rstep input{width:72px;min-height:44px;text-align:center;font:700 20px system-ui,sans-serif;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--fg)}
#eqa .presets .chip.sel{border-color:var(--acc);background:var(--accs);color:var(--acci)}
#eqa .seg button svg{vertical-align:-3px}
#eqa .plan.off{opacity:.7}#eqa .bigtime{font:700 30px system-ui,sans-serif;border:0;background:transparent;color:var(--fg);padding:0;font-variant-numeric:tabular-nums}
#eqa .days{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px;margin:12px 0 4px}
#eqa .days button{min-height:44px;border:1px solid var(--bline);border-radius:10px;background:var(--card);color:var(--fg);font:600 13px system-ui,sans-serif;cursor:pointer}

#eqa .links{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}#eqa .lnk{width:100%}
#eqa .pill{padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700}#eqa .pill.sim{background:var(--wrb);color:var(--wr)}
#eqa .scrim{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:30}
#eqa .sheet{position:fixed;left:0;right:0;bottom:0;z-index:31;max-height:88vh;overflow-y:auto;background:var(--card);border-radius:20px 20px 0 0;padding:20px 16px calc(20px + env(safe-area-inset-bottom))}
@media (min-width:640px){#eqa .sheet{left:50%;right:auto;bottom:auto;top:50%;transform:translate(-50%,-50%);width:520px;border-radius:20px}}
#eqa .sheet .close{position:absolute;right:12px;top:12px}#eqa .sheet h2{padding-right:48px}
#eqa main.stale{opacity:.5;filter:saturate(.6);pointer-events:none;transition:opacity .25s}#eqa main{transition:opacity .25s}
#eqa .stale-chip{display:flex;justify-content:center;padding:8px 0 0}#eqa .stale-chip span{display:inline-flex;align-items:center;gap:5px;font:600 11.5px system-ui,sans-serif;color:var(--muted);background:var(--soft);border:1px solid var(--line);border-radius:99px;padding:2px 9px}
#eqa .stale-chip svg{animation:eqspin 1s linear infinite}@keyframes eqspin{to{transform:rotate(360deg)}}
#eqa .hlock.knt{background:var(--soft);color:var(--muted)}#eqa .hstate.tnt{color:var(--muted)}
#eqa .ring2.conn-ring{border-color:var(--acc);color:var(--acc);background:var(--accs);animation:eqconn 1.6s ease-in-out infinite}@keyframes eqconn{0%,100%{box-shadow:0 0 0 0 var(--accs)}50%{box-shadow:0 0 0 14px transparent}}
#eqa .toast{position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:40;max-width:calc(100% - 32px);padding:10px 16px;border-radius:12px;background:#111827;color:#fff;font-size:14px;box-shadow:0 4px 14px rgba(0,0,0,.3)}
#eqa button:focus-visible,#eqa a:focus-visible,#eqa input:focus-visible,#eqa select:focus-visible{outline:3px solid var(--acc);outline-offset:2px}
`;

  function start() {
    if (document.getElementById('eqa')) return;
    if (!document.querySelector('meta[name="viewport"]')) {
      const v = document.createElement('meta'); v.name = 'viewport'; v.content = 'width=device-width, initial-scale=1'; document.head.appendChild(v);
    }
    const st = document.createElement('style'); st.textContent = CSS_TEXT; document.head.appendChild(st);
    root = document.createElement('div'); root.id = 'eqa';
    document.body.appendChild(root);
    const back = document.createElement('button'); back.id = 'eqa-back'; back.type = 'button'; back.textContent = '← Zur App';
    back.addEventListener('click', () => { setExpert(false); draw(); });
    document.body.appendChild(back);
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onChange);
    root.addEventListener('focusout', () => { if (held) { held = false; setTimeout(draw, 0); } });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.sheet) { S.sheet = null; draw(); } });
    if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
    applyTheme();
    setExpert(load('eqa-expert', '') === '1');
    cacheLoad();
    draw();
    connect();
    setInterval(cacheSave, 15e3);
    window.addEventListener('pagehide', cacheSave);
    checkUpdate(); setInterval(checkUpdate, 3600e3);
    setInterval(() => { if (S.tab === 'start' && !S.sheet) draw(); }, 30e3);   // „Stand: vor … min“ weiterzählen
    setInterval(() => { if (S.pair && S.pair.step === 3 && !S.pair.result) draw(); }, 1000);
    setInterval(() => { if ((S.acc && S.acc.wait) || (S.wifi && S.wifi.wait)) draw(); }, 1000);   // Zeitlimit der Rückmeldung
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
