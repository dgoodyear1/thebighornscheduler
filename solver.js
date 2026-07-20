/* ============================================================
   Bighorn Scheduler — deterministic constraint solver
   Small problem (4 docs x ~22 days x 3 sites) => constructive
   heuristic with seeded randomness, soft-constraint scoring and
   plain-English violation reporting.
   ============================================================ */
(function () {
  var BPS = (typeof window !== 'undefined')
    ? (window.BPS = window.BPS || {})
    : (global.BPS = global.BPS || {});

  /* ---------- date helpers ---------- */
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fromISO(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function nthWeekday(y, m, dow, n) { // m: 1-12, dow: 0-6, n: 1-based
    var count = 0, dim = new Date(y, m, 0).getDate();
    for (var i = 1; i <= dim; i++) {
      var d = new Date(y, m - 1, i);
      if (d.getDay() === dow) { count++; if (count === n) return d; }
    }
    return null;
  }
  function lastWeekday(y, m, dow) {
    var dim = new Date(y, m, 0).getDate();
    for (var i = dim; i >= 1; i--) { var d = new Date(y, m - 1, i); if (d.getDay() === dow) return d; }
    return null;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function pick(rand, arr) { return arr[Math.floor(rand() * arr.length)]; }

  /* ---------- calendar structure ---------- */
  function holidays(y) {
    var map = {};
    function add(d, name) { if (d) map[iso(d)] = name; }
    var jan1 = new Date(y, 0, 1);
    if (jan1.getDay() >= 1 && jan1.getDay() <= 5) add(jan1, 'New Year’s Day');
    add(lastWeekday(y, 5, 1), 'Memorial Day');
    var jul4 = new Date(y, 6, 4);
    if (jul4.getDay() === 6) jul4 = new Date(y, 6, 3);
    if (jul4.getDay() === 0) jul4 = new Date(y, 6, 5);
    add(jul4, 'Independence Day');
    add(nthWeekday(y, 9, 1, 1), 'Labor Day');
    var tg = nthWeekday(y, 11, 4, 4);
    add(tg, 'Thanksgiving');
    add(addDays(tg, 1), 'Day after Thanksgiving');
    var dec24 = new Date(y, 11, 24), dec25 = new Date(y, 11, 25);
    if (dec24.getDay() >= 1 && dec24.getDay() <= 5) add(dec24, 'Christmas Eve');
    if (dec25.getDay() >= 1 && dec25.getDay() <= 5) add(dec25, 'Christmas Day');
    return map;
  }

  function buildMonth(y, m) {
    var dim = new Date(y, m, 0).getDate(), days = [];
    for (var i = 1; i <= dim; i++) {
      var d = new Date(y, m - 1, i);
      days.push({ date: d, iso: iso(d), dow: d.getDay(), day: i });
    }
    return days;
  }

  // Weeks keyed by their Monday; a "full week" has Mon-Fri all inside the month
  function buildWeeks(y, m, days) {
    var weeks = {}, order = [];
    days.forEach(function (d) {
      if (d.dow === 0 || d.dow === 6) return;
      var monday = addDays(d.date, -(d.dow - 1));
      var key = iso(monday);
      if (!weeks[key]) { weeks[key] = { monday: key, workdays: [] }; order.push(key); }
      weeks[key].workdays.push(d);
    });
    var list = order.map(function (k) { return weeks[k]; });
    list.forEach(function (w, idx) {
      w.index = idx;                       // 0-based week-of-month among weeks touching the month
      w.isFull = w.workdays.length === 5;  // Mon-Fri all inside month
    });
    var fullIdx = 0;
    list.forEach(function (w) { if (w.isFull) { fullIdx++; w.fullIndex = fullIdx; } });
    return list;
  }

  /* ---------- vacations & events ---------- */
  function computeVacationsAndEvents(y, m, cfg, days, hol, rand) {
    var vac = {};   // docId -> { iso: reason }
    var events = {}; // iso -> [labels]
    function off(doc, dIso, reason) { (vac[doc] = vac[doc] || {})[dIso] = reason; }
    function ev(dIso, label) { (events[dIso] = events[dIso] || []).push(label); }

    Object.keys(hol).forEach(function (k) { if (k.slice(0, 7) === (y + '-' + pad(m))) ev(k, hol[k] + ' — office closed'); });

    // Week of July 4th: Dr. Sam & Dr. Bailey off
    if (m === 7) {
      var j4 = new Date(y, 6, 4);
      var monday = addDays(j4, j4.getDay() === 0 ? 1 : -(j4.getDay() - 1));
      for (var i = 0; i < 5; i++) {
        var dI = iso(addDays(monday, i));
        if (dI.slice(0, 7) === (y + '-' + pad(m))) {
          off('bailey', dI, 'Vacation — week of July 4th');
          off('sam', dI, 'Vacation — week of July 4th');
        }
      }
    }
    // Oct & Nov: Bailey no Fridays + 1 Monday off for an extra-long weekend
    if (m === 10 || m === 11) {
      var fridays = days.filter(function (d) { return d.dow === 5 && !hol[d.iso]; });
      fridays.forEach(function (d) { off('bailey', d.iso, 'Vacation — no Fridays in Oct/Nov'); });
      var mondays = days.filter(function (d) { return d.dow === 1 && !hol[d.iso]; });
      if (mondays.length) off('bailey', pick(rand, mondays).iso, 'Vacation — extra-long weekend Monday');
    }
    // Thanksgiving travel (every other year): Bailey off Mon-Wed of Thanksgiving week
    if (m === 11) {
      var isYear = (cfg.baileyThanksgivingYears === 'even') ? (y % 2 === 0) : (y % 2 === 1);
      if (isYear) {
        var tg = nthWeekday(y, 11, 4, 4);
        for (var k = 3; k >= 1; k--) off('bailey', iso(addDays(tg, -k)), 'Vacation — Thanksgiving travel year');
        ev(iso(tg), 'Extra-long Thanksgiving break (travel year)');
      }
    }
    // Custom time-off ranges added from the Team tab
    (cfg.customVacations || []).forEach(function (tv) {
      var s = fromISO(tv.start), e = fromISO(tv.end || tv.start);
      for (var d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) {
        var dI = iso(d);
        if (dI.slice(0, 7) === (y + '-' + pad(m)) && d.getDay() >= 1 && d.getDay() <= 5) {
          off(tv.personId, dI, tv.reason || 'Time off');
        }
      }
    });

    // Dr. Ledingham (or Dr. Cal if same person): Feb 1-5, 2027
    if (y === 2027 && m === 2) {
      var ledDoc = cfg.calIsLedingham ? 'cal' : 'ledingham';
      for (var dd = 1; dd <= 5; dd++) {
        var d2 = new Date(2027, 1, dd);
        if (d2.getDay() >= 1 && d2.getDay() <= 5) off(ledDoc, iso(d2), 'Vacation — Feb 1–5, 2027');
      }
    }
    // AAPD Conference: Thu-Sat before Memorial Day (all pediatric dentists out Thu & Fri)
    if (m === 5) {
      var mem = lastWeekday(y, 5, 1);
      var thu = addDays(mem, -4), fri = addDays(mem, -3);
      [thu, fri].forEach(function (d) {
        var dI = iso(d);
        ev(dI, 'AAPD Conference');
        ['bailey', 'sam', 'landon', 'cal'].forEach(function (doc) { off(doc, dI, 'AAPD Conference'); });
      });
    }
    return { vac: vac, events: events };
  }

  /* ============================================================
     MAIN GENERATOR
     ============================================================ */
  BPS.generateSchedule = function (y, m, cfg, seed) {
    var rand = mulberry32(seed || 1);
    var days = buildMonth(y, m);
    var hol = holidays(y);
    var weeks = buildWeeks(y, m, days);
    var ve = computeVacationsAndEvents(y, m, cfg, days, hol, rand);
    var vac = ve.vac, events = ve.events;
    var workdays = days.filter(function (d) { return d.dow >= 1 && d.dow <= 5 && !hol[d.iso]; });
    var sched = {};   // iso -> docId -> { loc, tags: [] }
    var viols = [];   // { severity: 'hard'|'soft'|'info', message, dates: [] }
    var notes = [];

    var inactive = cfg.inactiveProviders || [];
    function isActive(doc) { return inactive.indexOf(doc) === -1; }
    var docIds = ['bailey', 'sam', 'landon', 'cal'].filter(isActive);
    if (!cfg.calIsLedingham && isActive('ledingham')) docIds.push('ledingham');
    inactive.forEach(function (doc) {
      notes.push(prettyDoc(doc) + ' is marked inactive — their rules are paused this month.');
    });

    function slot(dIso) { return (sched[dIso] = sched[dIso] || {}); }
    function isOff(doc, dIso) { return vac[doc] && vac[doc][dIso]; }
    function assigned(doc, dIso) { return sched[dIso] && sched[dIso][doc]; }
    function officeDocs(dIso, loc) {
      var s = sched[dIso] || {}, out = [];
      Object.keys(s).forEach(function (doc) { if (s[doc].loc === loc) out.push(doc); });
      return out;
    }
    function assign(doc, dIso, loc, tag) {
      if (isOff(doc, dIso)) return false;
      if (assigned(doc, dIso)) return false;
      slot(dIso)[doc] = { loc: loc, tags: tag ? [tag] : [] };
      return true;
    }
    function weekOf(dIso) {
      for (var i = 0; i < weeks.length; i++) {
        if (weeks[i].workdays.some(function (d) { return d.iso === dIso; })) return weeks[i];
      }
      return null;
    }
    function doublesInWeek(week, loc) {
      var c = 0;
      week.workdays.forEach(function (d) {
        var n = officeDocs(d.iso, loc).length;
        if (n > 1) c++;
      });
      return c;
    }
    function allDoublesInWeek(week) {
      var c = 0;
      week.workdays.forEach(function (d) {
        ['BPD', 'GPD', 'SSC'].forEach(function (loc) {
          if (officeDocs(d.iso, loc).length > 1) c++;
        });
      });
      return c;
    }
    // Can `doc` be added at `loc` on day without breaking hard-ish double rules?
    function doubleBudgetOK(dIso, loc) {
      var wk = weekOf(dIso);
      if (!wk) return false;
      var there = officeDocs(dIso, loc).length;
      if (there === 0) return true; // no double created
      if (loc === 'BPD' && !cfg.allowDoublesBPD) return false;
      if (loc === 'SSC') return false; // keep SSC one doctor per day
      if (loc === 'GPD' && doublesInWeek(wk, 'GPD') >= cfg.maxDoublesPerWeekGPD) return false;
      if (allDoublesInWeek(wk) >= cfg.maxDoublesPerWeekAll) return false;
      return true;
    }

    /* ---------- 0. Pins: days Kristie locked in by hand ---------- */
    (cfg.pins || []).forEach(function (p) {
      if (p.date.slice(0, 7) !== (y + '-' + pad(m))) return;
      if (!isActive(p.personId)) { notes.push('Skipped your pinned day for ' + prettyDoc(p.personId) + ' on ' + p.date + ' — they’re paused right now.'); return; }
      if (assign(p.personId, p.date, p.loc, 'pinned')) {
        notes.push(prettyDoc(p.personId) + ' pinned to ' + p.loc + ' on ' + p.date + ' (your lock-in).');
      } else {
        viols.push({ severity: 'soft', message: 'Your pinned day for ' + prettyDoc(p.personId) + ' on ' + p.date + ' collided with a vacation or another assignment.', dates: [p.date] });
      }
    });

    /* ---------- 1. Anchors: church Wednesdays (Bailey -> Sheridan) ---------- */
    if (isActive('bailey')) [1, 3].forEach(function (n) {
      var d = nthWeekday(y, m, 3, n);
      if (!d) return;
      var dIso = iso(d);
      if (hol[dIso]) { notes.push('The ' + (n === 1 ? '1st' : '3rd') + ' Wednesday is a holiday — church-meeting anchor skipped.'); return; }
      if (isOff('bailey', dIso)) {
        viols.push({ severity: 'soft', message: 'Dr. Bailey is on vacation the ' + (n === 1 ? '1st' : '3rd') + ' Wednesday (' + dIso + ') and will miss the Sheridan church meeting.', dates: [dIso] });
        return;
      }
      assign('bailey', dIso, cfg.baileyMainOffice, 'church');
    });

    /* ---------- 2. SSC Wednesdays: Bailey + Ledingham, one week apart ---------- */
    var ledDoc = cfg.calIsLedingham ? 'cal' : 'ledingham';
    var weds = workdays.filter(function (d) { return d.dow === 3; });
    var freeWedsFor = function (doc) {
      return weds.filter(function (d) { return !assigned(doc, d.iso) && !isOff(doc, d.iso); });
    };
    var bSSC = null;
    if (isActive('bailey')) {
      var bWeds = freeWedsFor('bailey');
      bSSC = bWeds.length ? bWeds[Math.floor(rand() * Math.min(2, bWeds.length))] : null;
      if (bSSC) assign('bailey', bSSC.iso, 'SSC', 'surgery');
      else viols.push({ severity: 'soft', message: 'Could not place Dr. Bailey’s SSC Wednesday this month (all Wednesdays are taken by church meetings, holidays, or vacation).', dates: [] });
    }
    var lWeds = !isActive(ledDoc) ? [] : freeWedsFor(ledDoc).filter(function (d) {
      return !bSSC || Math.abs(fromISO(d.iso) - fromISO(bSSC.iso)) >= 13 * 86400000;
    });
    if (!lWeds.length && isActive(ledDoc)) lWeds = freeWedsFor(ledDoc).filter(function (d) {
      return !bSSC || Math.abs(fromISO(d.iso) - fromISO(bSSC.iso)) >= 6 * 86400000;
    });
    var lSSC = lWeds.length ? pick(rand, lWeds) : null;
    if (lSSC) assign(ledDoc, lSSC.iso, 'SSC', 'surgery');
    else if (isActive(ledDoc)) viols.push({ severity: 'soft', message: 'Could not place ' + (cfg.calIsLedingham ? 'Dr. Cal’s (Ledingham)' : 'Dr. Ledingham’s') + ' SSC Wednesday a week apart from Dr. Bailey’s.', dates: [] });

    /* ---------- 3. Dr. Sam: 1st full week ---------- */
    var fullWeeks = weeks.filter(function (w) { return w.isFull; });
    function assignDocWeek(doc, week, loc, label) {
      if (!week) { viols.push({ severity: 'soft', message: 'No full week available for ' + label + ' this month.', dates: [] }); return; }
      var missed = [];
      week.workdays.forEach(function (d) {
        if (hol[d.iso]) return;
        if (!assign(doc, d.iso, loc, 'weekBlock')) missed.push(d.iso);
      });
      if (missed.length) viols.push({ severity: 'soft', message: label + ' loses ' + missed.length + ' day(s) of the assigned week to vacation/other duties.', dates: missed });
    }
    var samWeek = null;
    if (isActive('sam')) {
      for (var swi = 0; swi < fullWeeks.length; swi++) {
        var w = fullWeeks[swi];
        var vacDays = w.workdays.filter(function (d) { return isOff('sam', d.iso); }).length;
        if (vacDays === 0) { samWeek = w; break; }
      }
      if (samWeek && samWeek !== fullWeeks[0]) notes.push('Dr. Sam’s week moved to the ' + ordinal(samWeek.fullIndex) + ' full week (the 1st full week overlaps his vacation).');
      assignDocWeek('sam', samWeek || fullWeeks[0], cfg.samWeekOffice, 'Dr. Sam’s 1st-full-week');
    }

    /* ---------- 4. Dr. Cal: 3rd full week ---------- */
    var calWeek = null;
    if (isActive('cal')) {
      calWeek = fullWeeks[2] || fullWeeks[fullWeeks.length - 1];
      assignDocWeek('cal', calWeek, cfg.calWeekOffice, 'Dr. Cal’s 3rd-full-week');
    }

    /* ---------- 5. IV sedation week ---------- */
    var quarterly = cfg.ivQuarterMonths.indexOf(m) !== -1;
    var ivLoc = quarterly ? 'GPD'
      : (cfg.ivOverride !== 'auto' ? cfg.ivOverride : (m % 2 === 0 ? 'BPD' : 'GPD'));
    var ivCandidates = weeks.filter(function (w) {
      return w !== samWeek && w !== calWeek && w.workdays.length >= 3;
    });
    var ivWeek = ivCandidates.length ? ivCandidates[Math.floor(rand() * ivCandidates.length)] : weeks[0];
    var ivDays = ivWeek.workdays.filter(function (d) { return d.dow >= 2 && d.dow <= 4 && !hol[d.iso]; }).slice(0, cfg.ivDaysPerWeek);
    if (ivDays.length < cfg.ivDaysPerWeek) ivDays = ivWeek.workdays.filter(function (d) { return !hol[d.iso]; }).slice(0, cfg.ivDaysPerWeek);
    var ivInfo = { loc: ivLoc, week: ivWeek.monday, days: ivDays.map(function (d) { return d.iso; }), quarterly: quarterly };

    var landonIvIso = null;
    if (quarterly && !isActive('bailey')) { quarterly = false; ivInfo.quarterly = false; notes.push('Quarterly IV week reassigned — Dr. Bailey is inactive.'); }
    if (!isActive('sam') && ivLoc === 'GPD' && !quarterly && isActive('bailey')) { notes.push('Dr. Sam inactive — Dr. Bailey covers the Gillette IV days.'); }
    if (quarterly) {
      ivDays.forEach(function (d) {
        if (!assign('bailey', d.iso, 'GPD', 'IV')) viols.push({ severity: 'soft', message: 'Dr. Bailey could not take IV day ' + d.iso + ' (conflict).', dates: [d.iso] });
      });
      notes.push('Quarterly month: Dr. Bailey covers the full 3-day IV week at Gillette.');
      landonIvIso = ivDays.length ? ivDays[0].iso : null; // Landon's monthly IV day tagged onto his GPD day
    } else if (ivLoc === 'GPD') {
      var gpdIvDoc = isActive('sam') ? 'sam' : (isActive('bailey') ? 'bailey' : null);
      if (gpdIvDoc) ivDays.slice(0, 2).forEach(function (d) {
        if (!assign(gpdIvDoc, d.iso, 'GPD', 'IV')) viols.push({ severity: 'soft', message: prettyDoc(gpdIvDoc) + ' could not take IV day ' + d.iso + '.', dates: [d.iso] });
      });
      landonIvIso = ivDays[2] ? ivDays[2].iso : null;
    } else { // BPD IV week
      if (isActive('bailey')) ivDays.slice(0, 2).forEach(function (d) {
        if (!assign('bailey', d.iso, 'BPD', 'IV')) viols.push({ severity: 'soft', message: 'Dr. Bailey could not take IV day ' + d.iso + '.', dates: [d.iso] });
      });
      landonIvIso = ivDays[2] ? ivDays[2].iso : null;
    }
    if (!isActive('landon')) landonIvIso = null;

    /* ---------- 6. Dr. Landon: 2x2 consecutive BPD days (+ possible IV @ BPD) ---------- */
    function consecutivePairs(week) {
      var pairs = [];
      for (var i = 0; i < week.workdays.length - 1; i++) {
        var a = week.workdays[i], b = week.workdays[i + 1];
        if ((fromISO(b.iso) - fromISO(a.iso)) === 86400000) pairs.push([a, b]);
      }
      return pairs;
    }
    function pairOK(pair) {
      return pair.every(function (d) {
        if (hol[d.iso] || isOff('landon', d.iso) || assigned('landon', d.iso)) return false;
        if (!cfg.allowDoublesBPD && officeDocs(d.iso, 'BPD').length > 0) return false;
        return true;
      });
    }
    var pairPool = [];
    if (isActive('landon')) weeks.forEach(function (w) {
      consecutivePairs(w).forEach(function (p) { if (pairOK(p)) pairPool.push({ week: w, pair: p }); });
    });
    // prefer pairs not on Fridays and (if IV @ BPD) covering Landon's IV day
    function pairScore(entry) {
      var s = 0;
      if (entry.pair.some(function (d) { return d.dow === 5; })) s += 2;
      if (ivLoc === 'BPD' && landonIvIso && entry.pair.some(function (d) { return d.iso === landonIvIso; })) s -= 5;
      s += rand();
      return s;
    }
    pairPool.sort(function (a, b) { return pairScore(a) - pairScore(b); });
    var chosenPairs = [], usedWeeks = {};
    for (var pi = 0; pi < pairPool.length && chosenPairs.length < cfg.landonBpdDays / 2; pi++) {
      var entry = pairPool[pi];
      if (usedWeeks[entry.week.monday]) continue;
      if (!pairOK(entry.pair)) continue;
      entry.pair.forEach(function (d) { assign('landon', d.iso, 'BPD', 'sheridanPair'); });
      usedWeeks[entry.week.monday] = true;
      chosenPairs.push(entry);
    }
    if (isActive('landon') && chosenPairs.length < cfg.landonBpdDays / 2) {
      viols.push({ severity: 'soft', message: 'Only ' + (chosenPairs.length * 2) + ' of ' + cfg.landonBpdDays + ' Sheridan days could be placed for Dr. Landon as back-to-back pairs without doubling up in Sheridan.', dates: [] });
    }
    if (ivLoc === 'BPD' && landonIvIso) {
      var covered = chosenPairs.some(function (e) { return e.pair.some(function (d) { return d.iso === landonIvIso; }); });
      if (covered) { sched[landonIvIso]['landon'].tags.push('IV'); }
      else {
        var lv = assigned('landon', landonIvIso);
        if (!lv && assign('landon', landonIvIso, 'BPD', 'IV')) {
          viols.push({ severity: 'info', message: 'Dr. Landon’s IV day (' + landonIvIso + ') at Sheridan is a single travel day — couldn’t attach it to his 2-day pair.', dates: [landonIvIso] });
        } else if (!lv) {
          viols.push({ severity: 'soft', message: 'Could not give Dr. Landon his monthly IV day at Sheridan.', dates: [landonIvIso] });
        }
      }
    }

    /* ---------- 7. Dr. Bailey: 5 GPD days in the 2nd & 4th full weeks ----------
       (placed BEFORE Landon's Gillette fill so his required days get the
        double-day budget first — Landon has the flexible schedule) */
    var gpdNeeded = !isActive('bailey') ? 0 : Math.max(0, cfg.baileyGpdTarget - (quarterly ? ivDays.length : 0));
    var bWeek2 = fullWeeks[1], bWeek4 = fullWeeks[3];
    if (!bWeek4) { // months with only 3-4 full weeks: use the last non-Sam/Cal week
      var alt = weeks.filter(function (w) { return w !== samWeek && w !== calWeek && w !== bWeek2; });
      bWeek4 = alt.length ? alt[alt.length - 1] : null;
    }
    var split = rand() < 0.5 ? [3, 2] : [2, 3];
    if (gpdNeeded < 5) split = [Math.min(split[0], gpdNeeded), Math.max(0, gpdNeeded - Math.min(split[0], gpdNeeded))];
    [[bWeek2, split[0]], [bWeek4, split[1]]].forEach(function (entry) {
      var week = entry[0], want = entry[1];
      if (!week || !want) return;
      var placed = 0;
      [1, 2].forEach(function (pass) {
        week.workdays.forEach(function (d) {
          if (placed >= want) return;
          if (hol[d.iso] || assigned('bailey', d.iso) || isOff('bailey', d.iso)) return;
          var there = officeDocs(d.iso, 'GPD').length;
          if (pass === 1 && there > 0) return;
          if (pass === 2 && !doubleBudgetOK(d.iso, 'GPD')) return;
          if (assign('bailey', d.iso, 'GPD')) placed++;
        });
      });
      if (placed < want) {
        viols.push({
          severity: 'soft',
          message: 'Only ' + placed + ' of ' + want + ' Gillette days for Dr. Bailey fit in the week of ' + week.monday + ' — vacations and the Gillette double-day budget got in the way.',
          dates: []
        });
      }
    });

    /* ---------- 8. Dr. Landon: fill GPD toward 15 ---------- */
    function landonGpdCount() {
      var c = 0;
      Object.keys(sched).forEach(function (dIso) { var a = sched[dIso]['landon']; if (a && a.loc === 'GPD') c++; });
      return c;
    }
    // pass 1: empty-GPD days; pass 2: double days within budget
    if (isActive('landon')) [1, 2].forEach(function (pass) {
      workdays.forEach(function (d) {
        if (landonGpdCount() >= cfg.landonGpdTarget) return;
        if (assigned('landon', d.iso) || isOff('landon', d.iso)) return;
        var there = officeDocs(d.iso, 'GPD').length;
        if (pass === 1 && there > 0) return;
        if (pass === 2 && !doubleBudgetOK(d.iso, 'GPD')) return;
        assign('landon', d.iso, 'GPD');
      });
    });
    var lg = landonGpdCount();
    if (isActive('landon') && lg < cfg.landonGpdTarget) {
      viols.push({
        severity: 'soft',
        message: 'Dr. Landon reached ' + lg + ' of ' + cfg.landonGpdTarget + ' Gillette days. Going higher would break the “max ' + cfg.maxDoublesPerWeekGPD + ' double-doctor days per week in Gillette” rule during the weeks Dr. Sam, Dr. Cal, or Dr. Bailey are there. To hit 15, either relax the Gillette double-day limit or trim another doctor’s Gillette days.',
        dates: []
      });
    }
    if (landonIvIso && ivLoc !== 'BPD') {
      var la = assigned('landon', landonIvIso);
      if (la && la.loc === 'GPD') la.tags.push('IV');
      else if (!la && assign('landon', landonIvIso, 'GPD', 'IV')) { /* placed */ }
      else if (!la) viols.push({ severity: 'soft', message: 'Could not give Dr. Landon his monthly IV day (' + landonIvIso + ').', dates: [landonIvIso] });
    }

    /* ---------- 9. Dr. Bailey: fill BPD toward ~10 ---------- */
    function baileyCount(loc) {
      var c = 0;
      Object.keys(sched).forEach(function (dIso) { var a = sched[dIso]['bailey']; if (a && a.loc === loc) c++; });
      return c;
    }
    var bpdSorted = workdays.slice().sort(function (a, b) {
      var fa = (a.dow === 5 ? 1 : 0) + rand() * 0.1, fb = (b.dow === 5 ? 1 : 0) + rand() * 0.1;
      return fa - fb; // Fridays last (limit Fridays at BPD)
    });
    if (isActive('bailey')) bpdSorted.forEach(function (d) {
      if (baileyCount('BPD') >= cfg.baileyBpdTarget) return;
      if (assigned('bailey', d.iso) || isOff('bailey', d.iso)) return;
      if (!cfg.allowDoublesBPD && officeDocs(d.iso, 'BPD').length > 0) return;
      assign('bailey', d.iso, 'BPD');
    });
    var bb = baileyCount('BPD');
    if (isActive('bailey') && bb < cfg.baileyBpdTarget) {
      viols.push({
        severity: 'soft',
        message: 'Dr. Bailey reached ' + bb + ' of ~' + cfg.baileyBpdTarget + ' Sheridan days. The rest of the month is taken by vacations, Gillette days, and days Dr. Landon holds Sheridan (no doubling in Sheridan).',
        dates: []
      });
    }

    /* ---------- 10. Stats, doubles audit & score ---------- */
    var stats = computeStats(sched, weeks, cfg, docIds, vac, workdays);
    stats.iv = ivInfo;

    stats.doubleDays.forEach(function (dd) {
      viols.push({
        severity: 'info',
        message: 'Double-doctor day at ' + dd.loc + ' on ' + dd.iso + ' (' + dd.docs.join(' + ') + ') — needed to fit everyone’s required days.',
        dates: [dd.iso]
      });
    });
    weeks.forEach(function (w) {
      var g = doublesInWeek(w, 'GPD');
      if (g > cfg.maxDoublesPerWeekGPD) viols.push({ severity: 'hard', message: 'Week of ' + w.monday + ' has ' + g + ' Gillette double-days (limit ' + cfg.maxDoublesPerWeekGPD + ').', dates: [] });
      var all = allDoublesInWeek(w);
      if (all > cfg.maxDoublesPerWeekAll) viols.push({ severity: 'hard', message: 'Week of ' + w.monday + ' has ' + all + ' total double-days (limit ' + cfg.maxDoublesPerWeekAll + ').', dates: [] });
    });

    var score = 0;
    viols.forEach(function (v) { score += v.severity === 'hard' ? 1000 : v.severity === 'soft' ? 60 : 8; });
    score += stats.doubleDays.length * 15;
    score += stats.targetMisses * 25;

    return {
      year: y, month: m, seed: seed,
      schedule: sched, weeks: weeks.map(function (w) { return w.monday; }),
      vacations: vac, events: events, holidays: hol,
      violations: viols, notes: notes, stats: stats, score: score
    };
  };

  /* ---------- stats & validation (also used after manual edits) ---------- */
  function computeStats(sched, weeks, cfg, docIds, vac, workdays) {
    var perDoc = {};
    docIds.forEach(function (d) { perDoc[d] = { BPD: 0, GPD: 0, SSC: 0, total: 0, iv: 0 }; });
    var doubleDays = [];
    Object.keys(sched).forEach(function (dIso) {
      var byLoc = {};
      Object.keys(sched[dIso]).forEach(function (doc) {
        var a = sched[dIso][doc];
        if (!perDoc[doc]) perDoc[doc] = { BPD: 0, GPD: 0, SSC: 0, total: 0, iv: 0 };
        perDoc[doc][a.loc]++; perDoc[doc].total++;
        if (a.tags && a.tags.indexOf('IV') !== -1) perDoc[doc].iv++;
        (byLoc[a.loc] = byLoc[a.loc] || []).push(doc);
      });
      Object.keys(byLoc).forEach(function (loc) {
        if (byLoc[loc].length > 1) doubleDays.push({ iso: dIso, loc: loc, docs: byLoc[loc].map(prettyDoc) });
      });
    });
    var targetMisses = 0;
    targetMisses += Math.abs((perDoc.landon ? perDoc.landon.GPD : 0) - cfg.landonGpdTarget);
    targetMisses += Math.abs((perDoc.landon ? perDoc.landon.BPD : 0) - cfg.landonBpdDays);
    targetMisses += Math.abs((perDoc.bailey ? perDoc.bailey.GPD : 0) - cfg.baileyGpdTarget);
    targetMisses += Math.max(0, cfg.baileyBpdTarget - (perDoc.bailey ? perDoc.bailey.BPD : 0));
    var totalAssignments = 0;
    Object.keys(perDoc).forEach(function (d) { totalAssignments += perDoc[d].total; });
    doubleDays.sort(function (a, b) { return a.iso < b.iso ? -1 : 1; });
    return {
      perDoc: perDoc, doubleDays: doubleDays, targetMisses: targetMisses,
      totalAssignments: totalAssignments,
      hoursScheduled: totalAssignments * (cfg.workHoursPerDay || 8)
    };
  }

  BPS.validateSchedule = function (result, cfg) {
    // Re-derive violations that depend on the grid after a manual edit
    var y = result.year, m = result.month;
    var days = buildMonth(y, m);
    var hol = holidays(y);
    var weeks = buildWeeks(y, m, days);
    var workdays = days.filter(function (d) { return d.dow >= 1 && d.dow <= 5 && !hol[d.iso]; });
    var docIds = ['bailey', 'sam', 'landon', 'cal'];
    if (!cfg.calIsLedingham) docIds.push('ledingham');
    var viols = [];
    var sched = result.schedule;

    function officeDocs(dIso, loc) {
      var s = sched[dIso] || {}, out = [];
      Object.keys(s).forEach(function (doc) { if (s[doc].loc === loc) out.push(doc); });
      return out;
    }
    weeks.forEach(function (w) {
      var g = 0, all = 0;
      w.workdays.forEach(function (d) {
        ['BPD', 'GPD', 'SSC'].forEach(function (loc) {
          var n = officeDocs(d.iso, loc).length;
          if (n > 1) {
            all++;
            if (loc === 'GPD') g++;
            if (loc === 'BPD' && !cfg.allowDoublesBPD)
              viols.push({ severity: 'hard', message: 'Two doctors at Sheridan on ' + d.iso + ' — Sheridan never doubles.', dates: [d.iso] });
            if (loc === 'SSC')
              viols.push({ severity: 'hard', message: 'Two doctors at SSC on ' + d.iso + '.', dates: [d.iso] });
          }
        });
      });
      if (g > cfg.maxDoublesPerWeekGPD) viols.push({ severity: 'hard', message: 'Week of ' + w.monday + ': ' + g + ' Gillette double-days (limit ' + cfg.maxDoublesPerWeekGPD + ').', dates: [] });
      if (all > cfg.maxDoublesPerWeekAll) viols.push({ severity: 'hard', message: 'Week of ' + w.monday + ': ' + all + ' total double-days (limit ' + cfg.maxDoublesPerWeekAll + ').', dates: [] });
    });
    // vacation collisions
    Object.keys(result.vacations || {}).forEach(function (doc) {
      Object.keys(result.vacations[doc]).forEach(function (dIso) {
        if (sched[dIso] && sched[dIso][doc])
          viols.push({ severity: 'hard', message: prettyDoc(doc) + ' is scheduled on ' + dIso + ' but has: ' + result.vacations[doc][dIso] + '.', dates: [dIso] });
      });
    });
    var stats = computeStats(sched, weeks, cfg, docIds, result.vacations || {}, workdays);
    stats.iv = result.stats && result.stats.iv;
    return { violations: viols, stats: stats };
  };

  /* ---------- candidates ---------- */
  BPS.generateCandidates = function (y, m, cfg, howMany) {
    var out = [], seen = {};
    for (var s = 1; s <= 10 && out.length < (howMany || 3); s++) {
      var r = BPS.generateSchedule(y, m, cfg, s * 7919);
      var sig = JSON.stringify(r.stats.perDoc) + '|' + r.stats.doubleDays.length + '|' + r.score;
      if (seen[sig]) continue;
      seen[sig] = 1;
      out.push(r);
    }
    out.sort(function (a, b) { return a.score - b.score; });
    return out.slice(0, howMany || 3);
  };

  /* ---------- misc ---------- */
  function prettyDoc(id) {
    var d = (BPS.DOCTORS || []).filter(function (x) { return x.id === id; })[0];
    if (d) return d.name;
    if (id === 'ledingham') return 'Dr. Ledingham';
    return id;
  }
  function ordinal(n) { return n + (['', 'st', 'nd', 'rd'][((n % 100) - 20) % 10] || ['', 'st', 'nd', 'rd'][n % 100] || 'th'); }
  BPS.prettyDoc = prettyDoc;
  BPS._internals = { holidays: holidays, buildWeeks: buildWeeks, buildMonth: buildMonth };
})();
