/* ============================================================
   Bighorn Scheduler — application UI (v2)
   Team management · custom rules · notes · reminders · tasks ·
   scrub days · private birthdays/anniversaries · copy last month
   ============================================================ */
(function () {
  var BPS = window.BPS;
  var $ = function (sel) { return document.querySelector(sel); };
  var $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  /* ---------------- storage ---------------- */
  function load(key, fallback) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  }
  function save(key, val) {
    localStorage.setItem(key, JSON.stringify(val));
    if (key.indexOf('bps_') === 0 && key !== 'bps_sync' && key !== 'bps_view') scheduleSyncPush();
  }

  var cfg = Object.assign({}, BPS.DEFAULT_CONFIG, load('bps_cfg', {}));
  var syncState = load('bps_sync', { enabled: false, code: '', lastTs: 0 });
  var syncStatus = syncState.enabled ? 'idle' : 'off'; // off | idle | syncing | synced | unconfigured | offline
  var trackers = load('bps_trackers', { hoursSaved: 0, hoursScheduled: 0, generations: 0, monthsDone: [] });
  if (trackers.savedMark === undefined) trackers.savedMark = Math.floor((trackers.hoursSaved || 0) / 50) * 50;
  if (trackers.schedMark === undefined) trackers.schedMark = Math.floor((trackers.hoursScheduled || 0) / 500) * 500;
  var shmily = load('bps_shmily', { found: [] });
  var audit = load('bps_audit', []);
  var roles = load('bps_roles', BPS.DEFAULT_ROLES.slice());
  var tasks = load('bps_tasks', []);
  var reminders = load('bps_reminders', []);
  var scrubs = load('bps_scrubs', []);
  var notes = load('bps_notes', {});     // iso -> {text, private}
  var pins = load('bps_pins', {});       // 'YYYY-MM' -> [{personId,date,loc}]
  var customRules = load('bps_custom_rules', []); // [{id,kind,personId,weekday,office,text,active,setId}]
  var notebook = load('bps_notebook', []); // [{id,text,ts}]
  var ruleCardOverrides = load('bps_rule_cards', {}); // who -> [rules]
  var ruleSets = load('bps_rule_sets', null); // [{id,name,active}]
  if (!ruleSets || !ruleSets.length) ruleSets = [{ id: 'default', name: 'Everyday rules', active: true }];
  if (!ruleSets.some(function (s) { return s.id === 'default'; })) ruleSets.unshift({ id: 'default', name: 'Everyday rules', active: true });
  function ruleSetById(id) { return ruleSets.filter(function (s) { return s.id === id; })[0] || ruleSets[0]; }

  /* ---------------- team ---------------- */
  var team = load('bps_team', null);
  if (!team) {
    team = BPS.DOCTORS.map(function (d) {
      return { id: d.id, name: d.name, role: 'Doctor', color: d.color, provider: true, active: true, pattern: {}, birthday: '', anniversary: '', notes: '', timeOff: [] };
    });
    save('bps_team', team);
  }
  function ensureLedingham() {
    var has = team.some(function (p) { return p.id === 'ledingham'; });
    if (!cfg.calIsLedingham && !has) {
      team.push({ id: 'ledingham', name: 'Dr. Ledingham', role: 'Doctor', color: BPS.LEDINGHAM.color, provider: true, active: true, pattern: {}, birthday: '', anniversary: '', notes: '', timeOff: [] });
      save('bps_team', team);
    }
    if (cfg.calIsLedingham && has) {
      team = team.filter(function (p) { return p.id !== 'ledingham'; });
      save('bps_team', team);
    }
  }
  ensureLedingham();
  function syncSolverNames() { // keep solver messages using her names/colors
    team.filter(function (p) { return p.provider; }).forEach(function (p) {
      var d = BPS.DOCTORS.filter(function (x) { return x.id === p.id; })[0] || (p.id === 'ledingham' ? BPS.LEDINGHAM : null);
      if (d) { d.name = p.name; d.color = p.color; d.text = textColorFor(p.color); }
    });
  }
  function textColorFor(hex) {
    var r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) > 165 ? '#3d2b12' : '#fff';
  }
  syncSolverNames();

  function providers() { return team.filter(function (p) { return p.provider; }); }
  function staffMembers() { return team.filter(function (p) { return !p.provider; }); }
  function activePeople() { return team.filter(function (p) { return p.active; }); }
  function personById(id) {
    return team.filter(function (p) { return p.id === id; })[0] ||
      { id: id, name: id, color: '#999', role: '' };
  }
  function inactiveProviderIds() {
    return providers().filter(function (p) { return !p.active; }).map(function (p) { return p.id; });
  }
  function allTimeOff() {
    var out = [];
    team.forEach(function (p) {
      (p.timeOff || []).forEach(function (t) { out.push({ personId: p.id, start: t.start, end: t.end || t.start, reason: t.reason || (p.name + ' time off') }); });
    });
    return out;
  }
  function onTimeOff(person, isoDate) {
    return (person.timeOff || []).some(function (t) {
      return isoDate >= t.start && isoDate <= (t.end || t.start);
    });
  }

  var now = new Date();
  var todayIso = isoOf(now);
  var view = load('bps_view', { y: now.getFullYear(), m: now.getMonth() + 1 });
  var filters = { office: 'ALL', docs: {}, staff: true };
  activePeople().forEach(function (p) { filters.docs[p.id] = true; });
  var currentTab = 'schedule';
  var yearY = view.y;
  var candidates = null;
  var rhinoTaps = 0;

  function monthKey(y, m) { return y + '-' + (m < 10 ? '0' + m : m); }
  function monthName(y, m) { return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }); }
  function prevOf(y, m) { return m === 1 ? { y: y - 1, m: 12 } : { y: y, m: m - 1 }; }
  function getSaved(y, m) { return load('bps_sched_' + monthKey(y, m), null); }
  function setSaved(y, m, data) {
    snapshotMonth(y, m, 'Before change');
    save('bps_sched_' + monthKey(y, m), data);
  }
  function snapshotMonth(y, m, label) {
    var mk = monthKey(y, m);
    var prev = load('bps_sched_' + mk, null);
    if (!prev) return;
    var hist = load('bps_hist_' + mk, []);
    hist.unshift({ ts: new Date().toLocaleString(), label: label || '', snap: prev });
    if (hist.length > 10) hist = hist.slice(0, 10);
    save('bps_hist_' + mk, hist);
  }
  function getHistory(y, m) { return load('bps_hist_' + monthKey(y, m), []); }
  function isoOf(d) {
    var p = function (n) { return n < 10 ? '0' + n : n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function logAudit(kind, message, extra) {
    audit.unshift({ ts: new Date().toLocaleString(), kind: kind, message: message, extra: extra || null });
    if (audit.length > 300) audit = audit.slice(0, 300);
    save('bps_audit', audit);
  }
  function esc(s) { return String(s || '').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  /* ---------------- toasts & SHMILY ---------------- */
  function toast(msg, cls, ms) {
    var t = document.createElement('div');
    t.className = 'toast ' + (cls || '');
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(function () { t.remove(); }, ms || 3400);
  }
  function findShmily(id) {
    if (shmily.found.indexOf(id) !== -1) return;
    shmily.found.push(id);
    save('bps_shmily', shmily);
    toast('💛 SHMILY found! (' + shmily.found.length + ' of ' + BPS.SHMILY_EGGS.length + ') — “See How Much I Love You.” Love, Ali', 'love', 5200);
    renderFooter();
  }

  /* ---------------- device sync ---------------- */
  var syncTimer = null;
  function saveSyncState() { localStorage.setItem('bps_sync', JSON.stringify(syncState)); }
  function syncSnapshot() {
    var data = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf('bps_') === 0 && k !== 'bps_sync') data[k] = localStorage.getItem(k);
    }
    return { ts: Date.now(), data: data };
  }
  function scheduleSyncPush() {
    if (!syncState || !syncState.enabled || !syncState.code) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(pushSync, 2500);
  }
  function pushSync() {
    if (!syncState.enabled || !syncState.code) return;
    var snap = syncSnapshot();
    syncStatus = 'syncing'; updateSyncLine();
    fetch('api/sync?code=' + encodeURIComponent(syncState.code), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snap)
    }).then(function (r) {
      if (r.status === 501) { syncStatus = 'unconfigured'; }
      else if (r.ok) { syncState.lastTs = snap.ts; saveSyncState(); syncStatus = 'synced'; }
      else syncStatus = 'offline';
      updateSyncLine();
    }).catch(function () { syncStatus = 'offline'; updateSyncLine(); });
  }
  function pullSync() {
    if (!syncState.enabled || !syncState.code) return;
    syncStatus = 'syncing'; updateSyncLine();
    fetch('api/sync?code=' + encodeURIComponent(syncState.code)).then(function (r) {
      if (r.status === 501) { syncStatus = 'unconfigured'; updateSyncLine(); return null; }
      if (!r.ok) { syncStatus = 'offline'; updateSyncLine(); return null; }
      return r.json();
    }).then(function (j) {
      if (!j) return;
      if (j.value && j.value.ts > (syncState.lastTs || 0)) {
        Object.keys(j.value.data).forEach(function (k) { localStorage.setItem(k, j.value.data[k]); });
        syncState.lastTs = j.value.ts; saveSyncState();
        toast('🔄 Synced — this device just caught up. Refreshing…');
        setTimeout(function () { location.reload(); }, 900);
      } else {
        syncStatus = 'synced'; updateSyncLine();
        if (j.value === null) pushSync(); // first device on this code seeds the cloud copy
      }
    }).catch(function () { syncStatus = 'offline'; updateSyncLine(); });
  }
  function syncStatusText() {
    if (!syncState.enabled) return 'Off';
    if (syncStatus === 'unconfigured') return '⚠️ The sync server isn’t set up yet — ask Dalton to add the KV store in Vercel.';
    if (syncStatus === 'offline') return '📡 Couldn’t reach the sync server just now — will retry on your next change.';
    if (syncStatus === 'syncing') return '⏳ Syncing…';
    return '✅ On · code ' + syncState.code + (syncState.lastTs ? ' · last synced ' + new Date(syncState.lastTs).toLocaleString() : '');
  }
  function updateSyncLine() { var el = $('#sync-status'); if (el) el.textContent = syncStatusText(); }
  function makeSyncCode() {
    var words = ['rhino', 'smile', 'tooth', 'peaks', 'sage', 'creek'];
    return words[Math.floor(Math.random() * words.length)] + '-' + Math.random().toString(36).slice(2, 8);
  }

  /* ---------------- confetti & celebrations ---------------- */
  function confetti(opts) {
    opts = opts || {};
    var count = opts.count || 140;
    var colors = opts.gold
      ? ['#D9A032', '#F2C14E', '#FFE08A', '#C1683C', '#FFF3C4']
      : ['#C1683C', '#2E8B8B', '#D9A032', '#7B5EA7', '#5B7FBF', '#D97BA6', '#3E7C4F'];
    var wrap = document.createElement('div');
    wrap.className = 'confetti-wrap';
    for (var i = 0; i < count; i++) {
      var p = document.createElement('i');
      p.style.left = (Math.random() * 100) + 'vw';
      p.style.background = colors[Math.floor(Math.random() * colors.length)];
      p.style.animationDelay = (Math.random() * 0.9) + 's';
      p.style.animationDuration = (2.4 + Math.random() * 2) + 's';
      var s = 6 + Math.random() * 8;
      p.style.width = s + 'px'; p.style.height = (s * 0.45) + 'px';
      p.style.setProperty('--drift', (Math.random() * 2 - 1).toFixed(2));
      p.style.setProperty('--spin', Math.floor(240 + Math.random() * 720) + 'deg');
      if (Math.random() < 0.25) p.style.borderRadius = '50%';
      wrap.appendChild(p);
    }
    document.body.appendChild(wrap);
    setTimeout(function () { wrap.remove(); }, opts.ms || 5200);
  }
  function fireCelebration(level, title, body, delay) {
    setTimeout(function () {
      if (level === 'small') {
        confetti({ count: 90, ms: 3800 });
        toast(title, 'love', 4500);
      } else if (level === 'big') {
        confetti({ count: 190, ms: 5200 });
        setTimeout(function () { confetti({ count: 120, ms: 4500 }); }, 600);
        toast(title, 'love', 5500);
      } else if (level === 'huge') {
        confetti({ count: 280, ms: 6500 });
        setTimeout(function () { confetti({ count: 200, ms: 6000, gold: true }); }, 700);
        openModal('<div class="cel-card"><div class="cel-emoji">🎉</div><h3>' + title + '</h3>' +
          '<p>' + body + '</p>' +
          '<button class="btn btn-primary btn-big" onclick="document.getElementById(\'modal-back\').remove()">Keep going 💪</button></div>');
      } else { // mega
        confetti({ count: 320, ms: 7500, gold: true });
        setTimeout(function () { confetti({ count: 300, ms: 7000 }); }, 800);
        setTimeout(function () { confetti({ count: 300, ms: 7000, gold: true }); }, 1600);
        openModal('<div class="cel-card gold"><div class="cel-emoji">🏆</div><h3>' + title + '</h3>' +
          '<p style="font-size:1.05rem">' + body + '</p>' +
          '<p>Somewhere in Wyoming, a rhino is doing a happy dance. 🦏💃</p>' +
          '<img src="assets/logo.webp" alt="" style="width:150px;margin:6px auto;display:block">' +
          '<button class="btn btn-primary btn-big" onclick="document.getElementById(\'modal-back\').remove()">Take a bow 🙇‍♀️</button></div>');
      }
    }, delay || 400);
  }
  function checkMilestones() {
    // Hours SAVED: every 50 small, every 100 big, every 500 huge, every 1000 mega
    var sv = Math.floor((trackers.hoursSaved || 0) / 50) * 50;
    if (sv > (trackers.savedMark || 0)) {
      trackers.savedMark = sv;
      var n = sv.toLocaleString();
      if (sv % 1000 === 0) fireCelebration('mega', n + '&nbsp;HOURS OF YOUR LIFE BACK!', '<strong>' + n + ' hours saved</strong> versus doing this by hand. That’s weeks of evenings this app has given back to you.');
      else if (sv % 500 === 0) fireCelebration('huge', n + ' hours of your life back!', 'This app has now saved you <strong>' + n + ' hours</strong> versus making schedules by hand. Go spend them well. 💛');
      else if (sv % 100 === 0) fireCelebration('big', '🎉 ' + n + ' hours saved — incredible!');
      else fireCelebration('small', '💛 ' + n + ' hours saved and counting!');
      logAudit('milestone', 'Milestone: ' + n + ' hours saved.');
    }
    // Hours SCHEDULED: every 500 huge, every 1000 mega — forever
    var sc = Math.floor((trackers.hoursScheduled || 0) / 500) * 500;
    if (sc > (trackers.schedMark || 0)) {
      trackers.schedMark = sc;
      var n2 = sc.toLocaleString();
      if (sc % 1000 === 0) fireCelebration('mega', n2 + '&nbsp;HOURS SCHEDULED!', '<strong>' + n2 + ' doctor-hours scheduled.</strong> Church Wednesdays, IV weeks, travel pairs — all handled.', 900);
      else fireCelebration('huge', n2 + ' hours scheduled!', '<strong>' + n2 + ' doctor-hours</strong> placed on the calendar — no spreadsheets, no headaches, no eraser shavings. The rhino is very proud. 🦏', 900);
      logAudit('milestone', 'Milestone: ' + n2 + ' hours scheduled.');
    }
  }

  /* ---------------- trackers ---------------- */
  function bumpTrackers(kind, result) {
    if (kind === 'generate' || kind === 'copy') {
      trackers.generations++;
      var mk = monthKey(result.year, result.month);
      if (trackers.monthsDone.indexOf(mk) === -1) {
        trackers.monthsDone.push(mk);
        trackers.hoursSaved += Number(cfg.hoursBaseline) || 8;
      } else trackers.hoursSaved += 0.5;
      if (trackers.generations === 5) spawnFloatingHeart();
    }
    if (kind === 'edit') trackers.hoursSaved += 0.1;
    trackers.hoursScheduled = computeTotalHoursScheduled();
    checkMilestones();
    save('bps_trackers', trackers);
    renderTrackers();
  }
  function computeTotalHoursScheduled() {
    var total = 0;
    trackers.monthsDone.forEach(function (mk) {
      var s = load('bps_sched_' + mk, null);
      if (s && s.stats) total += s.stats.hoursScheduled || 0;
    });
    return total;
  }
  function spawnFloatingHeart() {
    var h = document.createElement('div');
    h.className = 'float-heart';
    h.textContent = '💛';
    h.style.left = (20 + Math.random() * 60) + 'vw';
    h.style.bottom = '10vh';
    h.onclick = function () { findShmily('gen5'); h.remove(); };
    document.body.appendChild(h);
    setTimeout(function () { h.remove(); }, 7000);
  }
  function renderTrackers() {
    $('#tracker-saved .num').textContent = (Math.round(trackers.hoursSaved * 10) / 10) + ' hrs';
    $('#tracker-sched .num').textContent = trackers.hoursScheduled.toLocaleString() + ' hrs';
  }

  /* ---------------- PIN gate ---------------- */
  function showGate() {
    $('#pin-gate').style.display = 'flex';
    $('#pin-input').value = '';
    setTimeout(function () { $('#pin-input').focus(); }, 50);
  }
  function checkPin() {
    if ($('#pin-input').value === String(cfg.pin)) {
      sessionStorage.setItem('bps_unlocked', '1');
      $('#pin-gate').style.display = 'none';
      if (!maybeStartOnboarding()) maybeStartTutorial();
      headsUpToasts();
    } else {
      toast('That PIN didn’t match — try again. (Hint for first use: 1111)');
      $('#pin-input').value = '';
    }
  }

  /* ---------------- heads-up engine (private) ---------------- */
  function upcomingCelebrations(daysAhead) {
    var out = [];
    var horizon = daysAhead || 45;
    team.forEach(function (p) {
      if (p.birthday) {
        var next = nextOccurrence(p.birthday);
        if (next && next.days <= horizon) out.push({ kind: '🎂 Birthday', person: p, date: next.date, days: next.days, label: p.name + '’s birthday' });
      }
      if (p.anniversary) {
        var mmdd = p.anniversary.slice(5);
        var next2 = nextOccurrence(mmdd);
        if (next2 && next2.days <= horizon) {
          var years = next2.date.getFullYear() - Number(p.anniversary.slice(0, 4));
          out.push({ kind: '🎖 Work anniversary', person: p, date: next2.date, days: next2.days, label: p.name + ' — ' + years + ' year' + (years === 1 ? '' : 's') + ' with the practice' });
        }
      }
    });
    out.sort(function (a, b) { return a.days - b.days; });
    return out;
  }
  function nextOccurrence(mmdd) {
    if (!/^\d{2}-\d{2}$/.test(mmdd)) return null;
    var y = now.getFullYear();
    var d = new Date(y, Number(mmdd.slice(0, 2)) - 1, Number(mmdd.slice(3)));
    if (isoOf(d) < todayIso) d = new Date(y + 1, Number(mmdd.slice(0, 2)) - 1, Number(mmdd.slice(3)));
    var days = Math.round((d - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
    return { date: d, days: days };
  }
  function dueReminders() {
    return reminders.filter(function (r) {
      if (r.done) return false;
      var lead = Number(r.lead) || 0;
      var start = isoOf(new Date(fromISOLocal(r.date).getTime() - lead * 86400000));
      return todayIso >= start && todayIso <= r.date;
    });
  }
  function fromISOLocal(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function headsUpToasts() {
    var celebs = upcomingCelebrations(7);
    var due = dueReminders();
    if (celebs.length) toast('🎉 Heads up (just for you): ' + celebs.map(function (c) { return c.label + ' in ' + c.days + ' day' + (c.days === 1 ? '' : 's'); }).slice(0, 2).join(' · '), '', 6000);
    if (due.length) toast('🔔 Reminder: ' + due[0].text + (due.length > 1 ? ' (+' + (due.length - 1) + ' more in Kristie’s Corner)' : ''), '', 6000);
    renderCornerBadge();
  }
  function renderCornerBadge() {
    var n = dueReminders().length + upcomingCelebrations(7).length + tasks.filter(function (t) { return !t.done; }).length;
    var b = $('#corner-badge');
    if (b) b.textContent = n ? ' (' + n + ')' : '';
  }

  /* ---------------- tabs ---------------- */
  function setTab(tab) {
    if (tab === 'year' && currentTab !== 'year') yearY = view.y;
    if (tab === 'reports' && currentTab !== 'reports') repYear = view.y;
    currentTab = tab;
    $$('nav.tabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === tab); });
    render();
  }

  /* ---------------- custom rules (Kristie's own) ---------------- */
  var WEEKDAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  function customRuleText(r) {
    if (r.kind === 'note') return r.text || '';
    var p = personById(r.personId);
    var wd = WEEKDAY_NAMES[r.weekday] || '?';
    if (r.kind === 'always') return p.name + ' always works ' + wd + 's at ' + BPS.OFFICES[r.office].city + ' (' + r.office + ')';
    if (r.kind === 'never') return p.name + ' never works on ' + wd + 's';
    return '';
  }
  function expandCustomRules(y, m) {
    var addPins = [], addVac = [];
    customRules.forEach(function (r) {
      if (r.active === false || r.kind === 'note') return;
      if (ruleSetById(r.setId || 'default').active === false) return;
      var dim = new Date(y, m, 0).getDate();
      for (var day = 1; day <= dim; day++) {
        var d = new Date(y, m - 1, day);
        if (d.getDay() !== Number(r.weekday)) continue;
        var dIso = isoOf(d);
        if (r.kind === 'always') addPins.push({ personId: r.personId, date: dIso, loc: r.office });
        else if (r.kind === 'never') addVac.push({ personId: r.personId, start: dIso, end: dIso, reason: 'Your rule: no ' + WEEKDAY_NAMES[r.weekday] + 's' });
      }
    });
    return { pins: addPins, vacations: addVac };
  }

  /* ---------------- generate & copy ---------------- */
  function runCfg() {
    var cr = expandCustomRules(view.y, view.m);
    return Object.assign({}, cfg, {
      inactiveProviders: inactiveProviderIds(),
      customVacations: allTimeOff().concat(cr.vacations),
      pins: (pins[monthKey(view.y, view.m)] || []).concat(cr.pins)
    });
  }
  function generate() {
    candidates = BPS.generateCandidates(view.y, view.m, runCfg(), 3);
    labelCandidates(candidates);
    openCandidatesModal();
  }
  function labelCandidates(cands) {
    if (!cands.length) return;
    var minDbl = Math.min.apply(null, cands.map(function (c) { return c.stats.doubleDays.length; }));
    var minMiss = Math.min.apply(null, cands.map(function (c) { return c.stats.targetMisses; }));
    var letters = ['A', 'B', 'C'];
    cands.forEach(function (c, i) {
      c.letter = letters[i];
      if (c.stats.doubleDays.length === minDbl) c.label = 'Fewest double-doctor days';
      else if (c.stats.targetMisses === minMiss) c.label = 'Closest to everyone’s targets';
      else c.label = 'Balanced trade-off';
    });
  }
  function acceptCandidate(idx) {
    var r = candidates[idx];
    setSaved(r.year, r.month, r);
    logAudit('generate', monthName(r.year, r.month) + ' schedule generated (Option ' + r.letter + ' — ' + r.label + '). ' +
      r.stats.doubleDays.length + ' double-doctor days; ' +
      r.violations.filter(function (v) { return v.severity !== 'info'; }).length + ' rule notes.',
      { violations: r.violations.map(function (v) { return v.severity + ': ' + v.message; }) });
    candidates = null;
    closeModal();
    confetti({ count: 150, ms: 4500 });
    toast('🎉 ' + monthName(r.year, r.month) + ' is scheduled! Check the notes below the calendar.');
    bumpTrackers('generate', r);
    render();
  }
  function copyLastMonth() {
    var p = prevOf(view.y, view.m);
    var prev = getSaved(p.y, p.m);
    if (!prev) { toast('No schedule found for ' + monthName(p.y, p.m) + ' to copy.'); return; }
    // fresh context for the new month (vacations, holidays, events) with an empty grid
    var r = BPS.generateSchedule(view.y, view.m, runCfg(), 1);
    r.schedule = {};
    var skipped = [];
    Object.keys(prev.schedule).forEach(function (dIso) {
      Object.keys(prev.schedule[dIso]).forEach(function (docId) {
        var a = prev.schedule[dIso][docId];
        var src = fromISOLocal(dIso);
        var nth = Math.ceil(src.getDate() / 7);       // 1st/2nd/3rd… weekday of month
        var dow = src.getDay();
        var target = nthWeekdayOf(view.y, view.m, dow, nth);
        if (!target) { skipped.push(personById(docId).name + ' ' + dIso + ' (no matching ' + nth + 'th weekday)'); return; }
        var tIso = isoOf(target);
        if (r.holidays[tIso]) { skipped.push(personById(docId).name + ' → ' + tIso + ' (holiday)'); return; }
        if (r.vacations[docId] && r.vacations[docId][tIso]) { skipped.push(personById(docId).name + ' → ' + tIso + ' (' + r.vacations[docId][tIso] + ')'); return; }
        r.schedule[tIso] = r.schedule[tIso] || {};
        r.schedule[tIso][docId] = { loc: a.loc, tags: ['copied'] };
      });
    });
    var check = BPS.validateSchedule(r, runCfg());
    r.stats = Object.assign(check.stats, { iv: prev.stats.iv });
    r.violations = check.violations;
    if (skipped.length) r.violations.push({ severity: 'soft', message: 'Copied from ' + monthName(p.y, p.m) + ', but ' + skipped.length + ' day(s) didn’t transfer: ' + skipped.slice(0, 4).join('; ') + (skipped.length > 4 ? '…' : ''), dates: [] });
    r.notes = ['Copied from ' + monthName(p.y, p.m) + ' by matching “1st Monday → 1st Monday” style positions.'];
    setSaved(view.y, view.m, r);
    logAudit('copy', monthName(view.y, view.m) + ' copied from ' + monthName(p.y, p.m) + '. ' + skipped.length + ' day(s) needed attention.',
      { violations: r.violations.map(function (v) { return v.severity + ': ' + v.message; }) });
    confetti({ count: 110, ms: 4000 });
    toast('📋 Copied! Look it over — anything that couldn’t transfer is explained below the calendar.');
    bumpTrackers('copy', r);
    render();
  }
  function nthWeekdayOf(y, m, dow, n) {
    var count = 0, dim = new Date(y, m, 0).getDate();
    for (var i = 1; i <= dim; i++) {
      var d = new Date(y, m - 1, i);
      if (d.getDay() === dow) { count++; if (count === n) return d; }
    }
    return null;
  }

  /* ---------------- rendering ---------------- */
  function render() {
    var el = $('#view');
    if (currentTab === 'schedule') el.innerHTML = renderSchedule();
    else if (currentTab === 'year') el.innerHTML = renderYear();
    else if (currentTab === 'reports') el.innerHTML = renderReports();
    else if (currentTab === 'team') el.innerHTML = renderTeam();
    else if (currentTab === 'corner') el.innerHTML = renderCorner();
    else if (currentTab === 'rules') el.innerHTML = renderRules();
    else if (currentTab === 'audit') el.innerHTML = renderAudit();
    else if (currentTab === 'settings') el.innerHTML = renderSettings();
    else if (currentTab === 'shmily') el.innerHTML = renderShmily();
    wireView();
    renderTrackers();
    renderCornerBadge();
  }

  function renderSchedule() {
    var y = view.y, m = view.m;
    var saved = getSaved(y, m);
    var p = prevOf(y, m);
    var canCopy = !!getSaved(p.y, p.m);
    var html = '';
    html += '<div class="print-only"><h2>Bighorn Pediatric Dentistry — Doctor Schedule</h2><p>' + monthName(y, m) + ' · Happy Children, Healthy Smiles</p></div>';
    html += '<div class="controls">' +
      '<div class="month-nav">' +
      '<button class="icon-btn" id="prev-month" data-tip="Previous month">‹</button>' +
      '<h2>' + monthName(y, m) + '</h2>' +
      '<button class="icon-btn" id="next-month" data-tip="Next month">›</button>' +
      '<button class="btn btn-ghost btn-today" id="btn-today" data-tip="Jump back to the current month">Today</button>' +
      '</div>' +
      '<button class="btn btn-primary btn-big" id="btn-generate" data-tip="Builds 3 schedule options from all the rules — takes about a second">✨ ' + (saved ? 'Rebuild' : 'Make') + ' ' + monthName(y, m).split(' ')[0] + '’s Schedule</button>' +
      (canCopy ? '<button class="btn btn-secondary" id="btn-copy" data-tip="Start from last month’s layout, matched by 1st-Monday → 1st-Monday positions">📋 Copy last month</button>' : '') +
      (saved ? '<button class="btn btn-secondary" id="btn-share" data-tip="Print it, save a PDF, or email it to the team">📤 Share</button>' : '') +
      (getHistory(y, m).length ? '<button class="btn btn-ghost" id="btn-history" data-tip="Every earlier version of this month — restore any of them">🕰 History</button>' : '') +
      '</div>';

    html += '<div class="filters"><span class="flabel">Show:</span>';
    ['ALL', 'BPD', 'GPD', 'SSC'].forEach(function (o) {
      var lbl = o === 'ALL' ? 'All offices' : (BPS.OFFICES[o].city + ' (' + o + ')');
      html += '<button class="chip-toggle ' + (filters.office === o ? 'active-office' : '') + '" data-office="' + o + '">' + lbl + '</button>';
    });
    html += '<span class="flabel" style="margin-left:10px">People:</span>';
    activePeople().forEach(function (d) {
      html += '<button class="chip-toggle ' + (filters.docs[d.id] ? '' : 'off') + '" data-doc="' + d.id + '">' +
        '<span class="dot" style="background:' + d.color + '"></span>' + esc(d.name) + '</button>';
    });
    if (staffMembers().some(function (s) { return s.active; })) {
      html += '<button class="chip-toggle ' + (filters.staff ? 'active-office' : 'off') + '" id="toggle-staff" data-tip="Show or hide hygienists, assistants and other team members">🧑‍⚕️ Support team</button>';
    }
    html += '</div>';

    html += renderCalendar(y, m, saved);

    html += '<div class="legend"><span class="flabel">Legend:</span>';
    activePeople().forEach(function (d) {
      html += '<span class="item"><span class="doc-dot" style="background:' + d.color + '"></span>' + esc(d.name) + '</span>';
    });
    html += '<span class="item">⚠️ = two doctors in one office</span><span class="item">IV = sedation day</span><span class="item">🥼 = scrub day</span></div>';

    if (saved) {
      var nonInfo = saved.violations.filter(function (v) { return v.severity !== 'info'; });
      var info = saved.violations.filter(function (v) { return v.severity === 'info'; });
      html += '<div class="panel no-print"><h3>📋 Schedule notes <span style="font-weight:400;font-size:.85rem;color:var(--ink-soft)">— why things landed where they did</span></h3>';
      if (!nonInfo.length) html += '<p>Every rule was satisfied this month. 🎉</p>';
      nonInfo.forEach(function (v) {
        html += '<div class="viol ' + v.severity + '"><span class="sev">' + (v.severity === 'hard' ? 'Needs attention' : 'Trade-off made') + '</span><br>' + v.message + '</div>';
      });
      if (info.length) {
        html += '<details style="margin-top:10px"><summary style="cursor:pointer;font-weight:700">Every double-doctor day explained (' + info.length + ')</summary>';
        info.forEach(function (v) { html += '<div class="viol info"><span class="sev">Explained</span><br>' + v.message + '</div>'; });
        html += '</details>';
      }
      html += renderScorecard(saved);
      html += '</div>';
    } else {
      html += '<div class="panel no-print" style="text-align:center;padding:40px">' +
        '<div style="font-size:3rem">🗓️</div>' +
        '<h3>No schedule for ' + monthName(y, m) + ' yet</h3>' +
        '<p style="color:var(--ink-soft)">Tap the big button and I’ll build one from all the rules — you’ll pick from 3 options.' +
        (canCopy ? '<br>Or start from last month with <strong>Copy last month</strong>.' : '') + '</p></div>';
    }
    return html;
  }

  function renderScorecard(saved) {
    var html = '<h3 style="margin-top:22px">📊 This month at a glance</h3><div class="card-grid">';
    providers().filter(function (d) { return d.active; }).forEach(function (d) {
      var s = saved.stats.perDoc[d.id];
      if (!s) return;
      html += '<div class="rule-card"><h4><span class="doc-dot" style="background:' + d.color + '"></span>' + esc(d.name) + '</h4>' +
        '<ul>' +
        (s.BPD ? '<li>' + s.BPD + ' day' + (s.BPD > 1 ? 's' : '') + ' in Sheridan (BPD)</li>' : '') +
        (s.GPD ? '<li>' + s.GPD + ' day' + (s.GPD > 1 ? 's' : '') + ' in Gillette (GPD)</li>' : '') +
        (s.SSC ? '<li>' + s.SSC + ' surgical center day' + (s.SSC > 1 ? 's' : '') + '</li>' : '') +
        (s.iv ? '<li>' + s.iv + ' IV sedation day' + (s.iv > 1 ? 's' : '') + '</li>' : '') +
        '<li><strong>' + s.total + ' working days total</strong></li>' +
        '</ul></div>';
    });
    html += '<div class="rule-card"><h4>⚠️ Double-doctor days</h4><ul>' +
      '<li><strong>' + saved.stats.doubleDays.length + '</strong> this month (kept as low as the rules allow)</li>' +
      '<li>Sheridan: ' + saved.stats.doubleDays.filter(function (d) { return d.loc === 'BPD'; }).length + ' (rule: always 0)</li>' +
      '<li>Gillette: ' + saved.stats.doubleDays.filter(function (d) { return d.loc === 'GPD'; }).length + '</li>' +
      '</ul></div>';
    html += '</div>';
    return html;
  }

  function scrubFor(dIso, dow) {
    for (var i = 0; i < scrubs.length; i++) {
      var s = scrubs[i];
      if (s.type === 'date' && s.date === dIso) return s;
      if (s.type === 'weekly' && Number(s.weekday) === dow) return s;
    }
    return null;
  }

  function renderCalendar(y, m, saved) {
    var first = new Date(y, m - 1, 1);
    var dim = new Date(y, m, 0).getDate();
    var startDow = first.getDay();
    var html = '<div class="calendar"><div class="cal-head">';
    ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].forEach(function (d) { html += '<div>' + d + '</div>'; });
    html += '</div>';
    var cells = [];
    for (var i = 0; i < startDow; i++) cells.push(null);
    for (var day = 1; day <= dim; day++) cells.push(day);
    while (cells.length % 7 !== 0) cells.push(null);

    for (var r = 0; r < cells.length / 7; r++) {
      html += '<div class="cal-row">';
      for (var c = 0; c < 7; c++) {
        var d = cells[r * 7 + c];
        if (d === null) { html += '<div class="cal-cell other-month"></div>'; continue; }
        var dt = new Date(y, m - 1, d);
        var dIso = isoOf(dt);
        var dow = dt.getDay();
        var weekend = dow === 0 || dow === 6;
        var cls = 'cal-cell' + (weekend ? ' weekend' : '') + (dIso === todayIso ? ' today' : '');
        html += '<div class="' + cls + '" data-date="' + dIso + '"><span class="dnum">' + d + '</span>';

        // scrub day pill (public — goes on the printed schedule)
        var sc = !weekend ? scrubFor(dIso, dow) : null;
        if (sc) html += '<span class="event-pill scrub-pill" style="border-color:' + sc.color + ';color:' + sc.color + '">🥼 ' + esc(sc.label) + '</span>';

        if (saved) {
          var evs = (saved.events && saved.events[dIso]) || [];
          if (saved.holidays && saved.holidays[dIso] && evs.indexOf(saved.holidays[dIso] + ' — office closed') === -1) evs = evs.concat([saved.holidays[dIso]]);
          evs.forEach(function (e) { html += '<span class="event-pill">' + e + '</span>'; });

          var slot = saved.schedule[dIso] || {};
          var byLoc = {};
          Object.keys(slot).forEach(function (docId) { (byLoc[slot[docId].loc] = byLoc[slot[docId].loc] || []).push(docId); });
          var isDouble = Object.keys(byLoc).some(function (l) { return byLoc[l].length > 1; });
          var chips = '';
          Object.keys(slot).forEach(function (docId) {
            var a = slot[docId];
            if (filters.docs[docId] === false) return;
            if (filters.office !== 'ALL' && a.loc !== filters.office) return;
            var doc = personById(docId);
            chips += '<span class="chip" style="background:' + doc.color + ';color:' + textColorFor(doc.color) + '">' +
              esc(doc.name.replace('Dr. ', '')) +
              '<span class="loc">' + a.loc + '</span>' +
              (a.tags && a.tags.indexOf('IV') !== -1 ? '<span class="tag">IV</span>' : '') +
              (a.tags && a.tags.indexOf('church') !== -1 ? '<span class="tag">⛪</span>' : '') +
              (a.tags && a.tags.indexOf('pinned') !== -1 ? '<span class="tag">📌</span>' : '') +
              '</span>';
          });
          if (chips) html += '<div class="chips">' + chips + '</div>';
          if (isDouble && filters.office === 'ALL') html += '<span class="dbl-flag" data-tip="Two doctors share an office today">⚠️</span>';

          var vacs = [];
          Object.keys(saved.vacations || {}).forEach(function (docId) {
            if (saved.vacations[docId][dIso] && filters.docs[docId] !== false) vacs.push(esc(personById(docId).name.replace('Dr. ', '')));
          });
          if (vacs.length && !weekend) html += '<span class="event-pill vac-pill">🏖 ' + vacs.join(', ') + '</span>';
        }

        // support-team pattern chips
        if (!weekend && filters.staff) {
          var sChips = '';
          staffMembers().forEach(function (p) {
            if (!p.active || filters.docs[p.id] === false) return;
            var loc = p.pattern && p.pattern[dow];
            if (!loc) return;
            if (filters.office !== 'ALL' && loc !== filters.office) return;
            if (onTimeOff(p, dIso)) { sChips += '<span class="chip staff off-chip">' + esc(firstName(p.name)) + ' 🏖</span>'; return; }
            sChips += '<span class="chip staff" style="background:' + p.color + '22;color:' + p.color + ';border:1.5px solid ' + p.color + '">' +
              esc(firstName(p.name)) + '<span class="loc" style="background:none">' + loc + '</span></span>';
          });
          if (sChips) html += '<div class="chips">' + sChips + '</div>';
        }

        // day note
        var note = notes[dIso];
        if (note && note.text) html += '<span class="event-pill note-pill ' + (note.private ? 'private' : '') + '">📝 ' + esc(note.text) + '</span>';

        // birthdays / anniversaries (private — Kristie's eyes only, never printed)
        var mmdd = dIso.slice(5);
        team.forEach(function (p) {
          if (p.birthday === mmdd) html += '<span class="event-pill bday-pill private">🎂 ' + esc(firstName(p.name)) + '</span>';
          if (p.anniversary && p.anniversary.slice(5) === mmdd) {
            var yrs = y - Number(p.anniversary.slice(0, 4));
            if (yrs > 0) html += '<span class="event-pill bday-pill private">🎖 ' + esc(firstName(p.name)) + ' · ' + yrs + ' yr' + (yrs === 1 ? '' : 's') + '</span>';
          }
        });

        if (d === 14) html += '<span class="shmily-heart" data-egg="day14">♡</span>';
        html += '</div>';
      }
      html += '</div>';
    }
    html += '</div>';
    return html;
  }
  function firstName(n) { return n.replace('Dr. ', '').split(' ')[0]; }

  /* ---------------- Team tab ---------------- */
  function renderTeam() {
    var html = '<div class="panel"><div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">' +
      '<h3 style="margin:0">👥 The team</h3><div style="flex:1"></div>' +
      '<button class="btn btn-primary" id="btn-add-person" data-tip="Add a hygienist, assistant, front office — anyone">➕ Add someone</button></div>' +
      '<p style="color:var(--ink-soft)">Doctors run on the smart scheduling rules. Everyone else follows the weekly pattern you give them — set it once and they appear on the calendar automatically. Birthdays & anniversaries stay private to you.</p>' +
      '<div class="card-grid">';
    team.forEach(function (p) {
      var badge = p.provider ? '<span class="verify-badge" style="background:#EDF5F5;color:var(--teal);border-color:#BFDCDC">smart rules</span>'
        : '<span class="verify-badge">' + esc(p.role) + '</span>';
      var pat = '';
      if (!p.provider) {
        var dayNames = ['', 'M', 'T', 'W', 'Th', 'F'];
        var parts = [];
        for (var i = 1; i <= 5; i++) if (p.pattern && p.pattern[i]) parts.push(dayNames[i] + '→' + p.pattern[i]);
        pat = parts.length ? parts.join(' · ') : 'No weekly pattern yet';
      }
      html += '<div class="rule-card' + (p.active ? '' : ' inactive-card') + '"><h4><span class="doc-dot" style="background:' + p.color + '"></span>' + esc(p.name) +
        (p.active ? '' : ' <span class="verify-badge" style="color:var(--danger)">paused</span>') + '</h4>' +
        '<p style="margin:2px 0 8px;font-size:.85rem">' + badge + '</p><ul>' +
        (p.provider ? '<li>Scheduled by the rule engine (see Rules tab)</li>' : '<li>' + pat + '</li>') +
        (p.birthday ? '<li class="private">🎂 Birthday: ' + prettyMMDD(p.birthday) + '</li>' : '') +
        (p.anniversary ? '<li class="private">🎖 Started: ' + p.anniversary + '</li>' : '') +
        ((p.timeOff || []).length ? '<li>🏖 ' + p.timeOff.length + ' time-off entr' + (p.timeOff.length === 1 ? 'y' : 'ies') + '</li>' : '') +
        (p.notes ? '<li>🗒 ' + esc(p.notes) + '</li>' : '') +
        '</ul><div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">' +
        '<button class="btn btn-ghost btn-sm" data-edit-person="' + p.id + '">✏️ Edit</button>' +
        '<button class="btn btn-ghost btn-sm" data-pause-person="' + p.id + '">' + (p.active ? '⏸ Pause' : '▶️ Resume') + '</button>' +
        (!p.provider ? '<button class="btn btn-ghost btn-sm" style="color:var(--danger)" data-del-person="' + p.id + '">🗑 Remove</button>' : '') +
        '</div></div>';
    });
    html += '</div></div>';
    return html;
  }
  function prettyMMDD(mmdd) {
    var d = new Date(2000, Number(mmdd.slice(0, 2)) - 1, Number(mmdd.slice(3)));
    return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  }

  function openPersonModal(id) {
    var p = id ? personById(id) : { id: '', name: '', role: 'Dental Assistant', color: BPS.PEOPLE_COLORS[Math.floor(Math.random() * BPS.PEOPLE_COLORS.length)], provider: false, active: true, pattern: {}, birthday: '', anniversary: '', notes: '', timeOff: [] };
    var isNew = !id;
    var html = '<button class="close-x" onclick="document.getElementById(\'modal-back\').remove()">✕</button>' +
      '<h3>' + (isNew ? '➕ Add someone' : '✏️ ' + esc(p.name)) + '</h3>' +
      '<label class="field">Name<input type="text" id="pf-name" value="' + esc(p.name) + '" placeholder="e.g. Jessica M."></label>' +
      '<label class="field">Role<span class="hint">Pick one or type your own at the bottom of the list.</span><select id="pf-role">';
    roles.forEach(function (r) { html += '<option' + (p.role === r ? ' selected' : '') + '>' + esc(r) + '</option>'; });
    html += '<option value="__new">➕ New role…</option></select></label>' +
      '<div id="pf-newrole-wrap" style="display:none"><label class="field">New role name<input type="text" id="pf-newrole"></label></div>' +
      '<label class="field">Color<span class="hint">Their color on the calendar.</span></label><div class="swatches">';
    BPS.PEOPLE_COLORS.forEach(function (cHex) {
      html += '<button class="swatch' + (p.color === cHex ? ' sel' : '') + '" data-swatch="' + cHex + '" style="background:' + cHex + '"></button>';
    });
    html += '</div>';
    if (!p.provider) {
      html += '<label class="field" style="margin-top:14px">Weekly pattern<span class="hint">Where they work each day — they’ll show on the calendar automatically.</span></label><div class="pattern-grid">';
      var dayNames = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
      for (var i = 1; i <= 5; i++) {
        html += '<label>' + dayNames[i] + '<select data-pattern-day="' + i + '">' +
          ['', 'BPD', 'GPD', 'SSC'].map(function (o) {
            var lbl = o === '' ? 'Off' : BPS.OFFICES[o].city + ' (' + o + ')';
            return '<option value="' + o + '"' + ((p.pattern && p.pattern[i]) === o || (!o && !(p.pattern && p.pattern[i])) ? ' selected' : '') + '>' + lbl + '</option>';
          }).join('') + '</select></label>';
      }
      html += '</div>';
    } else {
      html += '<p style="background:var(--sage);border-radius:10px;padding:10px 14px;font-size:.9rem">🧠 ' + esc(p.name || 'This doctor') + ' is scheduled by the smart rule engine — adjust their rules in Settings. Pausing them (Team page) pauses all their rules.</p>';
    }
    html += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">' +
      '<label class="field">🎂 Birthday <span class="verify-badge">private</span><span class="hint">Month & day, e.g. 03-14</span><input type="text" id="pf-bday" placeholder="MM-DD" value="' + esc(p.birthday) + '"></label>' +
      '<label class="field">🎖 First day of work <span class="verify-badge">private</span><span class="hint">For anniversary heads-ups</span><input type="date" id="pf-anniv" value="' + esc(p.anniversary) + '"></label></div>' +
      '<label class="field">Notes (private)<input type="text" id="pf-notes" value="' + esc(p.notes) + '" placeholder="Anything worth remembering"></label>' +
      '<h4 style="margin:16px 0 6px">🏖 Time off</h4><div id="pf-timeoff">';
    (p.timeOff || []).forEach(function (t, i) {
      html += timeOffRow(t, i);
    });
    html += '</div><button class="btn btn-ghost btn-sm" id="pf-add-to">➕ Add time off</button>' +
      '<div style="margin-top:20px;display:flex;gap:10px">' +
      '<button class="btn btn-primary" id="pf-save">Save</button>' +
      '<button class="btn btn-ghost" onclick="document.getElementById(\'modal-back\').remove()">Cancel</button></div>';
    openModal(html);

    var chosenColor = p.color;
    $$('.swatch').forEach(function (sw) {
      sw.addEventListener('click', function () {
        chosenColor = sw.dataset.swatch;
        $$('.swatch').forEach(function (s2) { s2.classList.remove('sel'); });
        sw.classList.add('sel');
      });
    });
    $('#pf-role').addEventListener('change', function () {
      $('#pf-newrole-wrap').style.display = this.value === '__new' ? 'block' : 'none';
    });
    $('#pf-add-to').addEventListener('click', function () {
      var div = document.createElement('div');
      div.innerHTML = timeOffRow({ start: '', end: '', reason: '' }, Date.now());
      $('#pf-timeoff').appendChild(div.firstChild);
      wireTimeOffRemoves();
    });
    wireTimeOffRemoves();
    $('#pf-save').addEventListener('click', function () {
      var name = $('#pf-name').value.trim();
      if (!name) { toast('Give them a name first. 😊'); return; }
      var role = $('#pf-role').value;
      if (role === '__new') {
        role = ($('#pf-newrole').value || '').trim() || 'Other';
        if (roles.indexOf(role) === -1) { roles.push(role); save('bps_roles', roles); }
      }
      var bday = $('#pf-bday').value.trim();
      if (bday && !/^\d{2}-\d{2}$/.test(bday)) { toast('Birthday should look like MM-DD, e.g. 03-14'); return; }
      var timeOff = [];
      $$('.to-row').forEach(function (row) {
        var s = row.querySelector('.to-start').value, e = row.querySelector('.to-end').value, rr = row.querySelector('.to-reason').value;
        if (s) timeOff.push({ start: s, end: e || s, reason: rr || 'Time off' });
      });
      var pattern = {};
      $$('.modal [data-pattern-day]').forEach(function (sel) { if (sel.value) pattern[sel.dataset.patternDay] = sel.value; });
      if (isNew) {
        var newId = 'p_' + name.toLowerCase().replace(/[^a-z0-9]+/g, '') + '_' + Date.now().toString(36);
        team.push({ id: newId, name: name, role: role, color: chosenColor, provider: false, active: true, pattern: pattern, birthday: bday, anniversary: $('#pf-anniv').value, notes: $('#pf-notes').value, timeOff: timeOff });
        filters.docs[newId] = true;
        logAudit('team', name + ' (' + role + ') added to the team.');
        toast('🎉 ' + name + ' is on the team!');
      } else {
        p.name = name; p.role = role; p.color = chosenColor;
        if (!p.provider) p.pattern = pattern;
        p.birthday = bday; p.anniversary = $('#pf-anniv').value; p.notes = $('#pf-notes').value; p.timeOff = timeOff;
        logAudit('team', name + ' updated.');
        toast('Saved.');
      }
      save('bps_team', team);
      syncSolverNames();
      closeModal();
      render();
    });
  }
  function timeOffRow(t, i) {
    return '<div class="to-row" data-i="' + i + '">' +
      '<input type="date" class="to-start" value="' + esc(t.start) + '" title="First day off">' +
      '<input type="date" class="to-end" value="' + esc(t.end) + '" title="Last day off (leave blank for one day)">' +
      '<input type="text" class="to-reason" value="' + esc(t.reason) + '" placeholder="Reason (vacation, CE…)">' +
      '<button class="btn btn-ghost btn-sm to-del">✕</button></div>';
  }
  function wireTimeOffRemoves() {
    $$('.to-del').forEach(function (b) {
      b.onclick = function () { b.parentElement.remove(); };
    });
  }

  /* ---------------- Kristie's Corner (private) ---------------- */
  function renderCorner() {
    var celebs = upcomingCelebrations(45);
    var due = dueReminders();
    var html = '<div class="panel" style="background:#FDF6F9;border:2px solid #F3D9E5">' +
      '<h3>🌸 Kristie’s Corner <span class="verify-badge" style="background:#F9E6EE;color:#B03A66;border-color:#EDC4D6">just for you — never printed or shared</span></h3>' +
      '<p style="color:var(--ink-soft);margin-top:4px">Your private dashboard: reminders, to-dos, celebrations, and scrub days. The only thing from this page that ever reaches the shared schedule is scrub days.</p></div>';

    // Heads up
    html += '<div class="panel"><h3>🎉 Coming up (next 45 days)</h3>';
    if (!celebs.length) html += '<p style="color:var(--ink-soft)">No birthdays or work anniversaries on the horizon. Add them to people in the Team tab and I’ll give you a heads-up here — with time to grab a gift. 🎁</p>';
    celebs.forEach(function (c) {
      html += '<div class="corner-row"><span>' + c.kind + ' — <strong>' + esc(c.label) + '</strong></span>' +
        '<span class="days-chip">' + (c.days === 0 ? '🎊 TODAY!' : 'in ' + c.days + ' day' + (c.days === 1 ? '' : 's')) + '</span></div>';
    });
    html += '</div>';

    // Reminders
    html += '<div class="panel"><h3>🔔 Reminders</h3>';
    if (due.length) html += '<p style="font-weight:700;color:var(--rust)">Due now:</p>';
    reminders.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    if (!reminders.length) html += '<p style="color:var(--ink-soft)">Nothing yet. Try “Order more toothbrush prizes” with a date. 😉</p>';
    reminders.forEach(function (r) {
      var isDue = due.indexOf(r) !== -1;
      html += '<div class="corner-row' + (r.done ? ' done-row' : '') + '">' +
        '<label style="display:flex;align-items:center;gap:10px;cursor:pointer"><input type="checkbox" class="bigcheck" data-rem-done="' + r.id + '"' + (r.done ? ' checked' : '') + '>' +
        '<span>' + esc(r.text) + '</span></label>' +
        '<span class="days-chip' + (isDue && !r.done ? ' due' : '') + '">' + r.date + (Number(r.lead) ? ' (nudge ' + r.lead + 'd early)' : '') + '</span>' +
        '<button class="btn btn-ghost btn-sm" data-rem-del="' + r.id + '">✕</button></div>';
    });
    html += '<div class="add-row"><input type="text" id="rem-text" placeholder="Remind me to…">' +
      '<input type="date" id="rem-date">' +
      '<select id="rem-lead"><option value="0">On the day</option><option value="1">1 day early</option><option value="3" selected>3 days early</option><option value="7">1 week early</option><option value="14">2 weeks early</option></select>' +
      '<button class="btn btn-secondary" id="rem-add">Add</button></div></div>';

    // Tasks
    html += '<div class="panel"><h3>✅ Little to-do list</h3>';
    if (!tasks.length) html += '<p style="color:var(--ink-soft)">A tidy little list for office things — nothing fancy, checks off satisfyingly.</p>';
    tasks.forEach(function (t) {
      html += '<div class="corner-row' + (t.done ? ' done-row' : '') + '">' +
        '<label style="display:flex;align-items:center;gap:10px;cursor:pointer"><input type="checkbox" class="bigcheck" data-task-done="' + t.id + '"' + (t.done ? ' checked' : '') + '>' +
        '<span>' + esc(t.text) + '</span></label>' +
        (t.due ? '<span class="days-chip">' + t.due + '</span>' : '') +
        '<button class="btn btn-ghost btn-sm" data-task-del="' + t.id + '">✕</button></div>';
    });
    html += '<div class="add-row"><input type="text" id="task-text" placeholder="Add a to-do…">' +
      '<input type="date" id="task-due" title="Due date (optional)">' +
      '<button class="btn btn-secondary" id="task-add">Add</button></div></div>';

    // Notebook
    html += '<div class="panel"><h3>📒 Notebook</h3>' +
      '<p style="color:var(--ink-soft)">A private page for anything on your mind — ideas, phone numbers, things to tell the doctors. Never printed, never shared.</p>';
    if (!notebook.length) html += '<p style="color:var(--ink-soft)">Empty so far. First thought goes here. ✍️</p>';
    notebook.forEach(function (n) {
      html += '<div class="corner-row"><span style="flex:1">' + esc(n.text) + '</span>' +
        '<span class="days-chip">' + n.ts + '</span>' +
        '<button class="btn btn-ghost btn-sm" data-nb-del="' + n.id + '">✕</button></div>';
    });
    html += '<div class="add-row"><input type="text" id="nb-text" placeholder="Jot something down…">' +
      '<button class="btn btn-secondary" id="nb-add">Add</button></div></div>';

    // Scrub days
    html += '<div class="panel"><h3>🥼 Matching scrub days</h3>' +
      '<p style="color:var(--ink-soft)">Pick a color for a specific day or a weekly tradition — it shows on the calendar <em>and</em> the printed/shared schedule so everyone matches.</p>';
    if (!scrubs.length) html += '<p style="color:var(--ink-soft)">No scrub days yet. Teal Tuesdays, anyone?</p>';
    scrubs.forEach(function (s) {
      var when = s.type === 'date' ? s.date : 'Every ' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][s.weekday];
      html += '<div class="corner-row"><span><span class="doc-dot" style="background:' + s.color + ';vertical-align:middle"></span> <strong>' + esc(s.label) + '</strong></span>' +
        '<span class="days-chip">' + when + '</span>' +
        '<button class="btn btn-ghost btn-sm" data-scrub-del="' + s.id + '">✕</button></div>';
    });
    html += '<div class="add-row">' +
      '<select id="scrub-when-type"><option value="date">One day</option><option value="weekly">Every week</option></select>' +
      '<input type="date" id="scrub-date">' +
      '<select id="scrub-weekday" style="display:none"><option value="1">Mondays</option><option value="2">Tuesdays</option><option value="3">Wednesdays</option><option value="4">Thursdays</option><option value="5">Fridays</option></select>' +
      '<select id="scrub-color">';
    BPS.SCRUB_COLORS.forEach(function (c) { html += '<option value="' + c.hex + '">' + c.name + '</option>'; });
    html += '</select><button class="btn btn-secondary" id="scrub-add">Add</button></div></div>';
    return html;
  }

  /* ---------------- year at a glance ---------------- */
  function renderYear() {
    var y = yearY;
    var monthsDone = 0, totalDays = 0, totalDoubles = 0;
    var minis = '';

    for (var m = 1; m <= 12; m++) {
      var saved = getSaved(y, m);
      if (saved) {
        monthsDone++;
        totalDays += (saved.stats && saved.stats.totalAssignments) || 0;
        totalDoubles += (saved.stats && saved.stats.doubleDays.length) || 0;
      }
      var dim = new Date(y, m, 0).getDate();
      var startDow = new Date(y, m - 1, 1).getDay();
      var mName = new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long' });

      minis += '<div class="mini-month ' + (saved ? 'done' : 'empty') + '" data-m="' + m + '" role="button" tabindex="0" ' +
        'aria-label="' + mName + ' ' + y + (saved ? ', scheduled' : ', not scheduled yet') + '">' +
        '<div class="mini-title">' + mName +
        (saved ? '<span class="mini-badge ok">✓ scheduled</span>' : '<span class="mini-badge">not yet</span>') +
        '</div><div class="mini-grid">';
      'SMTWTFS'.split('').forEach(function (ch) { minis += '<span class="mini-dow">' + ch + '</span>'; });
      for (var i = 0; i < startDow; i++) minis += '<span class="mini-cell blank"></span>';
      for (var day = 1; day <= dim; day++) {
        var dt = new Date(y, m - 1, day);
        var dIso = isoOf(dt);
        var weekend = dt.getDay() === 0 || dt.getDay() === 6;
        var cls = 'mini-cell' + (weekend ? ' wknd' : '') + (dIso === todayIso ? ' today' : '');
        var dots = '', title = '';
        if (saved) {
          if (saved.holidays && saved.holidays[dIso]) { cls += ' holiday'; title = saved.holidays[dIso]; }
          var slot = saved.schedule[dIso] || {};
          var byLoc = {}, names = [];
          Object.keys(slot).forEach(function (docId) {
            var a = slot[docId];
            (byLoc[a.loc] = byLoc[a.loc] || []).push(docId);
            var doc = personById(docId);
            names.push(doc.name.replace('Dr. ', '') + '@' + a.loc);
            dots += '<i style="background:' + doc.color + '"></i>';
          });
          if (Object.keys(byLoc).some(function (l) { return byLoc[l].length > 1; })) cls += ' dbl';
          if (names.length) title = (title ? title + ' · ' : '') + names.join(', ');
        }
        minis += '<span class="' + cls + '"' + (title ? ' data-tip="' + esc(title) + '"' : '') + '>' +
          '<span class="n">' + day + '</span>' + (dots ? '<span class="dots">' + dots + '</span>' : '') + '</span>';
      }
      minis += '</div></div>';
    }

    var html = '<div class="controls">' +
      '<div class="month-nav">' +
      '<button class="icon-btn" id="prev-year" data-tip="Previous year">‹</button>' +
      '<h2>' + y + ' at a glance</h2>' +
      '<button class="icon-btn" id="next-year" data-tip="Next year">›</button>' +
      '</div>' +
      '<div class="year-stats">' +
      '<span class="year-stat"><strong>' + monthsDone + '</strong> of 12 months scheduled</span>' +
      '<span class="year-stat"><strong>' + totalDays + '</strong> doctor-days placed</span>' +
      '<span class="year-stat"><strong>' + totalDoubles + '</strong> double-doctor days</span>' +
      '</div></div>';

    html += '<div class="year-grid">' + minis + '</div>';

    html += '<div class="legend"><span class="flabel">Legend:</span>';
    providers().filter(function (d) { return d.active; }).forEach(function (d) {
      html += '<span class="item"><span class="doc-dot" style="background:' + d.color + '"></span>' + esc(d.name) + '</span>';
    });
    html += '<span class="item"><span class="mini-key dbl"></span>double-doctor day</span>' +
      '<span class="item"><span class="mini-key holiday"></span>holiday</span>' +
      '<span class="item" style="color:var(--ink-soft)">Tap any month to open it</span></div>';
    return html;
  }

  /* ---------------- reports tab ---------------- */
  var repYear = view.y;
  var lastReport = null; // { title, header, rows }
  var MONTH_SHORT = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function yearAgg(y) {
    var per = {}, months = [], monthsDone = 0;
    for (var m = 1; m <= 12; m++) {
      var s = getSaved(y, m);
      months.push({ m: m, has: !!s, dbl: s ? s.stats.doubleDays.length : 0, days: s ? (s.stats.totalAssignments || 0) : 0 });
      if (s) {
        monthsDone++;
        Object.keys(s.stats.perDoc || {}).forEach(function (id) {
          var d = s.stats.perDoc[id];
          var p = per[id] = per[id] || { BPD: 0, GPD: 0, SSC: 0, iv: 0, total: 0 };
          p.BPD += d.BPD || 0; p.GPD += d.GPD || 0; p.SSC += d.SSC || 0; p.iv += d.iv || 0; p.total += d.total || 0;
        });
      }
    }
    return { per: per, months: months, monthsDone: monthsDone };
  }
  function progressBar(label, value, nextAt, unit) {
    var pct = Math.min(100, Math.round((value / nextAt) * 100));
    return '<div class="prog-row"><div class="prog-top"><strong>' + label + '</strong>' +
      '<span>' + value.toLocaleString() + ' / next celebration at ' + nextAt.toLocaleString() + ' ' + unit + '</span></div>' +
      '<div class="bar-track"><div class="bar" style="width:' + pct + '%"></div></div></div>';
  }
  function renderReports() {
    var y = repYear;
    var agg = yearAgg(y);
    var html = '<div class="controls"><div class="month-nav">' +
      '<button class="icon-btn" id="rep-prev" data-tip="Previous year">‹</button>' +
      '<h2>' + y + ' Reports</h2>' +
      '<button class="icon-btn" id="rep-next" data-tip="Next year">›</button></div></div>';

    // Milestone progress
    var sv = trackers.hoursSaved || 0, sc = trackers.hoursScheduled || 0;
    html += '<div class="panel"><h3>🎯 Milestone progress</h3>' +
      progressBar('Hours saved', Math.round(sv * 10) / 10, (Math.floor(sv / 50) + 1) * 50, 'hrs') +
      progressBar('Hours scheduled', sc, (Math.floor(sc / 500) + 1) * 500, 'hrs') +
      '<p style="color:var(--ink-soft);font-size:.85rem;margin-bottom:0">Confetti at every 50 saved (bigger at 100s, huge at 500s and 1,000s) and every 500 scheduled (huge at 1,000s). 🎉</p></div>';

    // IV balance
    html += '<div class="panel"><h3>💉 IV sedation balance — ' + y + '</h3>' +
      '<p style="color:var(--ink-soft)">Rule: Dr. Sam must end the year with the same number of IV days as Dr. Bailey.</p><table class="rep-table"><tr><th>Doctor</th><th>IV days</th></tr>';
    providers().forEach(function (p) {
      var iv = (agg.per[p.id] || {}).iv || 0;
      html += '<tr><td><span class="doc-dot" style="background:' + p.color + '"></span> ' + esc(p.name) + '</td><td>' + iv + '</td></tr>';
    });
    var bIv = (agg.per.bailey || {}).iv || 0, sIv = (agg.per.sam || {}).iv || 0;
    var diff = sIv - bIv;
    html += '</table>' +
      (agg.monthsDone === 0 ? '<p style="color:var(--ink-soft)">No months scheduled in ' + y + ' yet.</p>' :
        diff === 0 ? '<p class="rep-ok">✅ Dr. Sam and Dr. Bailey are perfectly even (' + sIv + ' each).</p>' :
          '<p class="rep-warn">⚖️ Dr. ' + (diff > 0 ? 'Bailey' : 'Sam') + ' is behind by ' + Math.abs(diff) + ' IV day' + (Math.abs(diff) === 1 ? '' : 's') + ' — keep an eye on this before December.</p>') +
      '</div>';

    // Days by office
    html += '<div class="panel"><h3>🏥 Days by office — ' + y + '</h3><div style="overflow-x:auto"><table class="rep-table"><tr><th>Person</th><th>Sheridan (BPD)</th><th>Gillette (GPD)</th><th>Surgical (SSC)</th><th>Total days</th></tr>';
    providers().forEach(function (p) {
      var d = agg.per[p.id] || { BPD: 0, GPD: 0, SSC: 0, total: 0 };
      html += '<tr><td><span class="doc-dot" style="background:' + p.color + '"></span> ' + esc(p.name) + '</td><td>' + d.BPD + '</td><td>' + d.GPD + '</td><td>' + d.SSC + '</td><td><strong>' + d.total + '</strong></td></tr>';
    });
    html += '</table></div>' + (agg.monthsDone ? '' : '<p style="color:var(--ink-soft)">Nothing scheduled in ' + y + ' yet — build a month and numbers appear here.</p>') + '</div>';

    // Doubles by month
    var maxDbl = Math.max.apply(null, [1].concat(agg.months.map(function (x) { return x.dbl; })));
    html += '<div class="panel"><h3>⚠️ Double-doctor days by month — ' + y + '</h3>';
    agg.months.forEach(function (mo) {
      html += '<div class="bar-row"><span class="bar-lbl">' + MONTH_SHORT[mo.m] + '</span>' +
        '<div class="bar-track">' + (mo.has ? '<div class="bar warn" style="width:' + Math.round((mo.dbl / maxDbl) * 100) + '%"></div>' : '') + '</div>' +
        '<span class="bar-val">' + (mo.has ? mo.dbl : '—') + '</span></div>';
    });
    html += '</div>';

    // Custom report builder
    html += '<div class="panel"><h3>🛠 Custom report</h3>' +
      '<p style="color:var(--ink-soft)">Pick what to count, who, and which months — then copy it, print it, or download a spreadsheet.</p>' +
      '<div class="add-row">' +
      '<select id="rep-metric">' +
      '<option value="total">Days worked</option>' +
      '<option value="BPD">Sheridan (BPD) days</option>' +
      '<option value="GPD">Gillette (GPD) days</option>' +
      '<option value="SSC">Surgical center days</option>' +
      '<option value="iv">IV sedation days</option>' +
      '<option value="dbl">Double-doctor days</option>' +
      '</select>' +
      '<select id="rep-person"><option value="ALL">Everyone</option>';
    providers().forEach(function (p) { html += '<option value="' + p.id + '">' + esc(p.name) + '</option>'; });
    html += '</select>' +
      '<select id="rep-from">' + MONTH_SHORT.slice(1).map(function (nm, i) { return '<option value="' + (i + 1) + '">' + nm + '</option>'; }).join('') + '</select>' +
      '<select id="rep-to">' + MONTH_SHORT.slice(1).map(function (nm, i) { return '<option value="' + (i + 1) + '"' + (i === 11 ? ' selected' : '') + '>' + nm + '</option>'; }).join('') + '</select>' +
      '<button class="btn btn-secondary" id="rep-run">Run report</button></div>' +
      '<div id="rep-out"></div></div>';
    return html;
  }
  function runCustomReport() {
    var metric = $('#rep-metric').value, who = $('#rep-person').value;
    var from = +$('#rep-from').value, to = +$('#rep-to').value;
    if (from > to) { var t = from; from = to; to = t; }
    var metricLabels = { total: 'Days worked', BPD: 'Sheridan (BPD) days', GPD: 'Gillette (GPD) days', SSC: 'Surgical center days', iv: 'IV sedation days', dbl: 'Double-doctor days' };
    var people = metric === 'dbl' ? [null] : (who === 'ALL' ? providers() : [personById(who)]);
    var header = ['Month'].concat(metric === 'dbl' ? ['Double-doctor days'] : people.map(function (p) { return p.name; }));
    var rows = [], totals = header.slice(1).map(function () { return 0; });
    for (var m = from; m <= to; m++) {
      var s = getSaved(repYear, m);
      var row = [MONTH_SHORT[m] + ' ' + repYear];
      header.slice(1).forEach(function (_, i) {
        var v = 0;
        if (s) {
          if (metric === 'dbl') v = s.stats.doubleDays.length;
          else v = ((s.stats.perDoc || {})[people[i].id] || {})[metric] || 0;
        }
        row.push(s ? v : '—');
        if (s) totals[i] += v;
      });
      rows.push(row);
    }
    rows.push(['Total'].concat(totals));
    lastReport = { title: metricLabels[metric] + (who !== 'ALL' && metric !== 'dbl' ? ' — ' + personById(who).name : '') + ' · ' + MONTH_SHORT[from] + '–' + MONTH_SHORT[to] + ' ' + repYear, header: header, rows: rows };
    var out = '<h4 style="margin-bottom:6px">' + esc(lastReport.title) + '</h4><div style="overflow-x:auto"><table class="rep-table"><tr>' +
      header.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr>';
    rows.forEach(function (r, i) {
      out += '<tr' + (i === rows.length - 1 ? ' class="total-row"' : '') + '>' + r.map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>';
    });
    out += '</table></div><div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">' +
      '<button class="btn btn-ghost btn-sm" id="rep-copy">📋 Copy as text</button>' +
      '<button class="btn btn-ghost btn-sm" id="rep-csv">⬇️ Download CSV</button>' +
      '<button class="btn btn-ghost btn-sm" onclick="window.print()">🖨 Print</button></div>';
    $('#rep-out').innerHTML = out;
    $('#rep-copy').addEventListener('click', function () {
      var txt = [lastReport.title, '', lastReport.header.join('\t')].concat(lastReport.rows.map(function (r) { return r.join('\t'); })).join('\n');
      navigator.clipboard.writeText(txt).then(function () { toast('Copied! Paste it anywhere.'); });
    });
    $('#rep-csv').addEventListener('click', function () {
      var csv = [lastReport.header].concat(lastReport.rows).map(function (r) {
        return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(',');
      }).join('\n');
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = 'bighorn-report-' + repYear + '.csv';
      a.click();
      URL.revokeObjectURL(a.href);
      toast('⬇️ Report saved to your Downloads.');
    });
  }

  /* ---------------- rules tab ---------------- */
  function renderRules() {
    var html = '<div class="panel"><h3>📖 The rule book</h3>' +
      '<p style="color:var(--ink-soft)">The rules the scheduler follows, written the way Kristie wrote them. ' +
      'Tap ✏️ on any card to reword it. The <strong>dials below</strong> change what the engine actually does; people, patterns and time off live in <strong>Team</strong>.</p><div class="card-grid">';
    BPS.RULE_CARDS.forEach(function (card, ci) {
      var doc = providers().filter(function (d) { return d.name === card.who; })[0];
      var rules = ruleCardOverrides[card.who] || card.rules;
      html += '<div class="rule-card"><h4>' +
        (doc ? '<span class="doc-dot" style="background:' + doc.color + '"></span>' : '🏥 ') + card.who +
        '<button class="card-edit" data-card-edit="' + ci + '" data-tip="Reword this card">✏️</button></h4>' +
        (ruleCardOverrides[card.who] ? '<p style="margin:0 0 6px"><span class="verify-badge">edited by you</span></p>' : '') + '<ul>';
      rules.forEach(function (r) { html += '<li>' + esc(r) + '</li>'; });
      html += '</ul></div>';
    });
    html += '</div></div>';

    // Rule dials — editable right here
    html += '<div class="panel"><h3>🎛 Rule dials <span style="font-weight:400;font-size:.85rem;color:var(--ink-soft)">— the numbers behind the rule book</span></h3>' +
      '<p style="color:var(--ink-soft)">Change anything here and the next schedule you build follows it. (Same dials as Settings.)</p>' +
      ruleDialsHtml() + '</div>';

    // Kristie's own rules
    html += '<div class="panel"><h3>📝 Your own rules</h3>' +
      '<p style="color:var(--ink-soft)">Add rules in plain English — the scheduler follows them the next time you build a month. ' +
      'Flip the switch to pause a rule without deleting it. “Just a note” rules are reminders for you and don’t move anyone.</p>';
    if (!customRules.length) html += '<p style="color:var(--ink-soft)">No custom rules yet. Try “Dr. Sam never works on Fridays.”</p>';
    ruleSets.forEach(function (set) {
      var setRules = customRules.filter(function (r) { return (r.setId || 'default') === set.id; });
      if (set.id !== 'default' || ruleSets.length > 1) {
        html += '<div class="rule-set-head' + (set.active === false ? ' done-row' : '') + '">' +
          '<button class="switch sm" data-set-toggle="' + set.id + '" aria-label="Rule set on/off"></button>' +
          '<strong>📚 ' + esc(set.name) + '</strong>' +
          '<span style="color:var(--ink-soft);font-size:.82rem">' + setRules.length + ' rule' + (setRules.length === 1 ? '' : 's') + (set.active === false ? ' · paused' : '') + '</span>' +
          (set.id !== 'default' ? '<button class="btn btn-ghost btn-sm" data-set-del="' + set.id + '" style="margin-left:auto">🗑</button>' : '<span style="margin-left:auto"></span>') +
          '</div>';
      }
      setRules.forEach(function (r) {
        html += '<div class="corner-row' + (r.active === false || set.active === false ? ' done-row' : '') + '">' +
          '<button class="switch sm" data-rule-toggle="' + r.id + '" aria-label="Rule on/off"></button>' +
          '<span style="flex:1">' + (r.kind === 'note' ? '🗒 ' : '⚖️ ') + esc(customRuleText(r)) + '</span>' +
          '<button class="btn btn-ghost btn-sm" data-rule-edit="' + r.id + '">✏️</button>' +
          '<button class="btn btn-ghost btn-sm" data-rule-del="' + r.id + '">✕</button></div>';
      });
    });
    html += '<div class="add-row" style="margin-top:14px">' +
      '<span id="cr-struct" style="display:contents">' +
      '<select id="cr-person">';
    providers().filter(function (p) { return p.active; }).forEach(function (p) {
      html += '<option value="' + p.id + '">' + esc(p.name) + '</option>';
    });
    html += '</select></span>' +
      '<select id="cr-kind">' +
      '<option value="never">never works on</option>' +
      '<option value="always">always works</option>' +
      '<option value="note">Just a note / reminder rule</option>' +
      '</select>' +
      '<span id="cr-struct2" style="display:contents">' +
      '<select id="cr-weekday"><option value="1">Mondays</option><option value="2">Tuesdays</option><option value="3">Wednesdays</option><option value="4">Thursdays</option><option value="5">Fridays</option></select>' +
      '<select id="cr-office" style="display:none"><option value="BPD">at Sheridan (BPD)</option><option value="GPD">at Gillette (GPD)</option><option value="SSC">at the surgical center (SSC)</option></select>' +
      '</span>' +
      '<input type="text" id="cr-text" placeholder="e.g. Keep the last Friday light for staff meetings" style="display:none">' +
      '<select id="cr-set" data-tip="Which rule set this belongs to">';
    ruleSets.forEach(function (s) {
      html += '<option value="' + s.id + '">in: ' + esc(s.name) + '</option>';
    });
    html += '<option value="__new">➕ in a new rule set…</option></select>' +
      '<input type="text" id="cr-newset" placeholder="Name the new set (e.g. Summer)" style="display:none">' +
      '<button class="btn btn-secondary" id="cr-add">Add rule</button></div>' +
      '<p style="color:var(--ink-soft);font-size:.82rem;margin-bottom:0">Reads like a sentence: pick the doctor, the rule type, and the day. “Always works” rules pin them to that office; “never works” keeps them off that day. ' +
      '<strong>Rule sets</strong> let you group rules for a season or situation — like “Summer” or “While Dr. Sam is out” — and flip the whole set on or off at once.</p></div>';

    // AI rule helper (framework — needs Dalton's private API)
    var aiReady = !!cfg.aiEndpoint;
    html += '<div class="panel ai-card"><h3>🤖 AI rule helper ' +
      (aiReady ? '<span class="verify-badge" style="background:#E5F1E8;color:var(--ok);border-color:#BFD8C6">connected</span>'
               : '<span class="verify-badge">not set up yet</span>') + '</h3>' +
      '<p style="color:var(--ink-soft)">Type any scheduling rule in your own words — even complicated ones the builder above can’t do — and the AI turns it into a real rule.</p>' +
      '<div class="add-row"><input type="text" id="ai-text" placeholder="e.g. Dr. Bailey should never be in Gillette the week after an IV week">' +
      '<button class="btn btn-secondary" id="ai-send">' + (aiReady ? '✨ Ask the AI' : '✨ Request this feature') + '</button></div>' +
      (aiReady ? '' : '<p style="color:var(--ink-soft);font-size:.85rem;margin-bottom:0">This needs a private AI connection that Dalton sets up (so your data stays yours). ' +
        'Tap the button and your rule goes to him with the request — once it’s connected, this box does the magic itself.</p>') +
      '</div>';

    html += '<div class="panel"><h3>🧭 Setup answers</h3>' +
      '<p style="color:var(--ink-soft)">These were confirmed during first-time setup:</p><ul>' +
      '<li>Dr. Cal and Dr. Ledingham are ' + (cfg.calIsLedingham ? 'the <strong>same person</strong>' : '<strong>two different doctors</strong>') + '</li>' +
      '<li>At most <strong>' + cfg.maxDoublesPerWeekAll + '</strong> double-doctor days in any week</li>' +
      '<li>Dr. Bailey’s main office: <strong>' + BPS.OFFICES[cfg.baileyMainOffice].city + ' (' + cfg.baileyMainOffice + ')</strong></li>' +
      '<li>Dr. Sam’s monthly week: <strong>' + BPS.OFFICES[cfg.samWeekOffice].city + ' (' + cfg.samWeekOffice + ')</strong></li>' +
      '<li>Dr. Cal’s monthly week: <strong>' + BPS.OFFICES[cfg.calWeekOffice].city + ' (' + cfg.calWeekOffice + ')</strong></li>' +
      '</ul><p style="color:var(--ink-soft)">Tweak any of these in <strong>Settings → Rule dials</strong>, or re-run setup from Settings.</p></div>';
    return html;
  }

  /* ---------------- audit tab ---------------- */
  function renderAudit() {
    var html = '<div class="panel"><h3>🧾 Audit log</h3>' +
      '<p style="color:var(--ink-soft)">Every schedule made, rule bent, hand edit, and team change — with the reason why. ' +
      'If a doctor asks “why is the schedule like this?”, the answer is here.</p>';
    if (!audit.length) html += '<p>Nothing yet — make your first schedule!</p>';
    audit.forEach(function (a) {
      html += '<div class="audit-entry"><span class="kind">' + a.kind + '</span>' + esc(a.message) +
        '<br><span class="ts">' + a.ts + '</span>';
      if (a.extra && a.extra.violations && a.extra.violations.length) {
        html += '<details style="margin-top:6px"><summary style="cursor:pointer;font-size:.85rem;font-weight:700">Rule notes recorded (' + a.extra.violations.length + ')</summary><ul style="font-size:.85rem">';
        a.extra.violations.forEach(function (v) { html += '<li>' + esc(v) + '</li>'; });
        html += '</ul></details>';
      }
      html += '</div>';
    });
    html += '<p style="text-align:center;margin-top:20px"><span class="shmily-heart" style="position:static;font-size:1rem" data-egg="audit">♡</span></p>';
    html += '</div>';
    return html;
  }

  /* ---------------- config row helpers (shared: Settings + Rules) ---------------- */
  function switchRow(key, label, hint) {
    return '<div class="switch-row">' +
      '<button class="switch ' + (cfg[key] ? 'on' : '') + '" data-cfg-bool="' + key + '" aria-label="' + label + '"></button>' +
      '<div><strong>' + label + '</strong>' +
      '<br><span style="color:var(--ink-soft);font-size:.88rem">' + hint + '</span></div></div>';
  }
  function numRow(key, label, hint) {
    return '<label class="field">' + label +
      '<span class="hint">' + hint + '</span>' +
      '<input type="number" data-cfg-num="' + key + '" value="' + cfg[key] + '" min="0" max="31"></label>';
  }
  function selRow(key, label, hint, opts) {
    var html = '<label class="field">' + label +
      '<span class="hint">' + hint + '</span><select data-cfg-sel="' + key + '">';
    opts.forEach(function (o) {
      html += '<option value="' + o[0] + '"' + (cfg[key] === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
    });
    return html + '</select></label>';
  }
  function ruleDialsHtml() {
    return switchRow('calIsLedingham', 'Dr. Cal and Dr. Ledingham are the same person', 'If they’re two different doctors, switch this OFF and Dr. Ledingham gets his own color, SSC Wednesdays and vacations.') +
      numRow('maxDoublesPerWeekAll', 'Most double-doctor days allowed in any week', 'The notes said “can not do double doctor days 5 days per week” — we read that as “at most 4.”') +
      selRow('baileyMainOffice', 'Dr. Bailey’s main office', '', [['BPD', 'Sheridan (BPD)'], ['GPD', 'Gillette (GPD)']]) +
      selRow('samWeekOffice', 'Dr. Sam’s monthly week is at…', '', [['GPD', 'Gillette (GPD)'], ['BPD', 'Sheridan (BPD)']]) +
      selRow('calWeekOffice', 'Dr. Cal’s monthly week is at…', '', [['GPD', 'Gillette (GPD)'], ['BPD', 'Sheridan (BPD)']]) +
      numRow('maxDoublesPerWeekGPD', 'Max double-doctor days per week in Gillette', 'Kristie’s notes say 2.') +
      numRow('baileyBpdTarget', 'Dr. Bailey — Sheridan days per month', '“Approx 10 days at BPD.”') +
      numRow('baileyGpdTarget', 'Dr. Bailey — Gillette days per month', '“5 days at GPD split between week 2 and 4.”') +
      numRow('landonGpdTarget', 'Dr. Landon — Gillette days per month', '“15 days at GPD per month.”') +
      numRow('landonBpdDays', 'Dr. Landon — Sheridan days per month', 'Placed as back-to-back pairs to minimize travel.') +
      selRow('ivOverride', 'IV sedation weeks', 'Normally alternates offices automatically; quarterly months are Dr. Bailey’s full Gillette week.', [['auto', 'Alternate automatically'], ['BPD', 'Force Sheridan this month'], ['GPD', 'Force Gillette this month']]) +
      switchRow('limitBaileyFridaysBPD', 'Keep Dr. Bailey’s Fridays light', 'If there’s a day off during the week it should be a Friday — not a Monday or Wednesday (per Amanda).');
  }

  /* ---------------- settings tab ---------------- */
  function renderSettings() {
    var html = '<div class="panel"><h3>⚙️ Rule dials</h3>' +
      '<p style="color:var(--ink-soft)">Also editable right on the <strong>Rules</strong> tab. The first five were answered during setup — change them any time, or <strong>re-run setup</strong> below.</p>' +
      ruleDialsHtml() +
      '</div>';

    html += '<div class="panel"><h3>🎈 Fun & app settings</h3>' +
      switchRow('showTips', 'Show helper tooltips', 'The little hover hints on buttons around the app.') +
      numRow('hoursBaseline', 'Making a schedule used to take me… (hours)', 'Feeds the “hours saved” tracker up top. Be honest — or generous. 😉') +
      '<label class="field">Change the 4-digit PIN<span class="hint">The PIN that unlocks the app.</span>' +
      '<input type="text" maxlength="4" data-cfg-text="pin" value="' + cfg.pin + '"></label>' +
      '<button class="btn btn-secondary" id="btn-tutorial" data-tip="Watch the walkthrough again">🎓 Replay the tutorial</button> ' +
      '<button class="btn btn-secondary" id="btn-onboard" data-tip="Answer the setup questions again">🧭 Re-run setup</button> ' +
      '<button class="btn btn-ghost" id="btn-wishlist" data-tip="Send Dalton an idea for the app">💡 Wish list — request a feature</button>' +
      '</div>';

    html += '<div class="panel"><h3>📱 Put it on your phone</h3>' +
      '<p style="color:var(--ink-soft)">The scheduler installs like a real app — rhino icon on your home screen, works even without internet.</p>' +
      '<div class="card-grid"><div class="rule-card"><h4>🍎 iPhone / iPad</h4><ol style="margin:0;padding-left:20px">' +
      '<li>Open this page in <strong>Safari</strong></li>' +
      '<li>Tap the <strong>Share</strong> button (square with the ↑ arrow)</li>' +
      '<li>Scroll down, tap <strong>“Add to Home Screen”</strong></li>' +
      '<li>Tap <strong>Add</strong> — done! 🦏</li></ol></div>' +
      '<div class="rule-card"><h4>🤖 Android</h4><ol style="margin:0;padding-left:20px">' +
      '<li>Open this page in <strong>Chrome</strong></li>' +
      '<li>Tap the <strong>⋮</strong> menu (top right)</li>' +
      '<li>Tap <strong>“Add to Home screen”</strong> (or “Install app”)</li>' +
      '<li>Tap <strong>Install</strong> — done! 🦏</li></ol></div></div>' +
      '<p style="color:var(--ink-soft);font-size:.85rem;margin-bottom:0">💻 On a computer: Chrome and Edge show a little install icon at the right end of the address bar.</p>' +
      '</div>';

    html += '<div class="panel"><h3>🔄 Device sync</h3>' +
      '<p style="color:var(--ink-soft)">Keep your phone, the office computer, and home all on the same page. Turn it on here, then enter the same sync code on your other devices — every change follows you automatically.</p>' +
      '<div class="switch-row" style="border:none"><button class="switch ' + (syncState.enabled ? 'on' : '') + '" id="sync-toggle"></button>' +
      '<div><strong>Sync this device</strong><br><span style="color:var(--ink-soft);font-size:.88rem">Pushes your changes to the cloud and pulls everyone else’s.</span></div></div>' +
      (syncState.enabled
        ? '<div class="sync-code-box">Your sync code: <strong id="sync-code">' + esc(syncState.code) + '</strong> <button class="btn btn-ghost btn-sm" id="sync-copy">📋 Copy</button></div>' +
          '<div class="add-row"><input type="text" id="sync-join" placeholder="Or enter a code from another device to join it">' +
          '<button class="btn btn-secondary" id="sync-join-btn">Join</button>' +
          '<button class="btn btn-ghost" id="sync-now">🔄 Sync now</button></div>'
        : '') +
      '<p id="sync-status" style="color:var(--ink-soft);font-size:.85rem;margin-bottom:0">' + syncStatusText() + '</p>' +
      '</div>';

    html += '<div class="panel"><h3>💾 Backups</h3>' +
      '<p style="color:var(--ink-soft)">Everything lives on this device. Download a backup now and then — if you ever get a new computer or clear the browser, Restore brings it all back: schedules, team, rules, notes, everything.</p>' +
      '<button class="btn btn-secondary" id="btn-backup">💾 Download a backup</button> ' +
      '<button class="btn btn-ghost" id="btn-restore">📥 Restore from a backup</button>' +
      '<input type="file" id="restore-file" accept=".json,application/json" style="display:none">' +
      '</div>';

    html += '<div class="panel" style="border:2px dashed var(--line)"><h3>🧹 Housekeeping</h3>' +
      '<button class="btn btn-ghost" id="btn-clear-month">Clear this month’s schedule</button> ' +
      '<button class="btn btn-ghost" id="btn-reset-all" style="color:var(--danger)">Reset everything</button>' +
      '<p style="text-align:right;margin:26px 0 0"><span class="shmily-heart" style="position:static;font-size:1rem" data-egg="settings">♡</span></p>' +
      '</div>';
    return html;
  }

  /* ---------------- SHMILY jar tab ---------------- */
  function renderShmily() {
    var found = shmily.found.length, total = BPS.SHMILY_EGGS.length;
    var html = '<div class="panel jar-wrap">' +
      '<div class="jar" id="jar" data-tip="' + (found >= 3 ? 'Hmm… the lid looks loose.' : 'A jar of little loves.') + '">🫙</div>' +
      '<h3>The SHMILY Jar</h3>' +
      '<p style="max-width:520px;margin:0 auto;color:var(--ink-soft)">' +
      '<strong>S.H.M.I.L.Y.</strong> — <em>See How Much I Love You.</em><br>' +
      'Ali hid ' + total + ' little hearts around this app for you, Mom. ' +
      'Every one you find lands in this jar. You’ve found <strong>' + found + ' of ' + total + '</strong>.</p>' +
      '<div class="shmily-grid">';
    BPS.SHMILY_EGGS.forEach(function (egg, i) {
      var got = shmily.found.indexOf(egg.id) !== -1;
      html += '<div class="shmily-card ' + (got ? 'found' : '') + '">' +
        '<div class="big">' + (got ? '💛' : '🤍') + '</div>' +
        '<strong>' + (got ? 'SHMILY #' + (i + 1) + ' — found!' : 'Still hiding…') + '</strong>' +
        '<p>' + egg.hint + '</p></div>';
    });
    html += '</div></div>';
    return html;
  }

  function renderFooter() {
    $('#shmily-count').textContent = shmily.found.length ? ' ' + shmily.found.length + '/' + BPS.SHMILY_EGGS.length : '';
  }

  /* ---------------- modals ---------------- */
  function openModal(html) {
    closeModal();
    var back = document.createElement('div');
    back.className = 'modal-back';
    back.id = 'modal-back';
    back.innerHTML = '<div class="modal">' + html + '</div>';
    back.addEventListener('click', function (e) { if (e.target === back) closeModal(); });
    document.body.appendChild(back);
  }
  function closeModal() { var mm = $('#modal-back'); if (mm) mm.remove(); }

  function openCandidatesModal() {
    var html = '<button class="close-x" onclick="document.getElementById(\'modal-back\').remove()">✕</button>' +
      '<h3>Pick your favorite ✨</h3><p style="color:var(--ink-soft)">I built 3 versions of ' + monthName(view.y, view.m) + '. Tap one to use it — you can always rebuild.</p><div class="cand-grid">';
    candidates.forEach(function (c, i) {
      var softCount = c.violations.filter(function (v) { return v.severity === 'soft'; }).length;
      var hardCount = c.violations.filter(function (v) { return v.severity === 'hard'; }).length;
      html += '<div class="cand" data-cand="' + i + '">' +
        '<span class="badge">Option ' + c.letter + '</span><h4>' + c.label + '</h4><ul>' +
        '<li>' + c.stats.doubleDays.length + ' double-doctor days</li>' +
        '<li>' + (hardCount ? '🚨 ' + hardCount + ' rule break' + (hardCount > 1 ? 's' : '') : 'No broken rules') + '</li>' +
        '<li>' + (softCount ? softCount + ' trade-off' + (softCount > 1 ? 's' : '') + ' (explained)' : 'Every target hit') + '</li>' +
        '<li>' + c.stats.totalAssignments + ' doctor-days placed</li>' +
        '</ul></div>';
    });
    html += '</div>';
    openModal(html);
    $$('.cand').forEach(function (el) {
      el.addEventListener('click', function () { acceptCandidate(+el.dataset.cand); });
    });
  }

  function openShareModal() {
    var y = view.y, m = view.m;
    var html = '<button class="close-x" onclick="document.getElementById(\'modal-back\').remove()">✕</button>' +
      '<h3>📤 Share ' + monthName(y, m) + '</h3>' +
      '<p style="color:var(--ink-soft);font-size:.9rem">Birthdays, anniversaries, private notes and your Corner never leave this app. 🤫</p>' +
      '<div style="display:flex;flex-direction:column;gap:12px;margin-top:16px">' +
      '<button class="btn btn-primary" id="share-print">🖨️ Print it / Save as PDF</button>' +
      '<button class="btn btn-secondary" id="share-email">✉️ Email it to the team</button>' +
      '<button class="btn btn-ghost" id="share-copy">📋 Copy as text (for texting)</button>' +
      '</div><p style="color:var(--ink-soft);font-size:.85rem;margin-top:14px">Tip: “Print” also makes a PDF — just choose <em>Save as PDF</em> in the print window.</p>';
    openModal(html);
    $('#share-print').addEventListener('click', function () { closeModal(); window.print(); });
    $('#share-email').addEventListener('click', function () {
      var body = scheduleAsText(y, m);
      location.href = 'mailto:?subject=' + encodeURIComponent('Doctor schedule — ' + monthName(y, m)) +
        '&body=' + encodeURIComponent(body).slice(0, 1800);
      closeModal();
    });
    $('#share-copy').addEventListener('click', function () {
      navigator.clipboard.writeText(scheduleAsText(y, m)).then(function () {
        toast('Copied! Paste it into a text or email.');
      });
      closeModal();
    });
  }

  function scheduleAsText(y, m) {
    var saved = getSaved(y, m);
    if (!saved) return 'No schedule yet.';
    var lines = ['BIGHORN PEDIATRIC DENTISTRY — DOCTOR SCHEDULE', monthName(y, m), ''];
    var isos = Object.keys(saved.schedule).sort();
    isos.forEach(function (dIso) {
      var slot = saved.schedule[dIso];
      var d = fromISOLocal(dIso);
      var parts = [];
      Object.keys(slot).forEach(function (docId) {
        var a = slot[docId];
        parts.push(personById(docId).name + ' @ ' + a.loc + (a.tags && a.tags.indexOf('IV') !== -1 ? ' (IV)' : ''));
      });
      var sc = scrubFor(dIso, d.getDay());
      if (sc) parts.push('🥼 ' + sc.label);
      var note = notes[dIso];
      if (note && note.text && !note.private) parts.push('Note: ' + note.text);
      if (parts.length) lines.push(d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) + ':  ' + parts.join('  ·  '));
    });
    var weeklyScrubs = scrubs.filter(function (s) { return s.type === 'weekly'; });
    if (weeklyScrubs.length) {
      lines.push('');
      weeklyScrubs.forEach(function (s) { lines.push('Every ' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][s.weekday] + ': ' + s.label); });
    }
    lines.push('', 'Made with the Bighorn Scheduler 🦏');
    return lines.join('\n');
  }

  function openDayModal(dIso) {
    var saved = getSaved(view.y, view.m);
    var d = fromISOLocal(dIso);
    if (d.getDay() === 0 || d.getDay() === 6) return;
    var slot = (saved && saved.schedule[dIso]) || {};
    var monthPins = pins[monthKey(view.y, view.m)] || [];
    var pinnedHere = monthPins.filter(function (p) { return p.date === dIso; });
    var html = '<button class="close-x" onclick="document.getElementById(\'modal-back\').remove()">✕</button>' +
      '<h3>' + d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) + '</h3>';
    if (saved) {
      var vacNotes = [];
      Object.keys(saved.vacations || {}).forEach(function (docId) {
        if (saved.vacations[docId][dIso]) vacNotes.push(personById(docId).name + ': ' + saved.vacations[docId][dIso]);
      });
      if (saved.holidays[dIso]) html += '<p>🎉 <strong>' + saved.holidays[dIso] + '</strong> — office closed.</p>';
      if (vacNotes.length) html += '<p style="color:var(--ink-soft)">🏖 ' + vacNotes.join(' · ') + '</p>';
      html += '<p style="color:var(--ink-soft)">Move any doctor — I’ll warn you if it breaks a rule, and it all goes in the audit log.</p>';
      providers().filter(function (p) { return p.active; }).forEach(function (doc) {
        var cur = slot[doc.id] ? slot[doc.id].loc : 'OFF';
        html += '<label class="field"><span class="doc-dot" style="background:' + doc.color + ';margin-right:6px"></span>' + esc(doc.name) +
          '<select data-edit-doc="' + doc.id + '">' +
          ['OFF', 'BPD', 'GPD', 'SSC'].map(function (o) {
            var lbl = o === 'OFF' ? 'Not working' : BPS.OFFICES[o].city + ' (' + o + ')';
            return '<option value="' + o + '"' + (cur === o ? ' selected' : '') + '>' + lbl + '</option>';
          }).join('') + '</select></label>';
      });
      html += '<div class="switch-row" style="border:none"><button class="switch ' + (pinnedHere.length ? 'on' : '') + '" id="pin-day"></button>' +
        '<div><strong>📌 Lock this day in</strong><br><span style="color:var(--ink-soft);font-size:.88rem">Keep these picks even when you rebuild the month.</span></div></div>';
    }
    var note = notes[dIso] || { text: '', private: false };
    html += '<h4 style="margin:14px 0 4px">📝 Note for this day</h4>' +
      '<input type="text" id="day-note" value="' + esc(note.text) + '" placeholder="e.g. Fire drill at 3pm, vendor lunch…" style="max-width:100%">' +
      '<div class="switch-row" style="border:none"><button class="switch ' + (note.private ? 'on' : '') + '" id="note-private"></button>' +
      '<div><strong>Keep this note private</strong><br><span style="color:var(--ink-soft);font-size:.88rem">Private notes never print or go in shared texts/emails.</span></div></div>';
    html += '<button class="btn btn-primary" id="apply-day">Save this day</button>';
    openModal(html);

    var pinOn = !!pinnedHere.length, notePriv = !!note.private;
    var pinBtn = $('#pin-day');
    if (pinBtn) pinBtn.addEventListener('click', function () { pinOn = !pinOn; pinBtn.classList.toggle('on', pinOn); });
    $('#note-private').addEventListener('click', function () { notePriv = !notePriv; this.classList.toggle('on', notePriv); });
    $('#apply-day').addEventListener('click', function () {
      // note
      var txt = $('#day-note').value.trim();
      if (txt) notes[dIso] = { text: txt, private: notePriv };
      else delete notes[dIso];
      save('bps_notes', notes);

      var changes = [];
      if (saved) {
        $$('.modal select[data-edit-doc]').forEach(function (sel) {
          var docId = sel.dataset.editDoc, val = sel.value;
          var before = slot[docId] ? slot[docId].loc : 'OFF';
          if (before === val) return;
          changes.push(personById(docId).name + ': ' + before + ' → ' + val);
          if (val === 'OFF') { if (saved.schedule[dIso]) delete saved.schedule[dIso][docId]; }
          else {
            saved.schedule[dIso] = saved.schedule[dIso] || {};
            saved.schedule[dIso][docId] = { loc: val, tags: ['manual'] };
          }
        });
        // pins
        var mk = monthKey(view.y, view.m);
        pins[mk] = (pins[mk] || []).filter(function (p) { return p.date !== dIso; });
        if (pinOn) {
          Object.keys(saved.schedule[dIso] || {}).forEach(function (docId) {
            pins[mk].push({ personId: docId, date: dIso, loc: saved.schedule[dIso][docId].loc });
            if (saved.schedule[dIso][docId].tags.indexOf('pinned') === -1) saved.schedule[dIso][docId].tags.push('pinned');
          });
        } else {
          Object.keys(saved.schedule[dIso] || {}).forEach(function (docId) {
            saved.schedule[dIso][docId].tags = saved.schedule[dIso][docId].tags.filter(function (t) { return t !== 'pinned'; });
          });
        }
        save('bps_pins', pins);

        if (changes.length || pinOn !== !!pinnedHere.length) {
          var check = BPS.validateSchedule(saved, runCfg());
          saved.stats = Object.assign(check.stats, { iv: saved.stats.iv });
          var manualHard = check.violations.filter(function (v) { return v.severity === 'hard'; });
          saved.violations = saved.violations.filter(function (v) { return !v.manual; })
            .concat(manualHard.map(function (v) { v.manual = true; return v; }));
          setSaved(view.y, view.m, saved);
          if (changes.length) {
            logAudit('edit', d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' hand-edited: ' + changes.join('; '),
              { violations: manualHard.length ? manualHard.map(function (v) { return v.message; }) : ['No rules broken by this edit.'] });
            bumpTrackers('edit');
          }
          if (manualHard.length) toast('⚠️ Saved, but heads up: ' + manualHard[0].message, '', 5200);
          else if (changes.length) toast('Saved! That edit keeps every rule happy. ✅');
        }
      }
      closeModal();
      render();
    });
  }

  /* ---------------- onboarding wizard ---------------- */
  var ONB_QS = [
    { key: null, title: 'Welcome! Let’s set things up 🦏', body: 'Six quick questions so every schedule fits your practice — about a minute, one time only. You can change any answer later in Settings, or re-run this setup any time.' },
    { key: 'calIsLedingham', type: 'yesno', title: 'Are Dr. Cal and Dr. Ledingham the same person?', hint: 'The notes mention both names. If they’re two different doctors, Dr. Ledingham gets his own color, SSC Wednesdays and vacations.', yes: 'Same person', no: 'Two different doctors' },
    { key: 'maxDoublesPerWeekAll', type: 'number', title: 'Most double-doctor days allowed in any week?', hint: 'The notes said “can not do double doctor days 5 days per week” — we read that as at most 4. Change the number if it means something else.' },
    { key: 'baileyMainOffice', type: 'select', title: 'Dr. Bailey’s main office?', hint: 'Where his church Wednesdays and most of his days land.', opts: [['BPD', 'Sheridan (BPD)'], ['GPD', 'Gillette (GPD)']] },
    { key: 'samWeekOffice', type: 'select', title: 'Dr. Sam’s monthly week is worked at…', hint: 'He works the 1st full week of every month.', opts: [['GPD', 'Gillette (GPD)'], ['BPD', 'Sheridan (BPD)']] },
    { key: 'calWeekOffice', type: 'select', title: 'Dr. Cal’s monthly week is worked at…', hint: 'He works the 3rd full week of every month.', opts: [['GPD', 'Gillette (GPD)'], ['BPD', 'Sheridan (BPD)']] },
    { key: 'showTips', type: 'yesno', title: 'Want the little helper tooltips?', hint: 'Hover hints on buttons all around the app. Switch them off any time in Settings.', yes: 'Yes, show tips', no: 'No thanks' },
    { key: null, title: 'You’re all set! 🎉', body: 'Everything’s saved. Next up: a 45-second tour of the app, then your first schedule is one button away.' }
  ];
  var onbIdx = 0, onbDraft = null;
  function maybeStartOnboarding() {
    if (load('bps_onboard_done', false)) return false;
    startOnboarding();
    return true;
  }
  function startOnboarding() {
    onbIdx = 0;
    onbDraft = {
      calIsLedingham: cfg.calIsLedingham,
      maxDoublesPerWeekAll: cfg.maxDoublesPerWeekAll,
      baileyMainOffice: cfg.baileyMainOffice,
      samWeekOffice: cfg.samWeekOffice,
      calWeekOffice: cfg.calWeekOffice,
      showTips: cfg.showTips !== false
    };
    renderOnboarding();
  }
  function renderOnboarding() {
    var old = $('#onb-back'); if (old) old.remove();
    var q = ONB_QS[onbIdx];
    var inner = '<h4>' + q.title + '</h4>';
    if (q.body) inner += '<p>' + q.body + '</p>';
    if (q.hint) inner += '<p style="color:var(--ink-soft);font-size:.9rem">' + q.hint + '</p>';
    if (q.type === 'yesno') {
      inner += '<div class="onb-choices">' +
        '<button class="btn ' + (onbDraft[q.key] ? 'btn-primary' : 'btn-ghost') + '" data-onb-val="1">' + q.yes + '</button>' +
        '<button class="btn ' + (!onbDraft[q.key] ? 'btn-primary' : 'btn-ghost') + '" data-onb-val="0">' + q.no + '</button></div>';
    } else if (q.type === 'number') {
      inner += '<input type="number" id="onb-field" value="' + onbDraft[q.key] + '" min="0" max="7" style="max-width:130px;font-size:1.4rem;text-align:center">';
    } else if (q.type === 'select') {
      inner += '<select id="onb-field" style="max-width:280px">' + q.opts.map(function (o) {
        return '<option value="' + o[0] + '"' + (onbDraft[q.key] === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select>';
    }
    inner += '<div class="tut-dots">' + ONB_QS.map(function (_, i) { return '<span class="' + (i === onbIdx ? 'on' : '') + '"></span>'; }).join('') + '</div>' +
      '<div style="display:flex;gap:10px;justify-content:space-between">' +
      (onbIdx > 0 ? '<button class="btn btn-ghost" id="onb-back-btn">‹ Back</button>' : '<span></span>') +
      '<button class="btn btn-primary" id="onb-next">' + (onbIdx === ONB_QS.length - 1 ? 'Start the tour 🎬' : 'Next ›') + '</button></div>';
    var back = document.createElement('div');
    back.id = 'onb-back';
    back.innerHTML = '<div class="tut-back"></div><div class="tut-card">' +
      '<button class="close-x tut-close" id="onb-exit" aria-label="Exit setup" data-tip="Exit — finish any time from Settings">✕</button>' + inner + '</div>';
    document.body.appendChild(back);
    $('#onb-exit').addEventListener('click', skipOnboarding);

    $$('#onb-back [data-onb-val]').forEach(function (b) {
      b.addEventListener('click', function () {
        onbDraft[q.key] = b.dataset.onbVal === '1';
        renderOnboarding();
      });
    });
    var bb = $('#onb-back-btn');
    if (bb) bb.addEventListener('click', function () { collectOnbField(q); onbIdx--; renderOnboarding(); });
    $('#onb-next').addEventListener('click', function () {
      collectOnbField(q);
      if (onbIdx === ONB_QS.length - 1) finishOnboarding();
      else { onbIdx++; renderOnboarding(); }
    });
  }
  function skipOnboarding() {
    save('bps_onboard_done', true);
    var b = $('#onb-back'); if (b) b.remove();
    toast('No problem — finish setup any time in Settings → 🧭 Re-run setup. The usual answers apply until then.', '', 5500);
    logAudit('onboarding', 'Setup skipped — using the default answers for now.');
  }
  function collectOnbField(q) {
    var f = $('#onb-field');
    if (!f || !q.key) return;
    onbDraft[q.key] = q.type === 'number' ? Number(f.value) : f.value;
  }
  function finishOnboarding() {
    Object.keys(onbDraft).forEach(function (k) { cfg[k] = onbDraft[k]; });
    save('bps_cfg', cfg);
    save('bps_onboard_done', true);
    ensureLedingham();
    syncSolverNames();
    applyTips();
    filters.docs = {};
    activePeople().forEach(function (d) { filters.docs[d.id] = true; });
    logAudit('onboarding', 'Setup completed: Cal=Ledingham ' + cfg.calIsLedingham + ', max doubles/week ' + cfg.maxDoublesPerWeekAll + ', Bailey@' + cfg.baileyMainOffice + ', Sam week@' + cfg.samWeekOffice + ', Cal week@' + cfg.calWeekOffice + ', tips ' + (cfg.showTips ? 'on' : 'off') + '.');
    var b = $('#onb-back'); if (b) b.remove();
    confetti({ count: 90, ms: 3500 });
    render();
    maybeStartTutorial();
  }
  function applyTips() { document.body.classList.toggle('no-tips', cfg.showTips === false); }

  /* ---------------- tutorial ---------------- */
  var TUT_STEPS = [
    { title: 'Welcome, Kristie! 🦏', body: 'This is the Bighorn Scheduler — it builds the doctors’ monthly schedule for you, following every rule on your list. Let me show you around (45 seconds, promise).' },
    { title: 'The calendar', body: 'Each person has a color. Tags show where they are — BPD is Sheridan, GPD is Gillette, SSC is the surgical center. ⚠️ marks a double-doctor day, and 🥼 marks matching-scrubs days.' },
    { title: 'The big button ✨', body: 'Tap “Make this month’s Schedule” and you’ll get 3 options to pick from in about a second. Church Wednesdays, IV weeks, travel pairs — already baked in. Or use “Copy last month” to start from what worked before.' },
    { title: 'When rules collide', body: 'Some months the rules can’t all fit (you know the feeling). I make the best possible schedule and explain every trade-off in plain English under the calendar — and it’s all in the Audit Log as your receipts.' },
    { title: 'Your team 👥', body: 'In the Team tab, add hygienists, assistants, front office — anyone. Give them a weekly pattern and they appear on the calendar automatically. Time off, birthdays, and work anniversaries live there too.' },
    { title: 'Kristie’s Corner 🌸', body: 'Your private page: reminders, a little to-do list, scrub-day planning, and heads-ups for birthdays and work anniversaries — with time to grab a gift. Nothing there is ever printed or shared.' },
    { title: 'Fix anything by hand', body: 'Tap any day to move a doctor, add a note, or 📌 lock the day so rebuilds don’t touch it. I’ll warn you if something breaks a rule — but you’re the boss.' },
    { title: 'Share it', body: 'Print, save a PDF, email, or copy as a text. Only the work schedule goes out — private things stay private. Done before your coffee’s cold. ☕' },
    { title: 'Take it with you 📱', body: 'On your phone, open this same link in Safari (iPhone) or Chrome (Android) and choose “Add to Home Screen.” You get a rhino icon that opens like a real app — even without internet. Full steps are in Settings.' },
    { title: 'One more thing… 💛', body: 'Ali hid a few little surprises in here for you. Keep your eyes open. (This is the first one — tap Finish to collect it.)' }
  ];
  var tutIdx = 0;
  function maybeStartTutorial() { if (!load('bps_tut_done', false)) startTutorial(); }
  function startTutorial() { tutIdx = 0; renderTutorial(); }
  function renderTutorial() {
    var old = $('#tut-back'); if (old) old.remove();
    var s = TUT_STEPS[tutIdx];
    var back = document.createElement('div');
    back.id = 'tut-back';
    back.innerHTML = '<div class="tut-back"></div><div class="tut-card">' +
      '<button class="close-x tut-close" id="tut-exit" aria-label="Exit tutorial">✕</button>' +
      '<h4>' + s.title + '</h4><p>' + s.body + '</p>' +
      '<div class="tut-dots">' + TUT_STEPS.map(function (_, i) { return '<span class="' + (i === tutIdx ? 'on' : '') + '"></span>'; }).join('') + '</div>' +
      '<div style="display:flex;gap:10px;justify-content:space-between">' +
      '<button class="btn btn-ghost" id="tut-skip">Skip</button>' +
      '<button class="btn btn-primary" id="tut-next">' + (tutIdx === TUT_STEPS.length - 1 ? 'Finish 💛' : 'Next') + '</button></div></div>';
    document.body.appendChild(back);
    $('#tut-exit').addEventListener('click', endTutorial);
    $('#tut-skip').addEventListener('click', endTutorial);
    $('#tut-next').addEventListener('click', function () {
      if (tutIdx === TUT_STEPS.length - 1) { findShmily('tutorial'); endTutorial(); }
      else { tutIdx++; renderTutorial(); }
    });
  }
  function endTutorial() {
    save('bps_tut_done', true);
    var b = $('#tut-back'); if (b) b.remove();
  }

  /* ---------------- wiring ---------------- */
  function wireView() {
    var pm = $('#prev-month'), nm = $('#next-month');
    if (pm) pm.addEventListener('click', function () { stepMonth(-1); });
    if (nm) nm.addEventListener('click', function () { stepMonth(1); });
    var bt2 = $('#btn-today');
    if (bt2) bt2.addEventListener('click', function () {
      var t = new Date();
      view.y = t.getFullYear(); view.m = t.getMonth() + 1;
      save('bps_view', view);
      render();
    });
    var py = $('#prev-year'), ny = $('#next-year');
    if (py) py.addEventListener('click', function () { yearY--; render(); });
    if (ny) ny.addEventListener('click', function () { yearY++; render(); });
    var rp = $('#rep-prev'), rn = $('#rep-next'), rr = $('#rep-run');
    if (rp) rp.addEventListener('click', function () { repYear--; render(); });
    if (rn) rn.addEventListener('click', function () { repYear++; render(); });
    if (rr) rr.addEventListener('click', runCustomReport);
    $$('.mini-month').forEach(function (card) {
      function openMonth() {
        view.y = yearY; view.m = +card.dataset.m;
        save('bps_view', view);
        setTab('schedule');
      }
      card.addEventListener('click', openMonth);
      card.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMonth(); } });
    });

    // custom rules wiring
    var crKind = $('#cr-kind');
    if (crKind) crKind.addEventListener('change', function () {
      var isNote = this.value === 'note';
      $('#cr-struct').style.display = isNote ? 'none' : 'contents';
      $('#cr-struct2').style.display = isNote ? 'none' : 'contents';
      $('#cr-text').style.display = isNote ? '' : 'none';
      $('#cr-office').style.display = this.value === 'always' ? '' : 'none';
    });
    var crSet = $('#cr-set');
    if (crSet) crSet.addEventListener('change', function () {
      $('#cr-newset').style.display = this.value === '__new' ? '' : 'none';
    });
    var cra = $('#cr-add');
    if (cra) cra.addEventListener('click', function () {
      var kind = $('#cr-kind').value;
      var r = { id: 'cr' + Date.now(), kind: kind, active: true };
      if (kind === 'note') {
        r.text = $('#cr-text').value.trim();
        if (!r.text) { toast('Type the rule or note first. 😊'); return; }
      } else {
        r.personId = $('#cr-person').value;
        r.weekday = Number($('#cr-weekday').value);
        r.office = $('#cr-office').value;
      }
      var setId = $('#cr-set').value;
      if (setId === '__new') {
        var nm = $('#cr-newset').value.trim();
        if (!nm) { toast('Name the new rule set first. 😊'); return; }
        setId = 'set' + Date.now();
        ruleSets.push({ id: setId, name: nm, active: true });
        save('bps_rule_sets', ruleSets);
        logAudit('rules', 'Rule set created: ' + nm);
      }
      r.setId = setId;
      customRules.push(r);
      save('bps_custom_rules', customRules);
      logAudit('rules', 'Custom rule added: ' + customRuleText(r));
      toast('⚖️ Rule saved — the next schedule you build will follow it.');
      render();
    });
    $$('[data-rule-toggle]').forEach(function (sw) {
      var r = customRules.filter(function (x) { return x.id === sw.dataset.ruleToggle; })[0];
      if (r && r.active !== false) sw.classList.add('on');
      sw.addEventListener('click', function () {
        if (!r) return;
        r.active = r.active === false;
        save('bps_custom_rules', customRules);
        logAudit('rules', 'Custom rule ' + (r.active ? 'resumed' : 'paused') + ': ' + customRuleText(r));
        render();
      });
    });
    $$('[data-rule-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var r = customRules.filter(function (x) { return x.id === b.dataset.ruleDel; })[0];
        customRules = customRules.filter(function (x) { return x.id !== b.dataset.ruleDel; });
        save('bps_custom_rules', customRules);
        if (r) logAudit('rules', 'Custom rule removed: ' + customRuleText(r));
        render();
      });
    });
    $$('[data-set-toggle]').forEach(function (sw) {
      var s = ruleSetById(sw.dataset.setToggle);
      if (s && s.active !== false) sw.classList.add('on');
      sw.addEventListener('click', function () {
        s.active = s.active === false;
        save('bps_rule_sets', ruleSets);
        logAudit('rules', 'Rule set ' + (s.active ? 'switched on' : 'paused') + ': ' + s.name);
        toast(s.active ? '📚 “' + s.name + '” is on — the next schedule follows its rules.' : '📚 “' + s.name + '” paused.');
        render();
      });
    });
    $$('[data-set-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var s = ruleSetById(b.dataset.setDel);
        var n = customRules.filter(function (r) { return (r.setId || 'default') === s.id; }).length;
        if (!confirm('Delete the “' + s.name + '” rule set' + (n ? ' and its ' + n + ' rule' + (n === 1 ? '' : 's') : '') + '?')) return;
        customRules = customRules.filter(function (r) { return (r.setId || 'default') !== s.id; });
        ruleSets = ruleSets.filter(function (x) { return x.id !== s.id; });
        save('bps_custom_rules', customRules);
        save('bps_rule_sets', ruleSets);
        logAudit('rules', 'Rule set deleted: ' + s.name);
        render();
      });
    });

    // rule-card rewording
    $$('[data-card-edit]').forEach(function (b) {
      b.addEventListener('click', function () {
        var card = BPS.RULE_CARDS[+b.dataset.cardEdit];
        var rules = ruleCardOverrides[card.who] || card.rules;
        openModal('<button class="close-x" onclick="document.getElementById(\'modal-back\').remove()">✕</button>' +
          '<h3>✏️ ' + esc(card.who) + ' — reword this card</h3>' +
          '<p style="color:var(--ink-soft)">One rule per line. This changes the <em>wording</em> on the Rules page — to change what the scheduler actually does, use the rule dials or your own rules.</p>' +
          '<textarea id="card-text" rows="' + Math.max(5, rules.length + 1) + '" style="width:100%;font-family:inherit;font-size:.95rem;padding:12px;border-radius:12px;border:2px solid var(--line)">' + esc(rules.join('\n')) + '</textarea>' +
          '<div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap">' +
          '<button class="btn btn-primary" id="card-save">Save</button>' +
          (ruleCardOverrides[card.who] ? '<button class="btn btn-ghost" id="card-reset">↩️ Back to the original</button>' : '') +
          '</div>');
        $('#card-save').addEventListener('click', function () {
          var lines = $('#card-text').value.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
          if (!lines.length) { toast('The card needs at least one rule line. 😊'); return; }
          ruleCardOverrides[card.who] = lines;
          save('bps_rule_cards', ruleCardOverrides);
          logAudit('rules', 'Rule card reworded: ' + card.who);
          closeModal(); render();
        });
        var cr2 = $('#card-reset');
        if (cr2) cr2.addEventListener('click', function () {
          delete ruleCardOverrides[card.who];
          save('bps_rule_cards', ruleCardOverrides);
          logAudit('rules', 'Rule card restored to original: ' + card.who);
          closeModal(); render();
        });
      });
    });

    // custom-rule editing
    $$('[data-rule-edit]').forEach(function (b) {
      b.addEventListener('click', function () {
        var r = customRules.filter(function (x) { return x.id === b.dataset.ruleEdit; })[0];
        if (!r) return;
        var isNote = r.kind === 'note';
        var html2 = '<button class="close-x" onclick="document.getElementById(\'modal-back\').remove()">✕</button>' +
          '<h3>✏️ Edit rule</h3>';
        if (isNote) {
          html2 += '<label class="field">The note<input type="text" id="rm-text" value="' + esc(r.text) + '" style="max-width:100%"></label>';
        } else {
          html2 += '<label class="field">Who<select id="rm-person">';
          providers().forEach(function (p) { html2 += '<option value="' + p.id + '"' + (r.personId === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>'; });
          html2 += '</select></label>' +
            '<label class="field">Rule<select id="rm-kind">' +
            '<option value="never"' + (r.kind === 'never' ? ' selected' : '') + '>never works on</option>' +
            '<option value="always"' + (r.kind === 'always' ? ' selected' : '') + '>always works</option>' +
            '</select></label>' +
            '<label class="field">Day<select id="rm-weekday">';
          for (var w = 1; w <= 5; w++) html2 += '<option value="' + w + '"' + (Number(r.weekday) === w ? ' selected' : '') + '>' + WEEKDAY_NAMES[w] + 's</option>';
          html2 += '</select></label>' +
            '<label class="field" id="rm-office-wrap">Office (for “always works”)<select id="rm-office">' +
            ['BPD', 'GPD', 'SSC'].map(function (o) { return '<option value="' + o + '"' + (r.office === o ? ' selected' : '') + '>' + BPS.OFFICES[o].city + ' (' + o + ')</option>'; }).join('') +
            '</select></label>';
        }
        html2 += '<label class="field">Rule set<select id="rm-set">';
        ruleSets.forEach(function (s) { html2 += '<option value="' + s.id + '"' + ((r.setId || 'default') === s.id ? ' selected' : '') + '>' + esc(s.name) + '</option>'; });
        html2 += '</select></label>' +
          '<button class="btn btn-primary" id="rm-save">Save</button>';
        openModal(html2);
        $('#rm-save').addEventListener('click', function () {
          if (isNote) {
            var t = $('#rm-text').value.trim();
            if (!t) { toast('The note can’t be empty. 😊'); return; }
            r.text = t;
          } else {
            r.personId = $('#rm-person').value;
            r.kind = $('#rm-kind').value;
            r.weekday = Number($('#rm-weekday').value);
            r.office = $('#rm-office').value;
          }
          r.setId = $('#rm-set').value;
          save('bps_custom_rules', customRules);
          logAudit('rules', 'Custom rule edited: ' + customRuleText(r));
          toast('Saved — the next schedule follows the updated rule.');
          closeModal(); render();
        });
      });
    });

    // AI rule helper wiring
    var ais = $('#ai-send');
    if (ais) ais.addEventListener('click', function () {
      var txt = $('#ai-text').value.trim();
      if (!txt) { toast('Type the rule first. 😊'); return; }
      if (cfg.aiEndpoint) {
        ais.disabled = true;
        fetch(cfg.aiEndpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: txt, people: providers().map(function (p) { return { id: p.id, name: p.name }; }) })
        }).then(function (r) { return r.json(); }).then(function (j) {
          ais.disabled = false;
          if (j && j.rules && j.rules.length) {
            j.rules.forEach(function (r) {
              r.id = 'cr' + Date.now() + Math.floor(Math.random() * 999);
              r.active = true; r.setId = r.setId || 'default';
              customRules.push(r);
              logAudit('rules', 'AI rule added: ' + customRuleText(r));
            });
            save('bps_custom_rules', customRules);
            toast('✨ Done — ' + j.rules.length + ' rule' + (j.rules.length === 1 ? '' : 's') + ' added below.');
            render();
          } else toast('The AI couldn’t turn that into a rule — try rewording it, or send it to Dalton via the Wish List.');
        }).catch(function () { ais.disabled = false; toast('Couldn’t reach the AI right now — try again in a minute.'); });
      } else {
        var queue = load('bps_ai_queue', []);
        queue.push({ text: txt, ts: new Date().toLocaleString() });
        save('bps_ai_queue', queue);
        logAudit('rules', 'AI rule requested (waiting for AI setup): ' + txt);
        location.href = 'mailto:' + cfg.wishlistEmail + '?subject=' + encodeURIComponent('Bighorn Scheduler — please set up my private AI') +
          '&body=' + encodeURIComponent('Hi Dalton!\n\nPlease set up the private AI rule helper for my scheduler.\n\nHere’s the rule I wanted it to handle:\n“' + txt + '”\n\nThanks!\n');
        toast('💌 Sent to Dalton — he’ll wire up the AI and your rule is saved in the queue.');
        $('#ai-text').value = '';
      }
    });

    // notebook wiring
    var nba = $('#nb-add');
    if (nba) nba.addEventListener('click', function () {
      var t = $('#nb-text').value.trim();
      if (!t) return;
      notebook.unshift({ id: 'n' + Date.now(), text: t, ts: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) });
      save('bps_notebook', notebook);
      render();
    });
    var nbt = $('#nb-text');
    if (nbt) nbt.addEventListener('keydown', function (e) { if (e.key === 'Enter') { var b = $('#nb-add'); if (b) b.click(); } });
    $$('[data-nb-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        notebook = notebook.filter(function (x) { return x.id !== b.dataset.nbDel; });
        save('bps_notebook', notebook); render();
      });
    });
    var g = $('#btn-generate'); if (g) g.addEventListener('click', generate);
    var cp = $('#btn-copy'); if (cp) cp.addEventListener('click', copyLastMonth);
    var sh = $('#btn-share'); if (sh) sh.addEventListener('click', openShareModal);
    var hb = $('#btn-history');
    if (hb) hb.addEventListener('click', function () {
      var hist = getHistory(view.y, view.m);
      var html = '<button class="close-x" onclick="document.getElementById(\'modal-back\').remove()">✕</button>' +
        '<h3>🕰 ' + monthName(view.y, view.m) + ' — history</h3>' +
        '<p style="color:var(--ink-soft)">Every earlier version of this month (newest first). Restoring puts the current version in history too, so nothing is ever lost.</p>';
      hist.forEach(function (h, i) {
        html += '<div class="corner-row"><span style="flex:1"><strong>Version ' + (hist.length - i) + '</strong> · ' + h.ts + '</span>' +
          '<span class="days-chip">' + Object.keys(h.snap.schedule || {}).length + ' days</span>' +
          '<button class="btn btn-secondary btn-sm" data-hist-restore="' + i + '">↩️ Restore</button></div>';
      });
      openModal(html);
      $$('[data-hist-restore]').forEach(function (b) {
        b.addEventListener('click', function () {
          var h = getHistory(view.y, view.m)[+b.dataset.histRestore];
          if (!h) return;
          setSaved(view.y, view.m, h.snap);
          logAudit('restore', monthName(view.y, view.m) + ' restored to the version from ' + h.ts + '.');
          closeModal();
          toast('↩️ Restored! The version you replaced is in history too.');
          render();
        });
      });
    });

    $$('.chip-toggle[data-office]').forEach(function (b) {
      b.addEventListener('click', function () { filters.office = b.dataset.office; render(); });
    });
    $$('.chip-toggle[data-doc]').forEach(function (b) {
      b.addEventListener('click', function () { filters.docs[b.dataset.doc] = filters.docs[b.dataset.doc] === false; render(); });
    });
    var ts = $('#toggle-staff');
    if (ts) ts.addEventListener('click', function () { filters.staff = !filters.staff; render(); });
    $$('.cal-cell[data-date]').forEach(function (cell) {
      cell.addEventListener('click', function (e) {
        if (e.target.classList.contains('shmily-heart')) return;
        openDayModal(cell.dataset.date);
      });
    });
    $$('.shmily-heart[data-egg]').forEach(function (h) {
      h.addEventListener('click', function (e) { e.stopPropagation(); findShmily(h.dataset.egg); });
    });

    // team wiring
    var ap = $('#btn-add-person'); if (ap) ap.addEventListener('click', function () { openPersonModal(null); });
    $$('[data-edit-person]').forEach(function (b) {
      b.addEventListener('click', function () { openPersonModal(b.dataset.editPerson); });
    });
    $$('[data-pause-person]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = personById(b.dataset.pausePerson);
        p.active = !p.active;
        save('bps_team', team);
        logAudit('team', p.name + (p.active ? ' resumed.' : ' paused — their rules/pattern are on hold.'));
        toast(p.active ? p.name + ' is back on the calendar.' : p.name + ' paused.');
        render();
      });
    });
    $$('[data-del-person]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = personById(b.dataset.delPerson);
        if (confirm('Remove ' + p.name + ' from the team? Their info (birthday, time off, pattern) will be deleted.')) {
          team = team.filter(function (x) { return x.id !== p.id; });
          save('bps_team', team);
          logAudit('team', p.name + ' removed from the team.');
          toast(p.name + ' removed.');
          render();
        }
      });
    });

    // corner wiring
    var ra = $('#rem-add');
    if (ra) ra.addEventListener('click', function () {
      var t = $('#rem-text').value.trim(), dte = $('#rem-date').value;
      if (!t || !dte) { toast('Give the reminder a note and a date. 😊'); return; }
      reminders.push({ id: 'r' + Date.now(), text: t, date: dte, lead: $('#rem-lead').value, done: false });
      save('bps_reminders', reminders);
      logAudit('corner', 'Reminder added: ' + t + ' (' + dte + ')');
      render();
    });
    $$('[data-rem-done]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var r = reminders.filter(function (x) { return x.id === cb.dataset.remDone; })[0];
        if (r) { r.done = cb.checked; save('bps_reminders', reminders); render(); }
      });
    });
    $$('[data-rem-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        reminders = reminders.filter(function (x) { return x.id !== b.dataset.remDel; });
        save('bps_reminders', reminders); render();
      });
    });
    var ta = $('#task-add');
    if (ta) ta.addEventListener('click', function () {
      var t = $('#task-text').value.trim();
      if (!t) return;
      tasks.push({ id: 't' + Date.now(), text: t, due: $('#task-due').value || '', done: false });
      save('bps_tasks', tasks);
      render();
    });
    $$('[data-task-done]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var t = tasks.filter(function (x) { return x.id === cb.dataset.taskDone; })[0];
        if (t) { t.done = cb.checked; save('bps_tasks', tasks); if (cb.checked) toast('✅ Nice.'); render(); }
      });
    });
    $$('[data-task-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        tasks = tasks.filter(function (x) { return x.id !== b.dataset.taskDel; });
        save('bps_tasks', tasks); render();
      });
    });
    var swt = $('#scrub-when-type');
    if (swt) swt.addEventListener('change', function () {
      $('#scrub-date').style.display = this.value === 'date' ? '' : 'none';
      $('#scrub-weekday').style.display = this.value === 'weekly' ? '' : 'none';
    });
    var sa = $('#scrub-add');
    if (sa) sa.addEventListener('click', function () {
      var type = $('#scrub-when-type').value;
      var colorHex = $('#scrub-color').value;
      var colorName = BPS.SCRUB_COLORS.filter(function (c) { return c.hex === colorHex; })[0].name;
      var s = { id: 's' + Date.now(), type: type, color: colorHex, label: colorName + ' scrubs' };
      if (type === 'date') {
        if (!$('#scrub-date').value) { toast('Pick the day first. 😊'); return; }
        s.date = $('#scrub-date').value;
      } else s.weekday = Number($('#scrub-weekday').value);
      scrubs.push(s);
      save('bps_scrubs', scrubs);
      logAudit('corner', 'Scrub day added: ' + s.label + ' (' + (s.date || 'every ' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][s.weekday]) + ')');
      toast('🥼 Scrub day set — it’ll show on the shared schedule too.');
      render();
    });
    $$('[data-scrub-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        scrubs = scrubs.filter(function (x) { return x.id !== b.dataset.scrubDel; });
        save('bps_scrubs', scrubs); render();
      });
    });

    // settings wiring
    $$('[data-cfg-bool]').forEach(function (sw) {
      sw.addEventListener('click', function () {
        var k = sw.dataset.cfgBool;
        cfg[k] = !cfg[k];
        save('bps_cfg', cfg);
        logAudit('settings', 'Setting changed: ' + k + ' → ' + cfg[k]);
        if (k === 'calIsLedingham') {
          ensureLedingham();
          syncSolverNames();
          filters.docs = {};
          activePeople().forEach(function (d) { filters.docs[d.id] = true; });
        }
        if (k === 'showTips') {
          applyTips();
          toast(cfg.showTips ? 'Tooltips are back on. 👋' : 'Tooltips off — cleaner screen.');
        }
        render();
      });
    });
    $$('[data-cfg-num]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        cfg[inp.dataset.cfgNum] = Number(inp.value);
        save('bps_cfg', cfg);
        logAudit('settings', 'Setting changed: ' + inp.dataset.cfgNum + ' → ' + inp.value);
        toast('Saved — the next schedule you make will use this.');
      });
    });
    $$('[data-cfg-sel]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        cfg[sel.dataset.cfgSel] = sel.value;
        save('bps_cfg', cfg);
        logAudit('settings', 'Setting changed: ' + sel.dataset.cfgSel + ' → ' + sel.value);
        toast('Saved — the next schedule you make will use this.');
      });
    });
    $$('[data-cfg-text]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        cfg[inp.dataset.cfgText] = inp.value;
        save('bps_cfg', cfg);
        logAudit('settings', 'PIN changed.');
        toast('PIN updated. Don’t forget it! 😄');
      });
    });
    var bt = $('#btn-tutorial'); if (bt) bt.addEventListener('click', startTutorial);
    var bo = $('#btn-onboard'); if (bo) bo.addEventListener('click', startOnboarding);
    var st = $('#sync-toggle');
    if (st) st.addEventListener('click', function () {
      syncState.enabled = !syncState.enabled;
      if (syncState.enabled && !syncState.code) syncState.code = makeSyncCode();
      saveSyncState();
      syncStatus = syncState.enabled ? 'idle' : 'off';
      logAudit('sync', 'Device sync ' + (syncState.enabled ? 'turned on (code ' + syncState.code + ')' : 'turned off') + '.');
      if (syncState.enabled) { toast('🔄 Sync is on! Enter code “' + syncState.code + '” on your other devices.'); pushSync(); }
      render();
    });
    var scp = $('#sync-copy');
    if (scp) scp.addEventListener('click', function () {
      navigator.clipboard.writeText(syncState.code).then(function () { toast('Code copied — paste it on your other device.'); });
    });
    var sjb = $('#sync-join-btn');
    if (sjb) sjb.addEventListener('click', function () {
      var code = $('#sync-join').value.trim().toLowerCase();
      if (code.length < 8) { toast('That code looks too short — copy it exactly from the other device.'); return; }
      if (!confirm('Join sync code “' + code + '”? This device will adopt whatever that code has in the cloud.')) return;
      syncState.code = code; syncState.enabled = true; syncState.lastTs = 0;
      saveSyncState();
      logAudit('sync', 'Joined sync code ' + code + '.');
      pullSync();
      render();
    });
    var snw = $('#sync-now');
    if (snw) snw.addEventListener('click', function () { pullSync(); pushSync(); });
    var bkp = $('#btn-backup');
    if (bkp) bkp.addEventListener('click', function () {
      var data = {};
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('bps_') === 0) data[k] = localStorage.getItem(k);
      }
      var blob = new Blob([JSON.stringify({ app: 'bighorn-scheduler', savedAt: new Date().toISOString(), data: data }, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'bighorn-backup-' + isoOf(new Date()) + '.json';
      a.click();
      URL.revokeObjectURL(a.href);
      logAudit('backup', 'Backup downloaded.');
      toast('💾 Backup saved to your Downloads. Keep it somewhere safe!');
    });
    var rst = $('#btn-restore'), rstFile = $('#restore-file');
    if (rst) rst.addEventListener('click', function () { rstFile.click(); });
    if (rstFile) rstFile.addEventListener('change', function () {
      var f = rstFile.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var parsed = JSON.parse(reader.result);
          if (!parsed || parsed.app !== 'bighorn-scheduler' || !parsed.data) { toast('That file doesn’t look like a Bighorn backup. 🤔'); return; }
          if (!confirm('Restore this backup from ' + (parsed.savedAt || 'an unknown date').slice(0, 10) + '? It replaces everything currently in the app.')) return;
          Object.keys(parsed.data).forEach(function (k) { localStorage.setItem(k, parsed.data[k]); });
          location.reload();
        } catch (e) { toast('Couldn’t read that file — is it the backup .json?'); }
      };
      reader.readAsText(f);
    });
    var bw = $('#btn-wishlist');
    if (bw) bw.addEventListener('click', function () {
      location.href = 'mailto:' + cfg.wishlistEmail + '?subject=' + encodeURIComponent('Bighorn Scheduler — feature wish') +
        '&body=' + encodeURIComponent('Hi Dalton!\n\nI wish the scheduler could…\n\n');
    });
    var bc = $('#btn-clear-month');
    if (bc) bc.addEventListener('click', function () {
      if (confirm('Clear the schedule for ' + monthName(view.y, view.m) + '? You can rebuild it any time — and it stays in History.')) {
        snapshotMonth(view.y, view.m, 'Before clearing');
        localStorage.removeItem('bps_sched_' + monthKey(view.y, view.m));
        logAudit('clear', monthName(view.y, view.m) + ' schedule cleared.');
        toast('Cleared.');
        render();
      }
    });
    var br = $('#btn-reset-all');
    if (br) br.addEventListener('click', function () {
      if (confirm('Reset EVERYTHING — schedules, team, settings, trackers, and found SHMILYs? This can’t be undone.')) {
        localStorage.clear();
        location.reload();
      }
    });
    var jar = $('#jar');
    if (jar) jar.addEventListener('click', function () {
      if (shmily.found.length >= 3) findShmily('jar');
      else toast('The lid’s on tight… maybe find a few more hearts first. 🤍');
    });
  }

  function stepMonth(delta) {
    view.m += delta;
    if (view.m > 12) { view.m = 1; view.y++; }
    if (view.m < 1) { view.m = 12; view.y--; }
    save('bps_view', view);
    render();
  }

  /* ---------------- boot ---------------- */
  document.addEventListener('DOMContentLoaded', function () {
    $('#rhino').addEventListener('click', function () {
      rhinoTaps++;
      if (rhinoTaps >= 3) { findShmily('ram'); rhinoTaps = 0; }
    });
    $$('nav.tabs button').forEach(function (b) {
      b.addEventListener('click', function () { setTab(b.dataset.tab); });
    });
    $('#footer-heart').addEventListener('click', function () { setTab('shmily'); });
    $('#pin-btn').addEventListener('click', checkPin);
    $('#pin-input').addEventListener('keydown', function (e) { if (e.key === 'Enter') checkPin(); });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if ($('#onb-back')) { skipOnboarding(); return; }
        if ($('#tut-back')) { endTutorial(); return; }
        closeModal();
        return;
      }
      var tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      if ($('#modal-back') || $('#tut-back') || $('#onb-back') || $('#pin-gate').style.display !== 'none') return;
      if (e.key === 'ArrowLeft') {
        if (currentTab === 'schedule') stepMonth(-1);
        else if (currentTab === 'year') { yearY--; render(); }
      } else if (e.key === 'ArrowRight') {
        if (currentTab === 'schedule') stepMonth(1);
        else if (currentTab === 'year') { yearY++; render(); }
      }
    });

    applyTips();
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('sw.js').catch(function () { /* offline mode just won't be available */ });
    }
    if (syncState.enabled) pullSync();
    if (sessionStorage.getItem('bps_unlocked')) {
      $('#pin-gate').style.display = 'none';
      if (!maybeStartOnboarding()) maybeStartTutorial();
      headsUpToasts();
    } else showGate();
    render();
    renderFooter();
  });
})();
