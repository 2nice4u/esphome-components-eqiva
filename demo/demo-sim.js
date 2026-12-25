/* Live-Demo: Simulationsbereich neben der echten Web-App (nur Demo, gibt es auf dem ESP nicht).
 * - R503-Sensor: Finger auswählen und auf den Sensor tippen; beim Anlernen jedes Bild einzeln auflegen.
 * - Uhrzeit: verschiebt die Uhr des simulierten ESP (Zeitfenster, Zeitpläne, Uhrzeit oben in der App).
 * Die App läuft unverändert in app.html (iframe); deren simulierter ESP (demo-mock.js) stellt window.EQA_SIM bereit.
 * Sprache wie in der App: gespeicherte Wahl (localStorage "eqa-lang"), sonst Browsersprache.
 */
(() => {
  'use strict';
  const frame = document.getElementById('app');
  const sim = () => { try { return frame.contentWindow && frame.contentWindow.EQA_SIM; } catch (e) { return null; } };
  const lang = () => {
    let l = '';
    try { l = localStorage.getItem('eqa-lang') || ''; } catch (e) { /* privat */ }
    return l === 'de' || l === 'en' ? l : (/^de/i.test(navigator.language || 'de') ? 'de' : 'en');
  };
  const TX = {
    de: {
      bar: '<b>Live-Demo</b> · oben bzw. links die echte Web-App, daneben die <span class="sim">Simulation</span> – die gibt es nur hier, nicht auf dem ESP. Es wird nichts an ein Gerät gesendet.',
      jump: 'Zur Simulation ↓', app: 'Web-App (wie auf dem ESP)', sim: 'Simulation · nur Demo',
      r503: 'R503-Sensor', r503sub: 'Finger wählen, dann auf den Sensor tippen.', unknown: 'Unbekannter Finger', none: 'Noch keine Finger angelernt',
      ready: 'Bereit.', readySub: 'Ring aus = Sensor wartet', scan: 'Finger wird geprüft …',
      enr: 'Anlernen läuft', enrCheck: 'Einmal auflegen – Prüfung, ob der Finger schon angelernt ist.', enrImg: (i, n) => 'Bild ' + (i + 1) + ' von ' + n + ' – auf den Sensor tippen.',
      blocked: 'gesperrt', wins: 'Zeitfenster', L: 'linker', R: 'rechter', F: ['Daumen', 'Zeigefinger', 'Mittelfinger', 'Ringfinger', 'kleiner Finger'],
      leg: ['prüft', 'erkannt', 'abgewiesen', 'gesperrt'], noApp: 'Die Web-App lädt noch …',
      res: { ok: 'Erkannt', unknown: 'Nicht erkannt', denied: 'Abgewiesen – außerhalb der Zugangszeit', blocked: 'Abgewiesen – gesperrt',
        locked: 'Fingerprint gesperrt – zu viele Fehlversuche', off: 'Abgewiesen – Fingerprint ist aus' },
      resSub: { ok: 'Das Schloss reagiert in der App.', unknown: 'Ereignis und ggf. Klingel in der App.', denied: 'Ereignis „⛔“ in der App.', blocked: 'Ereignis „⛔“ in der App.',
        locked: 'In der App unter Personen aufheben.', off: 'In der App unter Personen einschalten.' },
      clk: 'Uhrzeit der Simulation', clkSub: 'Gilt für den simulierten ESP: Zeitfenster, Zeitpläne und die Uhrzeit oben in der App.', moved: 'verstellt', real: 'Echte Zeit',
      days: ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'],
    },
    en: {
      bar: '<b>Live demo</b> · above or on the left the real web app, next to it the <span class="sim">simulation</span> – it only exists here, not on the ESP. Nothing is sent to any device.',
      jump: 'To the simulation ↓', app: 'Web app (as on the ESP)', sim: 'Simulation · demo only',
      r503: 'R503 sensor', r503sub: 'Pick a finger, then tap the sensor.', unknown: 'Unknown finger', none: 'No fingers enrolled yet',
      ready: 'Ready.', readySub: 'Ring off = sensor waiting', scan: 'Checking finger …',
      enr: 'Enrolling', enrCheck: 'Place once – checking whether the finger is already enrolled.', enrImg: (i, n) => 'Image ' + (i + 1) + ' of ' + n + ' – tap the sensor.',
      blocked: 'blocked', wins: 'time windows', L: 'left', R: 'right', F: ['thumb', 'index finger', 'middle finger', 'ring finger', 'little finger'],
      leg: ['checking', 'recognised', 'rejected', 'blocked'], noApp: 'The web app is still loading …',
      res: { ok: 'Recognised', unknown: 'Not recognised', denied: 'Rejected – outside access time', blocked: 'Rejected – blocked',
        locked: 'Fingerprint locked – too many attempts', off: 'Rejected – fingerprint is off' },
      resSub: { ok: 'The lock reacts in the app.', unknown: 'Event and bell (if enabled) in the app.', denied: '“⛔” event in the app.', blocked: '“⛔” event in the app.',
        locked: 'Release it in the app under People.', off: 'Switch it on in the app under People.' },
      clk: 'Simulated time', clkSub: 'Applies to the simulated ESP: time windows, schedules and the clock at the top of the app.', moved: 'changed', real: 'Real time',
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    },
  };
  let T = TX[lang()];
  const COL = { scan: '#3b82f6', ok: '#22c55e', bad: '#ef4444', lila: '#a855f7' };
  const RES = { ok: 'ok', unknown: 'bad', denied: 'bad', off: 'bad', blocked: 'lila', locked: 'lila' };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const FP_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round"><path d="M12 11v3a6 6 0 0 1-1 3.3M8.5 7.6A5 5 0 0 1 17 11v1.5M6.4 10A6 6 0 0 0 6 12v2a9 9 0 0 0 .8 3.6M15 15a10 10 0 0 1-.9 4M9 12a3 3 0 0 1 6 0v1M4.5 7.5A9 9 0 0 1 20 9.5M12 3a9 9 0 0 1 6 2.3"/></svg>';

  // ------------------------------------------------------------------ Aufbau
  let busy = false, sig = '';
  function build() {
    T = TX[lang()];
    document.documentElement.lang = lang();
    document.getElementById('bar').innerHTML = '<span>' + T.bar + '</span><a href="#sim">' + esc(T.jump) + '</a>';
    document.getElementById('appcap').textContent = T.app;
    document.getElementById('simcap').textContent = T.sim;
    document.getElementById('simbody').innerHTML =
      '<div class="sk"><h3>' + FP_SVG.replace('<svg ', '<svg width="18" height="18" stroke="currentColor" ') + esc(T.r503) + '</h3>' +
      '<div class="mut">' + esc(T.r503sub) + '</div><select id="fsel" aria-label="' + esc(T.r503) + '"></select>' +
      '<div class="row"><button type="button" class="sensor" id="sensor" aria-label="' + esc(T.r503) + '">' + FP_SVG + '</button>' +
      '<div class="msg" id="smsg"></div></div>' +
      '<div class="leg">' + T.leg.map((l, i) => '<span style="--c:' + [COL.scan, COL.ok, COL.bad, COL.lila][i] + '">' + esc(l) + '</span>').join('') + '</div></div>' +
      '<div class="sk"><h3>' + esc(T.clk) + '</h3><div class="clk"><span id="ctime"></span><span class="badge" id="cbadge" hidden>' + esc(T.moved) + '</span></div>' +
      '<input type="range" id="crange" min="0" max="167" step="1" aria-label="' + esc(T.clk) + '">' +
      '<div class="row" style="margin-top:6px;justify-content:space-between"><span class="mut">' + esc(T.clkSub) + '</span>' +
      '<button type="button" class="lnk" id="creal">' + esc(T.real) + '</button></div></div>';
    document.getElementById('sensor').addEventListener('click', onTouch);
    document.getElementById('crange').addEventListener('input', onClock);
    document.getElementById('creal').addEventListener('click', () => { const s = sim(); if (s) s.setOffset(0); refresh(true); });
    sig = '';
    setMsg(T.ready, T.readySub);
    ring('');
    refresh(true);
  }
  function ring(c, pulse) {
    const s = document.getElementById('sensor');
    if (!s) return;
    s.style.borderColor = c || '#3a4150';
    s.style.boxShadow = c && !pulse ? '0 0 22px ' + c : 'none';
    s.style.setProperty('--rc', c || 'transparent');
    s.classList.toggle('pulse', !!pulse);
  }
  function setMsg(a, b) {
    const m = document.getElementById('smsg');
    if (m) m.innerHTML = esc(a) + (b ? '<br><span class="mut">' + esc(b) + '</span>' : '');
  }
  const fName = (f) => f.person + ' – ' + (f.hand === 'R' ? T.R : T.L) + ' ' + T.F[f.finger];

  // ------------------------------------------------------------------ laufend abgleichen (Finger, Anlernen, Uhr)
  function refresh(force) {
    const s = sim(), sel = document.getElementById('fsel');
    if (!sel) return;
    if (!s) { sel.innerHTML = '<option>' + esc(T.noApp) + '</option>'; sel.disabled = true; return; }
    const list = s.fingers();
    const nsig = JSON.stringify(list) + lang();
    if (force || nsig !== sig) {
      sig = nsig;
      const keep = sel.value;
      const by = {};
      list.forEach((f) => { (by[f.person] = by[f.person] || []).push(f); });
      sel.innerHTML = Object.keys(by).map((p) => {
        const f0 = by[p][0];
        const lab = p + (f0.blocked ? ' · ' + T.blocked : f0.wins ? ' · ' + T.wins : '');
        return '<optgroup label="' + esc(lab) + '">' + by[p].map((f) => '<option value="' + f.slot + '">' + esc(fName(f)) + '</option>').join('') + '</optgroup>';
      }).join('') + '<optgroup label="–"><option value="unknown">' + esc(T.unknown) + '</option></optgroup>';
      if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
    }
    const e = s.enrolling();
    sel.disabled = !!e;
    if (e && !busy) {
      ring(COL.lila, true);
      setMsg(T.enr + ': ' + fName({ person: e.person, hand: e.hand, finger: e.finger }), e.stage === 'check' ? T.enrCheck : T.enrImg(e.i, e.n));
    } else if (!e && document.getElementById('sensor').classList.contains('pulse') && !busy) {
      ring(''); setMsg(T.ready, T.readySub);
    }
    // Uhr
    const d = s.now(), wd = (d.getDay() + 6) % 7;
    const r = document.getElementById('crange');
    if (r && document.activeElement !== r) r.value = String(wd * 24 + d.getHours());
    document.getElementById('ctime').textContent = T.days[wd] + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    document.getElementById('cbadge').hidden = Math.abs(s.offset()) < 60000;
  }
  function onClock(ev) {
    const s = sim();
    if (!s) return;
    const h = +ev.target.value, real = new Date();
    const monday = new Date(real); monday.setHours(0, real.getMinutes(), 0, 0);
    monday.setDate(monday.getDate() - ((real.getDay() + 6) % 7));
    s.setOffset(monday.getTime() + h * 3600000 - real.getTime());
    refresh();
  }
  function onTouch() {
    const s = sim();
    if (!s || busy) return;
    const e = s.enrolling();
    if (e) { ring(COL.scan); setTimeout(() => { s.touch('enroll'); refresh(); }, 350); return; }
    const sel = document.getElementById('fsel');
    busy = true;
    ring(COL.scan); setMsg(T.scan, '');
    setTimeout(() => {
      const r = s.touch(sel.value);
      ring(COL[RES[r] || 'bad']);
      const opt = sel.options[sel.selectedIndex];
      setMsg((T.res[r] || r) + (r === 'ok' && opt ? ': ' + opt.text : ''), T.resSub[r] || '');
      setTimeout(() => { busy = false; ring(''); setMsg(T.ready, T.readySub); refresh(); }, 2600);
    }, 700);
  }

  frame.addEventListener('load', build);   // auch nach Sprachwechsel / Neuladen der App
  window.addEventListener('storage', (e) => { if (e.key === 'eqa-lang') build(); });
  build();
  setInterval(() => refresh(), 500);
})();
