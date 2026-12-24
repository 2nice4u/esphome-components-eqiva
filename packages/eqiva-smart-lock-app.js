// Eqiva Smart Lock – Web-App für die ESPHome-Web-GUI
// Version 3.11.0 (2026-12-18) – alle Dateien mit gleicher Version gehören zusammen (inkl. eqiva_components)
// Wird über "web_server: js_include: eqiva-smart-lock-app.js" in die Firmware eingebettet (gzip, ca. 15 KB).
// Liest alle Werte live über /events (Server-Sent Events) und bedient über die REST-Schnittstelle
// des ESP (POST /<domain>/<Name>/<aktion>). Läuft ohne Internet. Die ESPHome-Tabelle bleibt als
// "Expertenansicht" erreichbar (die lädt ESPHome bei local: false aus dem Internet).
// Fehlt ein Paket (Fingerprint, Zeitplan, …), blendet die App den Bereich einfach aus.
(function () {
  'use strict';
  const APP_VERSION = '3.11.0';
  const REPO = '2nice4u/esphome-components-eqiva';   // eigener Fork: nur diese Zeile ändern
  const GUIDE_BASE = 'https://github.com/' + REPO + '/blob/main/docs/';
  const RELEASES_URL = 'https://github.com/' + REPO + '/releases';

  // ---------------------------------------------------------------- Zustand
  const E = {};                      // "domain/Name" -> letzter JSON-Stand vom ESP
  const S = {
    tab: ['start', 'finger', 'plan', 'more'].includes(sload('eqa-tab')) ? sload('eqa-tab') : 'start', title: '', conn: 'connecting', expert: false,
    theme: load('eqa-theme', 'auto'),
    flashHide: load('eqa-flashhide', '') === '1',
    idle: false, lastAct: Date.now(),  // Ruhephase der Animation (siehe wake())
    anim: load('eqa-anim', 'auto'),  // Animationen auf diesem Gerät: auto / on / slow / off
    sc: load('eqa-sc', ''),          // zuletzt gesehene Zustandsfarben (gegen Farbsprung beim Neuladen)
    bnote: '',                       // Notiz im Dialog „Batterien gewechselt?“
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
  // Nur für diesen Browser-Tab (Neuladen mit F5 bleibt im Bereich, neuer Tab startet wieder auf „Schloss“)
  function sload(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function ssave(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* gesperrt */ } }
  function save(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* privat/gesperrt */ } }

  // ---------------------------------------------------------------- Sprache (de/en)
  // Nur im Browser gespeichert (eqa-lang), sonst nach der Browsersprache. Die Firmware bleibt deutsch: Werte, die an
  // den ESP gehen (Optionen, Namen), bleiben deutsch, übersetzt wird nur die Anzeige. Schlüssel = deutscher Text,
  // fehlt eine Übersetzung, erscheint der deutsche Text. Platzhalter {0}, {1}, … für Werte.
  const LANG_BROWSER = /^de/i.test(navigator.language || 'de') ? 'de' : 'en';
  const LANG_SET = (() => { const l = load('eqa-lang', ''); return l === 'de' || l === 'en' ? l : 'auto'; })();   // auto = Browsersprache
  const LANG = LANG_SET === 'auto' ? LANG_BROWSER : LANG_SET;
  const EN = LANG === 'en' ? enDict() : null;
  const GUIDE_URL = GUIDE_BASE + (LANG === 'en' ? 'GUIDE.md' : 'ANLEITUNG.md');   // Anleitung in der Sprache der App
  const LOC = LANG === 'en' ? 'en-GB' : 'de-DE';
  const DEC = LANG === 'en' ? '.' : ',';
  function T(s) {
    let r = EN && EN[s] !== undefined ? EN[s] : s;
    for (let i = 1; i < arguments.length; i++) r = r.split('{' + (i - 1) + '}').join(arguments[i]);
    return r;
  }
  // Texte aus der Firmware (Zustände, Rückmeldungen, Ereignisse): erst genau, dann nach Muster (enFw() unten)
  const FWRE = EN ? enFw() : [];
  function TF(s) {
    s = String(s === undefined || s === null ? '' : s);
    if (!EN || !s) return s;
    if (EN[s] !== undefined) return EN[s];
    const tm = s.match(/^(\d\d:\d\d )([\s\S]+)$/);   // Uhrzeit vorn (z. B. "Letzte Aktion") stehen lassen
    if (tm) return tm[1] + TF(tm[2]);
    let r = s;
    for (const [re, to] of FWRE) r = r.replace(re, to);
    return r;
  }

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
      if (e.name === 'AbortError') throw new Error(T('Keine Antwort vom ESP – bitte nochmal versuchen'));
      throw e;
    } finally {
      clearTimeout(t);
    }
  }
  async function run(steps, okText) {
    if (S.busy) return;
    if (!S.live) { toast(T('Einen Moment – der Stand wird noch aktualisiert')); return; }
    S.busy = true; draw();
    try {
      for (const st of steps) await post(st[0], st[1], st[2]);
      if (okText) toast(okText);
    } catch (e) {
      toast(e.message === T('Keine Antwort vom ESP – bitte nochmal versuchen') ? e.message : T('Fehler: ') + e.message);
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
    LOCKED: { label: T('Verriegelt'), cls: 'st-locked', icon: 'lock' },
    UNLOCKED: { label: T('Aufgeschlossen'), cls: 'st-unlocked', icon: 'unlock' },
    OPENED: { label: T('Geöffnet – Falle gezogen'), cls: 'st-opened', icon: 'door' },
    MOVING: { label: T('Motor läuft …'), cls: 'st-moving', icon: 'spin' },
    UNKNOWN: { label: T('Unbekannt / blockiert'), cls: 'st-unknown', icon: 'alert' }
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
    let base = '', dots = '', kf = '', vias = '';
    const VIS = 0.68, PCT = 35.7;   // Lichtpunkt läuft über 68 % der Bahn, dann Pause bis zum nächsten Durchlauf
    lines.forEach((pts, i) => {
      const d = 'M' + pts.map((q) => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join(' L');
      base += '<path d="' + d + '"/>';
      // Kurzer Strich („Wurm“) als eigenes HTML-Element: wandert nur per transform (Compositor), dreht sich an den Knicken mit
      const P = pts.map((q) => [q[0], q[1] - 46]), Ls = [0];
      for (let k = 1; k < P.length; k++) Ls.push(Ls[k - 1] + Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]));
      const lim = Ls[Ls.length - 1] * VIS, wl = Math.max(8, Math.round(Ls[Ls.length - 1] * 0.08));
      const lerp = (j, sl) => { const f = (sl - Ls[j - 1]) / (Ls[j] - Ls[j - 1] || 1); return [P[j - 1][0] + f * (P[j][0] - P[j - 1][0]), P[j - 1][1] + f * (P[j][1] - P[j - 1][1])]; };
      let k1 = '@keyframes eqd' + i + '{', ang = null, last = -1, tail = '';
      const fr = (pc, c, a) => { const tf = 'translate3d(' + c[0].toFixed(1) + 'px,' + c[1].toFixed(1) + 'px,0) rotate(' + a.toFixed(1) + 'deg)'; k1 += pc.toFixed(2) + '%{opacity:1;transform:' + tf + '}'; tail = tf; };
      for (let j = 1; j < Ls.length && Ls[j - 1] < lim; j++) {
        let a = Math.atan2(P[j][1] - P[j - 1][1], P[j][0] - P[j - 1][0]) * 180 / Math.PI;
        if (ang !== null) { while (a - ang > 180) a -= 360; while (a - ang < -180) a += 360; }
        ang = a;
        const s0 = Ls[j - 1], s1 = Math.min(Ls[j], lim);
        let p0 = s0 / lim * PCT; if (p0 <= last) p0 = last + 0.05; last = p0;
        fr(p0, lerp(j, s0), a);
        const p1 = s1 / lim * PCT; fr(p1, lerp(j, s1), a); last = p1;
      }
      kf += k1 + (PCT + 0.1) + '%,100%{opacity:0;transform:' + tail + '}}';
      dots += '<i style="width:' + wl + 'px;margin:-1.3px 0 0 -' + (wl / 2) + 'px;animation-name:eqd' + i + ';animation-delay:calc(var(--ph,0ms) - ' + (i * 370) + 'ms)"></i>';
      const e = pts[3];
      vias += '<circle class="v" cx="' + e[0] + '" cy="' + e[1] + '" r="4.6"/><circle class="vd" cx="' + e[0] + '" cy="' + e[1] + '" r="1.4"/>';
      if (i % 3 === 1) vias += '<circle class="v" cx="' + pts[2][0] + '" cy="' + pts[2][1] + '" r="3.4"/>';
    });
    let seed = 23, sp = '';
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 18; i++) sp += '<circle cx="' + (104 + rnd() * 92).toFixed(1) + '" cy="' + (166 + rnd() * 72).toFixed(1) + '" r="' + (rnd() * 1.4 + 0.4).toFixed(2) + '" opacity="' + (rnd() * 0.7 + 0.2).toFixed(2) + '"/>';
    const defs = '<defs><filter id="eqnL" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
      '<filter id="eqnD" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
      '<linearGradient id="eqnG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/></linearGradient>' +
      '<clipPath id="eqnC"><rect x="0" y="0" width="300" height="164"/></clipPath></defs>';
    return {
      glow: '<defs><filter id="eqnS" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="14"/></filter></defs><circle class="ncore" cx="150" cy="200" r="70" filter="url(#eqnS)"/>',
      dots: '<div class="nlq">' + dots + '</div>', kf,
      main: defs +
      '<g class="ntr"><g class="nbase">' + base + '</g><g class="nvia">' + vias + '</g></g>' +
      '<g clip-path="url(#eqnC)"><g class="nshk">' +
      '<path class="nshk-f" d="M120 210 V124 A30 30 0 0 1 180 124 V166"/>' +
      '<path class="nshk-e ne" d="M112 210 V124 A38 38 0 0 1 188 124 V166 H172 V124 A22 22 0 0 0 128 124 V210"/></g></g>' +
      '<rect class="nbg" x="98" y="160" width="104" height="84" rx="12"/>' +
      '<rect class="nbody ne" x="98" y="160" width="104" height="84" rx="12"/>' +
      '<rect class="nhl" x="100" y="162" width="100" height="80" rx="10" fill="url(#eqnG)"/>' +
      '<g class="nsp">' + sp + '</g>' +
      '<path class="nkey" d="M150 186 a10 10 0 0 1 6 18 l4 20 h-20 l4 -20 a10 10 0 0 1 6 -18 Z"/>' };
  })();
  // Animationen: Einstellung pro Gerät. "Automatisch" läuft normal, bei "weniger Bewegung" im System langsam statt aus.
  const ANIM = [['auto', T('Automatisch')], ['on', T('An')], ['slow', T('Langsam')], ['off', T('Aus')]];
  const animMode = () => S.anim !== 'auto' ? S.anim : (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'slow' : 'on');
  // Ruhephase: nach 60 s ohne Bedienung stehen Impulse und Leuchten still (spart CPU, v. a. bei offenem Tab auf einem Zweitbildschirm).
  // Aufgeweckt durch Maus/Tippen/Taste/Scrollen, durch Sichtbarwerden des Tabs und durch einen Wechsel des Schlosszustands.
  const IDLE_MS = 60e3;
  function wake() {
    S.lastAct = Date.now();
    if (!S.idle) return;
    S.idle = false;
    const r = document.getElementById('eqa'); if (r) r.classList.remove('an-idle');
  }
  function idleTick() {
    if (!S.idle && !document.hidden && Date.now() - S.lastAct > IDLE_MS) {
      S.idle = true;
      const r = document.getElementById('eqa'); if (r) r.classList.add('an-idle');
    }
  }
  function fitLock() { const nl = document.querySelector('#eqa .nlock'); if (nl && nl.offsetWidth) nl.style.setProperty('--k', (nl.offsetWidth / 300).toFixed(4)); }
  window.addEventListener('resize', fitLock);
  // Bügel: zu 0, halb -15 (unbekannt), offen -30 px; Wechsel als kurze Fahrt (700 ms), auch über Neuzeichnen hinweg
  const SHK_Y = { closed: 0, half: -15, open: -30 };
  function lockArt(state, pos) {
    const now = performance.now();
    if (S.lockSt !== undefined && S.lockSt !== state) wake();   // Zustandswechsel (z. B. Motorlauf) weckt die Animation auf
    S.lockSt = state;
    if (S.lockPos && S.lockPos !== pos) S.lockAnim = { from: SHK_Y[S.lockPos], to: SHK_Y[pos], t: now };
    S.lockPos = pos;
    const a = S.lockAnim, el = a ? now - a.t : 1e9, am = animMode(), dur = am === 'slow' ? 1400 : 700;
    const shk = el < dur && am !== 'off' ?
      'style="--y0:' + a.from + 'px;--y1:' + a.to + 'px;animation:eqshk ' + dur + 'ms cubic-bezier(.3,.7,.3,1) both;animation-delay:-' + Math.round(el) + 'ms"' :
      'style="transform:translateY(' + SHK_Y[pos] + 'px)"';
    const vb = '<svg viewBox="0 46 300 254" aria-hidden="true"';
    return '<div class="nlock s-' + state + '">' + vb + ' class="nlg">' + LOCK_ART.glow + '</svg>' + vb + ' class="nlm">' + LOCK_ART.main.replace('<g class="nshk">', '<g class="nshk" ' + shk + '>') + '</svg>' +
      LOCK_ART.dots + '</div>';
  }
  const ACTIONS = ['Standard', 'Umschalten', 'Aufschließen', 'Zuschließen', 'Öffnen', 'Nur Klingel', 'Gesperrt'];
  const ACTION_HINT = ['nutzt die Standard-Aktion', 'zu → öffnen, offen → zuschließen', 'nur aufschließen',
    'nur zuschließen', 'aufschließen und Falle ziehen', 'keine Schlossaktion, nur Klingel', 'vorübergehend deaktiviert'].map((x) => T(x));
  // Beschreibung passend zu "Türgriff außen": bei Türklinke schließen Umschalten/Öffnen nur auf
  const knauf = () => txt('select/Türgriff außen') !== 'Türklinke';
  const actionHint = (i) => i === 1 ? T(knauf() ? 'zu → öffnen (Falle ziehen), offen → zuschließen' : 'zu → aufschließen, offen → zuschließen') :
    i === 4 ? T(knauf() ? 'aufschließen und Falle ziehen' : 'nur aufschließen (Türgriff außen = Türklinke)') : ACTION_HINT[i];
  const FINGERS = ['Daumen', 'Zeigefinger', 'Mittelfinger', 'Ringfinger', 'Kleiner Finger'];
  const FSHORT = ['Daumen', 'Zeige', 'Mittel', 'Ring', 'Klein'];
  const HANDS = ['Links', 'Rechts'];
  const DAYS_DE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'], DAYS_L = DAYS_DE.map((x) => T(x));
  // Anzeige (übersetzt); die Listen oben gehen so an den ESP und bleiben deutsch
  const ACT_L = ACTIONS.map((x) => T(x)), FING_L = FINGERS.map((x) => T(x)), FSHORT_L = FSHORT.map((x) => T(x)), HANDS_L = HANDS.map((x) => T(x));

  // Firmware meldet im Einrichtungsstatus, dass das Schloss nicht erreichbar ist (seit …)
  // Zuletzt bekannter Zustand aus dem ESP ("STATE|Unix-Zeit", überdauert Neustarts)
  function lastKnown() {
    const m = txt('text_sensor/Zuletzt bekannter Zustand', '').match(/^(LOCKED|UNLOCKED|OPENED)\|(\d+)$/);
    return m ? { st: m[1], t: +m[2] ? new Date(+m[2] * 1000) : null } : null;
  }
  const whenTxt = (d) => !d ? '' : d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString(LOC, { hour: '2-digit', minute: '2-digit' }) :
    d.toLocaleString(LOC, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const unreachable = () => /^⚠️ Schloss nicht erreichbar/.test(txt('text_sensor/Einrichtungsstatus'));
  function events() {
    const raw = txt('text_sensor/Ereignisse');
    if (!raw || raw === '–') return [];
    return raw.split(' · ').map((e) => {
      const m = e.match(/^(?:(\d\d\.\d\d\.) )?(?:(\d\d:\d\d) )?(.*)$/) || [];
      let t = m[3] || e, kind = 'info', rt = NaN;
      const d = t.match(/^(.*) \((\d+),(\d) s\)$/);    // Reaktionszeit am Ende, z. B. "🔒 HA/Web (2,4 s)"
      if (d) { t = d[1]; rt = +(d[2] + '.' + d[3]); }
      let label = t, show = TF(t);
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
          show = /von Hand|Unbekannter/.test(pre) ? T(pre) : T(pre) + TF(rest);
          break;
        }
      }
      return { day: m[1] || '', time: m[2] || '', kind, label, show, rt };
    });
  }

  // "FP2|Namen|Platz:PHFA,…|ohne Zuordnung" -> Personen mit Fingern
  // Personen ("P1|Name0,Name1,…|Zugang", Kernpaket ab 3.11.0) und Finger ("FP2|Namen|Platz:PHFA,…|ohne Zuordnung").
  // Die Personennummer ist in beiden gleich. Ohne Personen-Sensor (ältere Firmware): Personen aus der Finger-Zuordnung.
  const fpOn = () => has('text_sensor/Fingerprint: Letzte Aktion') && !fpOff();
  function fpData() {
    const raw = txt('text_sensor/Fingerprint Zuordnung'), praw = txt('text_sensor/Personen');
    const res = { persons: [], unmapped: [], count: 0, bytes: 0, ok: false, fp: fpOn() && /^FP[12]\|/.test(raw || ''), map: /^FP[12]\|/.test(raw || ''), indep: /^P1\|/.test(praw || '') };
    const parts = res.map ? raw.split('|') : [];   // Finger auch bei abgeschaltetem Sensor kennen (Löschen einer Person)
    const pp = res.indep ? praw.split('|') : [];
    const names = res.indep ? (pp[1] ? pp[1].split(',') : []) : (parts[1] ? parts[1].split(',') : []);
    if (res.fp) res.bytes = (parts[0] + '|' + parts[1] + '|' + (parts[2] || '')).length + 1;
    const per = names.map((n, i) => ({ idx: i, name: n, fingers: [], acc: { blocked: false, wins: [] } }));
    (parts[2] || '').split(',').filter(Boolean).forEach((t) => {
      const m = t.match(/^(\d+):([0-9A-F])([LR])(\d)(\d)$/);
      if (!m) return;
      const p = per[parseInt(m[2], 16)];
      if (!p) return;
      p.fingers.push({ slot: +m[1], hand: m[3] === 'R' ? 1 : 0, finger: +m[4], action: +m[5] });
      res.count++;
    });
    res.persons = per.filter((p) => p.name && (res.indep || p.fingers.length));
    res.persons.forEach((p) => p.fingers.sort((a, b) => b.hand - a.hand || a.finger - b.finger));
    res.unmapped = (parts[3] || '').split(',').filter(Boolean).map(Number);
    // Zugang: "<Person hex>:<gesperrt>:<Tage hex>.<von>.<bis>/…", Personen durch Komma
    (pp[2] || '').split(',').filter(Boolean).forEach((t) => {
      const m = t.match(/^([0-9A-F]):([01]):?(.*)$/);
      const p = m && per[parseInt(m[1], 16)];
      if (!p) return;
      p.acc.blocked = m[2] === '1';
      p.acc.wins = m[3].split('/').filter(Boolean).map((w) => {
        const v = w.split('.');
        return { mask: parseInt(v[0], 16), from: +v[1], to: +v[2] };
      }).filter((w) => w.mask > 0 && w.to > w.from);
    });
    res.accOk = res.indep;   // Firmware mit eigenständigen Personen und Zugang
    res.free = 16 - names.filter(Boolean).length;
    if (!res.fp) res.unmapped = [];
    res.ok = res.indep || res.fp;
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
  function daysText(mask, names) {
    const DAYS = names || DAYS_DE;
    if (mask === 0x7F) return DAYS[0] + '-' + DAYS[6];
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
    chev: '<path d="m6 9 6 6 6-6"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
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
    cog: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    wifiLock: '<path d="M2 9a15 15 0 0 1 20 0"/><path d="M5 12.5a10 10 0 0 1 14 0"/><rect x="9" y="15" width="6" height="5" rx="1"/><path d="M10.5 15v-1.5a1.5 1.5 0 0 1 3 0V15"/>',
    homeWifi: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M9 15a4 4 0 0 1 6 0"/><path d="M12 18h.01"/>',
    stopwatch: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 1.5"/><path d="M9.5 3h5M12 3v3"/>',
    cloudUp: '<path d="M7 18a4 4 0 0 1-.6-8A6 6 0 0 1 18 9a4 4 0 0 1 0 9"/><path d="M12 12v8M9 15l3-3 3 3"/>',
    save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h8V3"/><rect x="8" y="13" width="8" height="6"/>',
    keyhole: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="10" r="2"/><path d="M11 12l-1 5h4l-1-5"/>',
    fingerDot: '<path d="M6.5 6.5A8 8 0 0 1 20 12v2"/><path d="M4 12a8 8 0 0 1 .5-2.8"/><path d="M8 12a4 4 0 0 1 8 0v2a10 10 0 0 1-1 4.3"/><path d="M12 12v2a14 14 0 0 1-2 7"/><path d="M8 16a17 17 0 0 1-2 4"/>',
    shieldAlert: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M12 8v5M12 16h.01"/>',
    stetho: '<path d="M6 3v6a5 5 0 0 0 10 0V3"/><path d="M11 14v2a5 5 0 0 0 10 0v-1"/><circle cx="21" cy="13" r="2"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    power: '<path d="M12 2v10"/><path d="M5.6 6.6a9 9 0 1 0 12.8 0"/>',
    palette: '<path d="M12 3a9 9 0 0 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.9-.6-1.3-.6-2.1 0-.9.7-1.5 1.6-1.5H17a4 4 0 0 0 4-4c0-4.9-4-8.8-9-8.8z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7" r="1"/>',
    flask: '<path d="M9 3h6"/><path d="M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/><path d="M7.5 15h9"/>',
    battery: '<rect x="3" y="7" width="16" height="10" rx="2"/><path d="M21 10v4"/><path d="M6 10v4M9 10v4"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    wifi: '<path d="M2 9a15 15 0 0 1 20 0"/><path d="M5 12.5a10 10 0 0 1 14 0"/><path d="M8.5 16a5 5 0 0 1 7 0"/><path d="M12 19.5h.01"/>'
  };
  // Info: "1|seit|Motorläufe|Verbindungen|Notiz" (Unix-Sekunden, 0 = unbekannt)
  // Verlauf: Sensoren "Batterie-Verlauf 1" und "…2", je bis zu 5 Wechsel "StartTag|EndeTag|Motorläufe|Verbindungen|Notiz;…" (Tage seit 1970)
  function battInfo() {
    const raw = txt('text_sensor/Batterie-Info');
    if (!/^1\|/.test(raw)) return null;
    const h = raw.split('|'), hist = [];
    ['text_sensor/Batterie-Verlauf 1', 'text_sensor/Batterie-Verlauf 2'].forEach((id) => {
      (txt(id) || '').split(';').forEach((x) => {
        const v = x.split('|');
        if (v.length >= 4) hist.push({ start: (+v[0] || 0) * 86400, end: (+v[1] || 0) * 86400, motor: +v[2] || 0, conn: +v[3] || 0, note: v.slice(4).join('|') });
      });
    });
    return { since: +h[1], motor: +h[2], conn: +h[3], note: h.slice(4).join('|'), hist };
  }
  // Notiz (Hersteller/Typ) wie im ESP säubern: keine Trennzeichen, höchstens 20 Bytes
  const NOTE_MAX = 20;
  function noteClean(v) {
    let t = String(v || '').replace(/[|;\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    const enc = new TextEncoder();
    while (enc.encode(t).length > NOTE_MAX) t = Array.from(t).slice(0, -1).join('');
    return t.trim();
  }
  const fmtInt = (v) => Math.round(Number(v) || 0).toLocaleString(LOC);
  const days = (a, b) => { if (!a || !b || b < a) return '–'; const d = Math.floor((b - a) / 86400); return d === 1 ? T('1 Tag') : T('{0} Tage', d); };
  const fmtDate = (t, y) => t ? new Date(t * 1000).toLocaleDateString(LOC, y ? { day: '2-digit', month: '2-digit', year: 'numeric' } : { day: '2-digit', month: '2-digit' }) : '?';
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
    return '<div class="row"><span>' + esc(label || TF(E[id].name) || id) + '</span>' +
      '<button type="button" class="sw' + (v ? ' on' : '') + '" role="switch" aria-checked="' + v + '" aria-label="' + esc(label || id) +
      '" data-a="sw" data-x="' + esc(id) + '"' + (S.busy ? ' disabled' : '') + '><span></span></button></div>';
  }
  function choice(id, label) {
    if (!has(id)) return '';
    const opts = E[id].option || [];
    const cur = txt(id);
    if (opts.length && opts.length <= 3) {
      return '<div class="fld"><span class="lbl">' + esc(label || TF(E[id].name)) + '</span><div class="seg">' +
        opts.map((o) => '<button type="button" class="' + (o === cur ? 'sel' : '') + '" data-a="opt" data-x="' + esc(id) + '" data-v="' + esc(o) + '">' + esc(TF(o)) + '</button>').join('') +
        '</div></div>';
    }
    return '<label class="fld"><span class="lbl">' + esc(label || TF(E[id].name)) + '</span><select data-c="opt" data-x="' + esc(id) + '">' +
      (opts.length ? opts : [cur]).map((o) => '<option value="' + esc(o) + '"' + (o === cur ? ' selected' : '') + '>' + esc(TF(o)) + '</option>').join('') + '</select></label>';
  }
  function num(id, label) {
    if (!has(id)) return '';
    const e = E[id];
    return '<label class="row"><span>' + esc(label || TF(e.name)) + '</span><span class="numw"><input type="number" inputmode="decimal" data-c="num" data-x="' + esc(id) +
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
    const d = new Date(t * 1000), hm = d.toLocaleTimeString(LOC, { hour: '2-digit', minute: '2-digit' });
    if (Date.now() / 1000 - t < 6.5 * 86400) return d.toLocaleDateString(LOC, { weekday: 'short' }).replace('.', '') + ' ' + hm;
    return fmtDate(t) + ' ' + hm;
  }
  function reactionHead(rows) {
    if (!rows.length) return '';
    const f = (v) => v.toFixed(1).replace('.', DEC) + ' s';
    const avg = rows.reduce((a, r) => a + r.total, 0) / rows.length;
    const mx = Math.max(...rows.map((r) => r.total));
    // Max gesamt: wann und wodurch (bei Gleichstand die neueste Messung)
    let mr = rows[0];
    rows.forEach((r) => { if (r.total >= mr.total) mr = r; });
    const mxInfo = [whenText(mr.t), mr.src].filter(Boolean).join(' · ');
    // Ø Verbindung nur über Messungen mit echtem Verbindungsaufbau (sonst drücken die 0-Werte den Schnitt)
    const cn = connStats(rows);
    const st = [[T('Ø gesamt'), f(avg), rtClass(avg), ''],
      [T('Ø Verbindung'), cn.n ? f(cn.avg) : '–', 'cn', cn.n ? T('aus {0} von {1}', cn.n, rows.length) : T('immer verbunden')],
      [T('Max gesamt'), f(mx), rtClass(mx), mxInfo]];
    return '<p class="muted small">' + T('Reaktionszeit: Auslöser → Motor dreht · letzte {0} Messungen', rows.length) + '</p>' +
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
    const f = (v) => v.toFixed(1).replace('.', DEC) + ' s';
    const parts = r ? [['cn', T('Verbindung'), r.conn, 0.05], ['fp', 'Fingerprint', r.fp, 0.1], ['mo', T('Motor'), r.lock, 0.05]].filter((p) => p[2] >= p[3]) : [];
    if (!parts.length) parts.push(['mo', T('Motor'), rt, 0]);   // ohne Aufschlüsselung (z. B. Messung vor einem Neustart): eine Kapsel
    const w = Math.max(10, rt / top * 100);
    return '<span class="evcap" style="width:' + w + '%">' + parts.map((p) => '<i class="' + p[0] + '" style="flex:' + Math.max(p[2], 0.01) + '"></i>').join('') + '</span>' +
      (r ? '<span class="evparts">' + parts.map((p) => '<span class="' + p[0] + '"><i></i>' + p[1] + ' <b>' + f(p[2]) + '</b></span>').join('') +
        (r.conn < 0.05 ? '<span class="was">· ' + T('war verbunden') + '</span>' : '') + '</span>' : '');
  }
  function viewStart() {
    const st0 = txt('text_sensor/Lock Status', '');
    const unpaired = /^[①②]/.test(txt('text_sensor/Einrichtungsstatus'));
    // Seit dem Neustart noch keine Meldung vom Schloss: zuletzt bekannten Zustand zeigen (grau), sonst „Unbekannt“
    const lk = !st0 && S.live && !unpaired ? lastKnown() : null, none = !st0 && S.live && !unpaired && !lk;
    const st = st0 || (lk ? lk.st : '');
    const L = unpaired ? { label: T('Nicht gekoppelt'), cls: 'st-unknown', icon: 'unlock' } :
      none ? { label: T('Unbekannt'), cls: 'st-unknown', icon: 'lockF' } :
      (st ? (LOCK[st] || LOCK.UNKNOWN) : { label: T('Lade …'), cls: 'st-moving', icon: 'spin' });
    const ble = txt('text_sensor/Lock BLE State');
    const eco = /Sparsam/.test(txt('select/Energiemodus'));
    const sub = unpaired ? T('Bitte zuerst das Schloss koppeln') : st === 'MOVING' ? T('Befehl wird ausgeführt') :
      st === 'UNKNOWN' ? T('Position unbekannt (z. B. nach Pairing oder halber Drehung) – einmal Zu oder Auf drücken') :
      has('text_sensor/Bluetooth') ? '' :   // Verbindung zeigt die Kachel "Bluetooth"
      (ble === 'ESTABLISHED' ? T('Verbunden') : (eco ? T('Sparsam – verbindet bei Bedarf') : T('Keine Verbindung ({0})', ble || '–')));
    // Wie aktuell ist der Zustand? Ohne Verbindung und ab 5 min: "Stand: vor … min" mit Knopf zum Abfragen
    // Wie aktuell ist der Zustand? Immer „Stand: vor … min“ mit Aktualisieren; gelb, wenn ohne Verbindung älter als 5 min
    let stand = '';
    const lsT = Date.parse(txt('text_sensor/Letzte Statusmeldung'));
    if (!unpaired && isFinite(lsT)) {
      const m = Math.max(0, Math.floor((Date.now() - lsT) / 60000));
      const age = m < 1 ? T('gerade eben') : m < 60 ? T('vor {0} min', m) : m < 1440 ? T('vor {0} h {1} min', Math.floor(m / 60), m % 60) :
        T('seit {0}', new Date(lsT).toLocaleString(LOC, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }));
      const old = (ble !== 'ESTABLISHED' && m >= 5) || unreachable() || !!lk || none;
      stand = '<div class="hstand"><span class="hchip ' + (old ? 'cold' : 'c' + ({ LOCKED: 'lk', UNLOCKED: 'ul', OPENED: 'op' }[st] || 'n')) + '">' +
        icon('clock', 14) + T('Stand: ') + esc(age) + '</span>' +
        (has('button/Status abfragen') ? btn('press', icon('spin', 14) + T('Aktualisieren'), 'href', 'button/Status abfragen') : '') + '</div>';
    }
    // Schloss: Farbe nach Zustand, Bügel offen bei auf/geöffnet, halb bei unbekannt; beim Motorlauf bleibt er stehen
    // Vor dem ersten echten Zustand (Neuladen): neutral grau und geschlossen, ohne Farbsprung
    // Schloss nicht erreichbar: Zustand ist nur der zuletzt bekannte – grau statt in Zustandsfarbe
    const stale = !unpaired && (!!lk || none || (unreachable() && /^(LOCKED|UNLOCKED|OPENED)$/.test(st)));
    const ls = unpaired ? 'np' : stale ? 'ld' : ({ LOCKED: 'lk', UNLOCKED: 'ul', OPENED: 'op', MOVING: 'mv' }[st] || (st ? 'wr' : 'ld'));
    const pos = unpaired || none ? 'half' : st === 'LOCKED' ? 'closed' : (st === 'UNLOCKED' || st === 'OPENED') ? 'open' : (st === 'MOVING' || !st) ? (S.lockPos || 'closed') : 'half';
    const short = unpaired ? T('Bitte zuerst koppeln') : none ? T('Noch keine Meldung vom Schloss seit dem Neustart') :
      lk ? (lk.t ? T('zuletzt bekannt ({0})', whenTxt(lk.t)) : T('zuletzt bekannt')) : stale ? T('zuletzt bekannt') : st === 'MOVING' ? T('Befehl wird ausgeführt') : st === 'UNKNOWN' ? T('Einmal Zu oder Auf drücken') : '';
    const long = st === 'UNKNOWN' && !unpaired ? T('Position unbekannt – z. B. nach dem Pairing, einer halben Drehung oder wenn der Riegel klemmt.') :
      (sub && !short ? sub : '');
    const lbl = st === 'UNKNOWN' && !unpaired ? T('Unbekannt') : L.label.replace(/ …$/, '');
    // Nach dem Öffnen meldet das Schloss nach ein paar Sekunden wieder „auf“: kleiner Hinweis, bis zur nächsten
    // Schlossaktion oder höchstens 5 min (Zeit aus dem obersten Zu/Auf/Öffnen-Ereignis)
    let opened = '';
    if (st0 === 'UNLOCKED' && !unpaired) {
      const ev = events().find((e) => /^(locked|unlocked|opened)$/.test(e.kind));
      if (ev && ev.kind === 'opened' && ev.time && !ev.day) {
        const now = new Date(), hm = ev.time.split(':');
        const ago = ((now.getHours() * 60 + now.getMinutes()) - (+hm[0] * 60 + +hm[1]) + 1440) % 1440;
        if (ago < 5) opened = '<p class="hopen">' + icon('door', 14) + T('zuletzt geöffnet {0}', ev.time) + '</p>';
      }
    }
    // Nach dem Batteriewechsel (Motorläufe noch 0) fährt das Schloss nicht: Hinweis, es einmal von Hand zu bewegen
    const lastAct = events().find((e) => /^(locked|unlocked|opened)$/.test(e.kind) || (e.kind === 'alert' && /keine Bestätigung|Status unbekannt/.test(e.label)));
    const battHint = !unpaired && has('sensor/Motorläufe') && +val('sensor/Motorläufe', 1) === 0 && lastAct && lastAct.kind === 'alert' ?
      '<div class="knauf">' + icon('alert', 22) + '<div><b>' + T('Schloss fährt nach dem Batteriewechsel nicht?') + '</b><span>' +
      T('Das Schloss einmal von Hand auf- und zuschließen (Schlüssel oder Drehrad). Danach fährt es wieder per App.') + '</span></div></div>' : '';
    const hero = card(
      stand + lockArt(ls, pos) +
      '<div class="nlbl s-' + ls + '"><b>' + esc(lbl) + '</b>' + (short ? '<small>' + esc(short) + '</small>' : '') + '</div>' + opened +
      (long ? '<p class="hnote">' + esc(long) + '</p>' : '') +
      (unpaired ? '' : '<div class="hacts">' +
        btn('lock', icon('lockF', 20) + T('Zu'), 'hp zu' + (st === 'LOCKED' && !stale ? ' on' : '')) +
        btn('unlock', icon('unlock', 20) + T('Auf'), 'hp auf' + (st === 'UNLOCKED' && !stale ? ' on' : '')) +
        (S.confirm === 'open' ? btn('open', icon('door', 20) + T('Wirklich öffnen?'), 'hp op conf') :
          btn('open', icon('door', 20) + T('Öffnen'), 'hp op' + (st === 'OPENED' && !stale ? ' on' : ''))) + '</div>') + battHint +
      (txt('select/Türgriff außen') === 'Türklinke' ? '<p class="note">' + T('Türgriff außen = Türklinke: „Öffnen“ schließt nur auf.') + '</p>' :
        txt('select/Türgriff außen') === 'Knauf' ? '<div class="knauf">' + icon('alert', 22) + '<div><b>' + T('Türgriff außen = Knauf') + '</b><span>' + T('„Öffnen“ und der Finger (Umschalten/Öffnen) ziehen die Falle – die Tür wird komplett geöffnet. „Auf“ schließt nur auf.') + '</span></div></div>' : ''), 'hcard');
    const tiles = [];
    if (has('binary_sensor/Batterie schwach')) {
      const low = on('binary_sensor/Batterie schwach'), un = unreachable() || (S.live && !txt('text_sensor/Lock Status', '') && !/^[①②]/.test(txt('text_sensor/Einrichtungsstatus')));
      tiles.push([T('Batterie'), low ? T('Schwach') : 'OK', un ? 'old' : low ? 'warn' : '', '', un ? T('zuletzt bekannt') : '']);
    }
    if (has('sensor/Schloss Signal')) { const v = Number(val('sensor/Schloss Signal', NaN)); tiles.push([T('Signal'), isFinite(v) ? Math.round(v) + ' dBm' : '–', '']); }
    // Zähler seit dem letzten Batteriewechsel
    const bat = battInfo(), seit = bat && bat.since ? T('seit {0}', new Date(bat.since * 1000).toLocaleDateString(LOC, { day: '2-digit', month: '2-digit' })) + ' · ' + days(bat.since, Date.now() / 1000) : '';
    if (has('sensor/Motorläufe')) tiles.push([T('Motorläufe'), fmtInt(val('sensor/Motorläufe', 0)), 'cnt', 'gear', seit]);
    if (has('sensor/Verbindungsaufbauten')) tiles.push([T('Verbindungen'), fmtInt(val('sensor/Verbindungsaufbauten', 0)), 'cnt', 'link', seit]);
    if (has('select/Energiemodus')) tiles.push([T('Energie'), TF(txt('select/Energiemodus')), '']);
    if (has('text_sensor/Bluetooth')) {   // immer Bluetooth-Symbol, Zustand über Farbe und Text
      const b = txt('text_sensor/Bluetooth');
      const retry = / – neuer Versuch …$/.test(b), b0 = b.replace(/ – neuer Versuch …$/, '');   // Fehler, nächster Versuch läuft
      const c = ({ 'Verbunden': 'g', 'Verbindungsaufbau': 'bl', 'Idle': 'n', 'Schloss nicht gefunden': 'y', 'Verbindungsfehler': 'r' }[b0] || 'n') + (retry ? ' rt' : '');
      const cn = connStats(reactionRows()), slow = cn.n >= 2 && cn.avg > SLOW_CONN_S;   // Ø Verbindung über 6 s (mind. 2 Messungen)
      tiles.push(['Bluetooth', TF(b0) || '–', 'bt ' + c + (slow && !retry ? ' slow' : ''), 'bt',
        retry ? T('neuer Versuch …') : slow ? T('Verbindung langsam – Batterie oder Empfang prüfen') : b === 'Idle' && eco ? T('verbindet bei Bedarf') : '']);
    }
    const tilesHtml = tiles.length ? '<div class="tiles">' + tiles.map((t) => '<div class="tile ' + t[2] + '"><span>' + (t[3] ? icon(t[3], 14) : '') + esc(t[0]) + '</span><b>' + esc(t[1]) + '</b>' +
      (t[4] ? '<small>' + esc(t[4]) + '</small>' : '') + '</div>').join('') + '</div>' : '';
    const ev = events(), rtRows = reactionRows(), rtHead = reactionHead(rtRows), rtMatch = matchReactions(ev, rtRows);
    const f1 = (v) => v.toFixed(1).replace('.', DEC) + ' s';
    const evTop = Math.max(5, ...ev.filter((e) => isFinite(e.rt)).map((e) => e.rt));   // Balkenlänge relativ, mind. 5 s Skala
    const withRt = has('text_sensor/Reaktionszeiten');   // Titel bleibt gleich, auch ohne Messung (z. B. nach Neustart)
    const evHtml = has('text_sensor/Ereignisse') || withRt ? card('<h2 class="hic"><span class="hi">' + icon('stopwatch', 20) + '</span>' + T(withRt ? 'Ereignisse und Reaktionszeit' : 'Ereignisse') + '</h2>' + rtHead +
      (withRt && !rtHead && ev.length ? '<p class="muted small">' + T('Reaktionszeit: noch keine Messung seit dem Start.') + '</p>' : '') +
      (ev.length ? '<ul class="ev evrt">' + ev.map((e, i) => {
        // Liste = Diagramm: jede Bedienung mit Messung bekommt Kapseln mit Anteilen, Handbedienung ✋, sonst nur der Eintrag
        const hand = /von Hand/.test(e.label);
        const pic = e.kind === 'alert' ? 'alert' : /^Zu/.test(e.label) ? 'lockF' : /^Auf/.test(e.label) ? 'unlock' : /^Geöffnet/.test(e.label) ? 'door' :
          e.kind === 'bell' ? 'bell' : e.kind === 'deny' ? 'x' : e.kind === 'ok' ? 'check' : e.kind === 'info' ? 'sliders' : 'alert';
        const head = '<span class="evpic k-' + e.kind + '">' + icon(pic, 16) + '</span><span class="et">' + esc(e.show.replace(/ · (von Hand|by hand)$/, '')) +
          '<small>' + esc((e.day ? e.day + ' ' : '') + e.time) + '</small></span>';
        if (isFinite(e.rt)) return '<li class="w">' + head + '<span class="rtv ' + rtClass(e.rt) + '">' + f1(e.rt) + '</span><span class="wb">' + reactionBar(rtMatch[i], e.rt, evTop) + '</span></li>';
        const side = hand ? '<span class="evhand">' + icon('hand', 15) + T('von Hand') + '</span>' : '';
        return '<li' + (side ? '' : ' class="nobar"') + '>' + head + side + '<span class="rtv"></span></li>'; }).join('') + '</ul>'
        : '<p class="muted">' + T(withRt && !rtHead ? 'Noch keine Ereignisse und Messungen seit dem Start.' : 'Noch keine Ereignisse seit dem Start.') + '</p>')) : '';
    const setup = txt('text_sensor/Einrichtungsstatus');
    const setupHtml = setup && !/^✅/.test(setup) && !/TESTMODUS/.test(setup) ? card('<span class="lbl">' + T('Einrichtung') + '</span><p>' + esc(TF(setup)) + '</p>' +
      (has('button/BLE Pair _Start_') && /^[①②]/.test(setup) ? '<div class="foot">' + btn('pair', T('Jetzt koppeln'), 'b pri') + '</div>' :
        (/User ID/.test(setup) ? '<div class="foot">' + btn('tab', T('Zur Einrichtung'), 'b pri', 'more') + '</div>' : '')), /nicht erreichbar/.test(setup) ? 'warnc' : 'info') : '';
    return '<div class="grid2"><div class="col">' + hero + tilesHtml + setupHtml + '</div><div class="col">' + evHtml + '</div></div>';
  }

  // Zeitfenster als Text: "Mo–Fr 08:00–12:00" bzw. kurz "Mo–Fr 08–12"
  const pad2 = (n) => String(n).padStart(2, '0');
  const hm = (m, short) => { const h = Math.floor(m / 60), mm = m % 60; return pad2(h) + (short && !mm ? '' : ':' + pad2(mm)); };
  function daysTxt(mask) {
    if (mask === 0x7F) return T('täglich');
    const out = [];
    for (let i = 0; i < 7; i++) {
      if (!(mask & (1 << i))) continue;
      let j = i; while (j < 6 && (mask & (1 << (j + 1)))) j++;
      out.push(j - i >= 2 ? DAYS_L[i] + '–' + DAYS_L[j] : (j > i ? DAYS_L[i] + ', ' + DAYS_L[j] : DAYS_L[i]));
      i = j;
    }
    return out.join(', ');
  }
  const winTxt = (w, short) => daysTxt(w.mask) + ' ' + hm(w.from, short) + '–' + hm(w.to, short);
  // Eine Zeile pro Person (zugeklappt); aufgeklappt mit Fingern, Zugangszeiten und Knöpfen
  function personRow(p, accOk, fp) {
    const open = S.fpOpen === p.name, a = p.acc || { blocked: false, wins: [] };
    // Zustand: Farbe des Kürzels + zweite Zeile (darf immer / gesperrt / Zeitfenster)
    const stc = !accOk ? '' : a.blocked ? ' avbl' : a.wins.length ? ' avtm' : '';
    const line = !accOk ? '' : a.blocked ? '<span class="pl pbl">' + T('gesperrt') + '</span>' :
      a.wins.length ? '<span class="pl pwin">' + icon('clock', 12) + a.wins.map((w) => '<span>' + esc(winTxt(w, true)) + '</span>').join(' · ') + '</span>' :
      '<span class="pl pok">' + T('darf immer') + '</span>';
    const ck = 'pb:' + p.name, asking = S.confirm === ck;
    const lk = !accOk ? '' : '<button type="button" class="plk' + (asking ? (a.blocked ? ' cfok' : ' cfbl') : a.blocked ? ' on' : '') + '" data-a="p-block" data-x="' + esc(p.name) + '" aria-label="' +
      esc(a.blocked ? T('{0} freigeben', p.name) : T('{0} sperren', p.name)) + '">' +
      (asking ? (a.blocked ? T('Wirklich freigeben?') : T('Wirklich sperren?')) : icon(a.blocked ? 'lock' : 'unlock', 18)) + '</button>';
    let h = '<div class="prow' + (open ? ' open' : '') + '"><button type="button" class="phd" data-a="p-open" data-x="' + esc(p.name) + '" aria-expanded="' + open + '">' +
      '<span class="av' + stc + '">' + (a.blocked && accOk ? icon('lock', 16) : esc(p.name.slice(0, 2))) + '</span><span class="pn"><span class="pnl"><b>' + esc(p.name) + '</b>' + (fp ? '<span class="pcnt">' : '<span hidden>') +
      esc(fp ? T('{0} Finger', p.fingers.length) : '') + '</span></span>' + line + '</span></button>' + lk +
      '<button type="button" class="pcv" data-a="p-open" data-x="' + esc(p.name) + '" aria-label="' + esc(open ? T('Zuklappen') : T('Aufklappen')) + '">' + icon('chev', 18) + '</button></div>';
    if (open) {
      const asking2 = S.confirm === 'pdel:' + p.name;
      h += '<div class="pexp">' + (!fp ? '' : '<span class="lbl">' + T('Finger') + '</span>' + (p.fingers.length ? '' : '<p class="muted small">' + T('Noch keine Finger angelernt.') + '</p>') + '<div class="chips">' + p.fingers.map((f) =>
        '<button type="button" class="chip" data-a="sheet-finger" data-x="' + esc(p.name + '|' + f.hand + '|' + f.finger + '|' + f.action + '|' + f.slot) + '">' +
        '<b>' + (f.hand ? T('R-') : T('L-')) + FSHORT_L[f.finger] + '</b><span class="badge a' + f.action + '">' + ACT_L[f.action] + '</span><span class="muted">#' + f.slot + '</span></button>').join('') + '</div>') +
        (accOk ? '<span class="lbl">' + T('Zugangszeiten') + '</span>' + (a.wins.length ? '<ul class="wins">' + a.wins.map((w) => '<li>' + icon('clock', 14) + esc(winTxt(w)) + '</li>').join('') + '</ul>' :
          '<p class="muted small">' + T('Keine – darf immer.') + '</p>') + (a.blocked ? '<p class="note">' + T('Person ist gesperrt – sie kann nicht öffnen, bis sie freigegeben wird.') + '</p>' : '') : '') +
        '<div class="pacts">' + (accOk ? btn('sheet-acc', icon('clock', 16) + T('Zeitfenster'), 'b sm', p.name) : '') +
        (fp ? btn('p-addfinger', icon('plus', 16) + T('Finger'), 'b sm', p.name) : '') +
        (has('button/Person umbenennen') ? btn('sheet-person', icon('edit', 16) + T('Umbenennen'), 'b sm', p.name) : '') +
        (p.fingers.length && asking2 ? '<p class="note">' + T('Löscht auch {0} Finger im Sensor.', p.fingers.length) + '</p>' : '') +
        (accOk && (!p.fingers.length || (fp && has('text/Person komplett löschen'))) ? btn('p-del', icon('trash', 16) + (asking2 ? T('Wirklich löschen?') : T('Löschen')), 'b sm' + (asking2 ? ' danger' : ''), p.name) : '') + '</div></div>';
    }
    return h;
  }

  function viewFinger() {
    if (S.wiz) return viewWizard();
    const d = fpData();
    let h = '';
    if (d.fp && on('binary_sensor/Fingerprint gesperrt')) h += card('<div class="rowx"><span>' + T('<b>Fingerprint gesperrt</b> – zu viele Fehlversuche') + '</span>' + btn('press', T('Aufheben'), 'b sm', 'button/Fingerprint Sperre aufheben') + '</div>', 'warnc');
    // Zuordnung im Sensor gefunden (ESP ohne Finger): übernehmen oder verwerfen
    const oraw = d.fp ? txt('text_sensor/Fingerprint: Zuordnung im Sensor', '') : '', odis = oraw[0] === '~';
    const offer = oraw.replace(/^~/, '').split('|');
    if (offer.length === 2 && !odis) h += card('<p>' + T('Im Fingerprint-Sensor ist eine Zuordnung gespeichert: <b>{0} Personen, {1} Finger</b>. Übernehmen?', offer[0], offer[1]) + '</p>' +
      '<p class="muted small">' + T('Gleichnamige Personen werden zusammengeführt. Verwerfen lässt sie im Sensor, bis der erste Finger angelernt wird.') + '</p><div class="rowx">' +
      btn('press', T('Übernehmen'), 'b pri sm', 'button/Zuordnung aus Sensor laden') + btn('press', T('Verwerfen'), 'b sm', 'button/Sensor-Zuordnung verwerfen') + '</div>', 'warnc');
    const sub = !d.ok ? T('Wird geladen …') : T('{0} Personen', d.persons.length) + (d.fp ? ' · ' + T('{0} Finger · noch ca. {1} möglich', d.count, Math.max(0, Math.floor((512 - d.bytes) / 8))) : '');
    h += '<div class="headrow"><div><h2>' + T('Personen') + '</h2><span class="muted">' + esc(sub) + '</span></div>' +
      (d.accOk ? btn('sheet-newp', T('+ Person'), 'b pri') : d.fp ? btn('wiz', T('+ Anlernen'), 'b pri') : '') + '</div>';
    if (d.ok && !d.persons.length) h += card('<p class="muted">' + (d.accOk ? T('Noch keine Personen. Mit „+ Person“ geht es los – danach Finger zuordnen.') : T('Noch keine Finger angelernt. Mit „+ Anlernen“ geht es los.')) + '</p>');
    if (d.persons.length) h += '<div class="card plist">' + d.persons.map((p) => personRow(p, d.accOk, d.fp)).join('') + '</div>';
    if (d.fp) {
      let f = '<div class="rowx"><h3>' + T('Fingerprint') + '</h3>' + (d.accOk ? btn('wiz', icon('plus', 16) + T('Finger anlernen'), 'b sm') : '') + '</div>';
      if (d.unmapped.length) f += '<span class="lbl">' + T('Im Sensor ohne Zuordnung') + '</span><p class="muted small">' + T('Abdrücke, zu denen keine Person gespeichert ist.') + '</p><div class="chips">' +
        d.unmapped.map((s) => '<button type="button" class="chip" data-a="sheet-slot" data-x="' + s + '"><b>' + T('Platz {0}', s) + '</b></button>').join('') + '</div>';
      if (offer.length === 2 && odis) f += '<div class="rowx" style="margin:10px 0 6px"><span class="muted small">' + T('Zuordnung im Sensor: {0} Personen, {1} Finger (nicht übernommen)', offer[0], offer[1]) + '</span>' +
        btn('press', T('Übernehmen'), 'b sm', 'button/Zuordnung aus Sensor laden') + '</div>';
      f += '<span class="lbl">' + T('Letzte Aktion') + '</span><p class="la">' + esc(TF(txt('text_sensor/Fingerprint: Letzte Aktion', '–'))) + '</p>';
      if (has('switch/Fingerprint aktiv')) f += toggle('switch/Fingerprint aktiv', T('Fingerprint aktiv'));
      h += card(f, 'fpcard');
    }
    return h;
  }

  const wizTaken = (w, d) => w.mode !== 'assign' && d.persons.some((p) => p.name === w.person && p.fingers.some((x) => x.hand === w.hand && x.finger === w.finger));
  // Assistent: mode 'enroll' (anlernen) oder 'assign' (vorhandenen Abdruck zuordnen)
  function viewWizard() {
    const w = S.wiz;
    const d = fpData();
    const title = w.mode === 'assign' ? T('Platz {0} zuordnen', w.slot) : T('Finger anlernen');
    const total = 4;
    let body = '';
    if (w.step === 1) {
      body = '<p class="q">' + T('Wer?') + '</p><div class="chips">' + d.persons.map((p) =>
        '<button type="button" class="pick' + (w.person === p.name ? ' sel' : '') + '" data-a="w-person" data-x="' + esc(p.name) + '">' + esc(p.name) + '</button>').join('') + '</div>' +
        '<label class="fld"><span class="lbl">' + T('Neue Person (Kürzel empfohlen, max. 15 Zeichen)') + '</span><input type="text" maxlength="15" data-c="w-newperson" data-k="w-newperson" value="' +
        esc(d.persons.some((p) => p.name === w.person) ? '' : w.person) + '" placeholder="' + T('z. B. Kind2') + '"></label>';
    } else if (w.step === 2) {
      body = '<p class="q">' + T('Welcher Finger?') + '</p><div class="seg">' + HANDS_L.map((h, i) =>
        '<button type="button" class="' + (w.hand === i ? 'sel' : '') + '" data-a="w-hand" data-x="' + i + '">' + h + '</button>').join('') + '</div>' +
        '<div class="chips">' + FING_L.map((f, i) => {
          const taken = d.persons.some((p) => p.name === w.person && p.fingers.some((x) => x.hand === w.hand && x.finger === i));
          return '<button type="button" class="pick' + (taken ? ' taken' : '') + (w.finger === i ? ' sel' : '') + '" data-a="w-finger" data-x="' + i + '">' + (taken ? icon('check', 14) : '') + f + '</button>';
        }).join('') + '</div>' + (wizTaken(w, d) ? '<p class="note">' + T('Dieser Finger ist schon gespeichert. Er wird neu angelernt, der alte Abdruck wird ersetzt. Aktion und Platz bleiben.') + '</p>' : '');
    } else if (w.step === 3) {
      body = '<p class="q">' + T('Was soll der Finger tun?') + '</p><div class="list">' + ACT_L.map((a, i) =>
        '<button type="button" class="opt' + (w.action === i ? ' sel' : '') + '" data-a="w-action" data-x="' + i + '"><b>' + a + '</b><span>' + actionHint(i) + '</span></button>').join('') + '</div>';
    } else if (w.step === 4 && w.mode === 'assign') {
      body = '<div class="live"><div class="ring2 rs-blue">' + icon('finger', 44) + '</div>' +
        '<p><b>' + T('Jetzt den Finger von Platz {0} auflegen', w.slot) + '</b></p>' +
        '<p class="muted">' + T('Am besten vorher „Fingerprint aktiv“ ausschalten, damit am Schloss nichts passiert. „Letzte Aktion“ muss „Platz {0} (ohne Zuordnung)“ zeigen.', w.slot) + '</p>' +
        '<p class="la">' + esc(TF(stripTime(txt('text_sensor/Fingerprint: Letzte Aktion', '–')))) + '</p>' +
        (has('switch/Fingerprint aktiv') ? toggle('switch/Fingerprint aktiv', T('Fingerprint aktiv')) : '') + '</div>';
    } else if (w.step === 4) {
      body = '<div class="sum">' + row(T('Person'), w.person) + row('Finger', HANDS_L[w.hand] + ', ' + FING_L[w.finger]) + row(T('Aktion'), ACT_L[w.action]) + '</div>' +
        (wizTaken(w, d) ? '<p class="note">' + T('Dieser Finger ist schon gespeichert. Er wird neu angelernt, der alte Abdruck wird ersetzt. Aktion und Platz bleiben.') + '</p>' : '') +
        num('number/Anlern-Scans', T('Anzahl Bilder (Kinderfinger: 4)')) +
        '<p class="muted">' + T('Nach dem Start zuerst einmal zur Prüfung auflegen (Ring blau), dann die Bilder (Ring lila).') + '</p>';
    } else {
      body = liveEnroll(w);
    }
    const canNext = (w.step === 1 && w.person) || w.step === 2 || w.step === 3;
    let foot = '';
    if (w.step <= 4) {
      foot = btn(w.step === 1 ? 'w-close' : 'w-back', T(w.step === 1 ? 'Abbrechen' : 'Zurück'), 'b') +
        (w.step < 4 ? btn('w-next', T('Weiter'), 'b pri' + (canNext ? '' : ' dis'), undefined, canNext ? '' : ' aria-disabled="true"') :
          (w.mode === 'assign' ? btn('w-assign', T('Zuordnen'), 'b pri') : btn('w-start', T(wizTaken(w, d) ? 'Neu anlernen' : 'Anlernen starten'), 'b pri')));
    } else {
      foot = w.result ? btn('w-close', T('Fertig'), 'b pri') + (w.result !== 'ok' ? btn('w-retry', T('Nochmal'), 'b') : '') : btn('w-cancel', T('Anlernen abbrechen'), 'b');
    }
    return card('<div class="headrow"><h2>' + title + '</h2><span class="muted">' + T('Schritt {0} von {1}', Math.min(w.step, total), total) + '</span></div>' +
      '<div class="prog"><div style="width:' + (Math.min(w.step, total) / total * 100) + '%"></div></div>' + body + '<div class="foot">' + foot + '</div>', 'wiz');
  }

  // Live-Anzeige während das ESP anlernt – liest "Fingerprint: Letzte Aktion"
  function liveEnroll(w) {
    const msg = stripTime(txt('text_sensor/Fingerprint: Letzte Aktion'));
    const fresh = seq('text_sensor/Fingerprint: Letzte Aktion') > w.seenSeq;
    let phase = 'wait', head = T('Wird gestartet …'), ring = 'rs-blue', pct = 0;
    if (fresh || w.result) {
      let m;
      if (/^Prüfung:/.test(msg)) { phase = 'check'; head = T('Finger einmal zur Prüfung auflegen'); }
      else if (/^Nicht erkannt/.test(msg)) { phase = 'check'; head = T('Nicht erkannt – abheben und noch einmal auflegen'); }
      else if ((m = msg.match(/Bild (\d+) von (\d+)/))) { phase = 'img'; ring = 'rs-purple'; pct = +m[1] / +m[2] * 100; head = /Muster/.test(msg) ? T('Muster wird erstellt …') : T('Bild {0} von {1} ok – abheben, erneut auflegen', m[1], m[2]); }
      else if (/Finger ist neu|Gleicher Finger|^Anlernen:|^Neu anlernen:/.test(msg)) { phase = 'img'; ring = 'rs-purple'; head = T('Finger auflegen (Ring lila)'); }
      else if (/^(⚠️ )?Angelernt/.test(msg)) { w.result = 'ok'; }
      else if (/^Abgebrochen: dieser Finger|^Doppelt:/.test(msg)) { w.result = 'dup'; }
      else if (/^Anlernen abgebrochen/.test(msg)) { w.result = 'cancel'; }
      else if (/fehlgeschlagen|^Kein |^Bitte /.test(msg)) { w.result = 'fail'; }
    }
    if (w.result === 'ok') return '<div class="live"><div class="ring2 rs-ok">' + icon('check', 48) + '</div><p class="hl2">' + T('Angelernt') + '</p><p>' + esc(TF(msg)) + '</p></div>';
    if (w.result) return '<div class="live"><div class="ring2 rs-err">' + icon(w.result === 'cancel' ? 'x' : 'alert', 44) + '</div><p class="hl2">' +
      T(w.result === 'dup' ? 'Schon angelernt' : (w.result === 'cancel' ? 'Abgebrochen' : 'Hat nicht geklappt')) + '</p><p>' + esc(TF(msg)) + '</p></div>';
    return '<div class="live"><div class="ring2 ' + ring + (phase !== 'wait' ? ' pulse' : '') + '">' + icon('finger', 44) + '</div><p class="hl2">' + esc(head) + '</p>' +
      (phase === 'img' ? '<div class="prog"><div style="width:' + pct + '%"></div></div>' : '') +
      '<p class="muted">' + esc(TF(msg) || '…') + '</p></div>';
  }

  function viewSheet() {
    const s = S.sheet;
    if (!s) return '';
    let h = '';
    if (s.type === 'finger') {
      h = '<h2>' + esc(s.person) + ' · ' + HANDS_L[s.hand] + ', ' + FING_L[s.finger] + '</h2><p class="muted">' + T('Speicherplatz {0}', s.slot) + '</p>' +
        '<p class="q">' + T('Aktion') + '</p><div class="list">' + ACT_L.map((a, i) =>
          '<button type="button" class="opt' + (s.action === i ? ' sel' : '') + '" data-a="f-action" data-x="' + i + '"><b>' + a + '</b><span>' + actionHint(i) + '</span></button>').join('') + '</div>' +
        '<div class="foot">' + btn('f-reenroll', T('Neu anlernen'), 'b') +
        (S.confirm === 'del' ? btn('f-delete', T('Wirklich löschen'), 'b danger') : btn('ask-del', T('Löschen'), 'b')) + '</div>';
    } else if (s.type === 'person') {
      h = '<h2>' + esc(T('{0} umbenennen', s.person)) + '</h2><p class="muted">' + T('Finger, Plätze und Aktionen bleiben. Gibt es den neuen Namen schon, werden beide Personen nach Rückfrage zusammengeführt.') + '</p>' +
        '<label class="fld"><span class="lbl">' + T('Neuer Name') + '</span><input type="text" maxlength="15" data-c="p-new" data-k="p-new" value="' + esc(s.newName || '') + '"></label>' +
        '<p class="la">' + esc(TF(stripTime(txt('text_sensor/Fingerprint: Letzte Aktion')))) + '</p>' +
        '<div class="foot">' + btn('p-rename', T(/existiert bereits/.test(txt('text_sensor/Fingerprint: Letzte Aktion')) ? 'Zusammenführen bestätigen' : 'Umbenennen'), 'b pri') + '</div>';
    } else if (s.type === 'sched') {
      h = sheetSched(s);
    } else if (s.type === 'newp') {
      const n = (s.name || '').trim(), d = fpData();
      const err = !n ? '' : /[,|]/.test(n) ? T('Komma und | sind nicht erlaubt.') : d.persons.some((p) => p.name === n) ? T('Diese Person gibt es schon.') : d.free <= 0 ? T('Schon 16 Personen – zuerst eine löschen.') : '';
      h = '<h2>' + T('Neue Person') + '</h2><p class="muted">' + T('Danach kannst du ihr Finger zuordnen und Zugangszeiten festlegen.') + '</p>' +
        '<label class="fld"><span class="lbl">' + T('Name (max. 15 Zeichen)') + '</span><input type="text" maxlength="15" data-c="np-name" data-k="np-name" value="' + esc(s.name || '') + '" placeholder="' + T('z. B. Putzfrau') + '"></label>' +
        (err ? '<p class="note">' + err + '</p>' : '') +
        '<div class="foot"><button type="button" class="b pri" data-a="np-save">' + T('Anlegen') + '</button></div>';
    } else if (s.type === 'acc') {
      h = sheetAcc(s);
    } else if (s.type === 'slot') {
      h = '<h2>' + T('Platz {0}', s.slot) + '</h2><p class="muted">' + T('Im Sensor gespeichert, aber keiner Person zugeordnet.') + '</p>' +
        '<div class="foot">' + btn('s-assign', T('Zuordnen …'), 'b pri') +
        (S.confirm === 'slot' ? btn('s-delete', T('Wirklich löschen'), 'b danger') : btn('ask-slot', T('Löschen'), 'b')) + '</div>';
    }
    return '<div class="scrim" data-a="sheet-close"></div><div class="sheet" role="dialog" aria-modal="true">' +
      '<button type="button" class="ib close" data-a="sheet-close" aria-label="' + T('Schließen') + '">' + icon('x', 20) + '</button>' + h + '</div>';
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
    let h = '<div class="headrow"><h2>' + T('Zeitplan') + '</h2></div>';
    if (has('text_sensor/Zeitplan')) h += '<p class="muted">' + esc(TF(txt('text_sensor/Zeitplan'))) + '</p>';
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
          '<span class="sic warn">' + icon('alert', 20) + '</span><span class="sbad"><b>' + T('Zeitplan {0} ungültig', n) + '</b><small>' + T('„{0}“ – antippen zum Korrigieren', esc(raw)) + '</small></span></button></div>';
        continue;
      }
      const what = T(p.act === 1 ? 'Aufschließen' : 'Zuschließen');
      if (S.confirm === 'sdel' + n) {
        h += '<div class="srow ask"><span class="sq">' + T('Zeitplan {0} löschen?', p.time) + '</span>' + btn('sched-nodel', T('Abbrechen'), 'b sm') + btn('sched-del', T('Löschen'), 'b sm danger', n) + '</div>';
        continue;
      }
      h += '<div class="srow' + (p.on ? '' : ' off') + '"><button type="button" class="smain" data-a="sched-edit" data-x="' + n + '" aria-label="' + esc(T('Zeitplan {0}: {1} – bearbeiten', n, p.time + ' ' + daysText(p.mask, DAYS_L) + ' ' + what)) + '">' +
        '<span class="sic ' + (p.act === 1 ? 'unl' : 'lck') + '">' + icon(p.act === 1 ? 'unlock' : 'lock', 20) + '</span>' +
        '<span class="stime">' + p.time + (p.rdir ? '<small class="srnd">' + RSYM[p.rdir] + p.rmin + ' min</small>' : '') + '</span><span class="sdays" aria-hidden="true">' +
        T('MDMDFSS').split('').map((d, i) => '<span' + (p.mask & (1 << i) ? ' class="on"' : '') + '>' + d + '</span>').join('') + '</span></button>' +
        '<button type="button" class="sw' + (p.on ? ' on' : '') + '" role="switch" aria-checked="' + p.on + '" aria-label="' + T('Zeitplan {0} aktiv', n) + '" data-a="sched-tog" data-x="' + n + '"' + (S.busy ? ' disabled' : '') + '><span></span></button>' +
        '<button type="button" class="sdel" data-a="sched-askdel" data-x="' + n + '" aria-label="' + T('Zeitplan {0} löschen', n) + '"' + (S.busy ? ' disabled' : '') + '>' + icon('trash', 18) + '</button></div>';
    }
    if (!list.length) h += '<p class="muted">' + T('Noch kein Zeitplan angelegt.') + '</p>';
    if (free) h += '<button type="button" class="sadd" data-a="sched-new" data-x="' + firstFree + '">' + T('+ Zeitplan ({0} von {1})', list.length, list.length + free) + '</button>';
    return h + '</div>';
  }
  // Klartext unter der Zufallsauswahl, z. B. "Zuschließen zufällig zwischen 21:50 und 22:10 Uhr …"
  function rndPreview(s) {
    const what = T(s.act === 1 ? 'Aufschließen' : 'Zuschließen');
    if (!s.rdir || !s.time) return T('{0} genau um {1} Uhr.', what, esc(s.time || '–'));
    const [h, m] = s.time.split(':').map(Number), t = h * 60 + m;
    const lo = Math.max(0, t - (s.rdir === 'p' ? 0 : s.rmin)), hi = Math.min(1439, t + (s.rdir === 'm' ? 0 : s.rmin));
    const f = (x) => String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0');
    return T('{0} zufällig zwischen <b>{1}</b> und <b>{2}</b> Uhr, jeden Tag neu ausgewürfelt.', what, f(lo), f(hi));
  }
  // Zugangszeiten einer Person (bis zu 4 Zeitfenster, nicht über Mitternacht)
  function sheetAcc(s) {
    return '<h2>' + esc(T('Zugangszeiten: {0}', s.person)) + '</h2><p class="muted">' +
      T('Nur in diesen Zeiten öffnen die Finger dieser Person. Außerhalb geht nur Zuschließen (und die Klingel). Ohne Zeitfenster: immer.') + '</p>' +
      s.wins.map((w, i) => '<div class="wedit"><div class="days">' + DAYS_L.map((d, j) =>
        '<button type="button" class="' + (w.mask & (1 << j) ? 'sel' : '') + '" data-a="ac-day" data-x="' + i + '|' + j + '" aria-pressed="' + !!(w.mask & (1 << j)) + '">' + d + '</button>').join('') + '</div>' +
        '<div class="wtime"><input type="time" data-c="ac-from" data-x="' + i + '" value="' + hm(w.from) + '" aria-label="' + T('von') + '"><span>' + T('bis') + '</span>' +
        '<input type="time" data-c="ac-to" data-x="' + i + '" value="' + (w.to >= 1440 ? '23:59' : hm(w.to)) + '" aria-label="' + T('bis') + '">' +
        '<button type="button" class="ib" data-a="ac-del" data-x="' + i + '" aria-label="' + T('Zeitfenster löschen') + '">' + icon('trash', 18) + '</button></div>' +
        (!w.mask ? '<p class="note">' + T('Mindestens einen Wochentag wählen.') + '</p>' : !(w.to > w.from) ? '<p class="note">' + T('„bis“ muss nach „von“ liegen (nicht über Mitternacht).') + '</p>' : '') + '</div>').join('') +
      (s.wins.length < 4 ? '<button type="button" class="b sm wadd" data-a="ac-add">' + icon('plus', 16) + T('Zeitfenster hinzufügen') + '</button>' : '<p class="muted small">' + T('Höchstens 4 Zeitfenster.') + '</p>') +
      // nicht deaktivieren: während ein Zeitwähler offen ist, wird nicht neu gezeichnet – geprüft wird beim Speichern
      '<div class="foot"><button type="button" class="b pri" data-a="ac-save">' + T('Speichern') + '</button></div>';
  }

  function sheetSched(s) {
    const days = DAYS_L;
    const pre = [[0x1F, T('Mo–Fr')], [0x60, T('Sa+So')], [0x7F, T('Täglich')]];
    return '<h2>' + T(s.isNew ? 'Zeitplan {0} anlegen' : 'Zeitplan {0} bearbeiten', s.n) + '</h2>' +
      '<input type="time" class="bigtime stbig" data-c="sc-time" data-k="sc-time" value="' + esc(s.time) + '" aria-label="' + T('Uhrzeit') + '">' +
      '<div class="fld"><span class="lbl">' + T('Aktion') + '</span><div class="seg">' +
      [[2, 'lock', T('Zuschließen')], [1, 'unlock', T('Aufschließen')]].map((a) => '<button type="button" class="' + (s.act === a[0] ? 'sel' : '') + '" data-a="sc-act" data-x="' + a[0] + '" aria-pressed="' + (s.act === a[0]) + '">' + icon(a[1], 16) + ' ' + a[2] + '</button>').join('') + '</div></div>' +
      '<div class="fld"><span class="lbl">' + T('Wochentage') + '</span><div class="days">' +
      days.map((d, i) => '<button type="button" class="' + (s.mask & (1 << i) ? 'sel' : '') + '" data-a="sc-day" data-x="' + i + '" aria-pressed="' + !!(s.mask & (1 << i)) + '">' + d + '</button>').join('') + '</div>' +
      '<div class="presets">' + pre.map((p) => '<button type="button" class="chip' + (s.mask === p[0] ? ' sel' : '') + '" data-a="sc-pre" data-x="' + p[0] + '">' + p[1] + '</button>').join('') + '</div></div>' +
      (s.mask ? '' : '<p class="note">' + T('Mindestens einen Wochentag wählen.') + '</p>') +
      '<div class="fld"><span class="lbl">' + T('Zufällige Abweichung') + '</span><div class="seg">' +
      [['', T('Genau')], ['m', T('Früher')], ['p', T('Später')], ['b', T('Beides')]].map((d) => '<button type="button" class="' + (s.rdir === d[0] ? 'sel' : '') + '" data-a="sc-rdir" data-x="' + d[0] + '" aria-pressed="' + (s.rdir === d[0]) + '">' + d[1] + '</button>').join('') + '</div>' +
      (s.rdir ? '<div class="rstep"><button type="button" class="b sm" data-a="sc-rmin" data-x="' + (s.rmin - 1) + '" aria-label="' + T('1 Minute weniger') + '"' + (s.rmin <= 1 ? ' disabled' : '') + '>−</button>' +
        '<label><span>' + RSYM[s.rdir] + '</span><input type="number" inputmode="numeric" min="1" max="60" data-c="sc-rmin" data-k="sc-rmin" value="' + s.rmin + '" aria-label="' + T('Minuten') + '"><span>min</span></label>' +
        '<button type="button" class="b sm" data-a="sc-rmin" data-x="' + (s.rmin + 1) + '" aria-label="' + T('1 Minute mehr') + '"' + (s.rmin >= 60 ? ' disabled' : '') + '>+</button></div>' : '') +
      '<p class="muted small rprev">' + rndPreview(s) + '</p></div>' +
      '<div class="foot">' + (s.isNew ? '' : (S.confirm === 'sched' ? btn('sc-del', T('Wirklich löschen'), 'b danger') : btn('ask-sched', T('Löschen'), 'b'))) +
      '<button type="button" class="b pri" data-a="sc-save"' + (s.mask && s.time && !S.busy ? '' : ' disabled') + '>' + T('Speichern') + '</button></div>';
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
      h += card('<h3>' + T('Einrichtung') + '</h3>' + row('Status', TF(st)) + (has('text_sensor/Pairing-Info') ? row('Pairing', TF(txt('text_sensor/Pairing-Info', '–'))) : '') +
        (uid !== undefined ? '<p class="note">' + T('Die eingestellte User-ID passt nicht zum Pairing.') + '</p><div class="foot">' + btn('fixuid', T('User {0} übernehmen', uid), 'b pri', uid) + '</div>' : '') +
        '<div class="foot">' + btn('pair', T('Schloss koppeln (Pairing)'), 'b' + (/^[①②]/.test(st) ? ' pri' : '')) + '</div>' +
        (has('button/Kopplung entfernen') && !/^①/.test(st) ?
          (S.confirm === 'unpair'
            ? '<p class="note">' + T('Der ESP vergisst Schlüssel und MAC-Adresse und verbindet sich nicht mehr mit dem Schloss. ' +
              'Im Schloss bleibt er als Benutzer angelernt – dort per Eqiva-App (Benutzerverwaltung) oder Werksreset austragen.') + '</p>' +
              '<div class="foot">' + btn('unpair', T('Wirklich entfernen'), 'b danger') + '</div>'
            : '<div class="foot">' + btn('ask-unpair', T('Kopplung entfernen'), 'b') + '</div>') : ''));
    }
    if (has('button/Lock Settings _Apply_')) {
      const many = (S.lsApply || []).filter((t) => Date.now() - t < 15 * 60e3).length >= 2;
      h += card('<h3>' + T('Schlossantrieb einstellen') + '</h3><p class="muted">' + T('Nach einem Werksreset oder Umbau nötig. Das Schloss muss verbunden sein. ' +
        'Alle drei Werte werden zusammen ans Schloss geschickt – falsche Werte vertauschen Auf/Zu oder lassen den Motor lange laufen.') + '</p>' +
        choiceMap('select/Lock Settings Close Direction', T('Schließrichtung'), { Left: T('Links'), Right: T('Rechts') }) +
        '<p class="muted small">' + T('Richtung, in die der Knauf zum Zuschließen gedreht wird (von innen gesehen).') + '</p>' +
        choiceMap('select/Lock Settings Key Position', T('Schlüsselposition'), { Vertical: T('Senkrecht'), Horizontal: T('Waagerecht') }) +
        '<p class="muted small">' + T('Stellung des Schlüssels, in der er sich abziehen lässt.') + '</p>' +
        choiceMap('select/Lock Settings Turns', T('Umdrehungen'), { 1: '1', 2: '2', 3: '3', 4: '4' }) +
        '<p class="muted small">' + T('Volle Umdrehungen von ganz auf bis ganz zu.') + '</p>' +
        '<div class="knauf sm">' + icon('alert', 18) + '<span>' + T('<b>Danach kalibrieren:</b> im eingebauten Zustand einmal über die Tasten am Schloss zu- und wieder ' +
        'aufschließen. Erst dann kennt das Schloss seine Endpunkte wieder.') + '</span></div>' +
        (many ? '<div class="knauf sm">' + icon('alert', 18) + '<span>' + T('<b>Mehrfach übernommen.</b> Das Schloss kann dabei durcheinanderkommen – Werte prüfen, ' +
          'einmal übernehmen und dann über die Tasten am Schloss zu- und aufschließen.') + '</span></div>' : '') +
        '<div class="foot">' + btn('press', T('Am Schloss übernehmen'), 'b pri', 'button/Lock Settings _Apply_') + '</div>');
    }
    return h;
  }
  function viewPair() {
    const w = S.pair;
    const ck = parseCardKey(w.key);
    let body = '', foot = '';
    const uidNow = (txt('text_sensor/Pairing-Info').match(/User (\d+)/) || [])[1];
    if (w.step === 'mode') {
      body = '<p class="q">' + T('Wie soll gekoppelt werden?') + '</p>' +
        '<div class="pick"><b>' + T('Schloss behalten (ohne Reset)') + '</b><span>' + T('Der ESP wird als weiterer Benutzer angelernt. Alles andere im Schloss bleibt: Einstellungen, ' +
        'Eqiva-App auf den Handys, weitere Benutzer. Das Schloss vergibt den nächsten freien Platz (es hat 8, User 0–7).') +
        (uidNow !== undefined ? T(' Bisher gekoppelt: <b>User {0}</b> – dieser Platz bleibt im Schloss belegt, bis er in der Eqiva-App (Benutzerverwaltung) gelöscht wird.', esc(uidNow)) : '') +
        '</span><div class="foot">' + btn('p-keep', T('Ohne Reset koppeln'), 'b pri') + '</div></div>' +
        '<div class="pick"><b>' + T('Schloss zurücksetzen (Werksreset)') + '</b><span>' + T('Für ein gebrauchtes Schloss, wenn alle Plätze belegt sind oder sich das Schloss falsch verhält. ' +
        '<b>Alle Benutzer und Einstellungen im Schloss werden gelöscht</b> – auch die Eqiva-App auf den Handys muss danach neu gekoppelt werden. Die Keycard bleibt gültig.') + '</span>' +
        '<div class="foot">' + btn('p-reset', T('Mit Werksreset'), 'b') + '</div></div>';
      foot = btn('p-close', T('Abbrechen'), 'b');
    } else if (w.step === 'reset') {
      body = '<p class="q">' + T('Werksreset am Schloss') + '</p>' +
        '<ol class="steps"><li>' + T('Batteriedeckel abziehen und <b>eine</b> Batterie herausnehmen.') + '</li>' +
        '<li>' + T('Taste <b>Verriegeln</b> gedrückt halten und dabei die Batterie wieder einsetzen. Halten, bis die LED <b>schnell orange blinkt</b> (ca. 4 s), dann loslassen.') + '</li>' +
        '<li>' + T('<b>Verriegeln</b> erneut ca. 4 s halten, bis die LED <b>grün</b> leuchtet.') + '</li>' +
        '<li>' + T('Das Schloss fährt einmal auf „offen“ und startet neu.') + '</li></ol>' +
        '<div class="knauf sm">' + icon('alert', 18) + '<span>' + T('<b>Nach dem Koppeln:</b> unter „Schlossantrieb einstellen“ Richtung, Schlüsselposition und Umdrehungen ' +
        'übernehmen und danach einmal über die Tasten am Schloss zu- und aufschließen (Kalibrierung).') + '</span></div>';
      foot = btn('p-mode', T('Zurück'), 'b') + btn('p-resetdone', T('Reset erledigt – weiter'), 'b pri');
    } else if (w.step === 0) {
      body = '<p class="q">' + T('Schloss ist bereits gekoppelt') + '</p><div class="sum">' + row('Pairing', TF(txt('text_sensor/Pairing-Info', '–'))) + '</div>' +
        '<p>' + T('Erneut koppeln legt im Schloss einen <b>weiteren Benutzer</b> an (das Schloss hat nur wenige Plätze, User 0–7).') + '</p>' +
        '<p class="muted">' + T('Für ein <b>anderes Schloss</b> vorher „Kopplung entfernen“. Scheitert das neue Pairing, bleibt die bisherige Kopplung erhalten.') + '</p>';
      foot = btn('p-close', T('Abbrechen'), 'b') + btn('p-force', T('Trotzdem koppeln'), 'b pri');
    } else if (w.step === 1) {
      body = '<p class="q">' + T('Card Key eintragen') + '</p>' +
        '<ol class="steps"><li>' + T('QR-Code auf der Keycard mit der Handy-Kamera oder Google Lens scannen.') + '</li><li>' + T('Den Text (beginnt mit <b>M001A…</b>) kopieren.') + '</li><li>' + T('Hier einfügen (lange tippen → Einfügen).') + '</li></ol>' +
        '<label class="fld"><span class="lbl">' + T('QR-Text der Keycard') + '</span><textarea rows="3" data-c="pair-key" data-k="pair-key" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="M001A…">' + esc(w.key) + '</textarea></label>' +
        (ck ? '<div class="sum">' + row(T('MAC-Adresse'), ck.mac) + row(T('Seriennummer'), ck.sn) + '</div>' :
          (w.key.trim() ? '<p class="note">' + T('Das ist kein vollständiger QR-Text – er beginnt mit „M“, enthält ein „K“ an Stelle 14 und ist mindestens 46 Zeichen lang.') + '</p>' : ''));
      foot = btn('p-close', T('Abbrechen'), 'b') + btn('p-next', T('Weiter'), 'b pri' + (ck ? '' : ' dis'), undefined, ck ? '' : ' aria-disabled="true"');
    } else if (w.step === 2) {
      body = '<p class="q">' + T('Schloss in den Pairing-Modus bringen') + '</p>' +
        '<div class="live"><div class="ring2 rs-orange pulse">' + icon('lock', 44) + '</div>' +
        '<p>' + T('Am Schloss die Taste <b>Öffnen</b> ca. <b>5 s</b> halten, bis die LED <b>schnell orange blinkt</b>.') + '</p>' +
        '<p class="muted">' + T('Dann sofort „Pairing starten“ drücken (der Pairing-Modus endet nach kurzer Zeit).') + '</p></div>';
      foot = btn('p-back', T('Zurück'), 'b') + btn('p-start', T('Pairing starten'), 'b pri');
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
        body = '<div class="live"><div class="ring2 rs-ok">' + icon('check', 48) + '</div><p class="hl2">' + T('Gekoppelt') + '</p><p>' + esc(TF(info)) + '</p>' +
          '<p class="muted">' + esc(TF(st)) + '</p>' +
          '<p class="muted small">' + T('Ein neu gekoppeltes Schloss meldet „unbekannt“, bis es sich einmal bewegt hat – dann einmal Zu oder Auf drücken.') + '</p></div>' +
          (w.reset ? '<div class="knauf sm">' + icon('alert', 18) + '<span>' + T('<b>Jetzt noch:</b> „Schlossantrieb einstellen“ (unter Einstellungen) übernehmen und einmal über die Tasten am Schloss zu- und aufschließen.') + '</span></div>' : '') +
          (uid !== undefined ? '<p class="note">' + T('Die eingestellte User-ID passt nicht – bitte übernehmen.') + '</p>' + '<div class="foot">' + btn('fixuid', T('User {0} übernehmen', uid), 'b pri', uid) + '</div>' : '');
        foot = btn('p-close', T('Fertig'), 'b pri');
      } else if (w.result === 'locked') {
        body = '<div class="live"><div class="ring2 rs-err">' + icon('shield', 44) + '</div><p class="hl2">' + T('Pairing gesperrt') + '</p>' +
          '<p>' + T('Koppeln geht erst, wenn für die Web-App Benutzer und Passwort eingerichtet sind.') + '</p></div>';
        foot = btn('p-close', T('Schließen'), 'b pri');
      } else if (w.result === 'timeout') {
        body = '<div class="live"><div class="ring2 rs-err">' + icon('alert', 44) + '</div><p class="hl2">' + T('Pairing nicht bestätigt') + '</p>' +
          '<p>' + T('Vermutlich war der Pairing-Modus schon vorbei. Öffnen-Taste erneut ca. 5 s halten, bis die LED schnell orange blinkt, und <b>sofort</b> „Pairing starten“ drücken. Der ESP sollte nah am Schloss sein.') + '</p>' +
          (w.kept ? '<p class="muted">' + T('Die bisherige Kopplung ist erhalten geblieben.') + '</p>' : '') +
          '<p class="muted">' + esc(TF(st)) + '</p></div>';
        foot = btn('p-close', T('Schließen'), 'b') + btn('p-retry', T('Nochmal versuchen'), 'b pri');
      } else {
        body = '<div class="live"><div class="ring2 pulse">' + icon('spin', 44) + '</div><p class="hl2">' + T('Pairing läuft …') + '</p>' +
          '<p class="muted">' + esc(TF(st) || '…') + '</p><p class="muted small">' + Math.round(age / 1000) + ' s</p></div>';
        foot = has('button/Pairing abbrechen') ? btn('p-cancel', T('Pairing abbrechen'), 'b') : btn('p-close', T('Ausblenden'), 'b');
      }
    }
    const sn = typeof w.step === 'number' ? w.step : 0;
    return card('<div class="headrow"><h2>' + T('Schloss koppeln') + '</h2><span class="muted">' + (sn ? T('Schritt {0} von {1}', sn, 3) : '') + '</span></div>' +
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
    if (!t) return v ? T('Datum in der Zukunft?') : '';
    const d = Math.floor((Date.now() / 1000 - t) / 86400);
    return d <= 0 ? T('= heute') : d === 1 ? T('= vor 1 Tag') : T('= vor {0} Tagen', d);
  }
  function viewBattery() {
    if (!has('button/Batterien gewechselt')) return '';
    const b = battInfo() || { since: 0, motor: 0, conn: 0, hist: [] };
    const now = Date.now() / 1000, low = on('binary_sensor/Batterie schwach');
    const m = has('sensor/Motorläufe') ? val('sensor/Motorläufe', b.motor) : b.motor, c = has('sensor/Verbindungsaufbauten') ? val('sensor/Verbindungsaufbauten', b.conn) : b.conn;
    let h = '<h3>' + T('Batterie') + '</h3>' +
      '<p class="since">' + (b.since ? T('Aktuelle Batterien seit <b>{0}</b> · {1} im Gerät', fmtDate(b.since, true), days(b.since, now)) : T('Gezählt ab dem ersten Start mit Uhrzeit')) +
      (b.note ? ' · <b class="bnote">' + esc(b.note) + '</b>' : '') +
      (has('binary_sensor/Batterie schwach') ? T(' · Zustand ') + '<b class="' + (low ? 'bad' : 'ok') + '">' + (low ? T('schwach') : 'OK') + '</b>' : '') + '</p>';
    if (S.bedit) {
      const e = S.bedit;
      h += '<div class="bedit"><b>' + T('Aktuellen Batteriesatz bearbeiten') + '</b><span class="muted small">' + T('Z. B. wenn die Batterien schon vor dem Update drin waren. Der ESP zählt von diesen Werten aus weiter.') + '</span>' +
        '<label class="fld"><span class="lbl">' + T('Eingelegt am') + '</span><span class="bedate"><input type="date" data-c="be-date" data-k="be-date" value="' + esc(e.date) + '" max="' + isoDay(now) + '">' +
          '<span class="bedays">' + esc(beDaysText(e.date)) + '</span></span></label>' +
        '<label class="fld"><span class="lbl">' + T('Motorläufe bisher') + '</span><input type="number" inputmode="numeric" min="0" step="1" data-c="be-motor" data-k="be-motor" value="' + esc(e.motor) + '"></label>' +
        '<label class="fld"><span class="lbl">' + T('Verbindungen bisher <i>(optional)</i>') + '</span><input type="number" inputmode="numeric" min="0" step="1" data-c="be-conn" data-k="be-conn" value="' + esc(e.conn) +
          '" placeholder="' + esc(T('leer = bleibt bei {0}', fmtInt(c))) + '"></label>' +
        '<label class="fld"><span class="lbl">' + T('Hersteller / Typ <i>(optional)</i>') + '</span><input type="text" maxlength="40" autocomplete="off" data-c="be-note" data-k="be-note" value="' + esc(e.note) +
          '" placeholder="' + esc(T('z. B. Duracell Plus')) + '"></label>' +
        '<div class="foot">' + btn('be-cancel', T('Abbrechen'), 'b') + btn('be-save', T('Speichern'), 'b pri') + '</div></div>';
    } else {
      h += '<div class="bcur"><div><span>' + T('Motorläufe') + '</span><b>' + fmtInt(m) + '</b></div><div><span>' + T('Verbindungen') + '</span><b>' + fmtInt(c) + '</b></div><div><span>' + T('Tage') + '</span><b>' +
        (b.since ? Math.max(0, Math.floor((now - b.since) / 86400)) : '–') + '</b></div></div>';
      h += S.confirm === 'batt' ?
        '<div class="bconf"><b>' + T('Batterien gewechselt?') + '</b><span>' + T('Die Zähler werden auf 0 gesetzt, der jetzige Satz kommt in den Verlauf ({0}{1} Motorläufe · {2} Verbindungen).',
          b.since ? fmtDate(b.since) + '–' + fmtDate(now, true) + ' · ' : '', fmtInt(m), fmtInt(c)) + '</span>' +
          '<label class="fld"><span class="lbl">' + T('Neue Batterien: Hersteller / Typ <i>(optional)</i>') + '</span><input type="text" maxlength="40" autocomplete="off" data-c="bn-note" data-k="bn-note" value="' + esc(S.bnote || '') +
          '" placeholder="' + esc(T('z. B. Duracell Plus')) + '"></label><div class="foot">' + btn('no-batt', T('Abbrechen'), 'b') + btn('batt', T('Ja, gewechselt'), 'b pri') + '</div></div>' :
        '<div class="bfoot">' + btn('ask-batt', icon('battery', 18) + T('Batterien wechseln'), 'b bwide') + btn('be-open', icon('edit', 16) + T('Bearbeiten'), 'b') + '</div>';
    }
    if (b.hist.length) {
      const span = (x) => (x.start ? fmtDate(x.start, x.end && new Date(x.start * 1000).getFullYear() !== new Date(x.end * 1000).getFullYear()) : '?') + ' – ' + fmtDate(x.end, true);
      h += '<h4 class="bh">' + T('Letzte Batteriewechsel') + '</h4><div class="bhist">' + b.hist.map((x, i) => S.confirm === 'bdel' + i ?
        '<div class="ask"><span class="sq">' + T('Wechsel {0} löschen?', esc(span(x))) + '</span>' + btn('batt-nodel', T('Abbrechen'), 'b sm') + btn('batt-del', T('Löschen'), 'b sm danger', i) + '</div>' :
        '<div><span class="bht"><b>' + span(x) + (x.start && x.end ? ' · ' + days(x.start, x.end) : '') + '</b>' + (x.note ? '<span class="bnote">' + esc(x.note) + '</span>' : '') + '<span>' + T('<strong>{0}</strong> Motorläufe · <strong>{1}</strong> Verbindungen', fmtInt(x.motor),
          fmtInt(x.conn)) + '</span></span>' +
          '<button type="button" class="sdel" data-a="batt-askdel" data-x="' + i + '" aria-label="' + esc(T('Batteriewechsel {0} löschen', span(x))) + '"' + (S.busy ? ' disabled' : '') + '>' + icon('trash', 18) + '</button></div>').join('') + '</div>';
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
      battery: b ? { since: b.since, motor: Math.round(Number(val('sensor/Motorläufe', b.motor))), conn: Math.round(Number(val('sensor/Verbindungsaufbauten', b.conn))), hist: b.hist, note: b.note || '' } : null };
  }
  function bkExport() {
    const d = bkCollect(), day = isoDay(Date.now() / 1000);
    const name = (S.title || 'eqiva-smart-lock').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-einstellungen-' + day + '.json';
    const url = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast(T('{0} Einstellungen gesichert (ohne Schlüssel)', Object.keys(d.settings).length));
  }
  // Datei prüfen und Änderungen gegenüber dem jetzigen Stand ermitteln (nur geänderte Werte werden geschickt)
  function bkPrepare(text) {
    let d;
    try { d = JSON.parse(text); } catch (e) { return { err: T('Die Datei ist keine gültige Sicherung (kein JSON).') }; }
    if (!d || d.format !== 'eqiva-smart-lock-settings' || typeof d.settings !== 'object') return { err: T('Die Datei ist keine Sicherung dieser Web-App.') };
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
      st.push(['text/Batterie-Befehl', 'set', { value: 'set|' + b.since + '|' + Math.max(0, Math.round(b.motor || 0)) + '|' + Math.max(0, Math.round(b.conn || 0)) + (b.note !== undefined ? '|' + noteClean(b.note) : '') }]);
      (b.hist || []).slice(0, 10).forEach((x) => { if (x && x.end > 1600000000)
        st.push(['text/Batterie-Befehl', 'set', { value: 'hist|' + (x.start || 0) + '|' + x.end + '|' + Math.max(0, Math.round(x.motor || 0)) + '|' + Math.max(0, Math.round(x.conn || 0)) + (x.note ? '|' + noteClean(x.note) : '') }]); });
    }
    return st;
  }
  function viewBackup() {
    const label = (id) => TF(id.slice(id.indexOf('/') + 1));
    const fmt = (v) => v === true ? T('an') : v === false ? T('aus') : v === '' ? T('(leer)') : TF(String(v));
    let h = '<h3>' + T('Sicherung') + '</h3><p class="muted small">' + T('Exportiert alle Einstellungen, Zeitpläne und den Batterie-Verlauf als Datei – <b>ohne Schlüssel</b> und ohne Kopplung. ' +
      'Mit der Datei lässt sich also keine Tür öffnen. Nach dem Einspielen das Schloss bei Bedarf neu pairen; die Finger bleiben im Sensor gespeichert.') + '</p>';
    const imp = S.imp;
    if (imp && imp.err) {
      h += '<div class="bconf"><b>' + T('Einspielen nicht möglich') + '</b><span>' + esc(imp.err) + '</span><div class="foot">' + btn('imp-cancel', 'OK', 'b') + '</div></div>';
    } else if (imp) {
      const b = imp.battData, other = imp.d.device && S.title && imp.d.device !== S.title;
      h += '<div class="bedit"><b>' + T('Sicherung einspielen?') + '</b><span class="muted small">' + T('Vom ') + esc(new Date(imp.d.exported).toLocaleString(LOC, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })) +
        (imp.d.device ? ' · ' + esc(imp.d.device) : '') + (imp.d.app ? ' · App ' + esc(imp.d.app) : '') + '</span>' +
        (other ? '<div class="knauf sm">' + icon('alert', 18) + '<span>' + T('Die Sicherung stammt von „{0}“, dieses Gerät heißt „{1}“.', esc(imp.d.device), esc(S.title)) + '</span></div>' : '') +
        (imp.changes.length ? '<div class="bkl">' + imp.changes.map((c) => '<div><span>' + esc(label(c.id)) + '</span><span><s>' + esc(fmt(c.cur)) + '</s> → <b>' + esc(fmt(c.v)) + '</b></span></div>').join('') + '</div>' :
          '<span>' + T('Alle Einstellungen sind schon auf diesem Stand.') + '</span>') +
        (b ? '<div class="row"><span>' + T('Batterie-Daten übernehmen') + '<small class="muted">' + T(' seit {0} · {1} Motorläufe · {2} Wechsel', esc(fmtDate(b.since, true)), esc(fmtInt(b.motor)), (b.hist || []).length) + '</small></span>' +
          '<button type="button" class="sw' + (imp.batt ? ' on' : '') + '" role="switch" aria-checked="' + imp.batt + '" aria-label="' + T('Batterie-Daten übernehmen') + '" data-a="imp-batt"><span></span></button></div>' : '') +
        (imp.missing.length ? '<span class="muted small">' + T('{0} Einträge gibt es auf diesem Gerät nicht (z. B. Paket nicht aktiv) – werden übersprungen.', imp.missing.length) + '</span>' : '') +
        '<div class="foot">' + btn('imp-cancel', T('Abbrechen'), 'b') + btn('imp-apply', T('Einspielen'), 'b pri', undefined, (imp.changes.length || (b && imp.batt)) ? '' : ' disabled') + '</div></div>';
    } else {
      h += '<div class="foot">' + btn('bk-export', icon('download', 18) + T('Exportieren'), 'b') + btn('imp-pick', icon('upload', 18) + T('Einspielen'), 'b') + '</div>';
    }
    return card(h);
  }
  // Kleine Flaggen für die Sprachwahl (gezeichnet: Flaggen-Emoji zeigt Windows nicht an)
  const FLAG = {
    de: '<svg class="flag" viewBox="0 0 5 3" aria-hidden="true"><rect width="5" height="1" fill="#000"/><rect y="1" width="5" height="1" fill="#D00"/><rect y="2" width="5" height="1" fill="#FFCE00"/></svg>',
    en: '<svg class="flag" viewBox="0 0 60 30" aria-hidden="true"><clipPath id="eqaUK"><rect width="60" height="30"/></clipPath><g clip-path="url(#eqaUK)"><rect width="60" height="30" fill="#012169"/>' +
      '<path d="M0 0L60 30M60 0L0 30" stroke="#fff" stroke-width="6"/><path d="M0 0L60 30M60 0L0 30" stroke="#C8102E" stroke-width="2"/>' +
      '<path d="M30 0V30M0 15H60" stroke="#fff" stroke-width="10"/><path d="M30 0V30M0 15H60" stroke="#C8102E" stroke-width="6"/></g></svg>'
  };
  // Darstellung auf diesem Gerät (im Browser gespeichert)
  function viewDisplay() {
    const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const hint = T({ auto: reduced ? 'Dein Gerät wünscht weniger Bewegung – die Animationen laufen deshalb langsam.' : 'Normale Geschwindigkeit. Wünscht das Gerät weniger Bewegung, laufen sie langsam statt gar nicht.',
      on: 'Immer normale Geschwindigkeit, auch wenn das Gerät weniger Bewegung wünscht.', slow: 'Etwa ein Drittel der normalen Geschwindigkeit.', off: 'Keine Lichtimpulse und kein Leuchten, der Bügel springt ohne Fahrt.' }[S.anim] || '');
    return card('<h3>' + T('Darstellung auf diesem Gerät') + '</h3>' +
      '<div class="fld"><span class="lbl">' + T('Sprache') + '</span><div class="seg">' +
      [['auto', T('Automatisch ({0})', LANG_BROWSER === 'de' ? 'Deutsch' : 'English')], ['de', FLAG.de + 'Deutsch'], ['en', FLAG.en + 'English']].map((o) =>
        '<button type="button" class="' + (LANG_SET === o[0] ? 'sel' : '') + '" data-a="lang" data-x="' + o[0] + '" aria-pressed="' + (LANG_SET === o[0]) + '">' + o[1] + '</button>').join('') +
      '</div></div>' +
      '<div class="fld"><span class="lbl">' + T('Animationen (Schloss)') + '</span><div class="seg seg4">' +
      ANIM.map((o) => '<button type="button" class="' + (S.anim === o[0] ? 'sel' : '') + '" data-a="anim" data-x="' + o[0] + '" aria-pressed="' + (S.anim === o[0]) + '">' + o[1] + '</button>').join('') +
      '</div></div><p class="muted small">' + esc(hint) + T(' Gilt nur für diesen Browser.') + '</p>');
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
  const LARGE_FROM = '3.9.0', LARGE_KB = 1984, FLASH_GUIDE = GUIDE_URL + (LANG === 'en' ? '#12a-switch-to-the-large-flash-layout-usb' : '#12a-auf-die-große-speicheraufteilung-umstellen-usb');
  function layoutKb() {
    const t = txt('text_sensor/Speicheraufteilung');
    if (/^groß/.test(t)) return LARGE_KB;
    const m = t.match(/(\d+) KB/); return m ? +m[1] : 0;
  }
  const smallFlash = () => { const kb = layoutKb(); return kb > 0 && kb < LARGE_KB; };
  const flashSteps = () => '<ol class="steps"><li>' + T('<b>Sicherung herunterladen</b> (Einstellungen → Sicherung → Exportieren).') + '</li>' +
    '<li>' + T('<b>Einmal per USB flashen</b> mit großer Speicheraufteilung – dabei wird der Speicher des ESP gelöscht.') + '</li>' +
    '<li>' + T('<b>Sicherung einspielen</b> und das Schloss <b>neu anlernen</b> (ohne Werksreset). Den Schlüssel zum Schloss enthält die Sicherung nicht.') + '</li></ol>';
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
    if (!/^[A-Za-z0-9._-]{1,32}$/.test(a.user || '')) return T('Benutzername: 1–32 Zeichen, nur Buchstaben, Ziffern, Punkt, Unterstrich, Minus.');
    if ((a.pass || '').length < 8 || a.pass.length > 64 || /["\\]|[^\x20-\x7E]/.test(a.pass)) return T('Passwort: 8–64 Zeichen, ohne Umlaute, Anführungszeichen und Backslash.');
    if (a.pass !== a.pass2) return T('Die beiden Passwörter sind nicht gleich.');
    return '';
  }
  // Formular Benutzer/Passwort mit Rückmeldung vom ESP; nach Erfolg lädt die Seite neu (Browser fragt dann nach der Anmeldung)
  function accForm(first) {
    const a = S.acc || (S.acc = { user: first ? 'admin' : accUser(), pass: '', pass2: '', first });
    if (a.wait && seq('text_sensor/Zugang Rückmeldung') !== a.seq) {
      const m = reply(); a.wait = 0;
      if (m === 'ok') { a.done = true; a.pass = a.pass2 = ''; setTimeout(() => location.reload(), 1800); } else a.err = TF(m);
    }
    if (a.wait && Date.now() - a.wait > 8000) { a.wait = 0; a.err = T('Keine Rückmeldung vom ESP – bitte nochmal versuchen.'); }
    if (a.done) return '<div class="live"><div class="ring2 rs-ok">' + icon('check', 44) + '</div><p class="hl2">' + T('Zugang gespeichert') + '</p>' +
      '<p class="muted">' + T('Die Seite lädt neu – dann mit Benutzer „{0}“ und dem neuen Passwort anmelden.', esc(a.user)) + '</p></div>';
    const bad = accCheck(a);
    return txInput('acc-user', T('Benutzername'), a.user, 32, 'username') + pwInput('acc-pass', T('Passwort (8–64 Zeichen)'), a.pass, 'new-password') +
      pwInput('acc-pass2', T('Passwort wiederholen'), a.pass2, 'new-password') +
      (a.err ? '<p class="note">' + esc(a.err) + '</p>' : (a.pass && bad ? '<p class="muted small">' + esc(bad) + '</p>' : '')) +
      '<div class="foot">' + (first ? '' : btn('acc-close', T('Abbrechen'), 'b')) + btn('acc-save', T(a.wait ? 'Speichere …' : 'Zugang speichern'), 'b pri' + (bad || a.wait ? ' dis' : ''), undefined, bad || a.wait ? ' aria-disabled="true"' : '') + '</div>';
  }
  // Pflicht: ohne Web-Zugang nur diese Seite (Bedienung, Pairing und Update erst nach dem Einrichten)
  function viewAccessSetup() {
    return '<div class="cards">' + card('<div class="live"><div class="ring2 rs-orange">' + icon('shield', 44) + '</div><p class="hl2">' + T('Zugang einrichten') + '</p>' +
      '<p>' + T('Lege zuerst Benutzername und Passwort für diese Web-App fest. Ohne Zugangsschutz könnte jeder im Netz das Schloss bedienen, ' +
      'den ESP koppeln oder eine fremde Firmware aufspielen – deshalb geht vorher nichts anderes.') + '</p></div>' + accForm(true) +
      '<p class="muted small">' + T('Passwort vergessen? In Home Assistant „Web-Zugangsschutz zurücksetzen“ drücken oder am ESP die BOOT-Taste 10 s halten – danach erscheint wieder diese Seite.') + '</p>', 'wiz') + '</div>';
  }
  function viewAccess() {
    const m = accMode();
    if (!m && !has('text_sensor/WLAN')) return '';
    let h = '<h3>' + T('Zugang und WLAN') + '</h3>';
    if (m === 'yaml') h += row(T('Web-Zugang'), T('aus der Gerätedatei (YAML)')) + '<p class="muted small">' + T('Benutzer und Passwort stehen in der Gerätedatei unter <code>web_server: auth:</code> und werden dort geändert. ' +
      'Ohne diesen Eintrag lassen sie sich hier in der Web-App setzen.') + '</p>';
    else if (m === 'on') {
      h += row(T('Web-Zugang'), T('an · Benutzer {0}', accUser()));
      h += S.acc ? accForm(false) : '<div class="foot">' + btn('acc-open', icon('shield', 18) + T('Benutzer/Passwort ändern'), 'b') + '</div>';
      h += '<p class="muted small">' + T('Passwort vergessen? In Home Assistant „Web-Zugangsschutz zurücksetzen“ oder BOOT-Taste am ESP 10 s halten.') + '</p>';
    }
    if (has('text_sensor/WLAN') && has('text/WLAN setzen')) h += row(T('WLAN'), txt('text_sensor/WLAN', '–') || T('– (Ersatz-WLAN)')) + wifiForm(false);
    return card(h);
  }
  // WLAN-Formular (Einstellungen und Ersteinrichtung): Netzliste, Name, Passwort, Rückmeldung vom ESP
  function wifiForm(first) {
    if (first && !S.wifi) S.wifi = { ssid: '', pass: '' };
    const w = S.wifi;
    if (w && w.wait) {
      const r = seq('text_sensor/Zugang Rückmeldung') !== w.seq ? reply() : '';
      if (r === 'wifi_ok') { S.wifi = null; toast(T('WLAN gewechselt')); }
      else if (r === 'wifi_first') { w.first = true; }
      else if (r === 'wifi_fail') { w.wait = 0; w.err = T('Das neue WLAN war nicht erreichbar – der ESP ist zurück im bisherigen WLAN.'); }
      else if (r && r !== 'wifi_try') { w.wait = 0; w.err = TF(r); }
    }
    const host = txt('text_sensor/Gerätename');
    if (S.wifi && S.wifi.wait && S.wifi.first) return '<div class="live"><div class="ring2 rs-ok">' + icon('wifi', 40) + '</div><p class="hl2">' + T('WLAN „{0}“ gespeichert', esc(w.ssid)) + '</p>' +
      '<p>' + T('Der ESP startet neu und verbindet sich mit deinem WLAN. Das Ersatz-WLAN verschwindet dann – verbinde dein Handy wieder mit deinem WLAN und öffne {0} (oder die IP-Adresse aus der Geräteliste deines Routers).',
        host ? '<b>http://' + esc(host) + '.local/</b>' : T('die Web-App')) + '</p>' +
      '<p class="muted small">' + T('Klappt die Verbindung nicht (falsches Passwort?), ist das Ersatz-WLAN nach etwa 30 s wieder da – dann nochmal versuchen.') + '</p></div>';
    if (S.wifi && S.wifi.wait) return '<div class="live"><div class="ring2 pulse">' + icon('wifi', 40) + '</div><p class="hl2">' + T('Verbinde mit „{0}“ …', esc(w.ssid)) + '</p>' +
      '<p class="muted">' + T('Die Web-App verliert dabei die Verbindung. Im neuen WLAN bekommt der ESP meist eine andere IP-Adresse (siehe Router bzw. Home Assistant). ' +
      'Klappt es nicht, ist er nach etwa einer Minute wieder im bisherigen WLAN.') + '</p></div>';
    if (!S.wifi) return '<div class="foot">' + btn('wf-open', icon('wifi', 18) + T('WLAN wechseln'), 'b') + '</div>';
    const bad = !w.ssid || w.ssid.length > 32 ? T('WLAN-Name fehlt') : (w.pass && (w.pass.length < 8 || w.pass.length > 63) ? T('WLAN-Passwort: 8–63 Zeichen (leer = offenes WLAN)') : '');
    const nets = wifiNets();
    let h = '';
    if (nets.length) h += '<p class="muted small">' + T(first ? 'Gefundene Netze – antippen oder unten den Namen eingeben:' : 'Gefundene Netze (Suche beim letzten Start) – antippen oder unten den Namen eingeben:') + '</p><div class="chips">' +
      nets.slice(0, 12).map(([n, r]) => '<button type="button" class="pick' + (w.ssid === n ? ' sel' : '') + '" data-a="wf-pick" data-x="' + esc(n) + '">' + esc(n) +
        ' <small>' + (r == null ? T('verbunden') : r + ' dBm' + (n === txt('text_sensor/WLAN') ? T(' · verbunden') : '')) + '</small></button>').join('') + '</div>';
    else if (has('text_sensor/WLAN Netze') && first) h += '<p class="muted small">' + T('Noch keine Netze gefunden – „Netze suchen“ tippen oder den Namen unten eingeben.') + '</p>';
    else if (has('text_sensor/WLAN Netze')) h += '<p class="muted small">' + T('Keine Netzliste vorhanden (beim Start wurde nicht gesucht, z. B. mit <code>fast_connect</code>) – Namen bitte eingeben.') + '</p>';
    if (first && has('button/WLAN-Netze suchen')) h += '<div class="foot">' + btn('wf-scan', icon('wifi', 18) + T(S.scanAt && Date.now() - S.scanAt < 8000 ? 'Suche …' : 'Netze suchen'), 'b' + (S.scanAt && Date.now() - S.scanAt < 8000 ? ' dis' : '')) + '</div>' +
      '<p class="muted small">' + T('Während der Suche (einige Sekunden) kann die Verbindung zum Handy kurz hängen.') + '</p>';
    h += txInput('wf-ssid', T('WLAN-Name (SSID)'), w.ssid, 32, 'off') + pwInput('wf-pass', T('WLAN-Passwort'), w.pass, 'off') +
      (w.err ? '<p class="note">' + esc(w.err) + '</p>' : '') +
      (first ? '<p class="muted small">' + T('Groß-/Kleinschreibung beachten. Nach „Speichern“ startet der ESP neu und verbindet sich mit diesem WLAN.') + '</p>'
        : '<p class="muted small">' + T('Groß-/Kleinschreibung beachten. Bei eigenen Builds mit WLAN in der YAML gilt das neue WLAN bis zum nächsten Install mit geänderter Konfiguration – dauerhaft in der <code>secrets.yaml</code> ändern.') + '</p>') +
      '<div class="foot">' + (first ? '' : btn('wf-close', T('Abbrechen'), 'b')) + btn('wf-save', T(first ? 'Speichern und verbinden' : 'Verbinden'), 'b pri' + (bad ? ' dis' : ''), undefined, bad ? ' aria-disabled="true"' : '') + '</div>';
    return h;
  }
  // Hardware (Fingerprint, Status-LED) – im fertigen Image ab Werk aus
  const fpOff = () => has('switch/Fingerprint angeschlossen') && !on('switch/Fingerprint angeschlossen');
  function hwRows() {
    let h = '';
    if (has('switch/Fingerprint angeschlossen')) h += toggle('switch/Fingerprint angeschlossen', T('Fingerprint (R503) angeschlossen')) +
      '<p class="muted small">' + T('Aus: Der Sensor wird nicht abgefragt, der Bereich Fingerprint ist ausgeblendet. War der Sensor beim Start nicht angeschlossen, startet der ESP beim Einschalten neu.') + '</p>';
    if (has('switch/Status-LED vorhanden')) h += toggle('switch/Status-LED vorhanden', T('Status-LED (WS2812) vorhanden')) +
      '<p class="muted small">' + T('Nur einschalten, wenn am LED-Pin eine WS2812 hängt – viele C3-Boards haben keine.') + '</p>';
    return h;
  }
  function viewHardware() { const h = hwRows(); return h ? card('<h3>' + T('Hardware') + '</h3>' + h) : ''; }
  // Home Assistant: Zustand der API-Verbindung, im fertigen Image mit Schalter
  function haRows() {
    let h = '';
    if (has('text_sensor/Home Assistant')) h += row('Home Assistant', TF(txt('text_sensor/Home Assistant', '–')));
    if (has('switch/Home Assistant verwenden') && S.confirm === 'ha-off') h += '<div class="knauf sm">' + icon('alert', 18) + '<span>' + T('<b>Kopplung mit Home Assistant löschen?</b> ' +
      'Der ESP löscht den Schlüssel von Home Assistant und startet neu. Danach nimmt er keine HA-Verbindung mehr an – in HA erscheint das Gerät als „nicht verfügbar“ (dort löschen). ' +
      'Später wieder einschalten: neu in HA hinzufügen.') + '</span></div><div class="foot">' + btn('ha-cancel', T('Abbrechen'), 'b') + btn('ha-off', T('Kopplung löschen'), 'b danger') + '</div>';
    else if (has('switch/Home Assistant verwenden')) h += toggle('switch/Home Assistant verwenden', T('Home Assistant verwenden')) +
      '<p class="muted small">' + T('An: In Home Assistant unter Geräte &amp; Dienste → ESPHome hinzufügen (wird meist automatisch gefunden). HA übergibt dabei den Schlüssel, danach ist die Verbindung ' +
      'verschlüsselt. Möglich in den ersten 30 Minuten nach dem Start, sonst ESP neu starten. Aus: Ohne Schlüssel nimmt die HA-Schnittstelle keine Verbindung an – Bedienung nur hier in der Web-App. ' +
      'War HA schon hinzugefügt, kommt nur dieses HA mit seinem Schlüssel herein (zum Trennen in HA löschen).') + '</p>';
    return h;
  }
  function viewHa() { const h = haRows(); return h ? card('<h3>Home Assistant</h3>' + h) : ''; }
  // Ersteinrichtung im Ersatz-WLAN (noch kein WLAN verbunden): Hardware, Home Assistant, dann WLAN (startet neu)
  const apMode = () => has('text/WLAN setzen') && has('text_sensor/WLAN') && !txt('text_sensor/WLAN') && !S.setupSkip;
  function viewFirstSetup() {
    const hw = hwRows(), ha = haRows();
    let h = '<div class="cards">' + card('<div class="live"><div class="ring2 rs-blue">' + icon('wifi', 44) + '</div><p class="hl2">' + T('Einrichtung') + '</p>' +
      '<p>' + T('Der ESP ist noch mit keinem WLAN verbunden. Stell zuerst die Hardware ein, dann verbinde ihn mit deinem WLAN.') + '</p></div>', 'wiz');
    if (hw) h += card('<h3>1. ' + T('Hardware') + '</h3>' + hw);
    if (ha) h += card('<h3>' + (hw ? '2' : '1') + '. Home Assistant</h3>' + ha);
    h += card('<h3>' + (1 + !!hw + !!ha) + '. ' + T('WLAN') + '</h3>' + wifiForm(true));
    h += '<div class="links">' + btn('setup-skip', T('Später – erst die Web-App ansehen'), 'b lnk') + '</div>';
    return h + '</div>';
  }
  // Firmware-Update per Datei (.ota.bin), Weg über den Browser: Release herunterladen, hier hochladen
  function viewUpdate() {
    const fw = txt('text_sensor/Konfiguration Version'), u = S.upd || {};
    const newer = !!(fw && S.latest && /^\d+\.\d+\.\d+$/.test(fw) && vcmp(S.latest, fw) > 0);
    let h = '<h3>' + T('Firmware-Update') + '</h3>' + row(T('Installiert'), fw ? 'v' + fw : '–') + row(T('Neueste Version'), S.latest ? 'v' + S.latest : T('unbekannt (kein Internet?)'));
    if (smallFlash()) h += '<div class="knauf sm">' + icon('alert', 18) + '<span>' + T('Standard-Speicheraufteilung ({0} KB): Ab v{1} passt die Firmware nicht mehr – Update per Datei geht dann nicht. Einmalig per USB umstellen:', layoutKb(), LARGE_FROM) + '</span></div>' + flashSteps() +
      '<div class="foot"><a class="b lnk" href="' + FLASH_GUIDE + '" target="_blank" rel="noopener">' + icon('book', 18) + T('Anleitung: per USB umstellen') + '</a></div>';
    const img = has('switch/Home Assistant verwenden');   // nur im fertigen Image; eigene Builds aktualisiert man im ESPHome Builder
    if (newer) h += S.latestOta && img
      ? '<p class="note">' + T('Neue Version v{0}: Datei herunterladen und unten hochladen.', esc(S.latest)) + '</p><div class="foot"><a class="b lnk" href="' + esc(S.latestOta) + '" rel="noopener">' + icon('download', 18) + T('v{0} herunterladen (.ota.bin)', esc(S.latest)) + '</a></div>'
      : '<p class="muted small">' + T('Neue Version v{0} verfügbar.', esc(S.latest)) + '</p>';
    if (!img && u.state !== 'run' && u.state !== 'ok' && !u.rel) h += '<div class="knauf sm">' + icon('alert', 18) + '<span><b>' + T('Eigener Build') + '</b>' +
      T('Im ESPHome Builder „Install“ drücken. Die .ota.bin aus dem Release ist das fertige Image und würde deinen Build ersetzen – hier nicht hochladen.') + '</span></div>';
    if (u.state === 'run') h += '<div class="live"><div class="ring2 pulse">' + icon('upload', 40) + '</div><p class="hl2">' + T('Lade hoch … {0} %', u.pct || 0) + '</p>' +
      '<div class="prog"><div style="width:' + (u.pct || 0) + '%"></div></div><p class="muted small">' + T('Seite offen lassen, ESP nicht vom Strom trennen.') + '</p></div>';
    else if (u.state === 'ok') h += '<div class="live"><div class="ring2 rs-ok">' + icon('check', 44) + '</div><p class="hl2">' + T('Update erfolgreich') + '</p><p class="muted">' + T('Der ESP startet neu, die Seite verbindet sich danach von selbst.') + '</p></div>';
    else {
      h += (u.msg ? '<div class="knauf sm">' + icon('alert', 18) + '<span>' + esc(u.msg) + '</span></div>' : '') +
        (u.name ? row(T('Datei'), u.name) : '') +
        '<div class="foot">' + btn('up-pick', icon('upload', 18) + T('Datei wählen'), 'b') + (u.file ? btn('up-go', T('Hochladen und installieren'), 'b pri') : '') + '</div>' +
        (img ? '<p class="muted small">' + T('Nur die <b>.ota.bin</b> für dieses Gerät verwenden (nicht die .factory.bin). Einstellungen, Kopplung und Finger bleiben erhalten.') + '</p>' : '');
    }
    return card(h);
  }
  async function upPick(f) {
    const u = S.upd = { name: f.name, file: null, msg: '' };
    if (!has('switch/Home Assistant verwenden') && /^eqiva-smart-lock-c3-.*\.ota\.bin$/i.test(f.name)) { u.rel = true;
      u.msg = T('Das ist das fertige Release-Image (eqiva-smart-lock-c3-….ota.bin). Auf einem eigenen Build würde es eigene YAML, WLAN und API-Schlüssel ersetzen – nicht hochgeladen.'); }
    else if (/factory/i.test(f.name)) u.msg = T('Das ist eine .factory.bin – für das Update die .ota.bin nehmen.');
    else if (!/\.bin$/i.test(f.name) || f.size < 100000 || f.size > LARGE_KB * 1024) u.msg = T('Das ist keine passende Firmware-Datei (.ota.bin, höchstens {0} KB).', LARGE_KB);
    else if (layoutKb() && f.size > layoutKb() * 1024) u.msg = T('Die Datei ({0} KB) ist zu groß für die Speicheraufteilung dieses Geräts ({1} KB). Erst einmalig per USB auf die große Aufteilung umstellen – vorher Sicherung herunterladen, danach neu anlernen (Anleitung Abschnitt 12a).',
      Math.ceil(f.size / 1024), layoutKb());
    else {
      const b = new Uint8Array(await f.slice(0, 1).arrayBuffer());
      if (b[0] !== 0xE9) u.msg = T('Die Datei ist keine ESP32-Firmware.'); else u.file = f;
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
    x.onload = () => { if (x.status === 200 && /Success/i.test(x.responseText)) { u.state = 'ok'; u.file = null; } else { u.state = ''; u.msg = T('Update fehlgeschlagen ({0}).', x.responseText || 'HTTP ' + x.status); } draw(); };
    x.onerror = () => { u.state = ''; u.msg = T('Verbindung beim Hochladen abgebrochen.'); draw(); };
    x.send(fd);
  }

  function viewMore() {
    if (S.pair) return viewPair();
    const grp = (title, items) => { const inner = items.filter(Boolean).join(''); return inner ? card('<h3>' + title + '</h3>' + inner) : ''; };
    let h = '<h2>' + T('Einstellungen') + '</h2><div class="cards cmas">';
    h += viewSetup();
    h += viewAccess();
    h += viewHardware();
    h += viewHa();
    if (has('switch/Simulation: Schloss erreichbar')) h += grp(T('Testmodus (Simulation)'), [toggle('switch/Simulation: Schloss erreichbar', T('Schloss erreichbar')),
      num('number/Simulation: Fahrzeit', T('Fahrzeit')), has('button/Simulation: von Hand drehen') ? '<div class="foot">' + btn('press', T('Von Hand drehen'), 'b', 'button/Simulation: von Hand drehen') + '</div>' : '']);
    const EM = { 'Schnell': 'Dauerverbindung – das Schloss reagiert sofort. Höchster Batterieverbrauch im Schloss.',
      'Ausgewogen': 'Dauerverbindung mit längerem Abstand – etwas langsamer, spart Batterie.',
      'Sparsam': 'Verbindet nur bei Bedarf – der erste Befehl dauert ca. 3–5 s, weil erst die Verbindung aufgebaut wird. Handbedienung sieht der ESP erst bei der nächsten Statusabfrage.' };
    const emHint = EM[txt('select/Energiemodus')] ? '<p class="muted small">' + T(EM[txt('select/Energiemodus')]) + '</p>' : '';
    const scHint = has('select/Zustandsfarben') ? '<p class="muted small">' + T('Farben für verriegelt und aufgeschlossen in der App, an der Status-LED und am Fingerprint-Ring. Grün und Rot für gut und schlecht (z. B. Reaktionszeit, Bluetooth) bleiben.') + '</p>' : '';
    const rm = txt('select/Bei Fehlversuch wiederholen');
    const retryUi = !has('select/Bei Fehlversuch wiederholen') ? '' : choice('select/Bei Fehlversuch wiederholen', T('Bei Fehlversuch wiederholen')) +
      (rm && rm !== 'Aus' ? num('number/Wiederholung: Pause', T('Pause vor Wiederholung')) : '') +
      '<p class="muted small">' + T('Endet ein Fahrversuch bei „unbekannt“ (typisch bei schwachen Batterien), sendet der ESP „Auf“ oder „Zu“ nach der Pause noch einmal. Jeder Versuch kostet Batterie – nach dem Batteriewechsel besser wieder auf „Aus“ stellen.') + '</p>';
    h += grp(T('Schloss'), [choice('select/Energiemodus', T('Energiemodus')), emHint, choice('select/Zustandsfarben', T('Zustandsfarben')), scHint, choice('select/Türgriff außen', T('Türgriff außen')),
      (!has('select/Türgriff außen') ? '' : knauf() ? '<div class="knauf sm">' + icon('alert', 18) + '<span>' + T('„Öffnen“ und „Umschalten“ per Finger ziehen die Falle. Der Motor dreht über „auf“ hinaus, bis die Tür frei ist – ohne eingebautes Schloss läuft er dabei lange.') + '</span></div>' :
        '<p class="muted small">' + T('„Öffnen“ und „Umschalten“ schließen nur auf, die Klinke drückt man selbst.') + '</p>'),
      retryUi,
      num('number/Ausgewogen: Verbindungsabstand', T('Ausgewogen: Abstand')), num('number/Sparsam: Trennen nach Leerlauf', T('Sparsam: trennen nach')),
      num('number/Sparsam: Status-Abfrage alle', T('Sparsam: Status alle'))]);
    h += viewBattery();
    h += viewDisplay();
    if (!fpOff()) h += grp('Fingerprint', [choice('select/Standard-Aktion (Finger ohne Zuordnung)', T('Standard-Aktion')), toggle('switch/Klingel bei unbekanntem Finger', T('Klingel bei unbekanntem Finger')),
      toggle('switch/Bei Berührung vorab verbinden', T('Bei Berührung vorab verbinden (Sparmodus)')),
      has('switch/Bei Berührung vorab verbinden') ? '<p class="muted small">' + T('Baut schon beim Auflegen die Verbindung zum Schloss auf – der Befehl geht dann schneller raus. Höchstens einmal pro Minute.') + '</p>' : '',
      choice('select/Klingel-Anzeige', T('Klingel-Anzeige')), num('number/Klingel-Verzögerung', T('Klingel-Verzögerung')), num('number/Klingel-Pause', T('Klingel-Pause')),
      toggle('switch/Ring-Anzeige bei Bedienung ohne Finger', T('Ring bei Bedienung ohne Finger')), num('number/Max. Fehlversuche', T('Max. Fehlversuche')),
      num('number/Sperrzeit nach Fehlversuchen', T('Sperrzeit')), num('number/Min. Übereinstimmung', T('Min. Übereinstimmung')),
      num('number/Scan-Pause nach Aktion', T('Scan-Pause nach Aktion')), num('number/Anlern-Scans', T('Anlern-Scans'))]);
    if (!fpOff()) h += grp(T('Sabotage-Erkennung'), ['Sensor antwortet nicht', 'Belegung verändert', 'Fremder Sensor', 'Unmöglicher Treffer', 'Berührungsleitung dauerhaft',
      'Alarm bei Fehlversuch-Sperre'].map((n) => toggle('switch/Sabotage: ' + n, T(n))).concat([toggle('switch/Bei Sabotage Fingerprint sperren', T('Bei Sabotage Fingerprint sperren')),
      num('number/Sabotage-Prüfintervall', T('Prüfintervall')), num('number/Max. Berührungsdauer', T('Max. Berührungsdauer'))]));
    const diag = [];
    const add = (id, label, f) => { if (!has(id)) return; const v = val(id, null); diag.push(row(label, f && v !== null && isFinite(Number(v)) ? f(v) : (TF(txt(id)) || '–'))); };
    diag.push(row('App', APP_VERSION));
    add('text_sensor/Konfiguration Version', 'Firmware');
    add('text_sensor/ESPHome Version', 'ESPHome');
    add('text_sensor/Speicheraufteilung', T('Speicheraufteilung'));
    add('text_sensor/Lock BLE State', 'Bluetooth');
    add('sensor/Schloss Signal', T('Schloss Signal'), (v) => Math.round(v) + ' dBm');
    add('sensor/WLAN Signal', T('WLAN Signal'), (v) => Math.round(v) + ' dBm');
    add('sensor/ESP Temperatur', T('ESP Temperatur'), (v) => (+v).toFixed(1).replace('.', DEC) + ' °C');
    add('sensor/Uptime', T('Laufzeit'), (v) => { v = +v; const d = Math.floor(v / 86400), hh = Math.floor(v % 86400 / 3600), mm = Math.floor(v % 3600 / 60); return (d ? d + T(' T ') : '') + hh + ' h ' + mm + ' min'; });
    add('text_sensor/Pairing-Info', 'Pairing');
    add('sensor/Fingerabdrücke gespeichert', T('Fingerabdrücke'), (v) => Math.round(v));
    h += viewBackup();
    h += viewUpdate();
    h += card('<h3>' + T('Diagnose') + '</h3>' + diag.join(''));
    h += '<div class="links"><a class="b lnk" href="' + GUIDE_URL + '" target="_blank" rel="noopener">' + icon('book', 18) + T('Anleitung') + '</a>' +
      btn('expert', icon('table', 18) + T('Expertenansicht'), 'b lnk') + '</div>';
    if (has('button/ESP Restart')) h += card('<h3>ESP</h3><p class="muted">' + T('Startet den ESP neu (ca. 15 s). Einstellungen und Finger bleiben erhalten.') + '</p><div class="foot">' +
      (S.confirm === 'restart' ? btn('restart', T('Wirklich neu starten'), 'b danger') : btn('ask-restart', T('ESP neu starten'), 'b')) + '</div>');
    h += '<p class="muted small">' + T('BLE-Einstellungen von Hand und Log-Stufe: Expertenansicht (ESPHome-Tabelle, braucht Internet).') + '</p>';
    return headIcons(h) + '</div>';
  }

  // Symbole vor den Kartenüberschriften im Einstellungs-Tab (Zuordnung über den deutschen Titel)
  const HEAD_IC = { 'Einrichtung': 'link', 'Schlossantrieb einstellen': 'cog', 'Batterie': 'battery', 'Zugang und WLAN': 'wifiLock', 'Hardware': 'chip',
    'Home Assistant': 'homeWifi', 'Firmware-Update': 'cloudUp', 'Sicherung': 'save', 'Darstellung auf diesem Gerät': 'palette', 'Testmodus (Simulation)': 'flask',
    'Schloss': 'keyhole', 'Fingerprint': 'fingerDot', 'Sabotage-Erkennung': 'shieldAlert', 'Diagnose': 'stetho', 'ESP': 'power', 'Schloss koppeln': 'bt' };
  const HEAD_MAP = {}; Object.keys(HEAD_IC).forEach((k) => { HEAD_MAP[T(k)] = HEAD_IC[k]; });
  function headIcons(h) {
    return h.replace(/<h3>([^<]+)<\/h3>/g, (m, t) => HEAD_MAP[t] ? '<h3 class="hic"><span class="hi">' + icon(HEAD_MAP[t], 20) + '</span>' + t + '</h3>' : m);
  }

  // ---------------------------------------------------------------- Gesamtseite
  function tabs() {
    const t = [['start', 'lock', T('Schloss')]];
    if (has('text_sensor/Personen')) t.push(['finger', 'users', T('Personen')]);
    else if (has('text_sensor/Fingerprint: Letzte Aktion') && !fpOff()) t.push(['finger', 'finger', 'Fingerprint']);
    if (has('text/Zeitplan 1')) t.push(['plan', 'clock', T('Zeitplan')]);
    t.push(['more', 'sliders', T('Einstellungen')]);
    return t;
  }

  function page() {
    const TB = tabs();
    // Weitere Bereiche (Fingerprint, Zeitplan) gibt es erst, wenn der ESP seine Entitäten geliefert hat: bis dahin
    // nur anzeigen, den gemerkten Bereich aber nicht verwerfen (sonst landet man nach dem Neuladen immer auf „Schloss“).
    const known = TB.some((x) => x[0] === S.tab);
    if (!known && Object.keys(E).length) S.tab = 'start';
    const cur = known ? S.tab : 'start';
    ssave('eqa-tab', S.tab);
    const nav = TB.map((x) => '<button type="button" class="' + (cur === x[0] ? 'act' : '') + '" data-a="tab" data-x="' + x[0] + '"' + (cur === x[0] ? ' aria-current="page"' : '') + '>' +
      icon(x[1], 22) + '<span>' + x[2] + '</span></button>').join('');
    const fw = txt('text_sensor/Konfiguration Version');
    // Noch keine echten Werte: mit gemerktem Stand abgedunkelt + Hinweis, sonst (nach 0,5 s) die Karte "Verbinde mit dem ESP"
    const waiting = !S.live && !S.cached;
    const conn = S.conn === 'lost' ? '<div class="ban warn">' + T('Verbindung zum ESP unterbrochen – verbinde neu …') + '</div>' : '';
    const stale = !S.live && S.cached ? '<div class="stale-chip"><span>' + icon('spin', 13) + T('Stand von vorhin · aktualisiere …') + '</span></div>' : '';
    const sab = on('binary_sensor/Fingerprint Sabotage') ? '<div class="ban sab">' + icon('alert', 22) + '<div><b>' + T('Sabotage-Alarm') + '</b><span>' +
      esc(TF(stripTime(txt('text_sensor/Fingerprint: Letzte Aktion')).replace(/^⚠️ /, ''))) + '</span></div>' + btn('press', T('Quittieren'), 'b ghost', 'button/Sabotage quittieren') + '</div>' : '';
    const ver = fw && fw !== APP_VERSION ? '<div class="ban warn">' + T('Firmware v{0} – App v{1}: Dateien passen nicht zusammen.', esc(fw), APP_VERSION) + '</div>' : '';
    const fl = smallFlash() && accMode() !== 'off' && !S.flashHide ? '<div class="ban info">' + icon('alert', 22) + '<div><b>' + T('Ab v{0} ist die große Speicheraufteilung nötig', LARGE_FROM) +
      '</b><span>' + T('Dieses Gerät hat noch die Standard-Aufteilung ({0} KB). Einmalig per USB umstellen – vorher Sicherung herunterladen, danach neu anlernen.', layoutKb()) + '</span>' +
      '<span class="bbtn">' + btn('bk-export', icon('download', 16) + T('Sicherung'), 'b ghost') + '<a class="b ghost" href="' + FLASH_GUIDE + '" target="_blank" rel="noopener">' + icon('book', 16) + T('Anleitung') + '</a>' +
      btn('flash-hide', T('Ausblenden'), 'b ghost') + '</span></div></div>' : '';
    const sim = has('switch/Simulation: Schloss erreichbar') ? '<span class="pill sim">' + T('Testmodus') + '</span>' : '';
    const views = { start: viewStart, finger: viewFinger, plan: viewPlan, more: viewMore };
    // Kopfzeile: Schloss-Symbol und Zustand links, Darstellung und Uhrzeit des ESP rechts
    const lst = txt('text_sensor/Lock Status', ''), unp = /^[①②]/.test(txt('text_sensor/Einrichtungsstatus'));
    const hlk = !lst && S.live && !unp ? lastKnown() : null;
    const LS = waiting ? { label: T('Verbinde …'), icon: 'spin' } : unp ? { label: T('Nicht gekoppelt'), icon: 'unlock' } :
      hlk ? LOCK[hlk.st] : !lst && S.live ? { label: T('Unbekannt'), icon: 'lockF' } : (LOCK[lst] || (lst ? LOCK.UNKNOWN : { label: T('Lade …'), icon: 'spin' }));
    const sk = waiting ? 'nt' : unp ? 'wr' : !lst && S.live ? 'nt' : unreachable() && /^(LOCKED|UNLOCKED|OPENED)$/.test(lst) ? 'nt' : ({ LOCKED: 'lk', UNLOCKED: 'ul', OPENED: 'op', MOVING: 'mv' }[lst] || (lst ? 'wr' : 'mv'));
    // Versions-Chip: Firmware-Version, Link zur Release-Übersicht; leuchtet, wenn es eine neuere Release gibt
    const newer = !!(fw && S.latest && /^\d+\.\d+\.\d+$/.test(fw) && vcmp(S.latest, fw) > 0);
    const verChip = fw ? '<a class="hver' + (newer ? ' new' : '') + '" href="' + RELEASES_URL + '" target="_blank" rel="noopener" title="' +
      (newer ? T('Neue Version v{0} verfügbar', esc(S.latest)) : T('Releases auf GitHub')) + '">v' + esc(fw) + (newer ? '<i></i>' : '') + icon('ext', 11) + '</a>' : '';
    const TH = [['auto', 'auto', T('Darstellung automatisch')], ['light', 'sun', T('Hell')], ['dark', 'moon', T('Dunkel')]];
    const seg = '<div class="hseg" role="group" aria-label="' + T('Darstellung') + '">' + TH.map((t) => '<button type="button" class="' + (S.theme === t[0] ? 'sel' : '') +
      '" data-a="theme" data-x="' + t[0] + '" aria-label="' + t[2] + '" aria-pressed="' + (S.theme === t[0]) + '">' + icon(t[1], 17) + '</button>').join('') + '</div>';
    let clock = '';
    if (has('text_sensor/ESP Uhrzeit')) {
      const tm = txt('text_sensor/ESP Uhrzeit'), ok = /^\d\d:\d\d$/.test(tm);
      clock = '<span class="hclock' + (ok ? '' : ' bad') + '" title="' + T(ok ? 'Uhrzeit des ESP' : 'ESP kennt keine Uhrzeit – Zeitplan pausiert') + '">' +
        icon(ok ? 'clock' : 'alert', 14) + (ok ? tm : '--:--') + '</span>';
    }
    return '<header><span class="hlock k' + sk + '" title="' + esc(LS.label) + '">' + icon(LS.icon, 25) + '</span>' +
      '<div class="brand"><h1>' + esc(S.title || T('Schloss')) + '</h1><div class="hsub"><span class="hstate t' + sk + '">' + esc(LS.label) + '</span>' + verChip + '</div></div>' + sim +
      '<nav class="top" aria-label="' + T('Bereiche') + '">' + nav + '</nav><div class="hright">' + seg + clock + '</div></header>' + conn + (waiting ? '' : sab + ver + fl) + stale +
      '<main' + (stale ? ' class="stale"' : '') + '>' + (waiting ? viewConnecting() : accMode() === 'off' || (S.acc && S.acc.first && (S.acc.wait || S.acc.done)) ? viewAccessSetup() :
        apMode() || (S.wifi && S.wifi.first) ? viewFirstSetup() : views[cur]()) + '</main><nav class="bottom" aria-label="' + T('Bereiche') + '">' + nav + '</nav>' +
      viewSheet() + (S.toast ? '<div class="toast" role="status">' + esc(S.toast) + '</div>' : '');
  }

  // Ohne gemerkten Stand: erst nach 0,5 s etwas zeigen (meist sind die Werte vorher da), nach 10 s Hinweis auf Erreichbarkeit
  function viewConnecting() {
    const t = Date.now() - S.t0;
    const later = (ms) => { if (!viewConnecting.t) viewConnecting.t = setTimeout(() => { viewConnecting.t = 0; draw(); }, ms); };
    if (t < 500) { later(520 - t); return ''; }
    if (t < 10000) later(10050 - t);
    return '<div class="cards">' + card('<div class="live"><div class="ring2 conn-ring">' + icon('wifi', 40) + '</div><p class="hl2">' + T('Verbinde mit dem ESP …') + '</p>' +
      (S.title ? '<p class="muted">' + esc(S.title) + '</p>' : '') +
      (t >= 10000 ? '<p class="muted small">' + T('Das dauert länger als üblich – ist der ESP eingeschaltet und im selben Netz erreichbar?') + '</p>' : '') + '</div>') + '</div>';
  }

  let root, pending = false, held = false, pressed = false;
  function draw() {
    if (!root || pending) return;
    // Offene Auswahlliste / Zeitwähler nicht durch Neuzeichnen schließen – nach dem Verlassen nachholen
    const ae = document.activeElement;
    if (ae && root.contains(ae) && (ae.tagName === 'SELECT' || ae.type === 'time' || ae.type === 'date')) { held = true; return; }
    // Finger/Maus gedrückt: nicht neu zeichnen, sonst liegt beim Loslassen ein neues Element darunter und der Klick geht verloren
    if (pressed) { held = true; return; }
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
      root.classList.toggle('an-slow', am === 'slow'); root.classList.toggle('an-off', am === 'off'); root.classList.toggle('an-idle', S.idle);
      root.style.setProperty('--ph', -Math.round(performance.now() % 600000) + 'ms');   // Animationen laufen über Neuzeichnen hinweg weiter
      root.innerHTML = page();
      root.scrollTop = sy;
      fitLock();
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
    if (!/^(ask-del|ask-slot|f-delete|s-delete|ask-restart|restart|ask-unpair|unpair|open|p-block|p-del)$/.test(a)) S.confirm = '';
    switch (a) {
      case 'tab': S.tab = x; S.sheet = null; root.scrollTop = 0; break;
      case 'lock': return run([['lock/Schloss', 'lock']]);
      case 'unlock': return run([['lock/Schloss', 'unlock']]);
      case 'open':
        // Knauf: „Öffnen“ zieht die Falle und die Tür ist offen – erst nach zweitem Tipp innerhalb von 5 s
        if (knauf() && S.confirm !== 'open') {
          S.confirm = 'open'; clearTimeout(S.openT);
          S.openT = setTimeout(() => { if (S.confirm === 'open') { S.confirm = ''; draw(); } }, 5000);
          break;
        }
        S.confirm = ''; clearTimeout(S.openT);
        return run([['lock/Schloss', 'open']]);
      case 'press':
        if (x === 'button/Lock Settings _Apply_') S.lsApply = (S.lsApply || []).filter((t) => Date.now() - t < 15 * 60e3).concat(Date.now());
        return run([[x, 'press']]);
      case 'sw':
        if (x === 'switch/Home Assistant verwenden' && on(x) && /^(verbunden|eingerichtet)/.test(txt('text_sensor/Home Assistant'))) { S.confirm = 'ha-off'; break; }
        return run([[x, 'toggle']]);
      case 'ha-cancel': S.confirm = ''; break;
      case 'ha-off': S.confirm = ''; return run([['switch/Home Assistant verwenden', 'turn_off']], T('Kopplung wird gelöscht – ESP startet neu'));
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
        return run([[schedId(n), 'set', { value: buildSched(p) }]], T(p.on ? 'Zeitplan eingeschaltet' : 'Zeitplan ausgeschaltet'));
      }
      case 'sc-act': S.sheet.act = +x; break;
      case 'sc-rdir': S.sheet.rdir = x; break;
      case 'sc-rmin': S.sheet.rmin = Math.min(60, Math.max(1, +x || 1)); break;
      case 'sc-day': S.sheet.mask ^= 1 << +x; break;
      case 'sc-pre': S.sheet.mask = +x; break;
      case 'ask-sched': S.confirm = 'sched'; break;
      case 'ask-batt': S.confirm = 'batt'; S.bnote = ''; break;
      case 'no-batt': S.confirm = ''; S.bnote = ''; break;
      case 'batt': {
        const nt = noteClean(S.bnote);
        S.confirm = ''; S.bnote = '';
        return run([has('text/Batterie-Befehl') ? ['text/Batterie-Befehl', 'set', { value: nt ? 'chg|' + nt : 'chg' }] : ['button/Batterien gewechselt', 'press']],
          T('Batterien gewechselt – Zähler auf 0'));
      }
      case 'be-open': {
        const bi = battInfo() || { since: 0, motor: 0 };
        S.bedit = { date: bi.since ? isoDay(bi.since) : isoDay(Date.now() / 1000), motor: String(has('sensor/Motorläufe') ? Math.round(val('sensor/Motorläufe', bi.motor)) : bi.motor || 0), conn: '', note: bi.note || '' };
        break;
      }
      case 'be-cancel': S.bedit = null; break;
      case 'be-save': {
        const e = S.bedit, t = dayToUnix(e.date), mo = String(e.motor).trim(), co = String(e.conn).trim();
        if (!t) { toast(T('Bitte ein Datum bis heute wählen')); return; }
        if (!/^\d{1,7}$/.test(mo) || (co && !/^\d{1,7}$/.test(co))) { toast(T('Bitte ganze Zahlen ab 0 eintragen')); return; }
        S.bedit = null;
        return run([['text/Batterie-Befehl', 'set', { value: 'set|' + t + '|' + (+mo) + '|' + (co ? +co : '') + '|' + noteClean(e.note) }]], T('Batteriesatz gespeichert'));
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
        return run([['text/Batterie-Befehl', 'set', { value: 'del|' + (+x) + '|' + Math.floor(hx.start / 86400) + '|' + Math.floor(hx.end / 86400) }]], T('Batteriewechsel gelöscht'));
      }
      case 'anim': S.anim = x; save('eqa-anim', x); break;
      case 'lang':
        if (x === LANG_SET) return;
        if (x === 'auto') { try { localStorage.removeItem('eqa-lang'); } catch (e) { /* privat/gesperrt */ } } else save('eqa-lang', x);
        location.reload();
        return;
      case 'bk-export': bkExport(); return;
      case 'flash-hide': S.flashHide = 1; save('eqa-flashhide', '1'); break;
      case 'imp-pick': pickFile('.json,application/json', impFile); return;
      case 'imp-cancel': S.imp = null; break;
      case 'imp-batt': if (S.imp) S.imp.batt = !S.imp.batt; break;
      case 'imp-apply': {
        const imp = S.imp, st = imp ? bkSteps(imp) : [];
        S.imp = null;
        if (!st.length) break;
        return run(st, T(imp.batt && imp.battData ? 'Sicherung eingespielt ({0} Einstellungen, Batterie-Daten)' : 'Sicherung eingespielt ({0} Einstellungen)', imp.changes.length));
      }
      case 'sched-askdel': {   // Mülleimer: Zeile fragt nach, springt nach 5 s ohne Antwort zurück
        S.confirm = 'sdel' + x; const c = S.confirm;
        clearTimeout(S.sdelT); S.sdelT = setTimeout(() => { if (S.confirm === c) { S.confirm = ''; draw(); } }, 5000);
        break;
      }
      case 'sched-nodel': S.confirm = ''; break;
      case 'sched-del': S.confirm = ''; return run([[schedId(+x), 'set', { value: '' }]], T('Zeitplan gelöscht'));
      case 'sc-del': { const s = S.sheet; S.sheet = null; S.confirm = ''; return run([[schedId(s.n), 'set', { value: '' }]], T('Zeitplan gelöscht')); }
      case 'sc-save': {
        const s = S.sheet;
        if (!s.mask || !s.time) return;
        S.sheet = null;
        return run([[schedId(s.n), 'set', { value: buildSched(s) }]], T('Zeitplan gespeichert: {0}', s.time + ' ' + daysText(s.mask, DAYS_L) + ' ' + T(s.act === 1 ? 'aufschließen' : 'zuschließen')));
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
      case 'up-pick': pickFile('.bin,application/octet-stream', upPick); return;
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
      case 'p-cancel': S.pair = null; draw(); return run([['button/Pairing abbrechen', 'press']], T('Pairing abgebrochen – bisherige Kopplung bleibt'));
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
      case 'fixuid': return run([['number/BLE Settings User ID', 'set', { value: x }], ['button/BLE Settings _Save_', 'press']], T('User-ID {0} übernommen', x));
      case 'ask-restart': S.confirm = 'restart'; break;
      case 'ask-unpair': S.confirm = 'unpair'; break;
      case 'unpair': S.confirm = ''; return run([['button/Kopplung entfernen', 'press']], T('Kopplung entfernt – Benutzer im Schloss per Eqiva-App oder Werksreset austragen'));
      case 'restart': S.confirm = ''; return run([['button/ESP Restart', 'press']], T('ESP startet neu …'));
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
      case 'w-cancel': S.wiz = null; draw(); return run([['button/Anlernen abbrechen', 'press']], T('Anlernen abgebrochen'));
      case 'w-assign': {
        const p = w.person, hh = w.hand, ff = w.finger;
        S.wiz = null;
        return run(fpSetup(p, hh, ff, w.action).concat([['button/Letzten Finger zuordnen', 'press']]), T('Zugeordnet: {0}', p + ' ' + (hh ? T('R-') : T('L-')) + FSHORT_L[ff]));
      }
      // Detailfenster
      case 'sheet-close': S.sheet = null; break;
      case 'sheet-finger': { const v = x.split('|'); S.sheet = { type: 'finger', person: v[0], hand: +v[1], finger: +v[2], action: +v[3], slot: +v[4] }; break; }
      case 'sheet-person': S.sheet = { type: 'person', person: x, newName: '' }; break;
      case 'p-open': S.fpOpen = S.fpOpen === x ? '' : x; break;
      case 'sheet-newp': S.sheet = { type: 'newp', name: '' }; break;
      case 'np-save': {
        const n = (S.sheet.name || '').trim(), d = fpData();
        if (!n || /[,|]/.test(n) || d.persons.some((p) => p.name === n) || d.free <= 0) { toast(T('Bitte den Namen prüfen')); return; }
        S.sheet = null; S.fpOpen = n;
        return run([['text/Person verwalten', 'set', { value: n + '|neu' }]], T('{0} angelegt', n));
      }
      case 'p-del': {
        const ck = 'pdel:' + x;
        if (S.confirm !== ck) {
          S.confirm = ck; clearTimeout(S.pbT);
          S.pbT = setTimeout(() => { if (S.confirm === ck) { S.confirm = ''; draw(); } }, 5000);
          break;
        }
        S.confirm = ''; clearTimeout(S.pbT); S.fpOpen = '';
        const p = fpData().persons.find((q) => q.name === x);
        return run(p && p.fingers.length ? [['text/Person komplett löschen', 'set', { value: x }]] : [['text/Person verwalten', 'set', { value: x + '|loeschen' }]], T('{0} gelöscht', x));
      }
      case 'p-block': {
        const p = fpData().persons.find((q) => q.name === x);
        if (!p) return;
        const ck = 'pb:' + x;
        if (S.confirm !== ck) {   // erst nach zweitem Tipp innerhalb von 5 s
          S.confirm = ck; clearTimeout(S.pbT);
          S.pbT = setTimeout(() => { if (S.confirm === ck) { S.confirm = ''; draw(); } }, 5000);
          break;
        }
        S.confirm = ''; clearTimeout(S.pbT);
        const bl = !(p.acc && p.acc.blocked);
        return run([['text/Person verwalten', 'set', { value: x + '|b|' + (bl ? 1 : 0) }]], bl ? T('{0} gesperrt', x) : T('{0} freigegeben', x));
      }
      case 'p-addfinger': S.wiz = { mode: 'enroll', step: 2, person: x, hand: 1, finger: 0, action: 1 }; {
        const p = fpData().persons.find((q) => q.name === x);   // ersten freien Finger vorschlagen
        const free = [1, 0].map((hh) => [0, 1, 2, 3, 4].map((ff) => [hh, ff])).flat().find(([hh, ff]) => !(p && p.fingers.some((f) => f.hand === hh && f.finger === ff)));
        if (free) { S.wiz.hand = free[0]; S.wiz.finger = free[1]; }
      } break;
      case 'sheet-acc': {
        const p = fpData().persons.find((q) => q.name === x);
        S.sheet = { type: 'acc', person: x, wins: ((p && p.acc && p.acc.wins) || []).map((w) => Object.assign({}, w)) };
        if (!S.sheet.wins.length) S.sheet.wins.push({ mask: 0x1F, from: 8 * 60, to: 12 * 60 });
        break;
      }
      case 'ac-add': if (S.sheet.wins.length < 4) S.sheet.wins.push({ mask: 0x1F, from: 8 * 60, to: 12 * 60 }); break;
      case 'ac-del': S.sheet.wins.splice(+x, 1); break;
      case 'ac-day': { const v = x.split('|'); S.sheet.wins[+v[0]].mask ^= 1 << +v[1]; break; }
      case 'ac-save': {
        const s = S.sheet;
        if (s.wins.some((w) => !w.mask || !(w.to > w.from))) { toast(T('Bitte die markierten Zeitfenster prüfen')); return; }
        S.sheet = null;
        const v = s.wins.map((w) => w.mask.toString(16).toUpperCase().padStart(2, '0') + '.' + w.from + '.' + w.to).join(';');
        return run([['text/Person verwalten', 'set', { value: s.person + '|z|' + v }]], s.wins.length ? T('Zugangszeiten gespeichert') : T('Zugangszeiten gelöscht – darf immer'));
      }
      case 'sheet-slot': S.sheet = { type: 'slot', slot: +x }; break;
      case 'f-action': { const s = S.sheet; s.action = +x; return run(fpSetup(s.person, s.hand, s.finger, s.action).concat([['button/Aktion übernehmen', 'press']]), T('Aktion geändert: {0}', ACT_L[s.action])); }
      case 'f-reenroll': { const s = S.sheet; S.sheet = null; S.wiz = { mode: 'enroll', step: 4, person: s.person, hand: s.hand, finger: s.finger, action: s.action }; break; }
      case 'ask-del': S.confirm = 'del'; break;
      case 'f-delete': { const s = S.sheet; S.sheet = null; S.confirm = ''; return run(fpSetup(s.person, s.hand, s.finger).concat([['button/Finger löschen', 'press']]), T('Gelöscht')); }
      case 'p-rename': { const s = S.sheet; const n = (s.newName || '').trim(); if (!n) { toast(T('Bitte einen neuen Namen eintragen')); return; }
        return run([['text/Person', 'set', { value: s.person }], ['text/Neuer Name', 'set', { value: n }], ['button/Person umbenennen', 'press']]); }
      case 'ask-slot': S.confirm = 'slot'; break;
      case 's-delete': { const s = S.sheet; S.sheet = null; S.confirm = ''; return run([['number/Speicherplatz (Nr.)', 'set', { value: s.slot }], ['button/Speicherplatz löschen', 'press']], T('Platz {0} gelöscht', s.slot)); }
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
    if (n.dataset.c === 'np-name' && S.sheet) { S.sheet.name = n.value; draw(); }
    if (/^ac-(from|to)$/.test(n.dataset.c || '') && S.sheet && S.sheet.wins && n.value) {   // nicht neu zeichnen (Zeitwähler bleibt offen)
      const v = n.value.split(':'), m = +v[0] * 60 + +v[1], w = S.sheet.wins[+n.dataset.x];
      if (w) { if (n.dataset.c === 'ac-from') w.from = m; else w.to = m === 1439 ? 1440 : m; }
    }
    if (n.dataset.c === 'sc-time' && S.sheet && n.value) {   // nicht neu zeichnen (Zeitwähler bliebe sonst nicht offen)
      S.sheet.time = n.value.slice(0, 5);
      const pv = document.querySelector('#eqa .rprev'); if (pv) pv.innerHTML = rndPreview(S.sheet);
    }
    if (n.dataset.c === 'sc-rmin' && S.sheet && n.value) { S.sheet.rmin = Math.min(60, Math.max(1, Math.round(+n.value) || 1)); draw(); }
    if (n.dataset.c === 'pair-key' && S.pair) { S.pair.key = n.value; draw(); }
    if (/^acc-/.test(n.dataset.c || '') && S.acc) { S.acc[n.dataset.c.slice(4)] = n.value; S.acc.err = ''; draw(); }
    if (/^wf-/.test(n.dataset.c || '') && S.wifi) { S.wifi[n.dataset.c.slice(3)] = n.value; S.wifi.err = ''; draw(); }
    if (n.dataset.c === 'bn-note') S.bnote = n.value;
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
    else if (/^ac-(from|to)$/.test(c || '')) draw();   // Hinweise („bis“ nach „von“) aktualisieren
  }
  // Dateiauswahl außerhalb der App (wird nicht neu gezeichnet): sonst ersetzt eine Meldung vom ESP während des offenen
  // Dialogs das Feld, und die gewählte Datei kommt nie an
  function pickFile(accept, done) {
    const old = document.getElementById('eqa-file'); if (old) old.remove();
    const f = document.createElement('input');
    f.type = 'file'; f.accept = accept; f.id = 'eqa-file'; f.hidden = true;
    f.addEventListener('change', () => { const x = f.files && f.files[0]; f.remove(); if (x) done(x); });
    document.body.appendChild(f);
    f.click();
  }
  function impFile(f) {
    if (f.size > 200000) { S.imp = { err: T('Die Datei ist zu groß für eine Sicherung.') }; draw(); return; }
    f.text().then((t) => { S.imp = bkPrepare(t); draw(); }, () => { S.imp = { err: T('Die Datei konnte nicht gelesen werden.') }; draw(); });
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
      sc.onerror = () => { sc.remove(); setExpert(false); toast(T('Expertenansicht braucht Internet (ESPHome-Oberfläche nicht erreichbar)')); };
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
#eqa *{box-sizing:border-box}#eqa .flag{width:22px;height:14px;margin-right:8px;vertical-align:-2px;border-radius:2px;box-shadow:0 0 0 1px rgba(0,0,0,.15)}#eqa h1{margin:0;font-size:20px;font-weight:700}#eqa h2{margin:0 0 8px;font-size:17px;font-weight:700}#eqa h3{margin:0 0 10px;padding-bottom:8px;border-bottom:2px solid var(--accs);font-size:16px;font-weight:700;color:var(--acci)}
#eqa p{margin:6px 0}#eqa .muted{color:var(--muted)}#eqa .small{font-size:12px}#eqa .note{font-size:13px;color:var(--wr)}#eqa .card .pick{display:flex;flex-direction:column;gap:6px;margin:12px 0;padding:14px 16px;border:1px solid var(--line);border-radius:12px;background:var(--soft)}#eqa .pick b{font-size:15px}#eqa .pick span{font-size:14px;line-height:1.4;color:var(--muted)}#eqa .pick .foot{margin-top:4px}#eqa code{font:13px ui-monospace,monospace;background:var(--soft);padding:1px 4px;border-radius:4px}
#eqa .knauf{display:flex;gap:10px;align-items:flex-start;margin-top:14px;padding:12px 14px;border-radius:12px;background:var(--wrb);color:var(--wr);border:1.5px solid var(--wr)}#eqa .knauf b{display:block;font-size:15px;margin-bottom:2px}#eqa .knauf span{font-size:14px;line-height:1.35}#eqa .knauf svg{flex:none;margin-top:1px}#eqa .knauf.sm{margin-top:8px;padding:10px 12px}#eqa .knauf.sm span{font-size:13px}
#eqa header{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:12px;padding:14px 16px;background:var(--card);border-bottom:1px solid var(--line)}
#eqa .hlock{width:46px;height:46px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;flex:none}#eqa .hlock.klk{background:var(--slb);color:var(--sl)}#eqa .hlock.kul{background:var(--sub);color:var(--su)}#eqa .hlock.kop{background:var(--opb);color:var(--op)}#eqa .hlock.kmv{background:var(--mvb);color:var(--mv)}#eqa .hlock.kwr{background:var(--wrb);color:var(--wr)}#eqa .hstate{font:700 13px system-ui,sans-serif}#eqa .hstate.tlk{color:var(--sl)}#eqa .hstate.tul{color:var(--su)}#eqa .hstate.top{color:var(--op)}#eqa .hstate.tmv{color:var(--mv)}#eqa .hstate.twr{color:var(--wr)}#eqa .hright{display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex:none}#eqa .hseg{display:flex;gap:6px}#eqa .hseg button{width:36px;height:36px;border-radius:50%;border:1.5px solid var(--line);background:var(--card);color:var(--muted);display:inline-flex;align-items:center;justify-content:center;cursor:pointer}#eqa .hseg button.sel{border:2px solid var(--acc);background:var(--accs);color:var(--acci);box-shadow:0 0 0 3px var(--accs)}#eqa .hclock{display:inline-flex;align-items:center;gap:5px;font:700 13px system-ui,sans-serif;font-variant-numeric:tabular-nums;color:var(--muted)}#eqa .hclock.bad{color:var(--wr)}#eqa .tile.cnt b{font-size:22px;font-variant-numeric:tabular-nums}#eqa .tile.cnt span{display:flex;align-items:center;gap:5px}#eqa .tile.cnt small{font-size:11.5px;color:var(--muted)}#eqa .tile.bt{min-width:0}#eqa .tile.bt span{display:flex;align-items:center;gap:5px}#eqa .tile.bt span svg{flex:none}#eqa .tile.bt b{white-space:normal;font-size:13px;line-height:1.25;overflow-wrap:break-word}#eqa .tile.bt small{font-size:11px;color:var(--muted)}#eqa .tile.bt.g b,#eqa .tile.bt.g span svg{color:var(--lk)}#eqa .tile.bt.bl b{color:var(--op)}#eqa .tile.bt.bl span svg{color:var(--op);animation:eqpulse 1.2s ease-in-out infinite}@keyframes eqpulse{50%{opacity:.25}}#eqa .tile.bt.rt span svg{animation:eqpulse 1.2s ease-in-out infinite}#eqa .tile.bt.n b{color:var(--muted)}#eqa .tile.bt.y{background:var(--wrb);border-color:var(--wr)}#eqa .tile.bt.y b,#eqa .tile.bt.y span{color:var(--wr)}#eqa .tile.bt.r{background:var(--ulb);border-color:var(--ul)}#eqa .tile.bt.r b,#eqa .tile.bt.r span{color:var(--ul)}
#eqa .brand{display:flex;flex-direction:column;flex:1;min-width:0}#eqa .brand h1{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#eqa main{max-width:1100px;margin:0 auto;padding:16px 16px 112px}
#eqa nav.top{display:none;gap:4px}#eqa nav.bottom{position:fixed;left:10px;right:10px;bottom:calc(8px + env(safe-area-inset-bottom));z-index:5;display:flex;background:var(--card);border:1px solid var(--line);border-radius:22px;padding:5px;box-shadow:0 6px 20px rgba(0,0,0,.18)}#eqa nav.bottom button.act{color:var(--acc);font-weight:800}#eqa nav.bottom button.act svg{box-sizing:content-box;padding:7px;border-radius:50%;background:var(--acc);color:#fff;margin-top:-16px;box-shadow:0 3px 10px rgba(0,0,0,.25)}
#eqa nav button{flex:1;min-height:54px;border:0;background:transparent;color:var(--muted);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font:600 11px system-ui,sans-serif;cursor:pointer;border-radius:10px}
#eqa nav button.act{color:var(--acc)}
@media (min-width:900px){#eqa nav.bottom{display:none}#eqa nav.top{display:flex;margin:0 8px 0 auto}#eqa .brand{flex:0 1 auto;min-width:200px}#eqa nav.top button{flex-direction:row;gap:8px;font-size:14px;padding:0 14px;min-height:44px}
#eqa nav.top button.act{background:var(--accs);color:var(--acci)}#eqa main{padding-bottom:32px}#eqa .grid2{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}#eqa .cards{grid-template-columns:repeat(2,minmax(0,1fr))}#eqa .cards.cmas{display:block;column-count:2;column-gap:14px}#eqa .cards.cmas>*{break-inside:avoid;margin-bottom:14px}}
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
#eqa .hver.new{border-color:var(--acc);color:var(--acc);box-shadow:0 0 0 3px color-mix(in srgb,var(--acc) 30%,transparent)}
#eqa .hver i{width:6px;height:6px;border-radius:50%;background:var(--acc);margin-left:2px}
/* Neon-Glasschloss (Startseite) – ohne eigenen Hintergrund, Farben je Tag/Nacht über Variablen */
#eqa{--nedge:currentColor;--npulse:currentColor;--nglass:.24;--nglow:.22;--nkey:#0F172A;--nfilt:url(#eqnL);--nbase:.55}
#eqa .nlock{color:var(--sl);width:300px;max-width:100%;margin:6px auto 0}
#eqa .nlock{position:relative}#eqa .nlock svg{display:block;width:100%;height:auto;overflow:visible}#eqa .nlock .nlg{position:absolute;left:0;top:0}#eqa .nlock .nlm{position:relative}
#eqa .nlock .nlg{opacity:var(--nglow);animation:eqnglow 2.2s ease-in-out infinite;animation-delay:var(--ph,0ms);will-change:opacity}
#eqa .nlock .nlq{position:absolute;left:0;top:0;width:300px;height:254px;transform-origin:0 0;transform:scale(var(--k,1));pointer-events:none}
#eqa .nlock .nlq i{position:absolute;left:0;top:0;height:2.6px;border-radius:2px;background:var(--npulse);box-shadow:0 0 5px 1px var(--npulse);will-change:transform,opacity;animation:2.6s linear infinite both}
#eqa .s-ul{color:var(--su)}#eqa .s-op{color:var(--op)}#eqa .s-mv{color:#D97706}#eqa .s-wr{color:#CA8A04}#eqa .s-np,#eqa .s-ld{color:#9CA3AF}#eqa .tile.old b{color:var(--muted)}#eqa .tile.old small{font-size:11px;color:var(--muted)}
#eqa .nlock .ne{filter:var(--nfilt)}
#eqa .nlock .ncore{fill:currentColor}
#eqa .nlock .ntr{fill:none;stroke-linecap:round;stroke-linejoin:round}
#eqa .nlock .nbase{stroke:currentColor;stroke-width:2.2;opacity:var(--nbase)}
#eqa .nlock .nvia .v{fill:var(--card);stroke:currentColor;stroke-width:2}#eqa .nlock .nvia .vd{fill:currentColor}
#eqa .nlock.s-mv .nlq i{animation-duration:1.3s}
#eqa .nlock .nshk-f{fill:none;stroke:currentColor;stroke-width:15;stroke-opacity:.3}
#eqa .nlock .nshk-e{fill:none;stroke:var(--nedge);stroke-width:2.2;stroke-linejoin:round}
#eqa .nlock .nbg{fill:var(--card)}
#eqa .nlock .nbody{fill:currentColor;fill-opacity:var(--nglass);stroke:var(--nedge);stroke-width:2.4}
#eqa .nlock .nsp{fill:#fff}#eqa .nlock .nkey{fill:var(--nkey)}
@keyframes eqnglow{0%,100%{opacity:calc(var(--nglow) * .4)}50%{opacity:var(--nglow)}}
@keyframes eqshk{from{transform:translateY(var(--y0))}to{transform:translateY(var(--y1))}}
/* Animationen je Gerät (Einstellung): langsam ≈ ⅓ Tempo, aus = keine Impulse/kein Leuchten */
#eqa.an-slow .nlock .nlq i{animation-duration:7.8s}#eqa.an-slow .nlock.s-mv .nlq i{animation-duration:3.9s}#eqa.an-slow .nlock .nlg{animation-duration:6.6s}
#eqa.an-off .nlock .nlq,#eqa.an-idle .nlock .nlq{display:none}#eqa.an-off .nlock .nlq i,#eqa.an-idle .nlock .nlq i{animation:none}#eqa.an-off .nlock .nlg,#eqa.an-idle .nlock .nlg{animation:none}
#eqa .nlbl{text-align:center;color:var(--sl);margin:2px 0 4px}#eqa .nlbl.s-ul{color:var(--su)}#eqa .nlbl.s-op{color:var(--op)}#eqa .hopen{display:flex;align-items:center;justify-content:center;gap:5px;margin:-2px 0 6px;font:600 13px system-ui,sans-serif;color:var(--op)}#eqa .nlbl.s-mv{color:#D97706}#eqa .nlbl.s-wr{color:#CA8A04}#eqa .nlbl.s-np,#eqa .nlbl.s-ld{color:#9CA3AF}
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
#eqa .hp.op{background:var(--opb);color:var(--op);box-shadow:0 0 0 2px var(--card),0 0 0 4px var(--op)}#eqa .hp.op.on{background:var(--op);color:var(--hpon)}#eqa .hp.op.conf{background:#B91C1C;color:#fff;box-shadow:0 0 0 2px var(--card),0 0 0 4px #B91C1C}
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
#eqa .person{display:flex;flex-direction:column;gap:10px}
#eqa .plist{padding:0;overflow:hidden}#eqa .prow{display:flex;align-items:center;gap:6px;padding:6px 8px 6px 0;border-top:1px solid var(--line)}#eqa .plist>.prow:first-child{border-top:0}
#eqa .phd{flex:1;min-width:0;display:flex;align-items:center;gap:12px;padding:6px 4px 6px 14px;border:0;background:none;color:var(--fg);font:inherit;text-align:left;cursor:pointer}
#eqa .phd .av{width:40px;height:40px;font-size:14px}#eqa .phd .av.avbl{background:var(--ulb);color:var(--ul)}#eqa .phd .av.avtm{box-shadow:0 0 0 2px var(--op)}
#eqa .pnl{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}#eqa .phd .pnl b{font-size:18px;line-height:1.25;overflow-wrap:anywhere}
#eqa .pcnt{font-size:12px;color:var(--muted);background:var(--soft);border-radius:999px;padding:0 7px;white-space:nowrap}#eqa .prow.open .pcnt{background:var(--card)}
#eqa .pl{font-size:12px;line-height:1.4;font-weight:600}#eqa .pl.pok{color:var(--lk)}#eqa .pl.pbl{color:var(--ul)}#eqa .pwin{font-size:12px;color:var(--op);line-height:1.35}#eqa .pwin svg{vertical-align:-1px;margin-right:3px}#eqa .pwin span{white-space:nowrap}
#eqa .plk{flex:none;min-width:40px;height:40px;padding:0 10px;border:1px solid var(--bline);border-radius:999px;background:var(--card);color:var(--muted);display:inline-flex;align-items:center;justify-content:center;font:700 12px system-ui,sans-serif;cursor:pointer}
#eqa .plk.on{background:var(--ul);border-color:var(--ul);color:#fff}#eqa .plk.cfbl{background:#B91C1C;border-color:#B91C1C;color:#fff}#eqa .plk.cfok{background:#15803D;border-color:#15803D;color:#fff}
#eqa .pcv{flex:none;width:36px;height:40px;border:0;background:none;color:var(--muted);display:inline-flex;align-items:center;justify-content:center;cursor:pointer}#eqa .prow.open .pcv svg{transform:rotate(180deg)}
#eqa .pexp{padding:4px 14px 14px 62px;background:var(--soft);border-top:1px solid var(--line);display:flex;flex-direction:column;gap:6px}#eqa .pexp .lbl{margin-top:6px}
#eqa .pexp .chip{background:var(--card)}#eqa .wins{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}#eqa .wins li{display:flex;align-items:center;gap:6px;font-size:14px}
#eqa .headrow>.b{white-space:nowrap;flex:none}#eqa .pacts{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}#eqa .pacts .b{display:inline-flex;align-items:center;gap:6px}
@media (max-width:420px){#eqa .pexp{padding-left:14px}}
#eqa .wedit{border:1px solid var(--line);border-radius:12px;padding:4px 10px 10px;margin:10px 0}#eqa .wedit .days{margin-top:8px}
#eqa .wtime{display:flex;align-items:center;gap:8px;margin-top:8px}#eqa .wtime input{flex:1;min-width:0;min-height:44px;font-size:16px;padding:0 8px;border:1px solid var(--bline);border-radius:10px;background:var(--card);color:var(--fg)}
#eqa .wadd{display:inline-flex;align-items:center;gap:6px;margin-top:4px}
#eqa .pick.taken{opacity:.6}#eqa .pick.taken svg{vertical-align:-2px;margin-right:3px}#eqa .pick.taken.sel{opacity:1}#eqa .ph{display:flex;align-items:center;gap:12px}
#eqa .av{width:40px;height:40px;border-radius:50%;background:var(--accs);color:var(--acci);display:flex;align-items:center;justify-content:center;font-weight:700;flex:none}
#eqa .pn{flex:1;display:flex;flex-direction:column;min-width:0}#eqa .pn .muted{font-size:12px}
#eqa .chips{display:flex;flex-wrap:wrap;gap:8px}
#eqa .chip{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:4px 10px;border:1px solid var(--line);border-radius:999px;background:var(--soft);color:var(--fg);font:13px system-ui,sans-serif;cursor:pointer}
#eqa .chip .muted{font-size:11px}
#eqa .badge{padding:1px 7px;border-radius:999px;font-size:11px;font-weight:600;background:var(--mvb);color:var(--mv)}
#eqa .a1{background:var(--accs);color:var(--acci)}#eqa .a2{background:var(--sub);color:var(--su)}#eqa .a3{background:var(--slb);color:var(--sl)}#eqa .a4{background:var(--opb);color:var(--op)}#eqa .a5{background:var(--wrb);color:var(--wr)}
#eqa .lbl{display:block;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--acci);margin-bottom:8px}#eqa .la{font-size:14px;margin:0}
#eqa .row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:50px;border-top:1px solid var(--line)}#eqa h2.hic,#eqa h3.hic{display:flex;align-items:center;gap:10px}#eqa .hi{display:inline-flex;align-items:center;justify-content:center;flex:none;width:22px;height:22px;color:var(--acc)}#eqa h3 .hi svg{width:20px;height:20px}#eqa h3+.row,#eqa .sum .row:first-child{border-top:0}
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
#eqa .bfoot{display:flex;gap:8px}#eqa .bfoot .b{flex:1 1 0;justify-content:center;padding-left:8px;padding-right:8px;white-space:nowrap;gap:6px}#eqa .bfoot .bwide{width:auto;flex:2.2 1 0}#eqa .bwide{width:100%;justify-content:center}#eqa .bconf{background:var(--wrb);border:1.5px solid #F59E0B;border-radius:12px;padding:10px 12px;color:var(--wr);font-size:13.5px}#eqa .bconf b{display:block}
#eqa .bh{font-size:14px;margin:16px 0 8px;color:var(--acci)}#eqa .bhist{display:flex;flex-direction:column;gap:8px}
#eqa .bhist>div{display:flex;align-items:center;gap:10px;border:1px solid var(--line);border-radius:12px;padding:8px 10px}#eqa .bhist .bht{flex:1;min-width:0}
#eqa .bhist>div.ask{background:var(--ulb);border-color:var(--ul)}#eqa .bhist .sq{flex:1;font-weight:700;color:var(--ul);font-size:13.5px}
#eqa .bedit{display:flex;flex-direction:column;gap:10px;background:var(--soft);border:1.5px solid var(--acc);border-radius:12px;padding:12px}#eqa .bedit .foot{margin-top:4px}
#eqa .bconf input,#eqa .bedit input{width:100%;box-sizing:border-box}#eqa .bnote{display:block;font-weight:600;color:var(--acci);font-size:13.5px;overflow-wrap:anywhere}#eqa .since .bnote{display:inline}#eqa .bconf .lbl i,#eqa .bedit .lbl i{font-style:normal;font-weight:400;color:var(--muted)}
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
#eqa .toast{position:fixed;left:50%;bottom:100px;transform:translateX(-50%);z-index:40;max-width:calc(100% - 32px);padding:10px 16px;border-radius:12px;background:#111827;color:#fff;font-size:14px;box-shadow:0 4px 14px rgba(0,0,0,.3)}
#eqa button:focus-visible,#eqa a:focus-visible,#eqa input:focus-visible,#eqa select:focus-visible{outline:3px solid var(--acc);outline-offset:2px}
`;

  function start() {
    if (document.getElementById('eqa')) return;
    if (!document.querySelector('meta[name="viewport"]')) {
      const v = document.createElement('meta'); v.name = 'viewport'; v.content = 'width=device-width, initial-scale=1'; document.head.appendChild(v);
    }
    const st = document.createElement('style'); st.textContent = CSS_TEXT + LOCK_ART.kf; document.head.appendChild(st);
    root = document.createElement('div'); root.id = 'eqa'; root.lang = LANG;
    document.body.appendChild(root);
    const back = document.createElement('button'); back.id = 'eqa-back'; back.type = 'button'; back.textContent = T('← Zur App');
    back.addEventListener('click', () => { setExpert(false); draw(); });
    document.body.appendChild(back);
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onChange);
    root.addEventListener('focusout', () => { if (held) { held = false; setTimeout(draw, 0); } });
    // Gedrückt halten: Neuzeichnen bis zum Loslassen aufschieben (Sicherheitsnetz: nach 3 s trotzdem)
    const release = () => { if (!pressed) return; pressed = false; clearTimeout(release.t); if (held) { held = false; setTimeout(draw, 0); } };
    root.addEventListener('pointerdown', () => { pressed = true; clearTimeout(release.t); release.t = setTimeout(release, 3000); });
    window.addEventListener('pointerup', () => setTimeout(release, 0));
    window.addEventListener('pointercancel', release);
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
    ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => window.addEventListener(ev, wake, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
    setInterval(idleTick, 5e3);
    setInterval(() => { if (S.pair && S.pair.step === 3 && !S.pair.result) draw(); }, 1000);
    setInterval(() => { if ((S.acc && S.acc.wait) || (S.wifi && S.wifi.wait)) draw(); }, 1000);   // Zeitlimit der Rückmeldung
  }
  // @@i18n-begin
  // ---------------------------------------------------------------- Englisch (Schlüssel = deutscher Text)
  // Nur geladen, wenn die Sprache Englisch ist. Neue Texte: hier eintragen; fehlt ein Eintrag, erscheint Deutsch.
  function enDict() {
    return {
      " Bisher gekoppelt: <b>User {0}</b> – dieser Platz bleibt im Schloss belegt, bis er in der Eqiva-App (Benutzerverwaltung) gelöscht wird.": " Paired so far: <b>user {0}</b> – this slot stays occupied in the lock until it is deleted in the Eqiva app (user management).",
      " Gilt nur für diesen Browser.": " Applies to this browser only.",
      " seit {0} · {1} Motorläufe · {2} Wechsel": " since {0} · {1} motor runs · {2} changes",
      " T ": " d ",
      " · verbunden": " · connected",
      " · Zustand ": " · Condition ",
      "(leer)": "(empty)",
      "(vorhanden)": "(exists)",
      "+ Anlernen": "+ Enroll",
      "+ Zeitplan ({0} von {1})": "+ Schedule ({0} of {1})",
      "1 Mal": "Once",
      "1 Minute mehr": "1 minute more",
      "1 Minute weniger": "1 minute less",
      "1 Tag": "1 day",
      "2 Mal": "Twice",
      "<b>Danach kalibrieren:</b> im eingebauten Zustand einmal über die Tasten am Schloss zu- und wieder aufschließen. Erst dann kennt das Schloss seine Endpunkte wieder.": "<b>Calibrate afterwards:</b> once installed, lock and unlock once with the buttons on the lock. Only then does the lock know its end points again.",
      "<b>Einmal per USB flashen</b> mit großer Speicheraufteilung – dabei wird der Speicher des ESP gelöscht.": "<b>Flash once via USB</b> with the large flash layout – this erases the ESP’s memory.",
      "<b>Fingerprint gesperrt</b> – zu viele Fehlversuche": "<b>Fingerprint blocked</b> – too many failed attempts",
      "<b>Jetzt noch:</b> „Schlossantrieb einstellen“ (unter Einstellungen) übernehmen und einmal über die Tasten am Schloss zu- und aufschließen.": "<b>Now:</b> apply “Lock drive settings” (under Settings) and lock and unlock once with the buttons on the lock.",
      "<b>Kopplung mit Home Assistant löschen?</b> Der ESP löscht den Schlüssel von Home Assistant und startet neu. Danach nimmt er keine HA-Verbindung mehr an – in HA erscheint das Gerät als „nicht verfügbar“ (dort löschen). Später wieder einschalten: neu in HA hinzufügen.": "<b>Delete the pairing with Home Assistant?</b> The ESP deletes the Home Assistant key and restarts. After that it accepts no HA connection – in HA the device shows as “unavailable” (delete it there). To switch on again later: add it to HA again.",
      "<b>Mehrfach übernommen.</b> Das Schloss kann dabei durcheinanderkommen – Werte prüfen, einmal übernehmen und dann über die Tasten am Schloss zu- und aufschließen.": "<b>Applied several times.</b> This can confuse the lock – check the values, apply once and then lock and unlock with the buttons on the lock.",
      "<b>Nach dem Koppeln:</b> unter „Schlossantrieb einstellen“ Richtung, Schlüsselposition und Umdrehungen übernehmen und danach einmal über die Tasten am Schloss zu- und aufschließen (Kalibrierung).": "<b>After pairing:</b> apply direction, key position and turns under “Lock drive settings”, then lock and unlock once with the buttons on the lock (calibration).",
      "<b>Sicherung einspielen</b> und das Schloss <b>neu anlernen</b> (ohne Werksreset). Den Schlüssel zum Schloss enthält die Sicherung nicht.": "<b>Restore the backup</b> and <b>pair the lock again</b> (without factory reset). The backup does not contain the lock key.",
      "<b>Sicherung herunterladen</b> (Einstellungen → Sicherung → Exportieren).": "<b>Download a backup</b> (Settings → Backup → Export).",
      "<b>Verriegeln</b> erneut ca. 4 s halten, bis die LED <b>grün</b> leuchtet.": "Hold <b>lock</b> again for about 4 s until the LED lights <b>green</b>.",
      "<strong>{0}</strong> Motorläufe · <strong>{1}</strong> Verbindungen": "<strong>{0}</strong> motor runs · <strong>{1}</strong> connections",
      "= heute": "= today",
      "= vor 1 Tag": "= 1 day ago",
      "= vor {0} Tagen": "= {0} days ago",
      "Ab v{0} ist die große Speicheraufteilung nötig": "From v{0} the large flash layout is required",
      "Abbrechen": "Cancel",
      "Abdrücke, zu denen keine Person gespeichert ist.": "Prints with no person stored for them.",
      "Abgebrochen": "Cancelled",
      "Abgewiesen · ": "Rejected · ",
      "Aktion": "Action",
      "Aktion geändert: {0}": "Action changed: {0}",
      "Aktualisieren": "Refresh",
      "Aktuelle Batterien seit <b>{0}</b> · {1} im Gerät": "Current batteries since <b>{0}</b> · {1} in the device",
      "Aktuellen Batteriesatz bearbeiten": "Edit current battery set",
      "Alarm bei Fehlversuch-Sperre": "Alarm on failed-attempt lockout",
      "Alle Einstellungen sind schon auf diesem Stand.": "All settings are already up to date.",
      "Alle Finger gelöscht": "All fingers deleted",
      "Am besten vorher „Fingerprint aktiv“ ausschalten, damit am Schloss nichts passiert. „Letzte Aktion“ muss „Platz {0} (ohne Zuordnung)“ zeigen.": "Best switch off “Fingerprint active” first so nothing happens at the lock. “Last action” must show “Slot {0} (without assignment)”.",
      "Am Schloss die Taste <b>Öffnen</b> ca. <b>5 s</b> halten, bis die LED <b>schnell orange blinkt</b>.": "Hold the <b>open</b> button on the lock for about <b>5 s</b> until the LED <b>flashes orange quickly</b>.",
      "Am Schloss übernehmen": "Apply to lock",
      "An": "On",
      "an": "on",
      "an · Benutzer {0}": "on · user {0}",
      "An: In Home Assistant unter Geräte &amp; Dienste → ESPHome hinzufügen (wird meist automatisch gefunden). HA übergibt dabei den Schlüssel, danach ist die Verbindung verschlüsselt. Möglich in den ersten 30 Minuten nach dem Start, sonst ESP neu starten. Aus: Ohne Schlüssel nimmt die HA-Schnittstelle keine Verbindung an – Bedienung nur hier in der Web-App. War HA schon hinzugefügt, kommt nur dieses HA mit seinem Schlüssel herein (zum Trennen in HA löschen).": "On: in Home Assistant add it under Devices &amp; services → ESPHome (usually discovered automatically). HA hands over the key, after that the connection is encrypted. Possible in the first 30 minutes after start, otherwise restart the ESP. Off: without a key the HA interface accepts no connection – operation only here in the web app. If HA was already added, only that HA gets in with its key (delete it in HA to disconnect).",
      "Angelernt": "Enrolled",
      "Animationen (Schloss)": "Animations (lock)",
      "Anlegen": "Create",
      "Anleitung": "Guide",
      "Anleitung: per USB umstellen": "Guide: switch via USB",
      "Anlern-Scans": "Enroll scans",
      "Anlernen abbrechen": "Cancel enrolling",
      "Anlernen abgebrochen": "Enrolling cancelled",
      "Anlernen abgebrochen: kein Finger aufgelegt – „Finger anlernen“ erneut drücken": "Enrolling cancelled: no finger placed – press “Enroll finger” again",
      "Anlernen fehlgeschlagen – bitte erneut versuchen": "Enrolling failed – please try again",
      "Anlernen starten": "Start enrolling",
      "Anzahl Bilder (Kinderfinger: 4)": "Number of images (children’s fingers: 4)",
      "Auf": "Unlock",
      "Auf · ": "Unlocked · ",
      "Auf · von Hand": "Unlocked · by hand",
      "Aufgeschlossen": "Unlocked",
      "Aufheben": "Release",
      "Aufklappen": "Expand",
      "Aufschließen": "Unlock",
      "aufschließen": "unlock",
      "aufschließen und Falle ziehen": "unlock and pull the latch",
      "Aus": "Off",
      "aus": "off",
      "aus der Gerätedatei (YAML)": "from the device file (YAML)",
      "aus {0} von {1}": "from {0} of {1}",
      "Aus: Der Sensor wird nicht abgefragt, der Bereich Fingerprint ist ausgeblendet. War der Sensor beim Start nicht angeschlossen, startet der ESP beim Einschalten neu.": "Off: the sensor is not polled and the fingerprint section is hidden. If the sensor was not connected at start, the ESP restarts when switching on.",
      "Ausblenden": "Hide",
      "Ausgewogen": "Balanced",
      "Ausgewogen: Abstand": "Balanced: interval",
      "Automatisch": "Automatic",
      "Automatisch ({0})": "Automatic ({0})",
      "Batterie": "Battery",
      "Batterie-Daten übernehmen": "Restore battery data",
      "Batteriedeckel abziehen und <b>eine</b> Batterie herausnehmen.": "Remove the battery cover and take out <b>one</b> battery.",
      "Batterien gewechselt": "Batteries changed",
      "Batterien gewechselt – Zähler auf 0": "Batteries changed – counters reset to 0",
      "Batterien gewechselt?": "Batteries changed?",
      "Batterien wechseln": "Change batteries",
      "Batteriesatz bearbeitet": "Battery set edited",
      "Batteriesatz gespeichert": "Battery set saved",
      "Batteriewechsel gelöscht": "Battery change deleted",
      "Batteriewechsel {0} löschen": "Delete battery change {0}",
      "Baut schon beim Auflegen die Verbindung zum Schloss auf – der Befehl geht dann schneller raus. Höchstens einmal pro Minute.": "Sets up the connection to the lock as soon as a finger is placed – the command then goes out faster. At most once per minute.",
      "Bearbeiten": "Edit",
      "Befehl wird ausgeführt": "Command running",
      "Bei Berührung vorab verbinden (Sparmodus)": "Connect in advance on touch (economy mode)",
      "Bei Fehlversuch wiederholen": "Retry on failed move",
      "Bei Sabotage Fingerprint sperren": "Block fingerprint on tamper",
      "Beides": "Both",
      "Belegung verändert": "Slots changed",
      "Benutzer und Passwort stehen in der Gerätedatei unter <code>web_server: auth:</code> und werden dort geändert. Ohne diesen Eintrag lassen sie sich hier in der Web-App setzen.": "User and password are in the device file under <code>web_server: auth:</code> and are changed there. Without that entry they can be set here in the web app.",
      "Benutzer/Passwort ändern": "Change user/password",
      "Benutzername": "User name",
      "Benutzername: 1–32 Zeichen, nur Buchstaben, Ziffern, . _ -": "User name: 1–32 characters, only letters, digits, . _ -",
      "Benutzername: 1–32 Zeichen, nur Buchstaben, Ziffern, Punkt, Unterstrich, Minus.": "User name: 1–32 characters, only letters, digits, dot, underscore, minus.",
      "Bereiche": "Sections",
      "Berührungsleitung dauerhaft": "Touch line stuck",
      "Bild {0} von {1} ok – abheben, erneut auflegen": "Image {0} of {1} ok – lift, place again",
      "bis": "to",
      "Bitte bei „Neuer Name“ einen Namen eintragen": "Please enter a name under “New name”",
      "Bitte bei „Person“ den bisherigen Namen eintragen": "Please enter the current name under “Person”",
      "Bitte den Namen prüfen": "Please check the name",
      "Bitte die markierten Zeitfenster prüfen": "Please check the marked time windows",
      "Bitte ein Datum bis heute wählen": "Please choose a date up to today",
      "Bitte einen neuen Namen eintragen": "Please enter a new name",
      "Bitte ganze Zahlen ab 0 eintragen": "Please enter whole numbers from 0",
      "Bitte zuerst das Schloss koppeln": "Please pair the lock first",
      "Bitte zuerst eine Person eintragen": "Please enter a person first",
      "Bitte zuerst koppeln": "Please pair first",
      "Blau blinken": "Blue flashing",
      "BLE-Einstellungen von Hand und Log-Stufe: Expertenansicht (ESPHome-Tabelle, braucht Internet).": "Manual BLE settings and log level: expert view (ESPHome table, needs internet).",
      "Card Key eintragen": "Enter card key",
      "Danach kannst du ihr Finger zuordnen und Zugangszeiten festlegen.": "Afterwards you can assign fingers and set access times.",
      "Dann sofort „Pairing starten“ drücken (der Pairing-Modus endet nach kurzer Zeit).": "Then press “Start pairing” right away (pairing mode ends after a short time).",
      "darf immer": "always allowed",
      "Darstellung": "Theme",
      "Darstellung auf diesem Gerät": "Display on this device",
      "Darstellung automatisch": "Theme automatic",
      "Das dauert länger als üblich – ist der ESP eingeschaltet und im selben Netz erreichbar?": "This takes longer than usual – is the ESP switched on and reachable in the same network?",
      "Das ist das fertige Release-Image (eqiva-smart-lock-c3-….ota.bin). Auf einem eigenen Build würde es eigene YAML, WLAN und API-Schlüssel ersetzen – nicht hochgeladen.": "This is the ready-made release image (eqiva-smart-lock-c3-….ota.bin). On an own build it would replace your own YAML, WiFi and API key – not uploaded.",
      "Das ist eine .factory.bin – für das Update die .ota.bin nehmen.": "That is a .factory.bin – use the .ota.bin for the update.",
      "Das ist kein vollständiger QR-Text – er beginnt mit „M“, enthält ein „K“ an Stelle 14 und ist mindestens 46 Zeichen lang.": "That is not a complete QR text – it starts with “M”, has a “K” at position 14 and is at least 46 characters long.",
      "Das ist keine passende Firmware-Datei (.ota.bin, höchstens {0} KB).": "That is not a suitable firmware file (.ota.bin, at most {0} KB).",
      "Das neue WLAN war nicht erreichbar – der ESP ist zurück im bisherigen WLAN.": "The new WiFi could not be reached – the ESP is back on the previous WiFi.",
      "Das Schloss einmal von Hand auf- und zuschließen (Schlüssel oder Drehrad). Danach fährt es wieder per App.": "Unlock and lock it once by hand (key or knob). After that it moves via the app again.",
      "Das Schloss fährt einmal auf „offen“ und startet neu.": "The lock moves to “open” once and restarts.",
      "Datei": "File",
      "Datei wählen": "Choose file",
      "Datum in der Zukunft?": "Date in the future?",
      "Dauerverbindung mit längerem Abstand – etwas langsamer, spart Batterie.": "Permanent connection with a longer interval – a bit slower, saves battery.",
      "Dauerverbindung – das Schloss reagiert sofort. Höchster Batterieverbrauch im Schloss.": "Permanent connection – the lock reacts immediately. Highest battery use in the lock.",
      "Daumen": "Thumb",
      "Dein Gerät wünscht weniger Bewegung – die Animationen laufen deshalb langsam.": "Your device asks for less motion – so the animations run slowly.",
      "Den Text (beginnt mit <b>M001A…</b>) kopieren.": "Copy the text (starts with <b>M001A…</b>).",
      "Der ESP ist noch mit keinem WLAN verbunden. Stell zuerst die Hardware ein, dann verbinde ihn mit deinem WLAN.": "The ESP is not connected to any WiFi yet. First set up the hardware, then connect it to your WiFi.",
      "Der ESP startet neu und verbindet sich mit deinem WLAN. Das Ersatz-WLAN verschwindet dann – verbinde dein Handy wieder mit deinem WLAN und öffne {0} (oder die IP-Adresse aus der Geräteliste deines Routers).": "The ESP restarts and connects to your WiFi. The fallback WiFi then disappears – connect your phone to your WiFi again and open {0} (or the IP address from your router’s device list).",
      "Der ESP startet neu, die Seite verbindet sich danach von selbst.": "The ESP restarts, the page reconnects by itself afterwards.",
      "Der ESP vergisst Schlüssel und MAC-Adresse und verbindet sich nicht mehr mit dem Schloss. Im Schloss bleibt er als Benutzer angelernt – dort per Eqiva-App (Benutzerverwaltung) oder Werksreset austragen.": "The ESP forgets the key and MAC address and no longer connects to the lock. It stays registered as a user in the lock – remove it there with the Eqiva app (user management) or a factory reset.",
      "Der ESP wird als weiterer Benutzer angelernt. Alles andere im Schloss bleibt: Einstellungen, Eqiva-App auf den Handys, weitere Benutzer. Das Schloss vergibt den nächsten freien Platz (es hat 8, User 0–7).": "The ESP is registered as an additional user. Everything else in the lock stays: settings, the Eqiva app on the phones, other users. The lock assigns the next free slot (it has 8, users 0–7).",
      "Di": "Tu",
      "Diagnose": "Diagnostics",
      "Die beiden Passwörter sind nicht gleich.": "The two passwords do not match.",
      "Die bisherige Kopplung ist erhalten geblieben.": "The previous pairing has been kept.",
      "Die Datei ({0} KB) ist zu groß für die Speicheraufteilung dieses Geräts ({1} KB). Erst einmalig per USB auf die große Aufteilung umstellen – vorher Sicherung herunterladen, danach neu anlernen (Anleitung Abschnitt 12a).": "The file ({0} KB) is too big for this device’s flash layout ({1} KB). First switch once via USB to the large layout – download a backup before, pair again afterwards (guide section 12a).",
      "Die Datei ist keine ESP32-Firmware.": "The file is not ESP32 firmware.",
      "Die Datei ist keine gültige Sicherung (kein JSON).": "The file is not a valid backup (no JSON).",
      "Die Datei ist keine Sicherung dieser Web-App.": "The file is not a backup of this web app.",
      "Die Datei ist zu groß für eine Sicherung.": "The file is too big for a backup.",
      "Die Datei konnte nicht gelesen werden.": "The file could not be read.",
      "Die eingestellte User-ID passt nicht zum Pairing.": "The configured user ID does not match the pairing.",
      "Die eingestellte User-ID passt nicht – bitte übernehmen.": "The configured user ID does not match – please apply it.",
      "Die Seite lädt neu – dann mit Benutzer „{0}“ und dem neuen Passwort anmelden.": "The page reloads – then log in with user “{0}” and the new password.",
      "Die Sicherung stammt von „{0}“, dieses Gerät heißt „{1}“.": "The backup is from “{0}”, this device is called “{1}”.",
      "die Web-App": "the web app",
      "Die Web-App verliert dabei die Verbindung. Im neuen WLAN bekommt der ESP meist eine andere IP-Adresse (siehe Router bzw. Home Assistant). Klappt es nicht, ist er nach etwa einer Minute wieder im bisherigen WLAN.": "The web app loses the connection meanwhile. On the new WiFi the ESP usually gets a different IP address (see router or Home Assistant). If it fails, it is back on the previous WiFi after about a minute.",
      "Die Zähler werden auf 0 gesetzt, der jetzige Satz kommt in den Verlauf ({0}{1} Motorläufe · {2} Verbindungen).": "The counters are reset to 0, the current set goes into the history ({0}{1} motor runs · {2} connections).",
      "Diese Person gibt es schon.": "This person already exists.",
      "Dieser Finger ist schon gespeichert. Er wird neu angelernt, der alte Abdruck wird ersetzt. Aktion und Platz bleiben.": "This finger is already stored. It will be re-enrolled and the old print replaced. Action and slot stay.",
      "Dieses Gerät hat noch die Standard-Aufteilung ({0} KB). Einmalig per USB umstellen – vorher Sicherung herunterladen, danach neu anlernen.": "This device still has the standard layout ({0} KB). Switch once via USB – download a backup before, pair again afterwards.",
      "Do": "Th",
      "Dunkel": "Dark",
      "Eigener Build": "Own build",
      "Ein neu gekoppeltes Schloss meldet „unbekannt“, bis es sich einmal bewegt hat – dann einmal Zu oder Auf drücken.": "A newly paired lock reports “unknown” until it has moved once – then press Lock or Unlock once.",
      "Einen Moment – der Stand wird noch aktualisiert": "One moment – the status is still being updated",
      "Eingelegt am": "Inserted on",
      "eingerichtet (verschlüsselt), nicht verbunden": "set up (encrypted), not connected",
      "Einmal Zu oder Auf drücken": "Press Lock or Unlock once",
      "Einrichtung": "Setup",
      "Einspielen": "Restore",
      "Einspielen nicht möglich": "Cannot restore",
      "Einstellungen": "Settings",
      "Endet ein Fahrversuch bei „unbekannt“ (typisch bei schwachen Batterien), sendet der ESP „Auf“ oder „Zu“ nach der Pause noch einmal. Jeder Versuch kostet Batterie – nach dem Batteriewechsel besser wieder auf „Aus“ stellen.": "If a move ends in “unknown” (typical with weak batteries), the ESP sends “Unlock” or “Lock” again after the pause. Every attempt costs battery – better set this back to “Off” after changing the batteries.",
      "Energie": "Power",
      "Energiemodus": "Power mode",
      "Ereignisse": "Events",
      "Ereignisse und Reaktionszeit": "Events and response time",
      "Erneut koppeln legt im Schloss einen <b>weiteren Benutzer</b> an (das Schloss hat nur wenige Plätze, User 0–7).": "Pairing again creates <b>another user</b> in the lock (the lock has only a few slots, users 0–7).",
      "Erst einen Finger auflegen": "Place a finger first",
      "ESP kennt keine Uhrzeit – Zeitplan pausiert": "ESP has no time – schedule paused",
      "ESP neu starten": "Restart ESP",
      "ESP startet neu …": "ESP restarting …",
      "ESP Temperatur": "ESP temperature",
      "Etwa ein Drittel der normalen Geschwindigkeit.": "About a third of normal speed.",
      "Expertenansicht": "Expert view",
      "Expertenansicht braucht Internet (ESPHome-Oberfläche nicht erreichbar)": "Expert view needs internet (ESPHome interface not reachable)",
      "Exportieren": "Export",
      "Exportiert alle Einstellungen, Zeitpläne und den Batterie-Verlauf als Datei – <b>ohne Schlüssel</b> und ohne Kopplung. Mit der Datei lässt sich also keine Tür öffnen. Nach dem Einspielen das Schloss bei Bedarf neu pairen; die Finger bleiben im Sensor gespeichert.": "Exports all settings, schedules and the battery history as a file – <b>without keys</b> and without pairing. So the file cannot open a door. After restoring, pair the lock again if needed; the fingers stay stored in the sensor.",
      "Fahrzeit": "Travel time",
      "Farben für verriegelt und aufgeschlossen in der App, an der Status-LED und am Fingerprint-Ring. Grün und Rot für gut und schlecht (z. B. Reaktionszeit, Bluetooth) bleiben.": "Colours for locked and unlocked in the app, on the status LED and on the fingerprint ring. Green and red for good and bad (e.g. response time, Bluetooth) stay.",
      "Fehler: ": "Error: ",
      "Fertig": "Done",
      "Finger": "Fingers",
      "Finger anlernen": "Enroll finger",
      "Finger auflegen (Ring lila)": "Place finger (ring purple)",
      "Finger einmal zur Prüfung auflegen": "Place the finger once for the check",
      "Finger nicht gefunden": "Finger not found",
      "Finger nicht gefunden – erst anlernen": "Finger not found – enroll it first",
      "Finger, Plätze und Aktionen bleiben. Gibt es den neuen Namen schon, werden beide Personen nach Rückfrage zusammengeführt.": "Fingers, slots and actions stay. If the new name already exists, both people are merged after confirmation.",
      "Fingerabdrücke": "Fingerprints",
      "Fingerprint (R503) angeschlossen": "Fingerprint (R503) connected",
      "Fingerprint aktiv": "Fingerprint active",
      "Fingerprint angeschlossen: an (Sensor wird beim Start eingerichtet) – ESP startet neu": "Fingerprint connected: on (sensor is set up at start) – ESP restarting",
      "Firmware ohne Zugangsschutz gebaut (web_server: auth fehlt)": "Firmware built without access protection (web_server: auth missing)",
      "Firmware v{0} – App v{1}: Dateien passen nicht zusammen.": "Firmware v{0} – app v{1}: files do not match.",
      "Firmware-Update": "Firmware update",
      "Format: Benutzer und Passwort": "Format: user and password",
      "Fremder Sensor": "Foreign sensor",
      "Früher": "Earlier",
      "Für ein <b>anderes Schloss</b> vorher „Kopplung entfernen“. Scheitert das neue Pairing, bleibt die bisherige Kopplung erhalten.": "For a <b>different lock</b>, use “Remove pairing” first. If the new pairing fails, the previous pairing is kept.",
      "Für ein gebrauchtes Schloss, wenn alle Plätze belegt sind oder sich das Schloss falsch verhält. <b>Alle Benutzer und Einstellungen im Schloss werden gelöscht</b> – auch die Eqiva-App auf den Handys muss danach neu gekoppelt werden. Die Keycard bleibt gültig.": "For a used lock, when all slots are taken or the lock misbehaves. <b>All users and settings in the lock are deleted</b> – the Eqiva app on the phones has to be paired again too. The key card stays valid.",
      "Gefundene Netze (Suche beim letzten Start) – antippen oder unten den Namen eingeben:": "Networks found (scan at last start) – tap one or enter the name below:",
      "Gefundene Netze – antippen oder unten den Namen eingeben:": "Networks found – tap one or enter the name below:",
      "Gekoppelt": "Paired",
      "Gelb/Grün Wechsel": "Yellow/green alternating",
      "Gelöscht": "Deleted",
      "Genau": "Exact",
      "gerade eben": "just now",
      "Gesperrt": "Blocked",
      "gesperrt": "blocked",
      "Gezählt ab dem ersten Start mit Uhrzeit": "Counted from the first start with a clock time",
      "Geöffnet": "Opened",
      "Geöffnet · ": "Opened · ",
      "Geöffnet · von Hand": "Opened · by hand",
      "Geöffnet – Falle gezogen": "Opened – latch pulled",
      "Gleichnamige Personen werden zusammengeführt. Verwerfen lässt sie im Sensor, bis der erste Finger angelernt wird.": "People with the same name are merged. Discard keeps it in the sensor until the first finger is enrolled.",
      "groß (1984 KB)": "large (1984 KB)",
      "Groß-/Kleinschreibung beachten. Bei eigenen Builds mit WLAN in der YAML gilt das neue WLAN bis zum nächsten Install mit geänderter Konfiguration – dauerhaft in der <code>secrets.yaml</code> ändern.": "Mind upper/lower case. With own builds that have WiFi in the YAML, the new WiFi applies until the next install with a changed configuration – change it permanently in <code>secrets.yaml</code>.",
      "Groß-/Kleinschreibung beachten. Nach „Speichern“ startet der ESP neu und verbindet sich mit diesem WLAN.": "Mind upper/lower case. After “Save” the ESP restarts and connects to this WiFi.",
      "Hat nicht geklappt": "Did not work",
      "Hell": "Light",
      "Hersteller / Typ <i>(optional)</i>": "Brand / type <i>(optional)</i>",
      "Hier einfügen (lange tippen → Einfügen).": "Paste it here (long press → Paste).",
      "Hochladen und installieren": "Upload and install",
      "Home Assistant aus – ESP startet neu": "Home Assistant off – ESP restarting",
      "Home Assistant verwenden": "Use Home Assistant",
      "Home Assistant verwenden: an": "Use Home Assistant: on",
      "Home Assistant verwenden: aus": "Use Home Assistant: off",
      "Home Assistant verwenden: aus – Kopplung gelöscht": "Use Home Assistant: off – pairing deleted",
      "Höchstens 4 Zeitfenster.": "At most 4 time windows.",
      "Im ESPHome Builder „Install“ drücken. Die .ota.bin aus dem Release ist das fertige Image und würde deinen Build ersetzen – hier nicht hochladen.": "Press “Install” in the ESPHome Builder. The .ota.bin from the release is the ready-made image and would replace your build – do not upload it here.",
      "Im Fingerprint-Sensor ist eine Zuordnung gespeichert: <b>{0} Personen, {1} Finger</b>. Übernehmen?": "The fingerprint sensor holds a stored assignment: <b>{0} people, {1} fingers</b>. Import it?",
      "Im Sensor gespeichert, aber keiner Person zugeordnet.": "Stored in the sensor but not assigned to a person.",
      "Im Sensor ist keine Zuordnung gespeichert": "No assignment is stored in the sensor",
      "Im Sensor ohne Zuordnung": "In the sensor without assignment",
      "immer": "always",
      "Immer normale Geschwindigkeit, auch wenn das Gerät weniger Bewegung wünscht.": "Always normal speed, even if the device asks for less motion.",
      "immer verbunden": "always connected",
      "Installiert": "Installed",
      "Ja, gewechselt": "Yes, changed",
      "Jetzt den Finger von Platz {0} auflegen": "Now place the finger of slot {0}",
      "Jetzt koppeln": "Pair now",
      "Kein freier Speicherplatz im Fingerprint-Sensor": "No free slot in the fingerprint sensor",
      "Kein Platz für weitere Personen (max. 16)": "No room for more people (max. 16)",
      "Kein Platz mehr für die Sicherung im Sensor – kürzere Namen verwenden oder Finger löschen": "No room left for the backup in the sensor – use shorter names or delete fingers",
      "Kein Platz mehr für die Sicherung im Sensor – kürzeren Namen verwenden": "No room left for the backup in the sensor – use a shorter name",
      "Kein Sabotage-Alarm aktiv": "No tamper alarm active",
      "Keine Antwort vom ESP – bitte nochmal versuchen": "No answer from the ESP – please try again",
      "Keine Lichtimpulse und kein Leuchten, der Bügel springt ohne Fahrt.": "No light pulses and no glow, the shackle jumps without moving.",
      "Keine Netzliste vorhanden (beim Start wurde nicht gesucht, z. B. mit <code>fast_connect</code>) – Namen bitte eingeben.": "No network list (no scan at start, e.g. with <code>fast_connect</code>) – please enter the name.",
      "Keine Rückmeldung vom ESP – bitte nochmal versuchen.": "No reply from the ESP – please try again.",
      "keine Schlossaktion, nur Klingel": "no lock action, doorbell only",
      "Keine Verbindung ({0})": "No connection ({0})",
      "Keine – darf immer.": "None – always allowed.",
      "Klappt die Verbindung nicht (falsches Passwort?), ist das Ersatz-WLAN nach etwa 30 s wieder da – dann nochmal versuchen.": "If the connection fails (wrong password?), the fallback WiFi is back after about 30 s – then try again.",
      "Klein": "Little",
      "Kleiner Finger": "Little finger",
      "Klingel bei unbekanntem Finger": "Doorbell on unknown finger",
      "Klingel · ": "Doorbell · ",
      "Klingel-Anzeige": "Doorbell display",
      "Klingel-Pause": "Doorbell pause",
      "Klingel-Verzögerung": "Doorbell delay",
      "Knauf": "Knob",
      "Komma und | sind nicht erlaubt.": "Comma and | are not allowed.",
      "Koppeln geht erst, wenn für die Web-App Benutzer und Passwort eingerichtet sind.": "Pairing is only possible once a user and password are set up for the web app.",
      "Kopplung entfernen": "Remove pairing",
      "Kopplung entfernt": "Pairing removed",
      "Kopplung entfernt – Benutzer im Schloss per Eqiva-App oder Werksreset austragen": "Pairing removed – remove the user in the lock with the Eqiva app or a factory reset",
      "Kopplung löschen": "Delete pairing",
      "Kopplung wird gelöscht – ESP startet neu": "Deleting pairing – ESP restarting",
      "Lade hoch … {0} %": "Uploading … {0} %",
      "Lade …": "Loading …",
      "Langsam": "Slow",
      "Laufzeit": "Uptime",
      "leer = bleibt bei {0}": "empty = stays at {0}",
      "Lege zuerst Benutzername und Passwort für diese Web-App fest. Ohne Zugangsschutz könnte jeder im Netz das Schloss bedienen, den ESP koppeln oder eine fremde Firmware aufspielen – deshalb geht vorher nichts anderes.": "First set a user name and password for this web app. Without access protection, anyone on the network could operate the lock, pair the ESP or install foreign firmware – so nothing else works before that.",
      "Letzte Aktion": "Last action",
      "Letzte Batteriewechsel": "Recent battery changes",
      "Links": "Left",
      "Löschen": "Delete",
      "Löscht auch {0} Finger im Sensor.": "Also deletes {0} fingers in the sensor.",
      "MAC-Adresse": "MAC address",
      "Max gesamt": "Max total",
      "Max. Berührungsdauer": "Max. touch duration",
      "Max. Fehlversuche": "Max. failed attempts",
      "MDMDFSS": "MTWTFSS",
      "Mi": "We",
      "Min. Übereinstimmung": "Min. match score",
      "Mindestens einen Wochentag wählen.": "Choose at least one weekday.",
      "Minuten": "Minutes",
      "Mit Werksreset": "With factory reset",
      "Mittel": "Middle",
      "Mittelfinger": "Middle finger",
      "Motor läuft …": "Motor running …",
      "Motorläufe": "Motor runs",
      "Motorläufe bisher": "Motor runs so far",
      "Mo–Fr": "Mon–Fri",
      "Muster wird erstellt …": "Creating template …",
      "Nach dem Start zuerst einmal zur Prüfung auflegen (Ring blau), dann die Bilder (Ring lila).": "After starting, place the finger once for the check (ring blue), then for the images (ring purple).",
      "Nach einem Werksreset oder Umbau nötig. Das Schloss muss verbunden sein. Alle drei Werte werden zusammen ans Schloss geschickt – falsche Werte vertauschen Auf/Zu oder lassen den Motor lange laufen.": "Needed after a factory reset or rebuild. The lock must be connected. All three values are sent to the lock together – wrong values swap lock/unlock or make the motor run for a long time.",
      "Name (max. 15 Zeichen)": "Name (max. 15 characters)",
      "Netze suchen": "Scan networks",
      "Neu anlernen": "Re-enroll",
      "Neue Batterien: Hersteller / Typ <i>(optional)</i>": "New batteries: brand / type <i>(optional)</i>",
      "Neue Person": "New person",
      "Neue Person (Kürzel empfohlen, max. 15 Zeichen)": "New person (short name recommended, max. 15 characters)",
      "Neue Version v{0} verfügbar": "New version v{0} available",
      "Neue Version v{0} verfügbar.": "New version v{0} available.",
      "Neue Version v{0}: Datei herunterladen und unten hochladen.": "New version v{0}: download the file and upload it below.",
      "Neuer Name": "New name",
      "Neuer Name ist gleich dem alten": "New name is the same as the old one",
      "neuer Versuch …": "retrying …",
      "Neueste Version": "Latest version",
      "Nicht ausgeführt · ": "Not done · ",
      "Nicht erkannt – abheben und noch einmal auflegen": "Not recognised – lift and place again",
      "Nicht erkannt – Finger abheben und zur Sicherheit noch einmal auflegen": "Not recognised – lift the finger and place it once more to be sure",
      "Nicht gekoppelt": "Not paired",
      "Noch kein Zeitplan angelegt.": "No schedule yet.",
      "Noch keine Ereignisse seit dem Start.": "No events since start yet.",
      "Noch keine Ereignisse und Messungen seit dem Start.": "No events or measurements since start yet.",
      "Noch keine Finger angelernt.": "No fingers enrolled yet.",
      "Noch keine Finger angelernt. Mit „+ Anlernen“ geht es los.": "No fingers enrolled yet. Start with “+ Enroll”.",
      "Noch keine Meldung vom Schloss seit dem Neustart": "No report from the lock since the restart",
      "Noch keine Netze gefunden – „Netze suchen“ tippen oder den Namen unten eingeben.": "No networks found yet – tap “Scan networks” or enter the name below.",
      "Noch keine Personen. Mit „+ Person“ geht es los – danach Finger zuordnen.": "No people yet. Start with “+ Person” – then assign fingers.",
      "noch unbekannt": "not known yet",
      "Nochmal": "Again",
      "Nochmal versuchen": "Try again",
      "Normale Geschwindigkeit. Wünscht das Gerät weniger Bewegung, laufen sie langsam statt gar nicht.": "Normal speed. If the device asks for less motion, they run slowly instead of not at all.",
      "Notizspeicher seit dem letzten Start verändert (Sensor getauscht?)": "Notepad memory changed since the last start (sensor swapped?)",
      "Notizspeicher verändert (fremder Sensor?)": "Notepad memory changed (foreign sensor?)",
      "nur aufschließen": "unlock only",
      "nur aufschließen (Türgriff außen = Türklinke)": "unlock only (outside handle = lever handle)",
      "Nur die <b>.ota.bin</b> für dieses Gerät verwenden (nicht die .factory.bin). Einstellungen, Kopplung und Finger bleiben erhalten.": "Only use the <b>.ota.bin</b> for this device (not the .factory.bin). Settings, pairing and fingers are kept.",
      "Nur einschalten, wenn am LED-Pin eine WS2812 hängt – viele C3-Boards haben keine.": "Only switch on if a WS2812 is connected to the LED pin – many C3 boards don’t have one.",
      "Nur in diesen Zeiten öffnen die Finger dieser Person. Außerhalb geht nur Zuschließen (und die Klingel). Ohne Zeitfenster: immer.": "Only during these times do this person’s fingers open the door. Outside them only locking (and the bell) works. No time windows: always.",
      "Nur Klingel": "Doorbell only",
      "nur zuschließen": "lock only",
      "nutzt die Standard-Aktion": "uses the default action",
      "Ohne Reset koppeln": "Pair without reset",
      "Pairing abbrechen": "Cancel pairing",
      "Pairing abgebrochen": "Pairing cancelled",
      "Pairing abgebrochen – bisherige Kopplung bleibt": "Pairing cancelled – previous pairing stays",
      "Pairing gesperrt": "Pairing blocked",
      "Pairing gesperrt – zuerst Web-Zugang einrichten": "Pairing blocked – set up web access first",
      "Pairing läuft …": "Pairing …",
      "Pairing nicht bestätigt": "Pairing not confirmed",
      "Pairing nicht bestätigt – bisherige Kopplung bleibt": "Pairing not confirmed – previous pairing stays",
      "Pairing starten": "Start pairing",
      "Passwort (8–64 Zeichen)": "Password (8–64 characters)",
      "Passwort vergessen? In Home Assistant „Web-Zugangsschutz zurücksetzen“ drücken oder am ESP die BOOT-Taste 10 s halten – danach erscheint wieder diese Seite.": "Forgot the password? Press “Web-Zugangsschutz zurücksetzen” (reset web access) in Home Assistant or hold the BOOT button on the ESP for 10 s – then this page appears again.",
      "Passwort vergessen? In Home Assistant „Web-Zugangsschutz zurücksetzen“ oder BOOT-Taste am ESP 10 s halten.": "Forgot the password? “Web-Zugangsschutz zurücksetzen” (reset web access) in Home Assistant or hold the BOOT button on the ESP for 10 s.",
      "Passwort wiederholen": "Repeat password",
      "Passwort: 8–64 Zeichen, ohne Anführungszeichen und Backslash": "Password: 8–64 characters, no quotes or backslash",
      "Passwort: 8–64 Zeichen, ohne Umlaute, Anführungszeichen und Backslash.": "Password: 8–64 characters, no umlauts, quotes or backslash.",
      "Pause vor Wiederholung": "Pause before retry",
      "Person ist gesperrt – kein Finger dieser Person öffnet, bis sie freigegeben wird.": "Person is blocked – none of their fingers opens until released.",
      "Person ist gesperrt – sie kann nicht öffnen, bis sie freigegeben wird.": "Person is blocked – they cannot open until released.",
      "Personen": "People",
      "Personen &amp; Finger": "People &amp; fingers",
      "Platz {0}": "Slot {0}",
      "Platz {0} gelöscht": "Slot {0} deleted",
      "Platz {0} zuordnen": "Assign slot {0}",
      "Position unbekannt (z. B. nach Pairing oder halber Drehung) – einmal Zu oder Auf drücken": "Position unknown (e.g. after pairing or a half turn) – press Lock or Unlock once",
      "Position unbekannt – z. B. nach dem Pairing, einer halben Drehung oder wenn der Riegel klemmt.": "Position unknown – e.g. after pairing, a half turn or when the bolt is stuck.",
      "Prüfintervall": "Check interval",
      "QR-Code auf der Keycard mit der Handy-Kamera oder Google Lens scannen.": "Scan the QR code on the key card with the phone camera or Google Lens.",
      "QR-Text der Keycard": "QR text of the key card",
      "Quittieren": "Acknowledge",
      "Reaktionszeit: Auslöser → Motor dreht · letzte {0} Messungen": "Response time: trigger → motor turns · last {0} measurements",
      "Reaktionszeit: noch keine Messung seit dem Start.": "Response time: no measurement since start yet.",
      "Rechts": "Right",
      "Regenbogen": "Rainbow",
      "Releases auf GitHub": "Releases on GitHub",
      "Reset erledigt – weiter": "Reset done – next",
      "Richtung, in die der Knauf zum Zuschließen gedreht wird (von innen gesehen).": "Direction in which the knob is turned to lock (seen from inside).",
      "Ring bei Bedienung ohne Finger": "Ring on operation without finger",
      "Ringfinger": "Ring finger",
      "Rot/Blau Wechsel": "Red/blue alternating",
      "Sa+So": "Sat+Sun",
      "Sabotage quittiert": "Tamper acknowledged",
      "Sabotage-Alarm": "Tamper alarm",
      "Sabotage-Erkennung": "Tamper detection",
      "Scan-Pause nach Aktion": "Scan pause after action",
      "Schließen": "Close",
      "Schließrichtung": "Closing direction",
      "Schloss": "Lock",
      "Schloss behalten (ohne Reset)": "Keep lock (no reset)",
      "Schloss erreichbar": "Lock reachable",
      "Schloss fährt nach dem Batteriewechsel nicht?": "Lock not moving after a battery change?",
      "Schloss in den Pairing-Modus bringen": "Put the lock into pairing mode",
      "Schloss ist bereits gekoppelt": "Lock is already paired",
      "Schloss koppeln": "Pair lock",
      "Schloss koppeln (Pairing)": "Pair lock",
      "Schloss nicht erreichbar": "Lock not reachable",
      "Schloss nicht gefunden": "Lock not found",
      "Schloss Signal": "Lock signal",
      "Schloss wieder erreichbar": "Lock reachable again",
      "Schloss zurücksetzen (Werksreset)": "Reset lock (factory reset)",
      "Schlossantrieb einstellen": "Lock drive settings",
      "Schlossantrieb übernommen": "Lock drive settings applied",
      "Schlüsselposition": "Key position",
      "Schnell": "Fast",
      "Schon 16 Personen – zuerst eine löschen.": "Already 16 people – delete one first.",
      "Schon angelernt": "Already enrolled",
      "Schritt {0} von {1}": "Step {0} of {1}",
      "Schwach": "Low",
      "schwach": "low",
      "seit {0}": "since {0}",
      "Seite offen lassen, ESP nicht vom Strom trennen.": "Keep the page open, do not disconnect the ESP from power.",
      "Senkrecht": "Vertical",
      "Sensor antwortet nicht": "Sensor not responding",
      "Seriennummer": "Serial number",
      "Sicherung": "Backup",
      "Sicherung eingespielt ({0} Einstellungen)": "Backup restored ({0} settings)",
      "Sicherung eingespielt ({0} Einstellungen, Batterie-Daten)": "Backup restored ({0} settings, battery data)",
      "Sicherung einspielen?": "Restore backup?",
      "So": "Su",
      "Sparsam": "Economy",
      "Sparsam – verbindet bei Bedarf": "Economy – connects when needed",
      "Sparsam: Status alle": "Economy: status every",
      "Sparsam: trennen nach": "Economy: disconnect after",
      "Speicheraufteilung": "Flash layout",
      "Speichere …": "Saving …",
      "Speichern": "Save",
      "Speichern und verbinden": "Save and connect",
      "Speicherplatz {0}": "Memory slot {0}",
      "Sperrzeit": "Lockout time",
      "Sprache": "Language",
      "Später": "Later",
      "Später – erst die Web-App ansehen": "Later – look at the web app first",
      "Stand von vorhin · aktualisiere …": "Earlier status · updating …",
      "Stand: ": "Status: ",
      "Standard": "Default",
      "Standard (1792 KB)": "standard (1792 KB)",
      "Standard-Aktion": "Default action",
      "Standard-Speicheraufteilung ({0} KB): Ab v{1} passt die Firmware nicht mehr – Update per Datei geht dann nicht. Einmalig per USB umstellen:": "Standard flash layout ({0} KB): from v{1} the firmware no longer fits – update by file is not possible then. Switch once via USB:",
      "Startet den ESP neu (ca. 15 s). Einstellungen und Finger bleiben erhalten.": "Restarts the ESP (about 15 s). Settings and fingers are kept.",
      "Status-LED (WS2812) vorhanden": "Status LED (WS2812) present",
      "Stellung des Schlüssels, in der er sich abziehen lässt.": "Position in which the key can be pulled out.",
      "Suche …": "Scanning …",
      "Tage": "Days",
      "Taste <b>Verriegeln</b> gedrückt halten und dabei die Batterie wieder einsetzen. Halten, bis die LED <b>schnell orange blinkt</b> (ca. 4 s), dann loslassen.": "Hold the <b>lock</b> button while putting the battery back in. Hold until the LED <b>flashes orange quickly</b> (about 4 s), then release.",
      "Testmodus": "Test mode",
      "Testmodus (Simulation)": "Test mode (simulation)",
      "Trotzdem koppeln": "Pair anyway",
      "Täglich": "Daily",
      "täglich": "daily",
      "Türgriff außen": "Outside handle",
      "Türgriff außen = Knauf": "Outside handle = knob",
      "Türgriff außen = Türklinke: „Öffnen“ schließt nur auf.": "Outside handle = lever handle: “Open” only unlocks.",
      "Türklinke": "Lever handle",
      "Uhrzeit": "Time",
      "Uhrzeit des ESP": "ESP time",
      "Umbenennen": "Rename",
      "Umdrehungen": "Turns",
      "Umschalten": "Toggle",
      "Unbekannt": "Unknown",
      "unbekannt (kein Internet?)": "unknown (no internet?)",
      "Unbekannt / blockiert": "Unknown / blocked",
      "unbekannter Finger": "unknown finger",
      "Unbekannter Finger": "Unknown finger",
      "Unmöglicher Treffer": "Impossible match",
      "unverschlüsselt, nicht verbunden": "unencrypted, not connected",
      "Update erfolgreich": "Update successful",
      "Update fehlgeschlagen ({0}).": "Update failed ({0}).",
      "User {0} übernehmen": "Use user {0}",
      "User-ID {0} übernommen": "User ID {0} applied",
      "Verbinde mit dem ESP …": "Connecting to the ESP …",
      "Verbinde mit „{0}“ …": "Connecting to “{0}” …",
      "Verbinde …": "Connecting …",
      "Verbinden": "Connect",
      "verbindet bei Bedarf": "connects when needed",
      "Verbindet nur bei Bedarf – der erste Befehl dauert ca. 3–5 s, weil erst die Verbindung aufgebaut wird. Handbedienung sieht der ESP erst bei der nächsten Statusabfrage.": "Connects only when needed – the first command takes about 3–5 s because the connection is set up first. The ESP only sees manual operation at the next status query.",
      "Verbindung": "Connection",
      "Verbindung beim Hochladen abgebrochen.": "Connection lost while uploading.",
      "Verbindung langsam – Batterie oder Empfang prüfen": "Slow connection – check battery or reception",
      "Verbindung zum ESP unterbrochen – verbinde neu …": "Connection to the ESP lost – reconnecting …",
      "Verbindungen": "Connections",
      "Verbindungen bisher <i>(optional)</i>": "Connections so far <i>(optional)</i>",
      "Verbindungsaufbau": "Connecting",
      "Verbindungsfehler": "Connection error",
      "Verbunden": "Connected",
      "verbunden": "connected",
      "verbunden (unverschlüsselt)": "connected (unencrypted)",
      "verbunden (verschlüsselt)": "connected (encrypted)",
      "Vermutlich war der Pairing-Modus schon vorbei. Öffnen-Taste erneut ca. 5 s halten, bis die LED schnell orange blinkt, und <b>sofort</b> „Pairing starten“ drücken. Der ESP sollte nah am Schloss sein.": "Pairing mode had probably already ended. Hold the open button again for about 5 s until the LED flashes orange quickly and press “Start pairing” <b>right away</b>. The ESP should be close to the lock.",
      "Verriegelt": "Locked",
      "Verriegelt grün": "Locked green",
      "Verriegelt rot": "Locked red",
      "Verwerfen": "Discard",
      "Volle Umdrehungen von ganz auf bis ganz zu.": "Full turns from fully open to fully locked.",
      "Vom ": "From ",
      "von": "from",
      "von Hand": "by hand",
      "Von Hand drehen": "Turn by hand",
      "vor {0} h {1} min": "{0} h {1} min ago",
      "vor {0} min": "{0} min ago",
      "vorübergehend deaktiviert": "temporarily disabled",
      "v{0} herunterladen (.ota.bin)": "Download v{0} (.ota.bin)",
      "Waagerecht": "Horizontal",
      "war verbunden": "was connected",
      "Was soll der Finger tun?": "What should the finger do?",
      "Web-Zugang": "Web access",
      "Web-Zugang geändert": "Web access changed",
      "Web-Zugang steht in der YAML – nicht zurückgesetzt": "Web access is in the YAML – not reset",
      "Web-Zugangsschutz zurückgesetzt": "Web access protection reset",
      "Wechsel {0} löschen?": "Delete change {0}?",
      "Weiter": "Next",
      "Weiß atmen": "White breathing",
      "Welcher Finger?": "Which finger?",
      "Wer?": "Who?",
      "Werksreset am Schloss": "Factory reset on the lock",
      "Wie soll gekoppelt werden?": "How should it be paired?",
      "Wird geladen …": "Loading …",
      "Wird gestartet …": "Starting …",
      "Wirklich ALLE Finger löschen? Zum Bestätigen innerhalb von 10 s erneut drücken": "Really delete ALL fingers? Press again within 10 s to confirm",
      "Wirklich entfernen": "Really remove",
      "Wirklich freigeben?": "Really release?",
      "Wirklich löschen": "Really delete",
      "Wirklich löschen?": "Really delete?",
      "Wirklich neu starten": "Really restart",
      "Wirklich sperren?": "Really block?",
      "Wirklich öffnen?": "Really open?",
      "WLAN": "WiFi",
      "WLAN gewechselt": "WiFi changed",
      "WLAN Signal": "WiFi signal",
      "WLAN wechseln": "Change WiFi",
      "WLAN „{0}“ gespeichert": "WiFi “{0}” saved",
      "WLAN-Name (SSID)": "WiFi name (SSID)",
      "WLAN-Name fehlt": "WiFi name missing",
      "WLAN-Passwort": "WiFi password",
      "WLAN-Passwort: 8–63 Zeichen (leer = offenes WLAN)": "WiFi password: 8–63 characters (empty = open WiFi)",
      "WLAN-Passwort: 8–63 Zeichen (oder leer für offenes WLAN)": "WiFi password: 8–63 characters (or empty for open WiFi)",
      "Wochentage": "Weekdays",
      "Während der Suche (einige Sekunden) kann die Verbindung zum Handy kurz hängen.": "During the scan (a few seconds) the connection to the phone may hang briefly.",
      "z. B. Duracell Plus": "e.g. Duracell Plus",
      "z. B. Kind2": "e.g. Kid2",
      "z. B. Putzfrau": "e.g. Cleaner",
      "Z. B. wenn die Batterien schon vor dem Update drin waren. Der ESP zählt von diesen Werten aus weiter.": "E.g. if the batteries were already in before the update. The ESP keeps counting from these values.",
      "Zeige": "Index",
      "Zeigefinger": "Index finger",
      "Zeitfenster": "Time windows",
      "Zeitfenster abgelaufen – ESP neu starten, dann in HA hinzufügen": "Time window expired – restart the ESP, then add it in HA",
      "Zeitfenster für Home Assistant öffnen – ESP startet neu": "Opening the Home Assistant time window – ESP restarting",
      "Zeitfenster hinzufügen": "Add time window",
      "Zeitfenster löschen": "Delete time window",
      "Zeitplan": "Schedule",
      "Zeitplan ausgeschaltet": "Schedule switched off",
      "Zeitplan eingeschaltet": "Schedule switched on",
      "Zeitplan gelöscht": "Schedule deleted",
      "Zeitplan gespeichert: {0}": "Schedule saved: {0}",
      "Zeitplan {0} aktiv": "Schedule {0} active",
      "Zeitplan {0} anlegen": "Create schedule {0}",
      "Zeitplan {0} bearbeiten": "Edit schedule {0}",
      "Zeitplan {0} löschen": "Delete schedule {0}",
      "Zeitplan {0} löschen?": "Delete schedule {0}?",
      "Zeitplan {0} ungültig": "Schedule {0} invalid",
      "Zeitplan {0}: {1} – bearbeiten": "Schedule {0}: {1} – edit",
      "Zu": "Lock",
      "Zu · ": "Locked · ",
      "Zu · von Hand": "Locked · by hand",
      "zu → aufschließen, offen → zuschließen": "locked → unlock, open → lock",
      "zu → öffnen (Falle ziehen), offen → zuschließen": "locked → open (pull latch), open → lock",
      "zu → öffnen, offen → zuschließen": "locked → open, open → lock",
      "Zufällige Abweichung": "Random offset",
      "Zugang einrichten": "Set up access",
      "Zugang gespeichert": "Access saved",
      "Zugang speichern": "Save access",
      "Zugang steht fest in der YAML – dort ändern": "Access is fixed in the YAML – change it there",
      "Zugang und WLAN": "Access and WiFi",
      "Zugangszeiten": "Access times",
      "Zugangszeiten gelöscht – darf immer": "Access times deleted – always allowed",
      "Zugangszeiten gespeichert": "Access times saved",
      "Zugangszeiten: {0}": "Access times: {0}",
      "Zugeordnet: {0}": "Assigned: {0}",
      "Zuklappen": "Collapse",
      "zuletzt bekannt": "last known",
      "zuletzt bekannt ({0})": "last known ({0})",
      "zuletzt geöffnet {0}": "last opened {0}",
      "Zuordnen": "Assign",
      "Zuordnen …": "Assign …",
      "Zuordnung im Sensor: {0} Personen, {1} Finger (nicht übernommen)": "Assignment in sensor: {0} people, {1} fingers (not imported)",
      "Zuordnung wird geladen …": "Loading assignment …",
      "Zur Einrichtung": "Go to setup",
      "Zurück": "Back",
      "Zusammenführen bestätigen": "Confirm merge",
      "Zuschließen": "Lock",
      "zuschließen": "lock",
      "Zustandsfarben": "State colours",
      "{0} angelegt": "{0} created",
      "{0} bearbeiten": "Edit {0}",
      "{0} Einstellungen gesichert (ohne Schlüssel)": "{0} settings saved (without keys)",
      "{0} Einträge gibt es auf diesem Gerät nicht (z. B. Paket nicht aktiv) – werden übersprungen.": "{0} entries do not exist on this device (e.g. package not active) – skipped.",
      "{0} Finger": "{0} fingers",
      "{0} Finger · noch ca. {1} möglich": "{0} fingers · about {1} more possible",
      "{0} freigeben": "Release {0}",
      "{0} freigegeben": "{0} released",
      "{0} gelöscht": "{0} deleted",
      "{0} genau um {1} Uhr.": "{0} exactly at {1}.",
      "{0} gesperrt": "{0} blocked",
      "{0} Personen": "{0} people",
      "{0} sperren": "Block {0}",
      "{0} Tage": "{0} days",
      "{0} umbenennen": "Rename {0}",
      "{0} zufällig zwischen <b>{1}</b> und <b>{2}</b> Uhr, jeden Tag neu ausgewürfelt.": "{0} randomly between <b>{1}</b> and <b>{2}</b>, rolled anew every day.",
      "Öffnen": "Open",
      "Ø gesamt": "Ø total",
      "Ø Verbindung": "Ø connection",
      "Übernehmen": "Import",
      "– (Ersatz-WLAN)": "– (fallback WiFi)",
      "„bis“ muss nach „von“ liegen (nicht über Mitternacht).": "“to” must be after “from” (not across midnight).",
      "„{0}“ – antippen zum Korrigieren": "“{0}” – tap to correct",
      "„Öffnen“ und der Finger (Umschalten/Öffnen) ziehen die Falle – die Tür wird komplett geöffnet. „Auf“ schließt nur auf.": "“Open” and the finger (Toggle/Open) pull the latch – the door is opened completely. “Unlock” only unlocks.",
      "„Öffnen“ und „Umschalten“ per Finger ziehen die Falle. Der Motor dreht über „auf“ hinaus, bis die Tür frei ist – ohne eingebautes Schloss läuft er dabei lange.": "“Open” and “Toggle” by finger pull the latch. The motor turns beyond “unlocked” until the door is free – without the lock installed it runs for a long time.",
      "„Öffnen“ und „Umschalten“ schließen nur auf, die Klinke drückt man selbst.": "“Open” and “Toggle” only unlock, you press the handle yourself.",
      "← Zur App": "← Back to app",
      "① Nicht eingerichtet: Card Key eintragen (Schritt 2)": "① Not set up: enter the card key (step 2)",
      "② Nicht gekoppelt: Pairing durchführen (Schritt 3)": "② Not paired: run pairing (step 3)",
      "⚠️ Schloss nicht erreichbar – Batterie und Reichweite prüfen": "⚠️ Lock not reachable – check battery and range",
      "✅ Gekoppelt (Sparsam) – Zustand folgt beim nächsten Verbinden": "✅ Paired (economy) – status follows at the next connection",
      "✅ Gekoppelt und verbunden": "✅ Paired and connected",
      "✅ Gekoppelt – Zustand wird abgefragt …": "✅ Paired – querying status …",
      "📶 BOOT-Taste: Notfall-WLAN – ESP startet neu, Ersatz-WLAN 10 min": "📶 BOOT button: emergency WiFi – ESP restarts, fallback WiFi for 10 min",
      "📶 BOOT-Taste: WLAN ist verbunden – kein Notfall-WLAN nötig": "📶 BOOT button: WiFi is connected – no emergency WiFi needed",
      "📶 BOOT-Taste: WLAN wird gelöscht – ESP startet neu ins Ersatz-WLAN (Einrichtung)": "📶 BOOT button: deleting WiFi – ESP restarts into the fallback WiFi (setup)",
      "🔄 Keine Verbindung: Empfang prüfen oder ESP neu starten (nicht gleich neu pairen)": "🔄 No connection: check reception or restart the ESP (don’t re-pair right away)",
      "🔄 Verbinde mit dem Schloss …": "🔄 Connecting to the lock …",
      "🧪 TESTMODUS – kein echtes Schloss (use_simulation: false zum Betrieb)": "🧪 TEST MODE – no real lock (use_simulation: false for operation)"
    };
  }
  // Firmware-Texte mit Werten: Ersetzungen der Reihe nach (deutsche Teile → englisch), Werte bleiben stehen
  function enFw() {
    const F = { Daumen: 'thumb', Zeigefinger: 'index finger', Mittelfinger: 'middle finger', Ringfinger: 'ring finger', 'Kleiner Finger': 'little finger', 'kleiner Finger': 'little finger' };
    const FS = { Daumen: 'Thumb', Zeige: 'Index', Mittel: 'Middle', Ring: 'Ring', Klein: 'Little' };
    const ACT = { zu: 'lock', auf: 'unlock', 'öffnen': 'open', zuschließen: 'lock', aufschließen: 'unlock' };
    const ST = { zu: 'locked', auf: 'unlocked', 'geöffnet': 'opened' };
    const VB = { Aufgeschlossen: 'Unlocked', Zugeschlossen: 'Locked', 'Geöffnet': 'Opened' };
    const AC = { Standard: 'Default', Umschalten: 'Toggle', 'Aufschließen': 'Unlock', 'Zuschließen': 'Lock', 'Öffnen': 'Open', 'Nur Klingel': 'Doorbell only', Gesperrt: 'Blocked' };
    const WD = { Mo: 'Mon', Di: 'Tue', Mi: 'Wed', Do: 'Thu', Fr: 'Fri', Sa: 'Sat', So: 'Sun' };
    const WHY = { 'Fingerprint aus': 'fingerprint off', gesperrt: 'blocked', 'Sabotage-Alarm': 'tamper alarm', 'Übereinstimmung zu gering': 'match too low', 'Finger gesperrt': 'finger blocked',
      'Person gesperrt': 'person blocked', 'außerhalb der Zugangszeit': 'outside access time', 'keine gültige Uhrzeit': 'no valid time' };
    const FN = '(Daumen|Zeigefinger|Mittelfinger|Ringfinger|[Kk]leiner Finger)';
    return [
      // Finger, Hände, Aktionen, Wochentage (überall)
      [new RegExp('(rechter|linker) ' + FN, 'g'), (m, s, f) => (s === 'rechter' ? 'right ' : 'left ') + F[f]],
      [new RegExp(', (Links|Rechts), ' + FN, 'g'), (m, h, f) => ', ' + (h === 'Rechts' ? 'right' : 'left') + ', ' + F[f]],
      [/\b([RL])-(Daumen|Zeige|Mittel|Ring|Klein)\b/g, (m, s, f) => s + '-' + FS[f]],
      [/\((Standard|Umschalten|Aufschließen|Zuschließen|Öffnen|Nur Klingel|Gesperrt)\)/g, (m, a) => '(' + AC[a] + ')'],
      [/→ (Standard|Umschalten|Aufschließen|Zuschließen|Öffnen|Nur Klingel|Gesperrt)$/, (m, a) => '→ ' + AC[a]],
      [/\bPlatz (\d+) \(ohne Zuordnung\)/g, 'slot $1 (without assignment)'],
      [/\bPlatz (\d+)\b/g, 'slot $1'],
      [/\bZeitplan (\d)\b/g, 'Schedule $1'],
      // Ereignisse
      [/^(zu|auf|öffnen) (.+) \(jetzt (auf|zu|geöffnet)\)$/, (m, a, w, s) => ACT[a] + ' ' + w + ' (now ' + ST[s] + ')'],
      [/^(zu|auf|öffnen) (.+) \((Schloss nicht erreichbar|keine Bestätigung)\)$/, (m, a, w, y) => ACT[a] + ' ' + w + ' (' + (y === 'keine Bestätigung' ? 'no confirmation' : 'lock not reachable') + ')'],
      [/ – war schon (zu|auf)$/, (m, s) => ' – was already ' + ST[s]],
      [/^(zu|auf|öffnen) (.+) \(Status unbekannt(?: nach (\d+) Versuchen)?\)$/, (m, a, w, n) => ACT[a] + ' ' + w + ' (state unknown' + (n ? ' after ' + n + ' attempts' : '') + ')'],
      [/^(Zu|Auf) (.+): Status unbekannt – wird wiederholt$/, (m, a, w) => (a === 'Zu' ? 'Lock ' : 'Unlock ') + w + ': state unknown – retrying'],
      [/^↻ (Zu|Auf) (?:(.+) )?wiederholt \((\d+)\/(\d+)\)$/, (m, a, w, n, k) => '↻ ' + (a === 'Zu' ? 'Lock' : 'Unlock') + (w ? ' ' + w : '') + ' retried (' + n + '/' + k + ')'],
      [/^Gekoppelt \(User (\d+)\)$/, 'Paired (user $1)'],
      [/^⚠️ Motor lief (\d+) s – Schlossantrieb prüfen\/kalibrieren$/, '⚠️ Motor ran $1 s – check/calibrate the lock drive'],
      [/^Motor lief (\d+) s – Schlossantrieb prüfen\/kalibrieren$/, 'Motor ran $1 s – check/calibrate the lock drive'],
      [/^📶 WLAN gespeichert: (.*) – ESP startet neu$/, '📶 WiFi saved: $1 – ESP restarting'],
      [/^📶 WLAN gewechselt: /, '📶 WiFi changed: '],
      [/^📶 WLAN-Wechsel fehlgeschlagen: (.*) nicht erreichbar – altes WLAN$/, '📶 WiFi change failed: $1 not reachable – old WiFi'],
      [/^📶 WLAN-Wechsel nach /, '📶 WiFi change to '],
      [/ \((Fingerprint aus|gesperrt|Sabotage-Alarm|Übereinstimmung zu gering|Finger gesperrt|Person gesperrt|außerhalb der Zugangszeit|keine gültige Uhrzeit)\)$/, (m, w) => ' (' + WHY[w] + ')'],
      [/^Fingerprint gesperrt \((\d+) Fehlversuche\)$/, 'Fingerprint blocked ($1 failed attempts)'],
      [/^unbekannter Finger$/, 'unknown finger'],
      [/ – ESP startet neu$/, ' – ESP restarting'],
      // Sabotage
      [/^(⚠️ )?Sabotage: /, '$1Tamper: '],
      [/^⚠️ Sabotage-Alarm aktiv \(seit vor dem Neustart\): (.*) – prüfen und „Sabotage quittieren“$/, '⚠️ Tamper alarm active (since before the restart): $1 – check and acknowledge'],
      [/Belegung im Sensor verändert/g, 'slots in the sensor changed'],
      [/Notizspeicher verändert/g, 'notepad memory changed'],
      [/Treffer auf leerem slot (\d+) – nichts ausgeführt/, 'match on empty slot $1 – nothing done'],
      [/Treffer auf leerem Platz/g, 'match on empty slot'],
      [/Berührungsleitung seit über (\d+) s aktiv \(Kabel kurzgeschlossen oder Sensor blockiert\?\)/, 'touch line active for over $1 s (cable shorted or sensor blocked?)'],
      [/Berührungsleitung dauerhaft aktiv/g, 'touch line permanently active'],
      [/Sensor antwortet nicht/g, 'sensor not responding'],
      [/Zu viele Fehlversuche/g, 'too many failed attempts'],
      [/(\d+) Fehlversuche hintereinander/, '$1 failed attempts in a row'],
      // Fingerprint "Letzte Aktion"
      [/^Verbinde mit Schloss … – /, 'Connecting to lock … – '],
      [/^Wird ausgeführt – verbinde mit Schloss … – /, 'Running – connecting to lock … – '],
      [/^Nichts ausgeführt: keine Aktion – /, 'Nothing done: no action – '],
      [/^Nichts ausgeführt: /, 'Nothing done: '],
      [/^(Aufgeschlossen|Zugeschlossen|Geöffnet) – /, (m, v) => VB[v] + ' – '],
      [/^Fehlgeschlagen \((Aufgeschlossen|Zugeschlossen|Geöffnet), Schloss nicht erreicht\) – /, (m, v) => 'Failed (' + VB[v].toLowerCase() + ', lock not reached) – '],
      [/^Abgewiesen \((Fingerprint aus|gesperrt|Sabotage-Alarm|Übereinstimmung zu gering|Person gesperrt|außerhalb der Zugangszeit|keine gültige Uhrzeit)\) – /, (m, w) => 'Rejected (' + WHY[w] + ') – '],
      [/^Finger gesperrt – /, 'Finger blocked – '],
      [/^Klingel-Pause aktiv – /, 'Doorbell pause active – '],
      [/^🔔 Klingel – /, '🔔 Doorbell – '],
      [/^Zuordnung aus dem Sensor (übernommen|geladen): (\d+) Finger$/, (m, w, n) => 'Assignment ' + (w === 'geladen' ? 'loaded' : 'taken over') + ' from the sensor: ' + n + ' fingers'],
      [/^Abgebrochen: dieser Finger ist schon angelernt als (.*) ohne Zuordnung – mit „Letzten Finger zuordnen“ zuordnen$/, 'Cancelled: this finger is already enrolled as $1 without assignment – assign it with “Letzten Finger zuordnen”'],
      [/^Abgebrochen: dieser Finger ist schon angelernt als /, 'Cancelled: this finger is already enrolled as '],
      [/^Anlernen: Bild (\d+) von (\d+) ok – Finger abheben und erneut auflegen$/, 'Enrolling: image $1 of $2 ok – lift the finger and place it again'],
      [/^Anlernen: Bild (\d+) von (\d+) ok – Muster wird erstellt …$/, 'Enrolling: image $1 of $2 ok – creating template …'],
      [/^Angelernt auf slot (\d+) \(ohne Zuordnung\)$/, 'Enrolled on slot $1 (without assignment)'],
      [/^Doppelt: dieser Finger ist schon (.*) – nicht gespeichert$/, 'Duplicate: this finger is already $1 – not saved'],
      [/^(⚠️ )?Angelernt: /, '$1Enrolled: '],
      [/ auf slot (\d+)( – |$)/, ' on slot $1$2'],
      [/ – noch ca\. (\d+) Finger möglich$/, ' – about $1 more fingers possible'],
      [/Fingerprint-Speicher fast voll \((\d+) Plätze frei\)\. ?/, 'Fingerprint memory almost full ($1 slots free). '],
      [/^Prüfung: Finger einmal auflegen – ist er schon angelernt\? /, 'Check: place the finger once – is it already enrolled? '],
      [/^Finger ist neu – /, 'Finger is new – '],
      [/^Gleicher Finger/, 'Same finger'],
      [/^Aktion geändert: /, 'Action changed: '],
      [/^slot (\d+) liegt außerhalb 0-39 – bitte neu anlernen$/, 'Slot $1 is outside 0-39 – please enroll again'],
      [/^Dieser Finger ist schon slot (\d+) – dort erst löschen$/, 'This finger is already slot $1 – delete it there first'],
      [/^Zugeordnet: slot (\d+) = /, 'Assigned: slot $1 = '],
      [/^Speicherplatz (\d+) gelöscht$/, 'Memory slot $1 deleted'],
      [/^Sensor-Speicher nicht lesbar \(Code (-?\d+)\)$/, 'Sensor memory not readable (code $1)'],
      [/^Sensor-Speicher ungültig: /, 'Sensor memory invalid: '],
      [/^Person „(.*)“ nicht gefunden$/, 'Person “$1” not found'],
      [/^Umbenannt: (.*) \((\d+) Finger\)$/, 'Renamed: $1 ($2 fingers)'],
      [/^„(.*)“ existiert bereits – zum Zusammenführen innerhalb von 10 s erneut drücken$/, '“$1” already exists – press again within 10 s to merge'],
      [/^Zusammenführen nicht möglich – beide haben (.*)\. Erst einen davon löschen\.$/, 'Merging not possible – both have $1. Delete one of them first.'],
      [/^Zusammengeführt: (.*) \((\d+) Finger\)$/, 'Merged: $1 ($2 fingers)'],
      [/^Gelöscht: /, 'Deleted: '],
      [/^Person gesperrt: /, 'Person blocked: '], [/^Zuordnung im Sensor gefunden: (\d+) Personen, (\d+) Finger – übernehmen\?$/, 'Assignment found in sensor: $1 people, $2 fingers – import?'], [/^Zuordnung im Sensor nicht übernommen$/, 'Sensor assignment not imported'], [/^Person angelegt: /, 'Person created: '], [/^Person gelöscht: /, 'Person deleted: '], [/^Person freigegeben: /, 'Person released: '],
      [/^Zugangszeiten gespeichert: (.*) \((\d)\)$/, 'Access times saved: $1 ($2)'], [/^Zugangszeiten gelöscht: (.*) – darf immer$/, 'Access times deleted: $1 – always allowed'],
      [/^Zugangszeiten (.*): (\d) Zeitfenster$/, 'Access times $1: $2 time windows'], [/^Zugangszeiten (.*): immer$/, 'Access times $1: always'],
      [/^Zugang: Person „(.*)“ nicht gefunden$/, 'Access: person “$1” not found'], [/^Zugang: /, 'Access: '],
      // Zeitplan, Pairing-Info, Speicheraufteilung, Home Assistant
      [/^Keine Uhrzeit \(SNTP\/HA\) – Zeitplan pausiert/, 'No time (SNTP/HA) – schedule paused'],
      [/^Kein Zeitplan aktiv/, 'No schedule active'],
      [/Schedule (\d) ungültig! /g, 'Schedule $1 invalid! '],
      [/Nächstes: (Mo|Di|Mi|Do|Fr|Sa|So) /, (m, d) => 'Next: ' + WD[d] + ' '],
      [/ · Zuletzt: (Mo|Di|Mi|Do|Fr|Sa|So) /, (m, d) => ' · Last: ' + WD[d] + ' '],
      [/ nicht (zuschließen|aufschließen) ✗/, (m, a) => ' not ' + ACT[a] + ' ✗'],
      [/ (zuschließen|aufschließen)\b/g, (m, a) => ' ' + ACT[a]],
      [/ am (\d\d)\.(\d\d)\.(\d{4})$/, ' on $1.$2.$3'],
      [/ \(nachträglich erkannt\)$/, ' (detected later)'],
      [/^(\d+) KB – für große Aufteilung gebaut: einmal per USB flashen$/, '$1 KB – built for the large layout: flash once via USB'],
      [/ – für große Aufteilung gebaut: einmal per USB flashen$/, ' – built for the large layout: flash once via USB'],
      [/^⚠️ Schloss nicht erreichbar seit (gestern )?([\d.: ]+?)(?: \((\d+) Tage?\))? – Batterie und Reichweite prüfen$/, (m, y, w, d) => '⚠️ Lock not reachable since ' + (y ? 'yesterday ' : '') + w + (d ? ' (' + d + (d === '1' ? ' day)' : ' days)') : '') + ' – check battery and range'],
      [/^bereit zum Hinzufügen \(noch (\d+) min\)$/, 'ready to be added ($1 min left)'],
      [/^an \(Benutzer (.*)\)$/, 'on (user $1)'],
      [/^aus \(ohne Zugangsschutz gebaut\)$/, 'off (built without access protection)'],
      [/ – neuer Versuch …$/, ' – retrying …']
    ];
  }
  // @@i18n-end

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
