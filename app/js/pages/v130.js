/* Youmy v1.3.0 — Notion redesign, days, study timer, health plan, errands,
   customizable notification buttons, backup, shortcuts, alarm.
   Loaded after the other page modules, before app.js. Data-compatible:
   only ADDS fields/collections; existing tasks (incl. Dec 27-31) untouched. */
(function () {
  'use strict';
  var db = function () { return Y.db; };
  var s = function () { return db().settings; };

  /* ---------- migration / defaults (additive only) ---------- */
  (function migrate() {
    var st = s();
    if (st.morningTime === '08:00') st.morningTime = '10:00'; /* new default 10/22 */
    if (!st.eveningTime) st.eveningTime = '22:00';
    st.study = st.study || {};
    if (st.study.studyMin == null) st.study.studyMin = 25;
    if (st.study.breakMin == null) st.study.breakMin = 5;
    if (!st.study.label) st.study.label = Y.L('مذاكرة', 'Study');
    if (!st.study.breakActivity) st.study.breakActivity = 'quran';
    if (!st.study.breakCustom) st.study.breakCustom = '';
    if (!Array.isArray(st.notifButtons) || !st.notifButtons.length) {
      st.notifButtons = [
        { id: 'done', label: Y.L('خلصت', 'Done'), action: 'done' },
        { id: 'snooze60', label: Y.L('أجّلني ساعة', 'Snooze 1h'), action: 'snooze60' },
        { id: 'snoozeTomorrow', label: Y.L('أجّلني لبكره', 'Tomorrow'), action: 'snoozeTomorrow' }
      ];
    }
    st.errands = st.errands || { notify: true, time: '17:00', show: 'count' };
    if (st.errands.notify == null) st.errands.notify = true;
    if (!st.errands.time) st.errands.time = '17:00';
    if (!st.errands.show) st.errands.show = 'count'; /* count | items | hidden */
    st.backup = st.backup || { enabled: true, time: '02:00', lastDate: '' };
    if (st.backup.enabled == null) st.backup.enabled = true;
    if (!st.backup.time) st.backup.time = '02:00';
    if (db().healthPlan === undefined) db().healthPlan = null;
    if (!Array.isArray(db().backups)) db().backups = [];
    db().tasks.forEach(function (t) {
      if (!Array.isArray(t.reminders)) {
        t.reminders = t.reminderMin == null ? [] : [t.reminderMin];
      }
      if (t.repeatWeekly == null) t.repeatWeekly = false;
      if (t.alarm == null) t.alarm = false;
      if (!Array.isArray(t.doneDates)) t.doneDates = [];
    });
  })();

  /* ---------- recurrence helpers ---------- */
  Y.taskReminders = function (t) {
    if (Array.isArray(t.reminders) && t.reminders.length) return t.reminders.slice();
    return t.reminderMin == null ? [] : [t.reminderMin];
  };
  Y.taskOccursOn = function (t, dateStr) {
    if (!t.date) return false;
    if (t.date === dateStr) return true;
    if (!t.repeatWeekly || dateStr < t.date) return false;
    return new Date(t.date + 'T12:00:00').getDay() === new Date(dateStr + 'T12:00:00').getDay();
  };
  Y.taskDoneOn = function (t, dateStr) {
    if (t.repeatWeekly) return (t.doneDates || []).indexOf(dateStr) >= 0;
    return !!t.done;
  };
  /* tasksOn now includes weekly repeats as occurrence copies */
  Y.tasksOn = function (dateStr) {
    return db().tasks.filter(function (t) { return Y.taskOccursOn(t, dateStr); })
      .map(function (t) {
        var c = Object.assign({}, t);
        c._occDate = dateStr;
        c.done = Y.taskDoneOn(t, dateStr);
        return c;
      }).sort(Y.taskSort);
  };
  var origEventsOn = Y.eventsOn;
  Y.eventsOn = function (dateStr) {
    var out = origEventsOn(dateStr).filter(function (e) { return e.type !== 'task'; });
    Y.tasksOn(dateStr).forEach(function (t) {
      out.push({ type: 'task', title: t.title, time: t.time, done: t.done, id: t.id });
    });
    return out.sort(function (a, b) { return (a.time || '99').localeCompare(b.time || '99'); });
  };
  /* conflict check sees weekly repeats too */
  var origFindConflict = Y.findConflict;
  Y.findConflict = function (cand, excludeId) {
    var hit = origFindConflict(cand, excludeId);
    if (hit || !cand.date || !cand.time) return hit;
    var toMin = function (t) { var p = t.split(':'); return +p[0] * 60 + +p[1]; };
    var clash = Y.tasksOn(cand.date).find(function (t) {
      if (t.id === excludeId || t.done || !t.time) return false;
      var a = toMin(cand.time), b = toMin(t.time);
      return a < b + (t.durationMin || 60) && b < a + (cand.durationMin || 60);
    });
    if (!clash) return null;
    var suggestion = null;
    for (var m = toMin(cand.time); m <= 22 * 60; m += 15) {
      var tstr = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
      var busy = Y.tasksOn(cand.date).some(function (t) {
        if (t.id === excludeId || t.done || !t.time) return false;
        var a = toMin(tstr), b = toMin(t.time);
        return a < b + (t.durationMin || 60) && b < a + (cand.durationMin || 60);
      });
      if (!busy) { suggestion = tstr; break; }
    }
    return { task: clash, suggestion: suggestion };
  };

  /* task item: show repeat/reminders/alarm chips; check toggles occurrence */
  var origTaskItemHtml = Y.taskItemHtml;
  Y.taskItemHtml = function (t, showDate) {
    var html = origTaskItemHtml(t, showDate);
    var chips = '';
    if (t.repeatWeekly) chips += '<span class="chip">🔁 ' + Y.L('كل أسبوع', 'Weekly') + '</span>';
    var rems = Y.taskReminders(t);
    if (rems.length) chips += '<span class="chip">🔔 ' + rems.map(function (r) {
      return r === 0 ? Y.L('في الوقت', 'on time') : Y.L('قبلها ' + r + 'د', r + 'm before');
    }).join(' + ') + '</span>';
    if (t.alarm) chips += '<span class="chip">⏰ ' + Y.L('منبه', 'Alarm') + '</span>';
    if (chips) html = html.replace('</div></div>', chips + '</div></div>');
    if (t._occDate) html = html.replace('data-check="' + t.id + '"',
      'data-check="' + t.id + '" data-occ="' + t._occDate + '"');
    return html;
  };
  var origBind = Y.bindTaskItems;
  Y.bindTaskItems = function (root) {
    origBind(root);
    root.querySelectorAll('[data-check][data-occ]').forEach(function (b) {
      b.onclick = function () {
        var t = db().tasks.find(function (x) { return x.id === b.dataset.check; });
        if (!t) return;
        var occ = b.dataset.occ;
        t.doneDates = t.doneDates || [];
        var i = t.doneDates.indexOf(occ);
        if (i >= 0) t.doneDates.splice(i, 1); else t.doneDates.push(occ);
        Y.save(); Y.rerender();
      };
    });
  };

  /* ---------- notification buttons / actions ---------- */
  Y.notifActions = function () {
    return (s().notifButtons || []).slice(0, 3).map(function (b) {
      return { id: b.id, label: b.label, action: b.action };
    });
  };
  Y.handleNotifAction = function (action, taskId, occDate) {
    var t = db().tasks.find(function (x) { return x.id === taskId; });
    if (!t) return;
    if (action === 'done') {
      if (t.repeatWeekly && occDate) {
        t.doneDates = t.doneDates || [];
        if (t.doneDates.indexOf(occDate) < 0) t.doneDates.push(occDate);
      } else { t.done = true; t.doneAt = Date.now(); }
    } else if (action === 'snooze60') {
      var d = new Date(Date.now() + 3600000);
      t.date = Y.todayStr(d);
      t.time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      t.done = false;
    } else if (action === 'snoozeTomorrow') {
      t.date = Y.addDays(t.date || Y.todayStr(), 1); t.done = false;
    }
    Y.save(); if (Y.rerender) Y.rerender();
  };
  /* poll native pending actions (notification buttons / open page) */
  Y.pollNativeActions = function () {
    var n = Y.native && Y.native();
    if (!n || !n.getPendingActions) return;
    try {
      var raw = n.getPendingActions();
      if (!raw) return;
      var list = JSON.parse(raw);
      (Array.isArray(list) ? list : [list]).forEach(function (a) {
        if (!a) return;
        if (a.action && a.action !== 'open' && a.action !== 'custom') {
          var m = /^(?:task|alarm)-(.+)-(\d{4}-\d{2}-\d{2})(?:-\d+)?$/.exec(a.id || a.taskId || '');
          var tid = m ? m[1] : a.taskId, occ = m ? m[2] : a.occDate;
          /* native snooze already rescheduled the notification itself */
          if (!(a.newEpochMs && (a.action === 'snooze60' || a.action === 'snoozeTomorrow' ||
              a.action === 'snooze_hour' || a.action === 'snooze_tomorrow'))) {
            Y.handleNotifAction(
              a.action === 'snooze_hour' ? 'snooze60'
              : a.action === 'snooze_tomorrow' ? 'snoozeTomorrow' : a.action, tid, occ);
          }
        }
        if (a.page && Y.pages[a.page]) Y.go(a.page);
        if (a.openPage && Y.pages[a.openPage]) Y.go(a.openPage);
      });
    } catch (e) {}
  };
  setInterval(Y.pollNativeActions, 4000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) Y.pollNativeActions();
  });

  /* ---------- daily backup 02:00 (local snapshot + sync) ---------- */
  Y.runDailyBackup = function (force) {
    var b = s().backup, today = Y.todayStr();
    if (!force && (!b.enabled || b.lastDate === today)) return false;
    var snapshot = JSON.stringify(db());
    db().backups = (db().backups || []).filter(function (x) { return x.date !== today; });
    db().backups.push({ date: today, at: Date.now(), size: snapshot.length });
    db().backups = db().backups.slice(-7);
    try { localStorage.setItem('youmy_backup_' + today, snapshot); } catch (e) {}
    b.lastDate = today;
    Y.save();
    return true;
  };
  function backupTick() {
    var b = s().backup;
    if (!b.enabled) return;
    var now = new Date();
    var hm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    if (hm >= (b.time || '02:00') && b.lastDate !== Y.todayStr()) Y.runDailyBackup(false);
  }
  setInterval(backupTick, 60000);

  /* ---------- phone-like alarm while app open ---------- */
  var alarmShown = {};
  Y.alarmModal = function (t) {
    var audio = null;
    try {
      var ctx = new (window.AudioContext || window.webkitAudioContext)();
      var beep = function () {
        [880, 880, 1174].forEach(function (f, i) {
          var o = ctx.createOscillator(); o.frequency.value = f; o.connect(ctx.destination);
          o.start(ctx.currentTime + i * 0.35); o.stop(ctx.currentTime + i * 0.35 + 0.28);
        });
      };
      beep(); audio = setInterval(beep, 1800);
    } catch (e) {}
    if (navigator.vibrate) navigator.vibrate([400, 200, 400, 200, 400]);
    var m = Y.modal('<div style="text-align:center;padding:18px 6px">' +
      '<div style="font-size:64px">⏰</div><h2 style="font-size:26px">' + Y.esc(t.title) + '</h2>' +
      '<p class="muted">' + (t.time ? Y.fmtTime(t.time) : '') + '</p>' +
      '<div class="row" style="justify-content:center;margin-top:18px">' +
      '<button class="btn" id="alarmDone">' + Y.L('خلصت ✓', 'Done ✓') + '</button>' +
      '<button class="btn ghost" id="alarmSnooze">' + Y.L('أجّلني ساعة', 'Snooze 1h') + '</button>' +
      '<button class="btn ghost" id="alarmStop">' + Y.L('اقفل المنبه', 'Stop') + '</button></div></div>');
    function stop() { if (audio) clearInterval(audio); Y.closeModal(); }
    m.querySelector('#alarmStop').onclick = stop;
    m.querySelector('#alarmDone').onclick = function () {
      Y.handleNotifAction('done', t.id, t._occDate || t.date); stop();
    };
    m.querySelector('#alarmSnooze').onclick = function () {
      Y.handleNotifAction('snooze60', t.id); stop();
    };
  };
  setInterval(function () {
    var today = Y.todayStr(), hm = Y.nowTime();
    Y.tasksOn(today).forEach(function (t) {
      if (!t.alarm || t.done || t.time !== hm) return;
      var key = t.id + '-' + today + '-' + hm;
      if (alarmShown[key]) return;
      alarmShown[key] = 1;
      Y.alarmModal(t);
    });
  }, 20000);

  /* ---------- keyboard shortcuts ---------- */
  document.addEventListener('keydown', function (e) {
    if (!(e.ctrlKey || e.metaKey)) return;
    var k = (e.key || '').toLowerCase();
    if (k === 'k') { e.preventDefault(); Y.go('search'); }
    else if (k === 'n') { e.preventDefault(); if (Y.taskForm) Y.taskForm(null); }
    else if (k === 'h') { e.preventDefault(); Y.go('home'); }
    else if (k === 'd') { e.preventDefault(); Y.go('days'); }
    else if (k === 'l') { e.preventDefault(); Y.lockApp(); }
  });

  /* ---------- HOME (approved sample, no top-3) ---------- */
  var DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  Y.dayName = function (dateStr) {
    var d = new Date(dateStr + 'T12:00:00');
    return Y.lang === 'ar' ? DAY_NAMES[d.getDay()]
      : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()];
  };
  function weekStrip(activeDate) {
    var base = new Date(activeDate + 'T12:00:00');
    var sunday = new Date(base); sunday.setDate(base.getDate() - base.getDay());
    var html = '<div class="daysStrip">';
    for (var i = 0; i < 7; i++) {
      var d = new Date(sunday); d.setDate(sunday.getDate() + i);
      var ds = Y.todayStr(d), n = Y.tasksOn(ds).length;
      html += '<button class="dayCard' + (ds === activeDate ? ' on' : '') +
        (ds === Y.todayStr() ? ' today' : '') + '" data-daypage="' + ds + '">' +
        '<b>' + Y.dayName(ds) + '</b><small>' + Y.fmtDate(ds) + '</small>' +
        '<span class="pill">' + (ds === Y.todayStr() ? Y.L('النهاردة', 'Today') + ' · ' : '') +
        n + ' ' + Y.L('حاجات', 'items') + '</span></button>';
    }
    return html + '</div>';
  }
  function bindDayCards(root) {
    root.querySelectorAll('[data-daypage]').forEach(function (b) {
      b.onclick = function () { Y.go('day', { date: b.dataset.daypage }); };
    });
  }
  Y.pages.home = {
    icon: '☀️', title: function () { return Y.t('home'); },
    render: function (el) {
      var today = Y.todayStr(), tasks = Y.tasksOn(today);
      var hour = new Date().getHours();
      var greet = hour < 12 ? Y.L('صباح الخير يا محمد 🌤️', 'Good morning, Mohamed 🌤️')
        : hour < 18 ? Y.L('نهارك سعيد يا محمد ☀️', 'Good afternoon, Mohamed ☀️')
        : Y.L('مساء الخير يا محمد 🌙', 'Good evening, Mohamed 🌙');
      var habitsDone = db().habits.filter(function (h) { return h.log && h.log[today]; }).length;
      var spent = db().expenses.filter(function (e) { return e.date === today; })
        .reduce(function (a, e) { return a + (+e.amount || 0); }, 0);
      var prayers = Object.keys(db().prayerLog[today] || {}).filter(function (k) {
        return db().prayerLog[today][k];
      }).length;
      var tomorrow = Y.tasksOn(Y.addDays(today, 1));
      var doneN = tasks.filter(function (t) { return t.done; }).length;
      el.innerHTML =
        '<div class="hero heroFlex"><div><h2>' + greet + '</h2>' +
        '<div class="muted">' + Y.fmtDate(today) + ' · ' + Y.hijriDate() + '</div></div>' +
        '<div class="heroSide"><div class="glass"><div class="k">🌡️ ' + Y.L('الطقس', 'Weather') +
        '</div><div id="homeWeather">' + Y.t('loading') + '</div></div>' +
        '<div class="glass"><div class="k">🕌 ' + Y.L('الصلاة الجاية', 'Next prayer') +
        '</div><div id="homePrayer">' + Y.t('loading') + '</div></div></div></div>' +
        weekStrip(today) +
        '<div class="grid c3 statsRow">' +
        '<div class="card stat"><div class="num">' + doneN + '/' + tasks.length + '</div><div class="lbl">' + Y.L('مهام خلصت', 'Tasks done') + '</div></div>' +
        '<div class="card stat"><div class="num">' + habitsDone + '/' + db().habits.length + '</div><div class="lbl">' + Y.L('عادات النهاردة', 'Habits today') + '</div></div>' +
        '<div class="card stat"><div class="num">' + prayers + '/5</div><div class="lbl">' + Y.L('صلوات', 'Prayers') + '</div></div>' +
        '<div class="card stat"><div class="num">' + Y.fmtMoney(spent) + '</div><div class="lbl">' + Y.L('مصاريف النهاردة', 'Spent today') + '</div></div></div>' +
        '<div class="card"><div class="spread"><h2>🗓️ ' + Y.L('جدول النهاردة', "Today's schedule") + '</h2>' +
        '<button class="btn small" id="addTaskBtn">+ ' + Y.t('add') + '</button></div>' +
        (tasks.length ? '<div class="progress" style="margin:4px 0 8px"><i style="width:' +
          (tasks.length ? doneN / tasks.length * 100 : 0) + '%"></i></div>' +
          tasks.map(function (t) { return Y.taskItemHtml(t); }).join('')
          : Y.empty('🌿', Y.L('يومك فاضي النهاردة — ضيف أول حاجة بالزرار +', 'Your day is clear'))) +
        '<div class="noteBox">💡 <b>' + Y.L('بكره:', 'Tomorrow:') + '</b> ' +
        (tomorrow.length ? tomorrow.map(function (t) {
          return (t.time ? Y.fmtTime(t.time) + ' ' : '') + Y.esc(t.title);
        }).join('، ') : Y.L('يوم فاضي', 'a clear day')) + '</div></div>';
      bindDayCards(el);
      Y.bindTaskItems(el);
      el.querySelector('#addTaskBtn').onclick = function () { Y.taskForm(null); };
      Y.getWeather().then(function (w) {
        var n = el.querySelector('#homeWeather'); if (n) n.textContent = Y.weatherText(w);
      });
      Y.getPrayerTimes().then(function (p) {
        var n = el.querySelector('#homePrayer'); if (!n) return;
        if (!p) { n.textContent = Y.L('فعّل الموقع أو اكتب مدينتك في الإعدادات', 'Set location/city in Settings'); return; }
        var nx = Y.nextPrayer(p.times);
        n.textContent = nx.name + ' ' + Y.fmtTime(nx.time) + ' (' + Y.countdownText(nx.time, nx.tomorrow) + ')';
      });
    }
  };

  /* ---------- DAYS front + single DAY page ---------- */
  Y.pages.days = {
    icon: '🗓️', title: function () { return Y.L('الأيام', 'Days'); },
    render: function (el) {
      var cursor = Y.route.params.cursor || Y.todayStr();
      var base = new Date(cursor + 'T12:00:00');
      var sunday = new Date(base); sunday.setDate(base.getDate() - base.getDay());
      var cards = '';
      for (var i = 0; i < 7; i++) {
        var d = new Date(sunday); d.setDate(sunday.getDate() + i);
        var ds = Y.todayStr(d), list = Y.tasksOn(ds);
        cards += '<button class="dayBig' + (ds === Y.todayStr() ? ' today' : '') + '" data-daypage="' + ds + '">' +
          '<b>' + Y.dayName(ds) + '</b><small>' + Y.fmtDate(ds) + ' · ' +
          Y.hijriDate(d) + '</small>' +
          '<span class="pill">' + list.length + ' ' + Y.L('حاجات', 'items') + '</span>' +
          (list.length ? '<span class="dayPreview">' + list.slice(0, 3).map(function (t) {
            return Y.esc(t.title);
          }).join(' · ') + '</span>' : '<span class="dayPreview">' + Y.L('فاضي', 'Clear') + '</span>') +
          '</button>';
      }
      el.innerHTML = '<h1 class="pageTitle">🗓️ ' + Y.L('الأيام', 'Days') + '</h1>' +
        '<p class="sub">' + Y.L('دوس على أي يوم يفتح صفحته وكل اللي فيه جواها', 'Tap a day to open its own page') + '</p>' +
        '<div class="spread" style="margin-bottom:14px"><div class="row">' +
        '<button class="btn ghost small" id="prevWeek">‹ ' + Y.L('الأسبوع اللي فات', 'Prev week') + '</button>' +
        '<button class="btn ghost small" id="thisWeek">' + Y.t('today') + '</button>' +
        '<button class="btn ghost small" id="nextWeek">' + Y.L('الأسبوع الجاي', 'Next week') + ' ›</button></div>' +
        '<button class="btn ghost small" id="goCalendar">' + Y.L('التقويم الشهري', 'Month calendar') + '</button></div>' +
        '<div class="daysGrid">' + cards + '</div>';
      bindDayCards(el);
      el.querySelector('#prevWeek').onclick = function () { Y.go('days', { cursor: Y.addDays(cursor, -7) }); };
      el.querySelector('#nextWeek').onclick = function () { Y.go('days', { cursor: Y.addDays(cursor, 7) }); };
      el.querySelector('#thisWeek').onclick = function () { Y.go('days', {}); };
      el.querySelector('#goCalendar').onclick = function () { Y.go('calendar'); };
    }
  };
  Y.pages.day = {
    icon: '📅', title: function () { return Y.L('يوم', 'Day'); },
    render: function (el) {
      var date = Y.route.params.date || Y.todayStr();
      var tasks = Y.tasksOn(date);
      var exp = db().expenses.filter(function (e) { return e.date === date; });
      var spent = exp.reduce(function (a, e) { return a + (+e.amount || 0); }, 0);
      el.innerHTML = '<button class="btn ghost small" id="backDays">‹ ' + Y.L('كل الأيام', 'All days') + '</button>' +
        '<h1 class="pageTitle">' + Y.dayName(date) + '</h1>' +
        '<p class="sub">' + Y.fmtDate(date) + ' · ' + Y.hijriDate(new Date(date + 'T12:00:00')) +
        (date === Y.todayStr() ? ' · ' + Y.L('النهاردة', 'Today') : '') + '</p>' +
        weekStrip(date) +
        '<div class="card"><div class="spread"><h2>🗓️ ' + Y.L('جدول اليوم', 'Day schedule') + '</h2>' +
        '<button class="btn small" id="addDay">+ ' + Y.t('add') + '</button></div>' +
        (tasks.length ? tasks.map(function (t) { return Y.taskItemHtml(t); }).join('')
          : Y.empty('🌿', Y.L('اليوم ده فاضي', 'This day is clear'))) + '</div>' +
        '<div class="grid c2"><div class="card"><h3>💰 ' + Y.L('مصاريف اليوم', 'Day expenses') + '</h3>' +
        '<p><b>' + Y.fmtMoney(spent) + '</b></p>' +
        exp.map(function (e) { return '<div class="item"><div class="grow">' + Y.esc(e.title) + '</div><b>' + Y.fmtMoney(e.amount) + '</b></div>'; }).join('') +
        '</div><div class="card"><h3>🔥 ' + Y.L('عادات اليوم', 'Day habits') + '</h3>' +
        (db().habits.length ? db().habits.map(function (h) {
          return '<div class="item"><span>' + (h.log && h.log[date] ? '✅' : '⬜') + '</span><div class="grow">' + Y.esc(h.title) + '</div><span class="chip">🔥 ' + Y.habitStreak(h) + '</span></div>';
        }).join('') : Y.empty('🔥')) + '</div></div>';
      bindDayCards(el);
      Y.bindTaskItems(el);
      el.querySelector('#backDays').onclick = function () { Y.go('days', { cursor: date }); };
      el.querySelector('#addDay').onclick = function () { Y.taskForm(null, { date: date }); };
    }
  };

  /* ---------- STUDY / FOCUS timer (no app locking) ---------- */
  var study = { phase: 'idle', endsAt: 0, totalSec: 0, round: 0, interval: null };
  function studyTick(el) {
    var left = Math.max(0, Math.round((study.endsAt - Date.now()) / 1000));
    var mm = String(Math.floor(left / 60)).padStart(2, '0');
    var ss = String(left % 60).padStart(2, '0');
    var c = el.querySelector('#studyCount'); if (c) c.textContent = mm + ':' + ss;
    var bar = el.querySelector('#studyBar');
    if (bar && study.totalSec) bar.style.width = (100 - left / study.totalSec * 100) + '%';
    if (left <= 0) {
      clearInterval(study.interval);
      if (study.phase === 'study') {
        db().studySessions.push({ id: Y.uid(), date: Y.todayStr(),
          minutes: s().study.studyMin, subjectTitle: s().study.label });
        Y.save();
        Y.showNotification('🎉 ' + Y.L('خلصت جلسة ', 'Session done: ') + s().study.label,
          Y.L('وقت الراحة', 'Break time'), 'study');
        startPhase(el, 'break');
      } else {
        Y.showNotification('⏰ ' + Y.L('الراحة خلصت', 'Break over'),
          Y.L('يلا نكمل', 'Back to it'), 'study');
        study.phase = 'idle'; Y.rerender();
      }
    }
  }
  function startPhase(el, phase) {
    study.phase = phase;
    var mins = phase === 'study' ? s().study.studyMin : s().study.breakMin;
    study.totalSec = mins * 60;
    study.endsAt = Date.now() + study.totalSec * 1000;
    Y.rerender();
  }
  Y.pages.focus = {
    icon: '🎯', title: function () { return Y.L('وضع المذاكرة', 'Study mode'); },
    render: function (el) {
      var st = s().study;
      if (study.phase !== 'idle' && study.endsAt > Date.now()) {
        var isStudy = study.phase === 'study';
        var breakText = st.breakActivity === 'quran'
          ? Y.L('اقرأ قرآن جوه البرنامج', 'Read Quran in the app')
          : st.breakActivity === 'custom' ? (st.breakCustom || Y.L('راحة', 'Break'))
          : Y.L('قوم اتحرك واشرب مية', 'Move around and drink water');
        el.innerHTML = '<div class="card" style="text-align:center;padding:36px 18px">' +
          '<div style="font-size:52px">' + (isStudy ? '🎯' : '☕') + '</div>' +
          '<h2>' + (isStudy ? Y.esc(st.label) : Y.L('راحة — ', 'Break — ') + Y.esc(breakText)) + '</h2>' +
          '<div class="timerBig" id="studyCount">--:--</div>' +
          '<div class="progress" style="margin:16px 0"><i id="studyBar" style="width:0%"></i></div>' +
          '<div class="row" style="justify-content:center">' +
          (!isStudy && st.breakActivity === 'quran'
            ? '<button class="btn" id="breakQuran">📖 ' + Y.L('افتح المصحف', 'Open Quran') + '</button>' : '') +
          '<button class="btn ghost" id="studyStop">' + Y.L('إنهاء الجلسة', 'End session') + '</button></div>' +
          '<p class="muted">' + Y.L('ده مؤقت تركيز بس — مش بيقفل تطبيقات، عشان البرنامج ينزل بسهولة على أي تليفون.',
            'Timer only — it does not lock apps, so Youmy installs easily on any phone.') + '</p></div>';
        clearInterval(study.interval);
        study.interval = setInterval(function () { studyTick(el); }, 500);
        studyTick(el);
        el.querySelector('#studyStop').onclick = function () {
          clearInterval(study.interval); study.phase = 'idle'; Y.rerender();
        };
        var bq = el.querySelector('#breakQuran');
        if (bq) bq.onclick = function () { Y.go('worship', { view: 'quran' }); };
        return;
      }
      var todayMin = db().studySessions.filter(function (x) { return x.date === Y.todayStr(); })
        .reduce(function (a, x) { return a + (x.minutes || 0); }, 0);
      el.innerHTML = '<h1 class="pageTitle">🎯 ' + Y.L('وضع المذاكرة', 'Study mode') + '</h1>' +
        '<p class="sub">' + Y.L('مؤقت تركيز: شغل وراحة بالمدة اللي تختارها. مش بيقفل تطبيقات — شيلنا صلاحيات القفل عشان البرنامج ينزل بسهولة على أي تليفون.',
          'Focus timer with your own durations. No app locking — removed so Youmy installs easily.') + '</p>' +
        '<div class="card"><h3>⚙️ ' + Y.L('جلسة جديدة', 'New session') + '</h3>' +
        '<label>' + Y.L('اسم الجلسة (مذاكرة / شغل / أي اسم)', 'Session label') + '</label>' +
        '<input id="studyLabel" value="' + Y.esc(st.label) + '">' +
        '<div class="grid c2"><div><label>' + Y.L('مدة الشغل (دقايق)', 'Work minutes') + '</label>' +
        '<input type="number" id="studyMin" min="1" value="' + st.studyMin + '"></div>' +
        '<div><label>' + Y.L('مدة الراحة (دقايق)', 'Break minutes') + '</label>' +
        '<input type="number" id="breakMin" min="1" value="' + st.breakMin + '"></div></div>' +
        '<label>' + Y.L('تعمل إيه في الراحة؟', 'Break activity') + '</label>' +
        '<select id="breakAct">' +
        '<option value="quran"' + (st.breakActivity === 'quran' ? ' selected' : '') + '>' + Y.L('أقرأ قرآن جوه البرنامج', 'Read Quran in app') + '</option>' +
        '<option value="move"' + (st.breakActivity === 'move' ? ' selected' : '') + '>' + Y.L('أقوم أتحرك وأشرب مية', 'Move and drink water') + '</option>' +
        '<option value="custom"' + (st.breakActivity === 'custom' ? ' selected' : '') + '>' + Y.L('حاجة من عندي…', 'Custom…') + '</option></select>' +
        '<label>' + Y.L('نشاط الراحة من عندك', 'Your break activity') + '</label>' +
        '<input id="breakCustom" value="' + Y.esc(st.breakCustom || '') + '" placeholder="' + Y.L('مثال: أذكار', 'e.g. Adhkar') + '">' +
        '<div class="row" style="margin-top:16px"><button class="btn" id="studyStart">▶️ ' +
        Y.L('ابدأ', 'Start') + ' ' + st.studyMin + ' + ' + st.breakMin + '</button>' +
        '<span class="chip">' + Y.L('النهاردة: ', 'Today: ') + todayMin + ' ' + Y.L('دقيقة', 'min') + '</span></div></div>';
      function readSettings() {
        st.label = el.querySelector('#studyLabel').value.trim() || Y.L('مذاكرة', 'Study');
        st.studyMin = Math.max(1, parseInt(el.querySelector('#studyMin').value, 10) || 25);
        st.breakMin = Math.max(1, parseInt(el.querySelector('#breakMin').value, 10) || 5);
        st.breakActivity = el.querySelector('#breakAct').value;
        st.breakCustom = el.querySelector('#breakCustom').value.trim();
        Y.save();
      }
      el.querySelector('#studyStart').onclick = function () {
        readSettings(); study.round++; startPhase(el, 'study');
      };
    }
  };

  /* ---------- HEALTH questionnaire + personalized plan ---------- */
  var SPLITS = {
    2: [['يوم A — جسم كامل', ['سكوات 4×8', 'بنش برس 4×8', 'سحب أرضي 4×10', 'ضغط كتف 3×10', 'بلانك 3×45 ث']],
        ['يوم B — جسم كامل', ['ديدليفت روماني 4×8', 'سحب عالي 4×10', 'ضغط مائل دمبل 3×10', 'لنجز 3×12', 'كرانش 3×15']]],
    3: [['صدر + ترايسبس', ['بنش برس 4×8', 'ضغط مائل دمبل 3×10', 'تفتيح كابل 3×12', 'ترايسبس حبل 3×12', 'غطس 3×10']],
        ['ضهر + بايسبس', ['سحب عالي 4×10', 'سحب أرضي 4×10', 'سحب مقلوب 3×12', 'بايسبس بار 3×10', 'هامر كيرل 3×12']],
        ['رجل + كتف', ['سكوات 4×8', 'ليج برس 3×12', 'ديدليفت روماني 3×10', 'ضغط كتف 4×8', 'رفرفة جانبية 3×15', 'سمانة 4×15']]],
    4: [['صدر + ترايسبس', ['بنش برس 4×6-8', 'ضغط مائل 3×10', 'تفتيح 3×12', 'ترايسبس 3×12']],
        ['ضهر + بايسبس', ['ديدليفت 4×6', 'سحب عالي 4×10', 'سحب أرضي 3×10', 'بايسبس 3×10']],
        ['رجل', ['سكوات 4×8', 'ليج برس 3×12', 'لنجز 3×12', 'سمانة 4×15']],
        ['كتف + دراع', ['ضغط كتف 4×8', 'رفرفة جانبية 4×15', 'رفرفة خلفية 3×15', 'باي + تراي سوبر ست 3×12']]],
    5: [['صدر', ['بنش برس 4×8', 'ضغط مائل دمبل 3×10', 'تفتيح كابل 3×12', 'ضغط أرضي 3×للفشل']],
        ['ضهر', ['سحب عالي 4×10', 'سحب أرضي 4×10', 'ديدليفت 3×6', 'سحب مقلوب 3×12']],
        ['رجل', ['سكوات 4×8', 'ليج برس 3×12', 'ديدليفت روماني 3×10', 'سمانة 4×15']],
        ['كتف', ['ضغط كتف 4×8', 'رفرفة جانبية 4×15', 'رفرفة خلفية 3×15', 'شراجز 3×12']],
        ['دراع + بطن', ['بايسبس بار 4×10', 'هامر 3×12', 'ترايسبس حبل 4×12', 'بلانك + كرانش 3 جولات']]],
    6: [['دفع', ['بنش برس 4×8', 'ضغط كتف 3×10', 'تفتيح 3×12', 'ترايسبس 3×12']],
        ['سحب', ['سحب عالي 4×10', 'سحب أرضي 3×10', 'بايسبس 3×10', 'رفرفة خلفية 3×15']],
        ['رجل', ['سكوات 4×8', 'ليج برس 3×12', 'سمانة 4×15']],
        ['دفع 2', ['ضغط مائل 4×10', 'رفرفة جانبية 4×15', 'غطس 3×10']],
        ['سحب 2', ['ديدليفت 4×6', 'سحب مقلوب 3×12', 'هامر كيرل 3×12']],
        ['رجل 2', ['ديدليفت روماني 4×8', 'لنجز 3×12', 'بطن 3 جولات']]]
  };
  var HOME = {
    2: [['جسم كامل في البيت', ['ضغط 4×12', 'سكوات بوزن الجسم 4×20', 'لنجز 3×12', 'بلانك 3×45 ث']],
        ['جسم كامل 2', ['ضغط مائل 4×12', 'جسر أرداف 4×15', 'سوبرمان 3×15', 'كرانش 3×15']]],
    3: [['صدر + تراي في البيت', ['ضغط 4×للفشل', 'ضغط ضيق 3×12', 'غطس على كرسي 3×12']],
        ['ضهر + بطن في البيت', ['سوبرمان 4×15', 'سحب منشفة على باب 3×12', 'بلانك 3×60 ث']],
        ['رجل في البيت', ['سكوات 4×20', 'لنجز 3×14', 'جسر أرداف 4×15', 'سمانة واقف 4×20']]]
  };
  function generatePlan(a) {
    var plan = { createdAt: Date.now(), answers: a, training: [], diet: null };
    if (a.kind === 'gym' || a.kind === 'both') {
      var table = a.place === 'home' ? (HOME[a.days] || HOME[3]) : (SPLITS[a.days] || SPLITS[3]);
      var goalNote = { muscle: 'زوّد الوزن تدريجيًا كل أسبوع وكل بروتين كفاية',
        lose: 'راحة قصيرة بين الجولات 45 ثانية + 20 دقيقة مشي بعد التمرين',
        strength: 'أوزان تقيلة وراحة 2-3 دقايق بين الجولات',
        fitness: 'ركز على الأداء الصح والاستمرارية' }[a.goal] || '';
      plan.training = table.map(function (d, i) {
        return { day: 'اليوم ' + (i + 1) + ' — ' + d[0], items: d[1].slice(), note: goalNote };
      });
    }
    if (a.kind === 'diet' || a.kind === 'both') {
      var kcal = { muscle: 3000, lose: 1900, strength: 2900, fitness: 2400 }[a.goal] || 2400;
      var protein = a.goal === 'lose' ? 170 : 180;
      plan.diet = { kcal: kcal, protein: protein, meals: [
        { name: 'الفطار', items: ['4 بيضات + جبنة قريش', 'رغيف بلدي أو شوفان باللبن', 'موزة'] },
        { name: 'سناك', items: ['زبادي يوناني أو كوب لبن', 'حفنة مكسرات'] },
        { name: 'الغدا', items: ['200 جم فراخ أو لحمة أو سمك', 'كوب ونص رز أو مكرونة', 'سلطة كبيرة + معلقة زيت زتون'] },
        { name: 'قبل التمرين', items: ['موزة + قهوة أو تمر'] },
        { name: 'العشا', items: ['تونة أو بيض أو جبنة قريش', 'خضار + رغيف'] }
      ], note: 'اشرب 3 لتر مية في اليوم، وقلل السكر والمقليات. دي أرقام بداية تتعدل حسب وزنك ومتابعتك.' };
    }
    return plan;
  }
  Y.healthQuiz = function () {
    var answers = {};
    var steps = [
      { k: 'kind', q: 'عاوز نظام إيه؟', opts: [['gym', '🏋️ نظام جيم'], ['diet', '🥗 نظام غذائي'], ['both', '💪 الاتنين مع بعض']] },
      { k: 'goal', q: 'هدفك إيه؟', opts: [['muscle', '💪 أبني عضل'], ['lose', '🔥 أخس دهون'], ['strength', '🏆 أزود قوتي'], ['fitness', '🏃 لياقة وصحة عامة']] },
      { k: 'place', q: 'هتتمرن فين؟', opts: [['gym', '🏋️ في الجيم'], ['home', '🏠 في البيت']] },
      { k: 'days', q: 'كام يوم في الأسبوع؟', opts: [[2, 'يومين'], [3, '3 أيام'], [4, '4 أيام'], [5, '5 أيام'], [6, '6 أيام']] }
    ];
    var idx = 0;
    function draw() {
      if (answers.kind === 'diet' && steps[idx] && (steps[idx].k === 'place' || steps[idx].k === 'days')) idx++;
      if (idx >= steps.length) {
        db().healthPlan = generatePlan(answers);
        Y.save(); Y.closeModal(); Y.rerender();
        Y.toast(Y.L('اتعمل نظامك المخصص 🎉', 'Your plan is ready 🎉'));
        return;
      }
      var step = steps[idx];
      var m = Y.modal('<h2>🏋️ ' + Y.L('نظامك المخصص', 'Your custom plan') + '</h2>' +
        '<p class="muted">' + Y.L('سؤال ', 'Question ') + (idx + 1) + ' / ' + steps.length + '</p>' +
        '<div class="progress" style="margin:10px 0 16px"><i style="width:' + (idx / steps.length * 100) + '%"></i></div>' +
        '<h3>' + step.q + '</h3><div style="margin-top:12px">' +
        step.opts.map(function (o, i) {
          return '<button class="sheetBtn" data-opt="' + i + '">' + o[1] + '</button>';
        }).join('') + '</div>' +
        '<button class="btn ghost" id="quizCancel">' + Y.t('cancel') + '</button>');
      m.querySelectorAll('[data-opt]').forEach(function (b) {
        b.onclick = function () { answers[step.k] = step.opts[+b.dataset.opt][0]; idx++; draw(); };
      });
      m.querySelector('#quizCancel').onclick = Y.closeModal;
    }
    draw();
  };
  function healthPlanHtml() {
    var p = db().healthPlan;
    if (!p) {
      return '<div class="card"><h3>🏋️ ' + Y.L('نظامك المخصص — جيم وغذائي', 'Your custom gym & diet plan') + '</h3>' +
        '<p class="muted">' + Y.L('جاوب على كام سؤال وهنعملك نظام تدريب و/أو أكل على هدفك وأيامك، وتقدر تعدل فيه براحتك بعد ما يتعمل.',
          'Answer a few questions; edit the plan freely afterwards.') + '</p>' +
        '<button class="btn" id="startQuiz">▶️ ' + Y.L('ابدأ الأسئلة', 'Start') + '</button></div>';
    }
    var html = '<div class="card"><div class="spread"><h3>🏋️ ' + Y.L('نظامك المخصص', 'Your custom plan') + '</h3>' +
      '<div class="row"><button class="btn ghost small" id="redoQuiz">🔄 ' + Y.L('اعمله من الأول', 'Redo') + '</button>' +
      '<button class="btn ghost small" id="editPlan">✏️ ' + Y.L('عدّل الخطة والأيام', 'Edit plan & days') + '</button></div></div>';
    (p.training || []).forEach(function (d) {
      html += '<h4 style="margin:14px 0 6px">' + Y.esc(d.day) + '</h4>' +
        d.items.map(function (it) { return '<div class="item"><span>•</span><div class="grow">' + Y.esc(it) + '</div></div>'; }).join('') +
        (d.note ? '<p class="muted">' + Y.esc(d.note) + '</p>' : '');
    });
    if (p.diet) {
      html += '<h4 style="margin:16px 0 6px">🥗 ' + Y.L('النظام الغذائي', 'Diet plan') + ' — ' +
        p.diet.kcal + ' ' + Y.L('سعرة', 'kcal') + ' · ' + p.diet.protein + 'g ' + Y.L('بروتين', 'protein') + '</h4>' +
        p.diet.meals.map(function (meal) {
          return '<div class="item"><div class="grow"><div class="title">' + Y.esc(meal.name) + '</div>' +
            '<div class="muted">' + meal.items.map(Y.esc).join(' · ') + '</div></div></div>';
        }).join('') + '<p class="muted">' + Y.esc(p.diet.note || '') + '</p>';
    }
    return html + '</div>';
  }
  function bindHealthPlan(el) {
    var q = el.querySelector('#startQuiz'); if (q) q.onclick = Y.healthQuiz;
    var r = el.querySelector('#redoQuiz'); if (r) r.onclick = Y.healthQuiz;
    var e = el.querySelector('#editPlan');
    if (e) e.onclick = function () {
      var p = db().healthPlan;
      var text = (p.training || []).map(function (d) {
        return '# ' + d.day + '\n' + d.items.join('\n');
      }).join('\n\n');
      var dietText = p.diet ? p.diet.meals.map(function (meal) {
        return '# ' + meal.name + '\n' + meal.items.join('\n');
      }).join('\n\n') : '';
      Y.form({ title: Y.L('عدّل خطتك براحتك', 'Edit your plan'),
        note: Y.L('كل يوم يبدأ بـ # وبعده التمارين سطر سطر. امسح أو زوّد أو غيّر الأيام زي ما تحب.',
          'Each day starts with # then exercises line by line.'),
        fields: [
          { k: 'training', label: Y.L('أيام التمرين', 'Training days'), type: 'textarea', value: text },
          { k: 'diet', label: Y.L('وجبات الأكل', 'Meals'), type: 'textarea', value: dietText },
          { k: 'kcal', label: Y.L('السعرات', 'Calories'), type: 'number', value: p.diet ? p.diet.kcal : 2400 },
          { k: 'protein', label: Y.L('البروتين (جرام)', 'Protein (g)'), type: 'number', value: p.diet ? p.diet.protein : 180 }
        ],
        onSubmit: function (v) {
          function parse(txt) {
            var out = [], cur = null;
            txt.split('\n').forEach(function (line) {
              line = line.trim(); if (!line) return;
              if (line[0] === '#') { cur = { day: line.slice(1).trim(), items: [], note: '' }; out.push(cur); }
              else if (cur) cur.items.push(line);
            });
            return out;
          }
          p.training = parse(v.training);
          if (v.diet.trim()) {
            p.diet = p.diet || { meals: [], note: '' };
            p.diet.meals = parse(v.diet).map(function (d) { return { name: d.day, items: d.items }; });
            p.diet.kcal = v.kcal; p.diet.protein = v.protein;
          }
          Y.save(); Y.rerender(); Y.toast(Y.t('saved'));
        } });
    };
  }
  var origHealth = Y.pages.health.render;
  Y.pages.health.render = function (el) {
    origHealth(el);
    var div = document.createElement('div');
    div.innerHTML = healthPlanHtml();
    el.appendChild(div);
    bindHealthPlan(el);
  };

  /* ---------- SHOPPING / ERRANDS settings ---------- */
  var origShopping = Y.pages.shopping.render;
  Y.pages.shopping.render = function (el) {
    origShopping(el);
    var er = s().errands;
    var pending = db().shopping.filter(function (i) { return !i.bought; });
    var div = document.createElement('div');
    div.innerHTML = '<div class="card"><h3>🧺 ' + Y.L('تنبيه المشاوير', 'Errands reminder') + '</h3>' +
      '<p class="muted">' + Y.L('عشان ما تنساش انت نازل تجيب إيه: التنبيه يفتح الصفحة دي بالحاجات اللي كتبتها. انت تختار ييجي ولا لا وإيه اللي يبان فيه.',
        'So you never forget why you went out. You choose if/when/what shows.') + '</p>' +
      '<label class="row" style="font-size:15px;color:var(--text)"><input type="checkbox" id="erNotify" style="width:auto"' +
      (er.notify ? ' checked' : '') + '> ' + Y.L('ابعت تنبيه المشاوير', 'Send errands notification') + '</label>' +
      '<div class="grid c2"><div><label>' + Y.L('وقت التنبيه', 'Time') + '</label>' +
      '<input type="time" id="erTime" value="' + er.time + '"></div>' +
      '<div><label>' + Y.L('إيه اللي يبان في التنبيه؟', 'What shows?') + '</label><select id="erShow">' +
      '<option value="count"' + (er.show === 'count' ? ' selected' : '') + '>' + Y.L('عدد الحاجات بس', 'Count only') + '</option>' +
      '<option value="items"' + (er.show === 'items' ? ' selected' : '') + '>' + Y.L('الحاجات نفسها', 'The items') + '</option>' +
      '<option value="hidden"' + (er.show === 'hidden' ? ' selected' : '') + '>' + Y.L('من غير تفاصيل', 'No details') + '</option>' +
      '</select></div></div>' +
      '<div class="row" style="margin-top:14px"><button class="btn" id="erSave">' + Y.t('save') + '</button>' +
      '<span class="chip">' + pending.length + ' ' + Y.L('حاجات لسه ما اتجابتش', 'items pending') + '</span></div></div>';
    el.appendChild(div);
    div.querySelector('#erSave').onclick = function () {
      er.notify = div.querySelector('#erNotify').checked;
      er.time = div.querySelector('#erTime').value || '17:00';
      er.show = div.querySelector('#erShow').value;
      Y.save(); Y.toast(Y.t('saved')); Y.rerender();
    };
  };
  Y.errandsNotifBody = function () {
    var pending = db().shopping.filter(function (i) { return !i.bought; });
    if (!pending.length) return null;
    var show = s().errands.show;
    if (show === 'items') return pending.map(function (i) { return i.title; }).join('، ');
    if (show === 'hidden') return Y.L('افتح يومي وشوف قائمة مشاويرك', 'Open Youmy to see your list');
    return pending.length + ' ' + Y.L('حاجات في قائمة مشاويرك', 'items on your errands list');
  };

  /* ---------- SETTINGS additions ---------- */
  var origSettings = Y.pages.settings.render;
  Y.pages.settings.render = function (el) {
    origSettings(el);
    var st = s();
    var div = document.createElement('div');
    div.innerHTML =
      '<div class="card"><h3>🔔 ' + Y.L('أزرار الإشعار', 'Notification buttons') + '</h3>' +
      '<p class="muted">' + Y.L('سمّي الأزرار وغيرها وزوّد وانقص براحتك (اللي بيبان في الإشعار أول 3).',
        'Rename/add/remove freely (first 3 show).') + '</p><div id="nbList">' +
      st.notifButtons.map(function (b, i) {
        return '<div class="item"><div class="grow"><div class="title">' + Y.esc(b.label) + '</div>' +
          '<div class="muted">' + ({ done: Y.L('يعلّم خلصت', 'Marks done'),
            snooze60: Y.L('يأجل ساعة', 'Snoozes 1h'),
            snoozeTomorrow: Y.L('يأجل لبكره', 'Snoozes to tomorrow') }[b.action] || b.action) + '</div></div>' +
          '<button class="iconBtn" data-nb-edit="' + i + '">✏️</button>' +
          '<button class="iconBtn" data-nb-del="' + i + '">🗑️</button></div>';
      }).join('') + '</div>' +
      '<button class="btn ghost small" id="nbAdd" style="margin-top:10px">+ ' + Y.L('زرار', 'Button') + '</button></div>' +
      '<div class="card"><h3>💾 ' + Y.L('النسخ الاحتياطي اليومي', 'Daily backup') + '</h3>' +
      '<label class="row" style="font-size:15px;color:var(--text)"><input type="checkbox" id="bkEnabled" style="width:auto"' +
      (st.backup.enabled ? ' checked' : '') + '> ' + Y.L('نسخة احتياطية كل يوم زي الواتس', 'Daily backup like WhatsApp') + '</label>' +
      '<label>' + Y.L('الساعة', 'At') + '</label><input type="time" id="bkTime" value="' + st.backup.time + '">' +
      '<p class="muted">' + (st.backup.lastDate
        ? Y.L('آخر نسخة: ', 'Last backup: ') + Y.fmtDate(st.backup.lastDate)
        : Y.L('لسه مفيش نسخة يومية', 'No daily backup yet')) + '</p>' +
      '<div class="row"><button class="btn" id="bkSave">' + Y.t('save') + '</button>' +
      '<button class="btn ghost" id="bkNow">' + Y.L('اعمل نسخة دلوقتي', 'Back up now') + '</button></div></div>' +
      '<div class="card"><h3>⌨️ ' + Y.L('اختصارات الكيبورد', 'Keyboard shortcuts') + '</h3>' +
      '<p class="muted" dir="ltr" style="text-align:start">Ctrl+K ' + Y.L('بحث', 'Search') +
      ' · Ctrl+N ' + Y.L('مهمة جديدة', 'New task') + ' · Ctrl+H ' + Y.L('الرئيسية', 'Home') +
      ' · Ctrl+D ' + Y.L('الأيام', 'Days') + ' · Ctrl+L ' + Y.L('قفل', 'Lock') + '</p></div>';
    el.appendChild(div);
    function nbForm(b, idx) {
      b = b || { label: '', action: 'done' };
      Y.form({ title: Y.L('زرار إشعار', 'Notification button'), fields: [
        { k: 'label', label: Y.L('اسم الزرار', 'Button label'), required: true, value: b.label },
        { k: 'action', label: Y.L('بيعمل إيه؟', 'What does it do?'), type: 'select', value: b.action,
          options: [{ v: 'done', l: Y.L('يعلّم خلصت', 'Mark done') },
            { v: 'snooze60', l: Y.L('يأجل ساعة', 'Snooze 1 hour') },
            { v: 'snoozeTomorrow', l: Y.L('يأجل لبكره', 'Snooze to tomorrow') }] }
      ], onSubmit: function (v) {
        var item = { id: b.id || Y.uid(), label: v.label, action: v.action };
        if (idx == null) st.notifButtons.push(item); else st.notifButtons[idx] = item;
        Y.save(); Y.rerender();
      } });
    }
    div.querySelector('#nbAdd').onclick = function () { nbForm(null, null); };
    div.querySelectorAll('[data-nb-edit]').forEach(function (b) {
      b.onclick = function () { nbForm(st.notifButtons[+b.dataset.nbEdit], +b.dataset.nbEdit); };
    });
    div.querySelectorAll('[data-nb-del]').forEach(function (b) {
      b.onclick = function () { st.notifButtons.splice(+b.dataset.nbDel, 1); Y.save(); Y.rerender(); };
    });
    div.querySelector('#bkSave').onclick = function () {
      st.backup.enabled = div.querySelector('#bkEnabled').checked;
      st.backup.time = div.querySelector('#bkTime').value || '02:00';
      Y.save(); Y.toast(Y.t('saved')); Y.rerender();
    };
    div.querySelector('#bkNow').onclick = function () {
      Y.runDailyBackup(true); Y.toast(Y.L('اتعملت النسخة الاحتياطية ✓', 'Backup done ✓')); Y.rerender();
    };
  };

  /* summaries: drop top-3, add gym/errands/spent */
  var origMorning = Y.morningText, origEvening = Y.eveningText;
  Y.morningText = function () {
    var lines = origMorning().split('\n').filter(function (l) { return l.indexOf('⭐') !== 0; });
    var pending = db().shopping.filter(function (i) { return !i.bought; });
    if (pending.length) lines.push('🧺 ' + Y.L('مشاويرك: ', 'Errands: ') +
      pending.map(function (i) { return i.title; }).join('، '));
    var plan = db().healthPlan;
    if (plan && plan.training && plan.training.length) {
      var dow = new Date().getDay();
      var day = plan.training[dow % plan.training.length];
      lines.push('🏋️ ' + Y.L('تمرين النهاردة: ', "Today's workout: ") + day.day);
    }
    return lines.join('\n');
  };
  Y.eveningText = function () {
    var lines = origEvening().split('\n').filter(function (l) { return l.indexOf('⭐') !== 0; });
    var spent = db().expenses.filter(function (e) { return e.date === Y.todayStr(); })
      .reduce(function (a, e) { return a + (+e.amount || 0); }, 0);
    lines.splice(3, 0, '💰 ' + Y.L('صرفت النهاردة: ', 'Spent today: ') + Y.fmtMoney(spent));
    return lines.join('\n');
  };

  backupTick();
})();
