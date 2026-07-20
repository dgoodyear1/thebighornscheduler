/* ============================================================
   Bighorn Scheduler — application UI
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
  function save(key, val) { localStorage.setItem(key, JSON.stringify(val)); }

  var cfg = Object.assign({}, BPS.DEFAULT_CONFIG, load('bps_cfg', {}));
  var trackers = load('bps_trackers', { hoursSaved: 0, hoursScheduled: 0, generations: 0, monthsDone: [] });
  var shmily = load('bps_shmily', { found: [] });
  var audit = load('bps_audit', []);

  var now = new Date();
  var view = load('bps_view', { y: now.getFullYear(), m: now.getMonth() + 1 });
  var filters = { office: 'ALL', docs: {} };
  activeDoctors().forEach(function (d) { filters.docs[d.id] = true; });
  var currentTab = 'schedule';
  var candidates = null; // pending candidate list after Generate
  var ramTaps = 0;

  function activeDoctors() {
    var docs = BPS.DOCTORS.slice();
    if (!cfg.calIsLedingham) docs.push(BPS.LEDINGHAM);
    return docs;
  }
  function docById(id) {
    return activeDoctors().filter(function (d) { return d.id === id; })[0] ||
      { id: id, name: id, color: '#999', text: '#fff' };
  }
  function monthKey(y, m) { return y + '-' + (m < 10 ? '0' + m : m); }
  function monthName(y, m) {
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }
  function getSaved(y, m) { return load('bps_sched_' + monthKey(y, m), null); }
  function setSaved(y, m, data) { save('bps_sched_' + monthKey(y, m), data); }

  function logAudit(kind, message, extra) {
    audit.unshift({ ts: new Date().toLocaleString(), kind: kind, message: message, extra: extra || null });
    if (audit.length > 250) audit = audit.slice(0, 250);
    save('bps_audit', audit);
  }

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

  /* ---------------- trackers ---------------- */
  function bumpTrackers(kind, result) {
    if (kind === 'generate') {
      trackers.generations++;
      var mk = monthKey(result.year, result.month);
      if (trackers.monthsDone.indexOf(mk) === -1) {
        trackers.monthsDone.push(mk);
        trackers.hoursSaved += Number(cfg.hoursBaseline) || 8;
      } else {
        trackers.hoursSaved += 0.5; // re-runs still save fiddling time
      }
      if (trackers.generations === 5) spawnFloatingHeart();
    }
    if (kind === 'edit') trackers.hoursSaved += 0.1;
    trackers.hoursScheduled = computeTotalHoursScheduled();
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
      maybeStartTutorial();
    } else {
      toast('That PIN didn’t match — try again. (Hint for first use: 1111)');
      $('#pin-input').value = '';
    }
  }

  /* ---------------- tabs ---------------- */
  function setTab(tab) {
    currentTab = tab;
    $$('nav.tabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === tab); });
    render();
  }

  /* ---------------- generate flow ---------------- */
  function generate() {
    var y = view.y, m = view.m;
    candidates = BPS.generateCandidates(y, m, cfg, 3);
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
    bumpTrackers('generate', r);
    candidates = null;
    closeModal();
    toast('🎉 ' + monthName(r.year, r.month) + ' is scheduled! Check the notes below the calendar.');
    render();
  }

  /* ---------------- rendering ---------------- */
  function render() {
    var el = $('#view');
    if (currentTab === 'schedule') el.innerHTML = renderSchedule();
    else if (currentTab === 'rules') el.innerHTML = renderRules();
    else if (currentTab === 'audit') el.innerHTML = renderAudit();
    else if (currentTab === 'settings') el.innerHTML = renderSettings();
    else if (currentTab === 'shmily') el.innerHTML = renderShmily();
    wireView();
    renderTrackers();
  }

  function renderSchedule() {
    var y = view.y, m = view.m;
    var saved = getSaved(y, m);
    var html = '';
    html += '<div class="print-only"><h2>Bighorn Pediatric Dentistry — Doctor Schedule</h2><p>' + monthName(y, m) + ' · Happy Children, Healthy Smiles</p></div>';
    html += '<div class="controls">' +
      '<div class="month-nav">' +
      '<button class="icon-btn" id="prev-month" data-tip="Previous month">‹</button>' +
      '<h2>' + monthName(y, m) + '</h2>' +
      '<button class="icon-btn" id="next-month" data-tip="Next month">›</button>' +
      '</div>' +
      '<button class="btn btn-primary btn-big" id="btn-generate" data-tip="Builds 3 schedule options from all the rules — takes about a second">✨ ' + (saved ? 'Rebuild' : 'Make') + ' ' + monthName(y, m).split(' ')[0] + '’s Schedule</button>' +
      (saved ? '<button class="btn btn-secondary" id="btn-share" data-tip="Print it, save a PDF, or email it to the team">📤 Share</button>' : '') +
      '</div>';

    // filters
    html += '<div class="filters"><span class="flabel">Show:</span>';
    ['ALL', 'BPD', 'GPD', 'SSC'].forEach(function (o) {
      var lbl = o === 'ALL' ? 'All offices' : (BPS.OFFICES[o].city + ' (' + o + ')');
      html += '<button class="chip-toggle ' + (filters.office === o ? 'active-office' : '') + '" data-office="' + o + '">' + lbl + '</button>';
    });
    html += '<span class="flabel" style="margin-left:10px">Doctors:</span>';
    activeDoctors().forEach(function (d) {
      html += '<button class="chip-toggle ' + (filters.docs[d.id] ? '' : 'off') + '" data-doc="' + d.id + '">' +
        '<span class="dot" style="background:' + d.color + '"></span>' + d.name + '</button>';
    });
    html += '</div>';

    html += renderCalendar(y, m, saved);

    // legend
    html += '<div class="legend"><span class="flabel">Legend:</span>';
    activeDoctors().forEach(function (d) {
      html += '<span class="item"><span class="doc-dot" style="background:' + d.color + '"></span>' + d.name + '</span>';
    });
    html += '<span class="item">⚠️ = two doctors in one office</span><span class="item">IV = sedation day</span></div>';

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
        '<p style="color:var(--ink-soft)">Tap the big button above and I’ll build one from all the rules — it takes about a second.<br>You’ll get to pick from 3 options.</p></div>';
    }
    return html;
  }

  function renderScorecard(saved) {
    var html = '<h3 style="margin-top:22px">📊 This month at a glance</h3><div class="card-grid">';
    activeDoctors().forEach(function (d) {
      var s = saved.stats.perDoc[d.id];
      if (!s) return;
      html += '<div class="rule-card"><h4><span class="doc-dot" style="background:' + d.color + '"></span>' + d.name + '</h4>' +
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

  function renderCalendar(y, m, saved) {
    var first = new Date(y, m - 1, 1);
    var dim = new Date(y, m, 0).getDate();
    var startDow = first.getDay(); // 0 = Sunday
    var todayIso = isoOf(new Date());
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
        var weekend = dt.getDay() === 0 || dt.getDay() === 6;
        var cls = 'cal-cell' + (weekend ? ' weekend' : '') + (dIso === todayIso ? ' today' : '');
        html += '<div class="' + cls + '" data-date="' + dIso + '"><span class="dnum">' + d + '</span>';

        if (saved) {
          // events / holidays
          var evs = (saved.events && saved.events[dIso]) || [];
          if (saved.holidays && saved.holidays[dIso] && evs.indexOf(saved.holidays[dIso] + ' — office closed') === -1) evs = evs.concat([saved.holidays[dIso]]);
          evs.forEach(function (e) { html += '<span class="event-pill">' + e + '</span>'; });

          var slot = saved.schedule[dIso] || {};
          var byLoc = {};
          var chips = '';
          Object.keys(slot).forEach(function (docId) {
            var a = slot[docId];
            (byLoc[a.loc] = byLoc[a.loc] || []).push(docId);
          });
          var isDouble = Object.keys(byLoc).some(function (l) { return byLoc[l].length > 1; });
          Object.keys(slot).forEach(function (docId) {
            var a = slot[docId];
            if (!filters.docs[docId]) return;
            if (filters.office !== 'ALL' && a.loc !== filters.office) return;
            var doc = docById(docId);
            chips += '<span class="chip" style="background:' + doc.color + ';color:' + doc.text + '">' +
              doc.name.replace('Dr. ', '') +
              '<span class="loc">' + a.loc + '</span>' +
              (a.tags && a.tags.indexOf('IV') !== -1 ? '<span class="tag">IV</span>' : '') +
              (a.tags && a.tags.indexOf('church') !== -1 ? '<span class="tag">⛪</span>' : '') +
              '</span>';
          });
          if (chips) html += '<div class="chips">' + chips + '</div>';
          if (isDouble && filters.office === 'ALL') html += '<span class="dbl-flag" data-tip="Two doctors share an office today">⚠️</span>';

          // vacations shown lightly
          var vacs = [];
          Object.keys(saved.vacations || {}).forEach(function (docId) {
            if (saved.vacations[docId][dIso] && filters.docs[docId]) vacs.push(docById(docId).name.replace('Dr. ', ''));
          });
          if (vacs.length && !weekend) html += '<span class="event-pill vac-pill">🏖 ' + vacs.join(', ') + '</span>';
        }
        // SHMILY on every 14th
        if (d === 14) html += '<span class="shmily-heart" data-egg="day14">♡</span>';
        html += '</div>';
      }
      html += '</div>';
    }
    html += '</div>';
    return html;
  }

  function isoOf(d) {
    var p = function (n) { return n < 10 ? '0' + n : n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /* ---------------- rules tab ---------------- */
  function renderRules() {
    var html = '<div class="panel"><h3>📖 The rule book</h3>' +
      '<p style="color:var(--ink-soft)">These are all the rules the scheduler follows, written the way Kristie wrote them. ' +
      'The ones marked <span class="verify-badge">please verify</span> have a switch in Settings.</p><div class="card-grid">';
    BPS.RULE_CARDS.forEach(function (card) {
      var doc = activeDoctors().filter(function (d) { return d.name === card.who; })[0];
      html += '<div class="rule-card"><h4>' +
        (doc ? '<span class="doc-dot" style="background:' + doc.color + '"></span>' : '🏥 ') + card.who + '</h4><ul>';
      card.rules.forEach(function (r) { html += '<li>' + r + '</li>'; });
      html += '</ul></div>';
    });
    html += '</div></div>';
    html += '<div class="panel"><h3>✅ To verify with Kristie at onboarding</h3><ul>';
    BPS.VERIFY_FLAGS.forEach(function (f) {
      html += '<li style="margin-bottom:10px"><strong>' + f.label + '</strong><br><span style="color:var(--ink-soft);font-size:.9rem">' + f.hint + '</span></li>';
    });
    html += '</ul><p style="color:var(--ink-soft)">Change any of these in <strong>Settings</strong> — the next schedule you make will follow the new answer.</p></div>';
    return html;
  }

  /* ---------------- audit tab ---------------- */
  function renderAudit() {
    var html = '<div class="panel"><h3>🧾 Audit log</h3>' +
      '<p style="color:var(--ink-soft)">Every schedule made, every rule bent, every hand edit — with the reason why. ' +
      'If a doctor asks “why is the schedule like this?”, the answer is here.</p>';
    if (!audit.length) html += '<p>Nothing yet — make your first schedule!</p>';
    audit.forEach(function (a) {
      html += '<div class="audit-entry"><span class="kind">' + a.kind + '</span>' + a.message +
        '<br><span class="ts">' + a.ts + '</span>';
      if (a.extra && a.extra.violations && a.extra.violations.length) {
        html += '<details style="margin-top:6px"><summary style="cursor:pointer;font-size:.85rem;font-weight:700">Rule notes recorded (' + a.extra.violations.length + ')</summary><ul style="font-size:.85rem">';
        a.extra.violations.forEach(function (v) { html += '<li>' + v + '</li>'; });
        html += '</ul></details>';
      }
      html += '</div>';
    });
    html += '<p style="text-align:center;margin-top:20px"><span class="shmily-heart" style="position:static;font-size:1rem" data-egg="audit">♡</span></p>';
    html += '</div>';
    return html;
  }

  /* ---------------- settings tab ---------------- */
  function renderSettings() {
    function switchRow(key, label, hint, verify) {
      return '<div class="switch-row">' +
        '<button class="switch ' + (cfg[key] ? 'on' : '') + '" data-cfg-bool="' + key + '" aria-label="' + label + '"></button>' +
        '<div><strong>' + label + '</strong> ' + (verify ? '<span class="verify-badge">please verify</span>' : '') +
        '<br><span style="color:var(--ink-soft);font-size:.88rem">' + hint + '</span></div></div>';
    }
    function numRow(key, label, hint, verify) {
      return '<label class="field">' + label + ' ' + (verify ? '<span class="verify-badge">please verify</span>' : '') +
        '<span class="hint">' + hint + '</span>' +
        '<input type="number" data-cfg-num="' + key + '" value="' + cfg[key] + '" min="0" max="31"></label>';
    }
    function selRow(key, label, hint, opts, verify) {
      var html = '<label class="field">' + label + ' ' + (verify ? '<span class="verify-badge">please verify</span>' : '') +
        '<span class="hint">' + hint + '</span><select data-cfg-sel="' + key + '">';
      opts.forEach(function (o) {
        html += '<option value="' + o[0] + '"' + (cfg[key] === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
      });
      return html + '</select></label>';
    }
    var html = '<div class="panel"><h3>👋 Verify with Kristie (first visit)</h3>' +
      switchRow('calIsLedingham', 'Dr. Cal and Dr. Ledingham are the same person', 'If they’re two different doctors, switch this OFF and Dr. Ledingham gets his own color, SSC Wednesdays and vacations.', true) +
      numRow('maxDoublesPerWeekAll', 'Most double-doctor days allowed in any week', 'The notes said “can not do double doctor days 5 days per week” — we read that as “at most 4.” Change the number if it means something else.', true) +
      selRow('baileyMainOffice', 'Dr. Bailey’s main office', 'BPD = Sheridan is the assumption.', [['BPD', 'Sheridan (BPD)'], ['GPD', 'Gillette (GPD)']], true) +
      selRow('samWeekOffice', 'Dr. Sam’s monthly week is at…', '', [['GPD', 'Gillette (GPD)'], ['BPD', 'Sheridan (BPD)']], true) +
      selRow('calWeekOffice', 'Dr. Cal’s monthly week is at…', '', [['GPD', 'Gillette (GPD)'], ['BPD', 'Sheridan (BPD)']], true) +
      '</div>';

    html += '<div class="panel"><h3>⚙️ Rule dials</h3>' +
      numRow('maxDoublesPerWeekGPD', 'Max double-doctor days per week in Gillette', 'Kristie’s notes say 2.') +
      numRow('baileyBpdTarget', 'Dr. Bailey — Sheridan days per month', '“Approx 10 days at BPD.”') +
      numRow('baileyGpdTarget', 'Dr. Bailey — Gillette days per month', '“5 days at GPD split between week 2 and 4.”') +
      numRow('landonGpdTarget', 'Dr. Landon — Gillette days per month', '“15 days at GPD per month.”') +
      numRow('landonBpdDays', 'Dr. Landon — Sheridan days per month', 'Placed as back-to-back pairs to minimize travel.') +
      selRow('ivOverride', 'IV sedation weeks', 'Normally alternates offices automatically; quarterly months are Dr. Bailey’s full Gillette week.', [['auto', 'Alternate automatically'], ['BPD', 'Force Sheridan this month'], ['GPD', 'Force Gillette this month']]) +
      switchRow('limitBaileyFridaysBPD', 'Keep Dr. Bailey’s Fridays light', 'If there’s a day off during the week it should be a Friday — not a Monday or Wednesday (per Amanda).') +
      '</div>';

    html += '<div class="panel"><h3>🎈 Fun & app settings</h3>' +
      numRow('hoursBaseline', 'Making a schedule used to take me… (hours)', 'Feeds the “hours saved” tracker up top. Be honest — or generous. 😉') +
      '<label class="field">Change the 4-digit PIN<span class="hint">The PIN that unlocks the app.</span>' +
      '<input type="text" maxlength="4" data-cfg-text="pin" value="' + cfg.pin + '"></label>' +
      '<button class="btn btn-secondary" id="btn-tutorial" data-tip="Watch the walkthrough again">🎓 Replay the tutorial</button> ' +
      '<button class="btn btn-ghost" id="btn-wishlist" data-tip="Send Dalton an idea for the app">💡 Wish list — request a feature</button>' +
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

  /* ---------------- footer ---------------- */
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
  function closeModal() { var m = $('#modal-back'); if (m) m.remove(); }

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
      var d = new Date(+dIso.slice(0, 4), +dIso.slice(5, 7) - 1, +dIso.slice(8, 10));
      var parts = [];
      Object.keys(slot).forEach(function (docId) {
        var a = slot[docId];
        parts.push(docById(docId).name + ' @ ' + a.loc + (a.tags && a.tags.indexOf('IV') !== -1 ? ' (IV)' : ''));
      });
      if (parts.length) lines.push(d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) + ':  ' + parts.join('  ·  '));
    });
    lines.push('', 'Made with the Bighorn Scheduler 🐏');
    return lines.join('\n');
  }

  function openDayModal(dIso) {
    var saved = getSaved(view.y, view.m);
    if (!saved) return;
    var d = new Date(+dIso.slice(0, 4), +dIso.slice(5, 7) - 1, +dIso.slice(8, 10));
    if (d.getDay() === 0 || d.getDay() === 6) return;
    var slot = saved.schedule[dIso] || {};
    var html = '<button class="close-x" onclick="document.getElementById(\'modal-back\').remove()">✕</button>' +
      '<h3>' + d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) + '</h3>';
    var vacNotes = [];
    Object.keys(saved.vacations || {}).forEach(function (docId) {
      if (saved.vacations[docId][dIso]) vacNotes.push(docById(docId).name + ': ' + saved.vacations[docId][dIso]);
    });
    if (saved.holidays[dIso]) html += '<p>🎉 <strong>' + saved.holidays[dIso] + '</strong> — office closed.</p>';
    if (vacNotes.length) html += '<p style="color:var(--ink-soft)">🏖 ' + vacNotes.join(' · ') + '</p>';
    html += '<p style="color:var(--ink-soft)">Change where anyone works today — I’ll warn you if it breaks a rule, and it all goes in the audit log.</p>';
    activeDoctors().forEach(function (doc) {
      var cur = slot[doc.id] ? slot[doc.id].loc : 'OFF';
      html += '<label class="field"><span class="doc-dot" style="background:' + doc.color + ';margin-right:6px"></span>' + doc.name +
        '<select data-edit-doc="' + doc.id + '">' +
        ['OFF', 'BPD', 'GPD', 'SSC'].map(function (o) {
          var lbl = o === 'OFF' ? 'Not working' : BPS.OFFICES[o].city + ' (' + o + ')';
          return '<option value="' + o + '"' + (cur === o ? ' selected' : '') + '>' + lbl + '</option>';
        }).join('') + '</select></label>';
    });
    html += '<button class="btn btn-primary" id="apply-day">Save this day</button>';
    openModal(html);
    $('#apply-day').addEventListener('click', function () {
      var changes = [];
      $$('.modal select[data-edit-doc]').forEach(function (sel) {
        var docId = sel.dataset.editDoc, val = sel.value;
        var before = slot[docId] ? slot[docId].loc : 'OFF';
        if (before === val) return;
        changes.push(docById(docId).name + ': ' + before + ' → ' + val);
        if (val === 'OFF') { if (saved.schedule[dIso]) delete saved.schedule[dIso][docId]; }
        else {
          saved.schedule[dIso] = saved.schedule[dIso] || {};
          saved.schedule[dIso][docId] = { loc: val, tags: ['manual'] };
        }
      });
      if (!changes.length) { closeModal(); return; }
      var check = BPS.validateSchedule(saved, cfg);
      saved.stats = check.stats;
      var manualHard = check.violations.filter(function (v) { return v.severity === 'hard'; });
      var vioSummary = manualHard.length
        ? manualHard.map(function (v) { return v.message; })
        : ['No rules broken by this edit.'];
      saved.violations = saved.violations.filter(function (v) { return !v.manual; })
        .concat(manualHard.map(function (v) { v.manual = true; return v; }));
      setSaved(view.y, view.m, saved);
      logAudit('edit', d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' hand-edited: ' + changes.join('; '), { violations: vioSummary });
      bumpTrackers('edit');
      closeModal();
      if (manualHard.length) toast('⚠️ Saved, but heads up: ' + manualHard[0].message, '', 5200);
      else toast('Saved! That edit keeps every rule happy. ✅');
      render();
    });
  }

  /* ---------------- tutorial ---------------- */
  var TUT_STEPS = [
    { title: 'Welcome, Kristie! 🐏', body: 'This is the Bighorn Scheduler — it builds the doctors’ monthly schedule for you, following every rule on your list. Let me show you around (30 seconds, promise).' },
    { title: 'The calendar', body: 'Each doctor has a color. The little tags show where they are — BPD is Sheridan, GPD is Gillette, SSC is the surgical center. ⚠️ marks a double-doctor day.' },
    { title: 'The big button ✨', body: 'Tap “Make this month’s Schedule” and you’ll get 3 options to pick from in about a second. Every rule — church Wednesdays, IV weeks, Dr. Landon’s travel pairs — is already baked in.' },
    { title: 'When rules collide', body: 'Some months the rules can’t all fit (you know the feeling). Instead of giving up, I make the best possible schedule and explain every trade-off in plain English under the calendar — and it’s all saved in the Audit Log as your receipts.' },
    { title: 'Fix anything by hand', body: 'Tap any day to move a doctor. I’ll warn you if it breaks a rule — but you’re the boss, and every change is logged.' },
    { title: 'Share it', body: 'The Share button prints it, saves a PDF, emails it, or copies it as a text message. Done before your coffee’s cold. ☕' },
    { title: 'One more thing… 💛', body: 'Ali hid a few little surprises in here for you. Keep your eyes open. (This is the first one — tap Finish to collect it.)' }
  ];
  var tutIdx = 0;
  function maybeStartTutorial() {
    if (!load('bps_tut_done', false)) startTutorial();
  }
  function startTutorial() {
    tutIdx = 0;
    renderTutorial();
  }
  function renderTutorial() {
    var old = $('#tut-back'); if (old) old.remove();
    var s = TUT_STEPS[tutIdx];
    var back = document.createElement('div');
    back.id = 'tut-back';
    back.innerHTML = '<div class="tut-back"></div><div class="tut-card"><h4>' + s.title + '</h4><p>' + s.body + '</p>' +
      '<div class="tut-dots">' + TUT_STEPS.map(function (_, i) { return '<span class="' + (i === tutIdx ? 'on' : '') + '"></span>'; }).join('') + '</div>' +
      '<div style="display:flex;gap:10px;justify-content:space-between">' +
      '<button class="btn btn-ghost" id="tut-skip">Skip</button>' +
      '<button class="btn btn-primary" id="tut-next">' + (tutIdx === TUT_STEPS.length - 1 ? 'Finish 💛' : 'Next') + '</button></div></div>';
    document.body.appendChild(back);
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
    var g = $('#btn-generate');
    if (g) g.addEventListener('click', generate);
    var sh = $('#btn-share');
    if (sh) sh.addEventListener('click', openShareModal);

    $$('.chip-toggle[data-office]').forEach(function (b) {
      b.addEventListener('click', function () { filters.office = b.dataset.office; render(); });
    });
    $$('.chip-toggle[data-doc]').forEach(function (b) {
      b.addEventListener('click', function () { filters.docs[b.dataset.doc] = !filters.docs[b.dataset.doc]; render(); });
    });
    $$('.cal-cell[data-date]').forEach(function (cell) {
      cell.addEventListener('click', function (e) {
        if (e.target.classList.contains('shmily-heart')) return;
        openDayModal(cell.dataset.date);
      });
    });
    $$('.shmily-heart[data-egg]').forEach(function (h) {
      h.addEventListener('click', function (e) { e.stopPropagation(); findShmily(h.dataset.egg); });
    });

    // settings wiring
    $$('[data-cfg-bool]').forEach(function (sw) {
      sw.addEventListener('click', function () {
        var k = sw.dataset.cfgBool;
        cfg[k] = !cfg[k];
        save('bps_cfg', cfg);
        logAudit('settings', 'Setting changed: ' + k + ' → ' + cfg[k]);
        if (k === 'calIsLedingham') { filters.docs = {}; activeDoctors().forEach(function (d) { filters.docs[d.id] = true; }); }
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
    var bw = $('#btn-wishlist');
    if (bw) bw.addEventListener('click', function () {
      location.href = 'mailto:' + cfg.wishlistEmail + '?subject=' + encodeURIComponent('Bighorn Scheduler — feature wish') +
        '&body=' + encodeURIComponent('Hi Dalton!\n\nI wish the scheduler could…\n\n');
    });
    var bc = $('#btn-clear-month');
    if (bc) bc.addEventListener('click', function () {
      if (confirm('Clear the schedule for ' + monthName(view.y, view.m) + '? You can rebuild it any time.')) {
        localStorage.removeItem('bps_sched_' + monthKey(view.y, view.m));
        logAudit('clear', monthName(view.y, view.m) + ' schedule cleared.');
        toast('Cleared.');
        render();
      }
    });
    var br = $('#btn-reset-all');
    if (br) br.addEventListener('click', function () {
      if (confirm('Reset EVERYTHING — schedules, settings, trackers, and found SHMILYs? This can’t be undone.')) {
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
    // header
    $('#ram').addEventListener('click', function () {
      ramTaps++;
      if (ramTaps >= 3) { findShmily('ram'); ramTaps = 0; }
    });
    $$('nav.tabs button').forEach(function (b) {
      b.addEventListener('click', function () { setTab(b.dataset.tab); });
    });
    $('#footer-heart').addEventListener('click', function () { setTab('shmily'); });
    $('#pin-btn').addEventListener('click', checkPin);
    $('#pin-input').addEventListener('keydown', function (e) { if (e.key === 'Enter') checkPin(); });

    if (sessionStorage.getItem('bps_unlocked')) {
      $('#pin-gate').style.display = 'none';
      maybeStartTutorial();
    } else {
      showGate();
    }
    render();
    renderFooter();
  });
})();
