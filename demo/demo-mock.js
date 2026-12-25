/* Simulierter ESP für die Live-Demo der Web-App (demo/index.html).
 *
 * Die App spricht mit dem ESP über drei Wege: EventSource('/events') für alle Werte, fetch(POST) für Befehle und
 * XMLHttpRequest('/update') für den Firmware-Upload. Dieses Skript ersetzt alle drei im Browser und spielt einen
 * ESP mit Schloss nach. Es werden keine Anfragen ins Netz oder an ein Gerät geschickt: Alles, was nicht zur Demo
 * gehört (z. B. die Abfrage des neuesten Release bei GitHub), wird abgewiesen und gezählt (window.EQA_BLOCKED).
 *
 * Namen, Auswahllisten und Zahlengrenzen kommen aus den Paketen (demo-meta.js, erzeugt von gen-meta.py),
 * die Meldungen und ihre Formate entsprechen denen der Firmware. Die Demo läuft mit derselben eqiva-smart-lock-app.js
 * wie auf dem ESP. Geladen wird dieses Skript als normales Skript vor der App.
 */
(() => {
  'use strict';
  const META = window.EQA_META || {};
  const CFG = window.EQA_DEMO || {};
  const E = {};                                   // id -> Entität {id, name, value, state, ...}
  const sources = [];                             // offene EventSource-Objekte
  const timers = new Set();
  window.EQA_BLOCKED = 0;

  const pad = (n) => String(n).padStart(2, '0');
  // Uhr des simulierten ESP: echte Zeit plus Verschiebung aus der Simulation (Uhrzeit-Regler, bleibt in der Sitzung)
  let SIM_OFF = 0;
  try { SIM_OFF = +sessionStorage.getItem('eqa-sim-off') || 0; } catch (e) { /* privat */ }
  const nowD = () => new Date(Date.now() + SIM_OFF);
  const nowS = () => Math.floor((Date.now() + SIM_OFF) / 1000);
  const hhmm = (d) => { d = d || nowD(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const dec = (n) => n.toFixed(1).replace('.', ',');
  const rnd = (a, b) => a + Math.random() * (b - a);
  const later = (ms, fn) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };
  const v = (id) => E[id] ? E[id].value : undefined;
  // Ortszeit ohne Zone wie die Firmware ("2026-12-19T20:22:05"), nicht UTC
  const isoLocal = (d) => { d = d || nowD(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + hhmm(d) + ':' + pad(d.getSeconds()); };

  // ------------------------------------------------------------------ Entitäten
  function setVal(e, x) {
    const dom = e.id.slice(0, e.id.indexOf('/'));
    if (dom === 'switch' || dom === 'binary_sensor') { const b = x === true || x === 'ON'; e.value = b; e.state = b ? 'ON' : 'OFF'; }
    else if (dom === 'number' || dom === 'sensor') { e.value = Number(x); e.state = e.uom ? e.value + ' ' + e.uom : String(e.value); }
    else { e.value = String(x); e.state = String(x); }
  }
  function def(id, value, extra) {
    const i = id.indexOf('/');
    const e = E[id] || (E[id] = { id, name: id.slice(i + 1) });
    Object.assign(e, extra || {});
    setVal(e, value);
    return e;
  }
  function payload(e) {
    const d = { id: e.id, name: e.name, value: e.value, state: e.state };
    if (e.option) d.option = e.option;
    if (e.min_value !== undefined) { d.min_value = e.min_value; d.max_value = e.max_value; d.step = e.step; d.uom = e.uom; }
    if (e.mode) d.mode = e.mode;
    return d;
  }
  function emit(id) {
    const msg = JSON.stringify(payload(E[id]));
    sources.forEach((s) => s._send('state', msg));
  }
  function push(id, x) { if (!E[id]) def(id, x); else setVal(E[id], x); emit(id); }
  const pushIf = (id, x) => { if (E[id]) push(id, x); };

  // Meldung mit laufender Nummer wie die Firmware ("<ms>|<text>")
  const ms = () => String(Date.now() % 100000000);

  function build() {
    for (const id in META) {
      const m = META[id], i = id.indexOf('/'), dom = id.slice(0, i);
      if (dom === 'select') def(id, m.v || (m.o && m.o[0]) || '', { option: m.o || [] });
      else if (dom === 'number') def(id, m.v !== undefined ? m.v : (m.min || 0), { min_value: m.min, max_value: m.max, step: m.step || 1, uom: m.uom || '', mode: 'box' });
      else if (dom === 'switch') def(id, m.v === 'ON');
      else if (dom === 'text') def(id, m.v || '', { mode: m.mode || 'text' });
      else if (dom === 'sensor') def(id, 0);
      else if (dom === 'binary_sensor') def(id, false);
      else def(id, '');
    }
    const now = nowD(), ago = (min) => hhmm(new Date(now - min * 60000));
    const iso = (min) => isoLocal(new Date(now - min * 60000));
    const epoch = (min) => Math.floor((now - min * 60000) / 1000);

    // Schloss und Verbindung
    def('lock/Schloss', 'LOCKED');
    def('text_sensor/Zuletzt bekannter Zustand', 'LOCKED|' + epoch(38));
    def('text_sensor/Lock Status', 'LOCKED');
    def('text_sensor/Lock BLE State', 'ESTABLISHED');
    def('text_sensor/Bluetooth', 'Verbunden');
    def('text_sensor/Letzte Statusmeldung', iso(2));
    def('binary_sensor/Batterie schwach', false);
    def('sensor/Schloss Signal', -68, { uom: 'dBm' });
    def('sensor/WLAN Signal', -57, { uom: 'dBm' });
    def('sensor/ESP Temperatur', 31.5, { uom: '°C' });
    def('sensor/Uptime', 93784, { uom: 's' });
    def('sensor/Motorläufe', 214);
    def('sensor/Verbindungsaufbauten', 387);
    def('text_sensor/Batterie-Info', '1|' + epoch(60 * 24 * 41) + '|214|387;' + epoch(60 * 24 * 150) + '|' + epoch(60 * 24 * 41) + '|690|1210');

    // Gerät
    def('text_sensor/Konfiguration Version', CFG.version || '0.0.0');
    def('text_sensor/ESPHome Version', '2026.11.2');
    def('text_sensor/Gerätename', 'eqiva-smart-lock-demo');
    def('text_sensor/Einrichtungsstatus', '✅ Bereit – gekoppelt (User 2)');
    def('text_sensor/Pairing-Info', 'User 2 · 00:1A:22:12:34:56');
    def('text_sensor/Web-Zugang', 'an (Benutzer demo)');
    def('text_sensor/WLAN', 'Demo-WLAN');
    def('text_sensor/WLAN Netze', 'Demo-WLAN: -57dB\nNachbar: -81dB\nGast: -66dB\n');
    def('text_sensor/Speicheraufteilung', 'groß (1984 KB)');
    def('text_sensor/ESP Uhrzeit', hhmm());
    def('text_sensor/Home Assistant', 'verbunden (verschlüsselt)');
    def('switch/Home Assistant verwenden', true);
    def('text_sensor/Zugang Rückmeldung', '');

    // Ereignisse und Reaktionszeiten (Formate wie in der Firmware)
    evs = [ago(38) + ' 🔒 Zeitplan 1 (2,6 s)', ago(190) + ' 🔓 Anna R-Daumen (2,1 s)', ago(330) + ' 🔔 unbekannter Finger',
      ago(424) + ' 🔓 Zeitplan 2 (2,0 s)', ago(425) + ' ↻ Auf Zeitplan 2 wiederholt (1/2)', ago(426) + ' ⚠️ Auf Zeitplan 2: Status unbekannt – wird wiederholt', ago(610) + ' 🔒 HA/Web (3,0 s)'];
    rts = ['a|3.4|1.6|1.8|HA/Web|' + epoch(1500), 'z|3.0|0.0|3.0|HA/Web|' + epoch(610), 'a|2.1|0.0|1.2|Anna R-Daumen|' + epoch(190), 'z|2.6|0.0|2.6|Zeitplan 1|' + epoch(38)];
    pushEvents(false);

    // Zeitpläne
    def('text/Zeitplan 1', 'an 22:00 mo-fr zu ±10');
    def('text/Zeitplan 2', 'aus 07:00 sa,so auf');
    for (let n = 3; n <= 8; n++) if (E['text/Zeitplan ' + n]) def('text/Zeitplan ' + n, '');
    nextSched(false);

    // Einstellungen mit Demo-Werten
    const sel = (id, o) => { if (E[id] && E[id].option.includes(o)) def(id, o); };
    sel('select/Energiemodus', 'Ausgewogen');
    sel('select/Türgriff außen', 'Knauf');
    sel('select/Zustandsfarben', 'Verriegelt grün');
    sel('select/Bei Fehlversuch wiederholen', 'Aus');
    sel('select/Lock Settings Close Direction', 'Left');
    sel('select/Lock Settings Key Position', 'Vertical');
    sel('select/Lock Settings Turns', '1');
    ['switch/Fingerprint aktiv', 'switch/Fingerprint angeschlossen', 'switch/Status-LED vorhanden', 'switch/Klingel bei unbekanntem Finger'].forEach((id) => { if (E[id]) def(id, true); });

    // Fingerprint
    FP = { names: ['Anna', 'Ben', 'Clara', 'Putzfrau'], list: [
      { slot: 0, p: 0, hand: 'R', finger: 0, act: 1 }, { slot: 1, p: 0, hand: 'R', finger: 1, act: 2 }, { slot: 2, p: 1, hand: 'L', finger: 0, act: 1 },
      { slot: 3, p: 1, hand: 'R', finger: 0, act: 0 }, { slot: 4, p: 2, hand: 'R', finger: 1, act: 2 }], unmapped: [7],
      // Zugang über den Namen wie in der Firmware: gesperrt + Zeitfenster [Tage-Maske Bit 0 = Mo, von, bis]
      acc: { Clara: { b: 0, w: [[0x05, 480, 720], [0x10, 840, 1020]] }, Putzfrau: { b: 0, w: [[0x09, 540, 720]] } } };
    def('text_sensor/Fingerprint: Letzte Aktion', ago(190) + ' Aufgeschlossen – Anna, rechter Daumen');
    def('binary_sensor/Fingerprint Sabotage', false);
    def('binary_sensor/Fingerprint gesperrt', false);
    fpPublish();
  }

  // ------------------------------------------------------------------ Ereignisse, Reaktionszeiten, Zeitplan
  let evs = [], rts = [];
  function pushEvents(send) {
    def('text_sensor/Ereignisse', evs.join(' · '));
    def('text_sensor/Reaktionszeiten', rts.join('; '));
    if (send !== false) { emit('text_sensor/Ereignisse'); emit('text_sensor/Reaktionszeiten'); }
  }
  function addEvent(t) { evs.unshift(hhmm() + ' ' + t); evs = evs.slice(0, 10); pushEvents(); }

  const DAYN = ['so', 'mo', 'di', 'mi', 'do', 'fr', 'sa'], DAYL = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  function dayMatch(spec, day) {
    spec = String(spec || '').toLowerCase();
    if (/^(täglich|taeglich|alle)$/.test(spec)) return true;
    return spec.split(',').some((p) => {
      const r = p.split('-');
      if (r.length === 2) { const a = DAYN.indexOf(r[0]), b = DAYN.indexOf(r[1]); if (a < 0 || b < 0) return false;
        const A = (a + 6) % 7, B = (b + 6) % 7, D = (day + 6) % 7; return A <= B ? D >= A && D <= B : D >= A || D <= B; }
      return DAYN.indexOf(p) === day;
    });
  }
  function nextSched(send) {
    const now = nowD(), cur = now.getHours() * 60 + now.getMinutes();
    let best = null;
    for (let n = 1; n <= 8; n++) {
      const id = 'text/Zeitplan ' + n; if (!E[id]) continue;
      const m = String(E[id].value).trim().match(/^(an|aus)\s+(\d{1,2}):(\d\d)\s+(\S+)\s+(zu|auf|offen|öffnen)/i);
      if (!m || m[1].toLowerCase() !== 'an') continue;
      const min = (+m[2]) * 60 + (+m[3]);
      for (let d = 0; d <= 7; d++) {
        const day = (now.getDay() + d) % 7;
        if (!dayMatch(m[4], day) || (d === 0 && min <= cur)) continue;
        const t = d * 1440 + min;
        if (!best || t < best.t) best = { t, day, min, act: m[5].toLowerCase() };
        break;
      }
    }
    const what = { zu: 'zuschließen', auf: 'aufschließen', offen: 'öffnen', 'öffnen': 'öffnen' };
    const text = best ? 'Nächstes: ' + DAYL[best.day] + ' ' + pad(Math.floor(best.min / 60)) + ':' + pad(best.min % 60) + ' ' + what[best.act] : 'Kein Zeitplan aktiv';
    if (send === false) def('text_sensor/Zeitplan', text); else push('text_sensor/Zeitplan', text);
  }

  // ------------------------------------------------------------------ Schloss
  const L = { busy: false, motor: 0, conn: 0 };
  function lockCmd(cmd, src) {
    if (L.busy) return;
    src = src || 'HA/Web';
    const goal = { lock: 'LOCKED', unlock: 'UNLOCKED', open: 'OPENED' }[cmd], emoji = { lock: '🔒', unlock: '🔓', open: '🚪' }[cmd];
    const cur = v('text_sensor/Lock Status');
    if (cur === goal && cmd !== 'open') { addEvent(emoji + ' ' + src + ' – war schon ' + (cmd === 'lock' ? 'zu' : 'auf')); return; }
    const connected = v('text_sensor/Lock BLE State') === 'ESTABLISHED';
    const conn = connected ? 0 : Math.round(rnd(1.8, 3.2) * 10) / 10;
    const motor = Math.round((cmd === 'open' ? rnd(3.0, 3.8) : rnd(2.0, 2.9)) * 10) / 10;
    L.busy = true;
    if (!connected) { push('text_sensor/Bluetooth', 'Verbindungsaufbau'); push('text_sensor/Lock BLE State', 'CONNECTING'); }
    later(conn * 1000, () => {
      push('text_sensor/Bluetooth', 'Verbunden'); push('text_sensor/Lock BLE State', 'ESTABLISHED');
      push('lock/Schloss', 'MOVING'); push('text_sensor/Lock Status', 'MOVING');
      later(motor * 1000, () => {
        push('lock/Schloss', goal); push('text_sensor/Lock Status', goal);
        push('text_sensor/Zuletzt bekannter Zustand', goal + '|' + nowS());
        const total = Math.round((conn + motor) * 10) / 10;
        rts.push({ lock: 'z', unlock: 'a', open: 'o' }[cmd] + '|' + total.toFixed(1) + '|' + conn.toFixed(1) + '|' + motor.toFixed(1) + '|' + src + '|' + nowS());
        rts = rts.slice(-10);
        evs.unshift(hhmm() + ' ' + emoji + ' ' + src + ' (' + dec(total) + ' s)'); evs = evs.slice(0, 10); pushEvents();
        push('sensor/Motorläufe', v('sensor/Motorläufe') + 1);
        if (conn) push('sensor/Verbindungsaufbauten', v('sensor/Verbindungsaufbauten') + 1);
        push('text_sensor/Letzte Statusmeldung', isoLocal());
        L.busy = false;
        // Wie das echte Schloss: „Geöffnet“ nur, solange die Falle gezogen ist, danach wieder „auf“
        if (goal === 'OPENED') later(3000, () => { if (!L.busy && v('text_sensor/Lock Status') === 'OPENED') { push('lock/Schloss', 'UNLOCKED'); push('text_sensor/Lock Status', 'UNLOCKED'); } });
        if (v('select/Energiemodus') === 'Sparsam') later(7000, () => { if (!L.busy) { push('text_sensor/Bluetooth', 'Idle'); push('text_sensor/Lock BLE State', 'IDLE'); } });
      });
    });
  }

  // ------------------------------------------------------------------ Fingerprint
  let FP = null, enrollTimers = [];
  const fOpts = (id) => (E[id] && E[id].option) || [];
  function fpPublish() {
    // Wie die Firmware: Finger-Zuordnung (Fingerprint-Paket) und Personenliste mit Zugang (Kernpaket) getrennt
    while (FP.names.length && !FP.names[FP.names.length - 1]) FP.names.pop();
    for (const n in FP.acc) if (!FP.names.includes(n)) delete FP.acc[n];
    push('text_sensor/Personen', 'P1|' + FP.names.join(',') + '|' +
      FP.names.map((n, i) => { const a = n && FP.acc[n]; return a ? i.toString(16).toUpperCase() + ':' + a.b + ':' + a.w.map((w) => w[0].toString(16).toUpperCase().padStart(2, '0') + '.' + w[1] + '.' + w[2]).join('/') : ''; }).filter(Boolean).join(','));
    let fpn = FP.names.map((n, i) => (FP.list.some((f) => f.p === i) ? n : ''));   // Sensor: nur Personen mit Finger
    while (fpn.length && !fpn[fpn.length - 1]) fpn.pop();
    const s = 'FP2|' + fpn.join(',') + '|' + FP.list.map((f) => f.slot + ':' + f.p.toString(16).toUpperCase() + f.hand + f.finger + f.act).join(',') + '|' + FP.unmapped.join(',');
    push('text_sensor/Fingerprint Zuordnung', s);
    pushIf('sensor/Fingerabdrücke gespeichert', FP.list.length + FP.unmapped.length);
  }
  function fpMsg(t) { push('text_sensor/Fingerprint: Letzte Aktion', hhmm() + ' ' + t); }
  function fpSel() {
    const name = String(v('text/Person') || '').trim(), hn = v('select/Hand'), fn = v('select/Finger');
    const hand = fOpts('select/Hand').indexOf(hn) === 1 ? 'R' : 'L';
    return { name, hand, handName: hn, finger: Math.max(0, fOpts('select/Finger').indexOf(fn)), fingerName: fn, act: Math.max(0, fOpts('select/Aktion dieses Fingers').indexOf(v('select/Aktion dieses Fingers'))) };
  }
  const fpLabel = (s) => s.name + ', ' + s.handName + ' ' + s.fingerName;
  const fpFind = (p, hand, finger) => FP.list.find((f) => f.p === p && f.hand === hand && f.finger === finger);
  function fpPerson(name, create) {
    let p = FP.names.findIndex((n) => n.toLowerCase() === name.toLowerCase());
    if (p < 0 && create) { p = FP.names.findIndex((n) => !n); if (p < 0) p = FP.names.length; FP.names[p] = name; }
    return p;
  }
  // Anlernen: läuft die Demo im Rahmen der Simulation (demo/index.html), wartet jeder Schritt auf ein Tippen auf den
  // R503-Sensor der Simulation; einzeln geöffnet (app.html) läuft es wie bisher von selbst durch.
  const INTERACTIVE = window.parent !== window;
  let ENR = null;   // { s, again, n, i, stage: 'check' | 'img' }
  function enrollFinish() {
    const s = ENR.s;
    const p = fpPerson(s.name, true);
    let f = fpFind(p, s.hand, s.finger);
    if (f) f.act = s.act;
    else { let slot = 0; while (FP.list.some((x) => x.slot === slot) || FP.unmapped.includes(slot)) slot++; f = { slot, p, hand: s.hand, finger: s.finger, act: s.act }; FP.list.push(f); FP.list.sort((a, b) => a.slot - b.slot); }
    ENR = null;
    fpPublish();
    fpMsg('Angelernt: ' + fpLabel(s) + ' (Platz ' + f.slot + ')');
  }
  function enrollStep() {   // ein Auflegen während des Anlernens
    if (!ENR) return;
    if (ENR.stage === 'check') {
      ENR.stage = 'img'; ENR.i = 0;
      fpMsg((ENR.again ? 'Neu anlernen: ' : 'Anlernen: ') + fpLabel(ENR.s) + ' – Finger auflegen (Ring lila)');
      return;
    }
    ENR.i++;
    fpMsg('Anlernen: Bild ' + ENR.i + ' von ' + ENR.n + (ENR.i < ENR.n ? ' ok – abheben und erneut auflegen' : ' – Muster wird erstellt'));
    if (ENR.i >= ENR.n) later(1200, () => { if (ENR) enrollFinish(); });
  }
  function enroll() {
    const s = fpSel();
    if (!s.name) { fpMsg('Bitte zuerst eine Person eintragen'); return; }
    enrollTimers.forEach(clearTimeout); enrollTimers = [];
    const p0 = fpPerson(s.name, false), again = p0 >= 0 && !!fpFind(p0, s.hand, s.finger), n = Math.max(1, Math.round(v('number/Anlern-Scans') || 3));
    ENR = { s, again, n, i: 0, stage: 'check' };
    fpMsg('Prüfung: Finger einmal auflegen – ist er schon angelernt? (' + fpLabel(s) + ')');
    if (INTERACTIVE) return;
    let t = 0;
    const step = (dt) => { t += dt; enrollTimers.push(setTimeout(enrollStep, t)); };
    step(1600);
    for (let k = 1; k <= n; k++) step(1500);
  }

  // ------------------------------------------------------------------ Finger auflegen (R503 der Simulation)
  // Gleiche Reihenfolge wie die Firmware: Fingerprint aus/gesperrt, unbekannt (Fehlversuche, Klingel), Standard-Aktion,
  // Zugang der Person (gesperrt, Zeitfenster: außerhalb nur Zuschließen und Klingel), gesperrter Finger, Aktion.
  const FSHORT = ['Daumen', 'Zeige', 'Mittel', 'Ring', 'Klein'];
  const FLONG = ['Daumen', 'Zeigefinger', 'Mittelfinger', 'Ringfinger', 'kleiner Finger'];
  let fails = 0;
  function inWindow(a) {
    const d = nowD(), wd = (d.getDay() + 6) % 7, mi = d.getHours() * 60 + d.getMinutes();
    return a.w.some((w) => (w[0] >> wd) & 1 && mi >= w[1] && mi < w[2]);
  }
  function touch(slot) {
    if (ENR) { enrollStep(); return 'enroll'; }
    if (v('switch/Fingerprint aktiv') === false) { fpMsg('Abgewiesen (Fingerprint aus)'); return 'off'; }
    if (v('binary_sensor/Fingerprint gesperrt')) { fpMsg('Abgewiesen (gesperrt) – zu viele Fehlversuche'); return 'locked'; }
    const f = slot === 'unknown' ? null : FP.list.find((x) => x.slot === +slot);
    if (!f) {
      fails++;
      const max = Math.round(v('number/Max. Fehlversuche') || 5);
      if (fails >= max) {
        push('binary_sensor/Fingerprint gesperrt', true);
        addEvent('⛔ Fingerprint gesperrt (' + fails + ' Fehlversuche)'); fpMsg('Fingerprint gesperrt – ' + fails + ' Fehlversuche');
        return 'locked';
      }
      addEvent('❓ unbekannter Finger'); fpMsg('Unbekannter Finger');
      if (v('switch/Klingel bei unbekanntem Finger')) later(1500, () => addEvent('🔔 unbekannter Finger'));
      return 'unknown';
    }
    fails = 0;
    const name = FP.names[f.p], who = name + ', ' + (f.hand === 'R' ? 'rechter' : 'linker') + ' ' + FLONG[f.finger];
    const short = name + ' ' + f.hand + '-' + FSHORT[f.finger];
    let act = f.act;
    if (act === 0) { const d = v('select/Standard-Aktion (Finger ohne Zuordnung)'); act = d === 'Umschalten' ? 1 : d === 'Aufschließen' ? 2 : 4; }
    const a = FP.acc[name];
    let why = '';
    if (a && a.b) why = 'Person gesperrt';
    else if (a && a.w.length && !inWindow(a)) {
      const lockOk = act === 3 || act === 5 || (act === 1 && v('text_sensor/Lock Status') !== 'LOCKED');
      if (act === 1 && lockOk) act = 3;
      if (!lockOk) why = 'außerhalb der Zugangszeit';
    }
    if (why) { fpMsg('Abgewiesen (' + why + ') – ' + who); addEvent('⛔ ' + short + ' (' + why + ')'); return why === 'Person gesperrt' ? 'blocked' : 'denied'; }
    if (act === 6) { fpMsg('Finger gesperrt – ' + who); addEvent('⛔ ' + short + ' (Finger gesperrt)'); return 'blocked'; }
    if (act === 5) { fpMsg('Klingel – ' + who); addEvent('🔔 ' + short); return 'ok'; }
    const st = v('text_sensor/Lock Status');
    const cmd = act === 1 ? (st === 'LOCKED' ? 'unlock' : 'lock') : act === 2 ? 'unlock' : act === 3 ? 'lock' : 'open';
    fpMsg({ unlock: 'Aufgeschlossen', lock: 'Zugeschlossen', open: 'Geöffnet' }[cmd] + ' – ' + who);
    lockCmd(cmd, short);
    return 'ok';
  }
  window.EQA_SIM = {
    fingers: () => FP.list.map((f) => ({ slot: f.slot, person: FP.names[f.p], hand: f.hand, finger: f.finger, act: f.act,
      blocked: !!(FP.acc[FP.names[f.p]] && FP.acc[FP.names[f.p]].b), wins: (FP.acc[FP.names[f.p]] || { w: [] }).w.length })),
    touch,
    enrolling: () => (ENR ? { stage: ENR.stage, i: ENR.i, n: ENR.n, person: ENR.s.name, hand: ENR.s.hand, finger: ENR.s.finger } : null),
    lastMsg: () => String(v('text_sensor/Fingerprint: Letzte Aktion') || ''),
    offset: () => SIM_OFF,
    now: () => nowD(),
    setOffset: (ms) => {
      SIM_OFF = Math.round(ms) || 0;
      try { sessionStorage.setItem('eqa-sim-off', String(SIM_OFF)); } catch (e) { /* privat */ }
      push('text_sensor/ESP Uhrzeit', hhmm()); nextSched();
    },
  };

  // ------------------------------------------------------------------ Befehle der App
  function restart(delay) {
    sources.forEach((s) => s._drop());
    L.busy = false;
    later(delay || 3500, () => sources.forEach((s) => s._open()));
  }
  function press(id, q) {
    switch (id) {
      case 'button/Status abfragen':
        push('text_sensor/Letzte Statusmeldung', isoLocal());
        if (v('text_sensor/Lock BLE State') !== 'ESTABLISHED') { push('text_sensor/Bluetooth', 'Verbindungsaufbau'); later(2200, () => { push('text_sensor/Bluetooth', 'Verbunden'); push('text_sensor/Lock BLE State', 'ESTABLISHED'); }); }
        break;
      case 'button/ESP Restart': restart(3500); break;
      case 'button/Batterien gewechselt': addEvent('⚙️ Batterien gewechselt'); push('sensor/Motorläufe', 0); push('sensor/Verbindungsaufbauten', 0); break;
      case 'button/Sabotage quittieren': fails = 0; push('binary_sensor/Fingerprint Sabotage', false); push('binary_sensor/Fingerprint gesperrt', false); break;
      case 'button/WLAN-Netze suchen': later(2000, () => push('text_sensor/WLAN Netze', 'Demo-WLAN: -57dB\nNachbar: -80dB\nGastnetz: -66dB\nFRITZ!Box 7590: -72dB\n')); break;
      case 'button/Kopplung entfernen':
        push('text_sensor/Einrichtungsstatus', '① Schloss koppeln – Karten-Schlüssel eingeben'); push('text_sensor/Pairing-Info', ''); push('lock/Schloss', 'UNKNOWN'); push('text_sensor/Lock Status', 'UNKNOWN');
        addEvent('⚙️ Kopplung entfernt'); break;
      case 'button/BLE Pair _Start_':
        if (String(v('text/BLE Pair Card Key') || '').replace(/\s/g, '').length < 8) { addEvent('✗ Pairing nicht bestätigt'); break; }
        later(2600, () => {
          push('text_sensor/Pairing-Info', 'User 2 · 00:1A:22:12:34:56 · neu'); push('text_sensor/Einrichtungsstatus', '✅ Bereit – gekoppelt (User 2)');
          addEvent('🔗 Gekoppelt (User 2)'); push('text/BLE Pair Card Key', '');
        }); break;
      case 'button/Pairing abbrechen': break;
      case 'button/Zuordnung aus Sensor laden': fpMsg('Zuordnung aus dem Sensor geladen: ' + FP.list.length + ' Finger'); push('text_sensor/Fingerprint: Zuordnung im Sensor', ''); break;
      case 'button/Sensor-Zuordnung verwerfen': { fpMsg('Zuordnung im Sensor nicht übernommen'); const o = v('text_sensor/Fingerprint: Zuordnung im Sensor') || ''; if (o && o[0] !== '~') push('text_sensor/Fingerprint: Zuordnung im Sensor', '~' + o); break; }
      case 'button/Finger anlernen': enroll(); break;
      case 'button/Anlernen abbrechen': enrollTimers.forEach(clearTimeout); enrollTimers = []; ENR = null; fpMsg('Anlernen abgebrochen'); break;
      case 'button/Fingerprint Sperre aufheben': fails = 0; push('binary_sensor/Fingerprint gesperrt', false); fpMsg('Sperre aufgehoben'); break;
      case 'button/Finger löschen': {
        const s = fpSel(), p = fpPerson(s.name, false), f = p >= 0 && fpFind(p, s.hand, s.finger);
        if (!f) { fpMsg('Kein angelernter Finger: ' + fpLabel(s)); break; }
        FP.list = FP.list.filter((x) => x !== f); fpPublish(); fpMsg('Gelöscht: ' + fpLabel(s)); break; }
      case 'button/Speicherplatz löschen': {
        const slot = Math.round(v('number/Speicherplatz (Nr.)'));
        FP.list = FP.list.filter((x) => x.slot !== slot); FP.unmapped = FP.unmapped.filter((x) => x !== slot); fpPublish(); fpMsg('Platz ' + slot + ' gelöscht'); break; }
      case 'button/Person umbenennen': {
        const from = String(v('text/Person') || '').trim(), to = String(v('text/Neuer Name') || '').trim(), p = fpPerson(from, false);
        if (p < 0 || !to) { fpMsg('Person nicht gefunden: ' + from); break; }
        const q = fpPerson(to, false);
        if (q >= 0 && q !== p) { FP.list.forEach((f) => { if (f.p === p) f.p = q; }); FP.names[p] = ''; delete FP.acc[from]; } else { FP.names[p] = to; if (FP.acc[from]) { FP.acc[to] = FP.acc[from]; delete FP.acc[from]; } }
        fpPublish(); fpMsg('Umbenannt: ' + from + ' → ' + to); break; }
      case 'button/Aktion übernehmen': {
        const s = fpSel(), p = fpPerson(s.name, false), f = p >= 0 && fpFind(p, s.hand, s.finger);
        if (!f) { fpMsg('Kein angelernter Finger: ' + fpLabel(s)); break; }
        f.act = s.act; fpPublish(); fpMsg('Aktion geändert: ' + fpLabel(s) + ' → ' + v('select/Aktion dieses Fingers')); break; }
      case 'button/Letzten Finger zuordnen': {
        const s = fpSel();
        if (!s.name) { fpMsg('Bitte zuerst eine Person eintragen'); break; }
        if (!FP.unmapped.length) { fpMsg('Kein Finger ohne Zuordnung vorhanden'); break; }
        const slot = FP.unmapped.pop(), p = fpPerson(s.name, true);
        FP.list.push({ slot, p, hand: s.hand, finger: s.finger, act: s.act }); FP.list.sort((a, b) => a.slot - b.slot); fpPublish();
        fpMsg('Zugeordnet: Platz ' + slot + ' = ' + fpLabel(s)); break; }
      default: break;
    }
  }
  function setText(id, val) {
    push(id, val);
    if (/^text\/Zeitplan \d+$/.test(id)) nextSched();
    else if (id === 'text/Person verwalten') {
      const v = String(val).split('|'), name = v[0], kind = v[1], arg = v.slice(2).join('|');
      push(id, '');
      if (kind === 'neu') {
        if (!name || FP.names.includes(name) || FP.names.filter(Boolean).length >= 16) return;
        const i = FP.names.findIndex((n) => !n); if (i >= 0) FP.names[i] = name; else FP.names.push(name);
        addEvent('⚙️ Person angelegt: ' + name); fpPublish(); return;
      }
      if (!FP.names.includes(name)) return;
      if (kind === 'loeschen') {
        const i = FP.names.indexOf(name);
        if (FP.list.some((f) => f.p === i)) return;
        FP.names[i] = ''; addEvent('⚙️ Person gelöscht: ' + name); fpPublish(); return;
      }
      const a = FP.acc[name] || (FP.acc[name] = { b: 0, w: [] });
      if (kind === 'b') { a.b = arg === '1' ? 1 : 0; fpMsg((a.b ? 'Person gesperrt: ' : 'Person freigegeben: ') + name); addEvent('⚙️ ' + (a.b ? 'Person gesperrt: ' : 'Person freigegeben: ') + name); }
      else { a.w = arg.split(';').filter(Boolean).map((t) => { const x = t.split('.'); return [parseInt(x[0], 16), +x[1], +x[2]]; }).slice(0, 4);
        fpMsg(a.w.length ? 'Zugangszeiten gespeichert: ' + name + ' (' + a.w.length + ')' : 'Zugangszeiten gelöscht: ' + name + ' – darf immer');
        addEvent('⚙️ Zugangszeiten ' + name + ': ' + (a.w.length ? a.w.length + ' Zeitfenster' : 'immer')); }
      if (!a.b && !a.w.length) delete FP.acc[name];
      push(id, '');
      fpPublish();
    } else if (id === 'text/Person komplett löschen') {
      const i = FP.names.indexOf(String(val)); push(id, '');
      if (i < 0) return;
      const n = FP.list.filter((f) => f.p === i).length;
      FP.list = FP.list.filter((f) => f.p !== i); FP.names[i] = '';
      fpMsg('Person gelöscht: ' + val + ' (' + n + ' Finger)'); addEvent('⚙️ Person gelöscht: ' + val + ' (' + n + ' Finger)'); fpPublish();
    } else if (id === 'text/Web-Zugang setzen') {
      const u = String(val).split('\n'), pw = u.slice(1).join('\n');
      if (pw.length < 8) push('text_sensor/Zugang Rückmeldung', ms() + '|Passwort: 8–64 Zeichen');
      else { push('text_sensor/Web-Zugang', 'an (Benutzer ' + u[0] + ')'); push('text_sensor/Zugang Rückmeldung', ms() + '|ok'); }
    } else if (id === 'text/WLAN setzen') {
      const ssid = String(val).split('\n')[0];
      push('text_sensor/Zugang Rückmeldung', ms() + '|wifi_try');
      later(2500, () => { if (ssid) { push('text_sensor/WLAN', ssid); push('text_sensor/Zugang Rückmeldung', ms() + '|wifi_ok'); } else push('text_sensor/Zugang Rückmeldung', ms() + '|wifi_fail'); });
    }
  }
  function handle(path, q) {
    const parts = path.replace(/^\/+/, '').split('/').map(decodeURIComponent);
    if (parts.length < 3) return false;
    const dom = parts[0], name = parts[1], act = parts[2], id = dom + '/' + name;
    if (dom === 'lock') { if (name === 'Schloss' && /^(lock|unlock|open)$/.test(act)) lockCmd(act, 'HA/Web'); return true; }
    if (!E[id]) return false;
    const e = E[id];
    if (dom === 'select' && act === 'set') {
      if (e.option.includes(q.get('option'))) { push(id, q.get('option')); if (id === 'select/Energiemodus' && q.get('option') === 'Sparsam' && !L.busy) later(5000, () => { push('text_sensor/Bluetooth', 'Idle'); push('text_sensor/Lock BLE State', 'IDLE'); }); else if (id === 'select/Energiemodus' && !L.busy) { push('text_sensor/Bluetooth', 'Verbunden'); push('text_sensor/Lock BLE State', 'ESTABLISHED'); } }
    } else if (dom === 'number' && act === 'set') {
      let x = Number(q.get('value')); if (!isFinite(x)) return false;
      if (e.min_value !== undefined) x = Math.min(e.max_value, Math.max(e.min_value, x));
      push(id, x);
    } else if (dom === 'text' && act === 'set') setText(id, q.get('value') || '');
    else if (dom === 'switch') {
      const now = e.value; let nv = act === 'turn_on' ? true : act === 'turn_off' ? false : !now;
      push(id, nv);
      if (id === 'switch/Home Assistant verwenden') {
        if (nv) push('text_sensor/Home Assistant', 'bereit zum Hinzufügen (noch 15 min)');
        else { push('text_sensor/Home Assistant', 'nicht eingerichtet'); restart(3500); }
      }
    } else if (dom === 'button' && act === 'press') press(id, q);
    else return false;
    return true;
  }

  // ------------------------------------------------------------------ Ersatz für EventSource, fetch und XMLHttpRequest
  class MockES {
    constructor(url) {
      this.url = url; this.readyState = 0; this._h = {};
      sources.push(this);
      this._open(120);
    }
    addEventListener(t, f) { (this._h[t] = this._h[t] || []).push(f); }
    removeEventListener(t, f) { this._h[t] = (this._h[t] || []).filter((x) => x !== f); }
    close() { this.readyState = 2; const i = sources.indexOf(this); if (i >= 0) sources.splice(i, 1); clearInterval(this._ping); }
    _fire(t, data) { const ev = { type: t, data }; (this._h[t] || []).slice().forEach((f) => { try { f(ev); } catch (e) { console.error(e); } }); const o = this['on' + t]; if (typeof o === 'function') o(ev); }
    _send(t, data) { if (this.readyState === 1) this._fire(t, data); }
    _open(delay) {
      later(delay === undefined ? 0 : delay, () => {
        if (this.readyState === 2) return;
        this.readyState = 1; this._fire('open', '');
        this._fire('ping', JSON.stringify({ title: 'Lock (Demo)' }));
        Object.keys(E).forEach((id) => this._fire('state', JSON.stringify(payload(E[id]))));
        clearInterval(this._ping);
        this._ping = setInterval(() => this._send('ping', '{}'), 10000);   // wie ESPHome: alle 10 s
      });
    }
    _drop() { if (this.readyState === 2) return; this.readyState = 0; clearInterval(this._ping); this._fire('error', ''); }
  }
  window.EventSource = MockES;

  const origFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (url, opts) {
    let u;
    try { u = new URL(String(url && url.url ? url.url : url), location.href); } catch (e) { return Promise.reject(new TypeError('Demo: ungültige Adresse')); }
    const method = ((opts && opts.method) || (url && url.method) || 'GET').toUpperCase();
    if (u.origin !== location.origin) { window.EQA_BLOCKED++; return Promise.reject(new TypeError('Demo: keine Verbindung ins Netz')); }
    if (method === 'POST') {
      const ok = handle(u.pathname, u.searchParams);
      return Promise.resolve(new Response(ok ? '' : 'not found', { status: ok ? 200 : 404 }));
    }
    return origFetch ? origFetch(url, opts) : Promise.reject(new TypeError('Demo: fetch nicht verfügbar'));
  };

  const RealXHR = window.XMLHttpRequest;
  class MockXHR {
    constructor() { this._real = null; this.upload = {}; this.status = 0; this.responseText = ''; this.readyState = 0; }
    open(m, url) { this._m = m; this._url = String(url); if (!/^\/update(\?|$)/.test(this._url)) { this._real = new RealXHR(); this._real.open.apply(this._real, arguments); } }
    setRequestHeader() { if (this._real) this._real.setRequestHeader.apply(this._real, arguments); }
    send(body) {
      if (this._real) { ['onload', 'onerror', 'onabort', 'ontimeout', 'onreadystatechange'].forEach((k) => { this._real[k] = this[k]; }); return this._real.send(body); }
      let size = 1500000; try { const f = body.get('update'); if (f && f.size) size = f.size; } catch (e) { /* kein FormData */ }
      let sent = 0;
      const tick = setInterval(() => {
        sent = Math.min(size, sent + size / 12);
        if (this.upload.onprogress) this.upload.onprogress({ lengthComputable: true, loaded: sent, total: size });
        if (sent >= size) {
          clearInterval(tick);
          later(500, () => { this.status = 200; this.responseText = 'Update Successful!'; if (this.onload) this.onload(); restart(6000); });
        }
      }, 220);
    }
    abort() { if (this._real) this._real.abort(); }
  }
  window.XMLHttpRequest = MockXHR;
  window.EQA_PUSH = push;   // nur für Tests der Demo (Zustände von außen setzen)

  // ------------------------------------------------------------------ Start, Zeit, Messwerte
  build();
  setInterval(() => {
    push('text_sensor/ESP Uhrzeit', hhmm());
    push('sensor/Uptime', v('sensor/Uptime') + 60);
    nextSched();
  }, 60000);
  setInterval(() => {
    push('sensor/WLAN Signal', Math.round(-57 + rnd(-3, 3)));
    push('sensor/Schloss Signal', Math.round(-68 + rnd(-4, 4)));
  }, 45000);
})();
