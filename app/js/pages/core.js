/* Youmy core pages: home, tasks, calendar, search, summaries, report, settings */
(function () {
  'use strict';
  var db = function () { return Y.db; };

  /* ---------- shared: location, weather, prayer times ---------- */
  /* Location chain: saved -> device GPS -> typed city (geocoded) ->
     approximate IP location. Electron on Windows often has no working
     geolocation, which used to leave weather/prayer dead while online. */
  Y.getCoords = function () {
    var s = db().settings;
    if (s.lat != null && s.lon != null) return Promise.resolve({ lat: s.lat, lon: s.lon });
    function saveCoords(lat, lon) {
      s.lat = lat; s.lon = lon; Y.save();
      return { lat: lat, lon: lon };
    }
    function fromCity() {
      if (!s.city) return Promise.resolve(null);
      var name = s.city.split(',')[0].trim();
      return fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&language=ar&name=' +
        encodeURIComponent(name)).then(function (r) { return r.json(); }).then(function (j) {
        var hit = j && j.results && j.results[0];
        return hit ? saveCoords(hit.latitude, hit.longitude) : null;
      }).catch(function () { return null; });
    }
    function fromIp() {
      return fetch('https://ipapi.co/json/').then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.latitude != null && j.longitude != null) {
          if (!s.city && j.city) s.city = j.city + (j.country_name ? ', ' + j.country_name : '');
          return saveCoords(j.latitude, j.longitude);
        }
        return null;
      }).catch(function () { return null; });
    }
    return new Promise(function (res) {
      if (!navigator.geolocation) return res(null);
      navigator.geolocation.getCurrentPosition(function (p) {
        res(saveCoords(p.coords.latitude, p.coords.longitude));
      }, function () { res(null); }, { timeout: 6000, maximumAge: 3600000 });
    }).then(function (co) { return co || fromCity(); })
      .then(function (co) { return co || fromIp(); });
  };
  Y.getWeather = function () {
    var c = db().cache.weather;
    if (c && Date.now() - c.at < 60 * 60 * 1000) return Promise.resolve(c);
    return Y.getCoords().then(function (co) {
      if (!co) return c;
      var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + co.lat + '&longitude=' + co.lon +
        '&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1';
      return fetch(url).then(function (r) { return r.json(); }).then(function (j) {
        var w = { at: Date.now(), temp: Math.round(j.current.temperature_2m), code: j.current.weather_code,
          max: Math.round(j.daily.temperature_2m_max[0]), min: Math.round(j.daily.temperature_2m_min[0]) };
        db().cache.weather = w; Y.save(); return w;
      }).catch(function () { return c; });
    });
  };
  Y.weatherText = function (w) {
    if (!w) return (Y.onlineState === false)
      ? Y.L('الطقس هيظهر أول ما النت يرجع', 'Weather will appear when internet returns')
      : Y.L('الطقس غير متاح — اختار مدينتك من الإعدادات', 'Weather unavailable — pick your city in Settings');
    var desc = { 0: Y.L('مشمس ☀️', 'Sunny ☀️'), 1: Y.L('صافي غالبًا 🌤️', 'Mostly clear 🌤️'), 2: Y.L('غائم جزئيًا ⛅', 'Partly cloudy ⛅'),
      3: Y.L('غائم ☁️', 'Cloudy ☁️'), 45: Y.L('ضباب 🌫️', 'Fog 🌫️'), 48: Y.L('ضباب 🌫️', 'Fog 🌫️'),
      51: Y.L('رذاذ 🌦️', 'Drizzle 🌦️'), 53: Y.L('رذاذ 🌦️', 'Drizzle 🌦️'), 55: Y.L('رذاذ 🌦️', 'Drizzle 🌦️'),
      61: Y.L('مطر 🌧️', 'Rain 🌧️'), 63: Y.L('مطر 🌧️', 'Rain 🌧️'), 65: Y.L('مطر غزير 🌧️', 'Heavy rain 🌧️'),
      80: Y.L('زخات مطر 🌦️', 'Showers 🌦️'), 81: Y.L('زخات مطر 🌦️', 'Showers 🌦️'), 82: Y.L('زخات غزيرة ⛈️', 'Heavy showers ⛈️'),
      95: Y.L('عواصف رعدية ⛈️', 'Thunderstorm ⛈️') }[w.code] || Y.L('طقس اليوم', "Today's weather");
    return desc + ' · ' + w.temp + '° (' + Y.L('العظمى', 'H') + ' ' + w.max + '° / ' + Y.L('الصغرى', 'L') + ' ' + w.min + '°)';
  };
  Y.PRAYERS = [['Fajr', 'الفجر', 'Fajr'], ['Sunrise', 'الشروق', 'Sunrise'], ['Dhuhr', 'الظهر', 'Dhuhr'],
    ['Asr', 'العصر', 'Asr'], ['Maghrib', 'المغرب', 'Maghrib'], ['Isha', 'العشاء', 'Isha']];
  Y.getPrayerTimes = function (dateStr) {
    dateStr = dateStr || Y.todayStr();
    var c = db().cache.prayer;
    if (c && c.date === dateStr) return Promise.resolve(c);
    var p = dateStr.split('-'), ddmmyyyy = p[2] + '-' + p[1] + '-' + p[0];
    return Y.getCoords().then(function (co) {
      var url;
      if (co) url = 'https://api.aladhan.com/v1/timings/' + ddmmyyyy + '?latitude=' + co.lat + '&longitude=' + co.lon + '&method=5';
      else if (db().settings.city) {
        var parts = db().settings.city.split(',');
        url = 'https://api.aladhan.com/v1/timingsByCity/' + ddmmyyyy + '?city=' + encodeURIComponent(parts[0].trim()) +
          '&country=' + encodeURIComponent((parts[1] || 'Egypt').trim()) + '&method=5';
      } else return c;
      return fetch(url).then(function (r) { return r.json(); }).then(function (j) {
        var t = j.data.timings, clean = {};
        Object.keys(t).forEach(function (k) { clean[k] = String(t[k]).slice(0, 5); });
        var out = { date: dateStr, times: clean, hijri: j.data.date.hijri };
        if (dateStr === Y.todayStr()) { db().cache.prayer = out; Y.save(); }
        return out;
      }).catch(function () { return c; });
    });
  };
  Y.nextPrayer = function (times) {
    if (!times) return null;
    var now = Y.nowTime();
    for (var i = 0; i < Y.PRAYERS.length; i++) {
      var k = Y.PRAYERS[i][0];
      if (k === 'Sunrise') continue;
      if (times[k] && times[k] > now) return { key: k, name: Y.L(Y.PRAYERS[i][1], Y.PRAYERS[i][2]), time: times[k], tomorrow: false };
    }
    return { key: 'Fajr', name: Y.L('الفجر', 'Fajr'), time: times.Fajr, tomorrow: true };
  };
  Y.countdownText = function (time, tomorrow) {
    var target = new Date(Y.todayStr() + 'T' + time + ':00');
    if (tomorrow) target.setDate(target.getDate() + 1);
    var diff = Math.max(0, target - Date.now());
    var h = Math.floor(diff / 3600000), m = Math.floor(diff % 3600000 / 60000);
    return Y.L('بعد ' + (h ? h + ' س ' : '') + m + ' د', 'in ' + (h ? h + 'h ' : '') + m + 'm');
  };

  /* ---------- tasks ---------- */
  Y.taskSort = function (a, b) {
    return (a.date || '9999').localeCompare(b.date || '9999') || (a.time || '99').localeCompare(b.time || '99');
  };
  Y.tasksOn = function (dateStr) {
    return db().tasks.filter(function (t) { return t.date === dateStr; }).sort(Y.taskSort);
  };
  function overlaps(aStart, aDur, bStart, bDur) {
    var toMin = function (t) { var p = t.split(':'); return +p[0] * 60 + +p[1]; };
    var a = toMin(aStart), b = toMin(bStart);
    return a < b + (bDur || 60) && b < a + (aDur || 60);
  }
  Y.findConflict = function (cand, excludeId) {
    if (!cand.date || !cand.time) return null;
    var clash = db().tasks.find(function (t) {
      return t.id !== excludeId && !t.done && t.date === cand.date && t.time &&
        overlaps(cand.time, cand.durationMin, t.time, t.durationMin);
    });
    if (!clash) return null;
    /* nearest free slot after the requested time */
    var toMin = function (t) { var p = t.split(':'); return +p[0] * 60 + +p[1]; };
    var start = toMin(cand.time), suggestion = null;
    for (var m = start; m <= 22 * 60; m += 15) {
      var hh = String(Math.floor(m / 60)).padStart(2, '0'), mm = String(m % 60).padStart(2, '0');
      var tstr = hh + ':' + mm;
      var busy = db().tasks.some(function (t) {
        return t.id !== excludeId && !t.done && t.date === cand.date && t.time &&
          overlaps(tstr, cand.durationMin, t.time, t.durationMin);
      });
      if (!busy) { suggestion = tstr; break; }
    }
    return { task: clash, suggestion: suggestion };
  };
  Y.reminderOptions = function () {
    return [
      { v: '', l: Y.L('بدون تذكير', 'No reminder') },
      { v: '0', l: Y.L('في نفس الوقت', 'At the time') },
      { v: '10', l: Y.L('قبلها بـ 10 دقايق', '10 min before') },
      { v: '30', l: Y.L('قبلها بنص ساعة', '30 min before') },
      { v: '60', l: Y.L('قبلها بساعة', '1 hour before') },
      { v: '1440', l: Y.L('قبلها بيوم', '1 day before') },
      { v: 'custom', l: Y.L('وقت مخصص (دقايق)…', 'Custom (minutes)…') }
    ];
  };
  Y.taskForm = function (task, preset) {
    task = task || {};
    var remVal = task.reminderMin == null ? '30' : ([0, 10, 30, 60, 1440].indexOf(task.reminderMin) >= 0 ? String(task.reminderMin) : 'custom');
    Y.form({
      title: task.id ? Y.L('تعديل', 'Edit') : Y.L('مهمة / معاد جديد', 'New task / appointment'),
      fields: [
        { k: 'title', label: Y.t('title'), required: true, value: task.title || (preset && preset.title) || '' },
        { k: 'kind', label: Y.L('النوع', 'Type'), type: 'select', value: task.kind || 'task',
          options: [{ v: 'task', l: Y.L('مهمة', 'Task') }, { v: 'appt', l: Y.L('معاد', 'Appointment') }] },
        { k: 'date', label: Y.t('date'), type: 'date', value: task.date || (preset && preset.date) || Y.todayStr() },
        { k: 'time', label: Y.t('time'), type: 'time', value: task.time || (preset && preset.time) || '' },
        { k: 'durationMin', label: Y.L('المدة (دقايق)', 'Duration (minutes)'), type: 'number', value: task.durationMin || 60, min: 5 },
        { k: 'priority', label: Y.L('الأولوية', 'Priority'), type: 'select', value: task.priority || 'med',
          options: [{ v: 'high', l: Y.L('عالية 🔴', 'High 🔴') }, { v: 'med', l: Y.L('متوسطة 🟡', 'Medium 🟡') }, { v: 'low', l: Y.L('منخفضة 🟢', 'Low 🟢') }] },
        { k: 'reminder', label: Y.L('التذكير', 'Reminder'), type: 'select', value: remVal, options: Y.reminderOptions() },
        { k: 'reminderCustom', label: Y.L('تذكير مخصص — قبلها بكام دقيقة؟', 'Custom reminder — minutes before'), type: 'number',
          value: remVal === 'custom' ? task.reminderMin : 45, min: 0 },
        { k: 'reminders', label: Y.L('تنبيهات متعددة — قبلها بكام دقيقة مفصولة بفاصلة (مثال: 20,10)', 'Multiple reminders — minutes before, comma separated (e.g. 20,10)'), value: (task.reminders && task.reminders.length ? task.reminders.join(',') : (task.reminderMin == null ? '' : task.reminderMin)) },
        { k: 'repeatWeekly', label: Y.L('بيتكرر كل أسبوع (انت تختار لكل معاد)', 'Repeats weekly (your choice per appointment)'), type: 'checkbox', value: !!task.repeatWeekly },
        { k: 'alarm', label: Y.L('منبه زي منبه التليفون', 'Phone-like alarm'), type: 'checkbox', value: !!task.alarm },
        { k: 'placeId', label: Y.L('المكان (اختياري)', 'Place (optional)'), type: 'select', value: task.placeId || '',
          options: [{ v: '', l: '—' }].concat(db().places.map(function (p) { return { v: p.id, l: p.name }; })) },
        { k: 'notes', label: Y.t('notesLbl'), type: 'textarea', value: task.notes || '' }
      ],
      onDelete: task.id ? function () {
        Y.cancelNotify('task-' + task.id);
        db().tasks = db().tasks.filter(function (t) { return t.id !== task.id; });
        Y.save(); Y.toast(Y.t('deleted')); Y.rerender();
      } : null,
      onSubmit: function (v) {
        var data = {
          title: v.title, kind: v.kind, date: v.date, time: v.time,
          durationMin: v.durationMin || 60, priority: v.priority, notes: v.notes,
          placeId: v.placeId || null,
          reminderMin: v.reminder === '' ? null : (v.reminder === 'custom' ? v.reminderCustom : parseInt(v.reminder, 10)),
          repeatWeekly: !!v.repeatWeekly, alarm: !!v.alarm
        };
        data.reminders = String(v.reminders || '').split(/[,،]/).map(function (x) { return parseInt(x, 10); })
          .filter(function (x) { return !isNaN(x) && x >= 0; });
        if (!data.reminders.length && data.reminderMin != null) data.reminders = [data.reminderMin];
        if (data.reminders.length) data.reminderMin = data.reminders[0];
        var conflict = Y.findConflict(data, task.id);
        var commit = function () {
          if (task.id) Object.assign(task, data);
          else db().tasks.push(Object.assign({ id: Y.uid(), done: false, created: Date.now() }, data));
          Y.save(); Y.toast(Y.t('saved')); Y.rerender();
        };
        if (conflict) {
          var m = Y.modal('<h2>⚠️ ' + Y.L('تعارض في المواعيد', 'Schedule conflict') + '</h2>' +
            '<p>' + Y.L('الوقت ده مشغول بـ «', 'That time clashes with “') + Y.esc(conflict.task.title) + '» (' +
            Y.fmtTime(conflict.task.time) + ').</p>' +
            (conflict.suggestion ? '<p>' + Y.L('أقرب وقت فاضي: ', 'Nearest free slot: ') + '<b>' + Y.fmtTime(conflict.suggestion) + '</b></p>' : '') +
            '<div class="row" style="margin-top:14px">' +
            (conflict.suggestion ? '<button class="btn" id="cfSlot">' + Y.L('خد الوقت الفاضي', 'Use free slot') + '</button>' : '') +
            '<button class="btn ghost" id="cfAnyway">' + Y.L('احفظ رغم التعارض', 'Save anyway') + '</button>' +
            '<button class="btn ghost" id="cfBack">' + Y.t('cancel') + '</button></div>');
          if (conflict.suggestion) m.querySelector('#cfSlot').onclick = function () {
            data.time = conflict.suggestion; Y.closeModal(); commit();
          };
          m.querySelector('#cfAnyway').onclick = function () { Y.closeModal(); commit(); };
          m.querySelector('#cfBack').onclick = Y.closeModal;
          return false;
        }
        commit();
      }
    });
  };
  Y.taskItemHtml = function (t, showDate) {
    var place = t.placeId ? db().places.find(function (p) { return p.id === t.placeId; }) : null;
    return '<div class="item' + (t.done ? ' done' : '') + '">' +
      '<button class="check' + (t.done ? ' on' : '') + '" data-check="' + t.id + '">' + (t.done ? '✓' : '') + '</button>' +
      '<div class="grow"><div class="title">' + (t.kind === 'appt' ? '📅 ' : '') + Y.esc(t.title) + '</div>' +
      '<div class="muted">' + (showDate && t.date ? Y.fmtDate(t.date) + ' · ' : '') +
      (t.time ? '🕐 ' + Y.fmtTime(t.time) + ' ' : '') + Y.priChip(t.priority) +
      (place ? '<span class="chip">📍 ' + Y.esc(place.name) + '</span>' : '') +
      (t.notes ? '<div>' + Y.esc(t.notes) + '</div>' : '') + '</div></div>' +
      (place ? '<button class="iconBtn" data-maps="' + Y.esc(place.query || place.name) + '">🗺️</button>' : '') +
      '<button class="iconBtn" data-snooze="' + t.id + '" title="' + Y.L('تأجيل', 'Snooze') + '">⏰</button>' +
      '<button class="iconBtn" data-edit="' + t.id + '">✏️</button></div>';
  };
  Y.bindTaskItems = function (root) {
    root.querySelectorAll('[data-check]').forEach(function (b) {
      b.onclick = function () {
        var t = db().tasks.find(function (x) { return x.id === b.dataset.check; });
        t.done = !t.done; t.doneAt = t.done ? Date.now() : null;
        if (t.done) Y.cancelNotify('task-' + t.id);
        Y.save(); Y.rerender();
      };
    });
    root.querySelectorAll('[data-edit]').forEach(function (b) {
      b.onclick = function () { Y.taskForm(db().tasks.find(function (x) { return x.id === b.dataset.edit; })); };
    });
    root.querySelectorAll('[data-maps]').forEach(function (b) {
      b.onclick = function () { Y.openMaps(b.dataset.maps); };
    });
    root.querySelectorAll('[data-snooze]').forEach(function (b) {
      b.onclick = function () {
        var t = db().tasks.find(function (x) { return x.id === b.dataset.snooze; });
        Y.sheet(Y.L('تأجيل «', 'Snooze “') + t.title + '»', [
          { icon: '🕐', label: Y.L('أجّلني ساعة', 'Snooze 1 hour'), fn: function () {
              var d = new Date(); d.setHours(d.getHours() + 1);
              t.date = Y.todayStr(d); t.time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
              Y.save(); Y.rerender(); Y.toast(Y.L('اتأجلت ساعة ✓', 'Snoozed 1 hour ✓'));
            } },
          { icon: '🌅', label: Y.L('أجّلني لبكره', 'Snooze to tomorrow'), fn: function () {
              t.date = Y.addDays(t.date || Y.todayStr(), 1); Y.save(); Y.rerender();
              Y.toast(Y.L('اتأجلت لبكره ✓', 'Snoozed to tomorrow ✓'));
            } }
        ]);
      };
    });
  };

  /* calendar events: tasks + lectures/submissions/exams from subjects */
  Y.eventsOn = function (dateStr) {
    var out = [];
    db().tasks.forEach(function (t) {
      if (t.date === dateStr) out.push({ type: 'task', title: t.title, time: t.time, done: t.done, id: t.id });
    });
    var dow = new Date(dateStr + 'T12:00:00').getDay();
    db().pages.forEach(function (pg) {
      if (!pg.items) return;
      (pg.items.lectures || []).forEach(function (lec) {
        var hit = lec.repeatWeekly
          ? (lec.date && dateStr >= lec.date && new Date(lec.date + 'T12:00:00').getDay() === dow)
          : lec.date === dateStr;
        if (hit) out.push({ type: 'lec', title: lec.title + ' — ' + pg.title, time: lec.time, pageId: pg.id });
      });
      (pg.items.submissions || []).forEach(function (s) {
        if (s.date === dateStr) out.push({ type: 'sub', title: s.title + ' — ' + pg.title, time: s.time, pageId: pg.id });
      });
      (pg.items.exams || []).forEach(function (s) {
        if (s.date === dateStr) out.push({ type: 'exam', title: s.title + ' — ' + pg.title, time: s.time, pageId: pg.id });
      });
    });
    return out.sort(function (a, b) { return (a.time || '99').localeCompare(b.time || '99'); });
  };

  /* ---------- HOME / My Day ---------- */
  Y.pages.home = {
    icon: '☀️', title: function () { return Y.t('home'); },
    render: function (el) {
      var today = Y.todayStr();
      var tasks = Y.tasksOn(today);
      var top3 = db().top3[today] || [];
      var doneTop = top3.filter(function (x) { return x.done; }).length;
      var hour = new Date().getHours();
      var greet = hour < 12 ? Y.L('صباح الخير يا محمد 🌤️', 'Good morning, Mohamed 🌤️')
        : hour < 18 ? Y.L('نهارك سعيد يا محمد ☀️', 'Good afternoon, Mohamed ☀️')
        : Y.L('مساء الخير يا محمد 🌙', 'Good evening, Mohamed 🌙');
      el.innerHTML =
        '<div class="hero"><h2>' + greet + '</h2>' +
        '<div class="muted">' + Y.fmtDate(today) + ' · ' + Y.hijriDate() + '</div>' +
        '<div id="homeWeather" style="margin-top:8px">🌡️ ' + Y.t('loading') + '</div>' +
        '<div id="homePrayer" style="margin-top:4px">🕌 ' + Y.t('loading') + '</div></div>' +
        '<div class="card"><div class="spread"><h2>⭐ ' + Y.L('أهم 3 حاجات النهاردة', "Today's top 3") + '</h2>' +
        '<span class="chip">' + doneTop + '/3</span></div><div id="top3Box"></div></div>' +
        '<div class="card"><div class="spread"><h2>🗓️ ' + Y.L('مواعيد وتاسكات النهاردة', "Today's schedule") + '</h2>' +
        '<button class="btn small" id="addTaskBtn">+ ' + Y.t('add') + '</button></div>' +
        (tasks.length ? tasks.map(function (t) { return Y.taskItemHtml(t); }).join('')
          : Y.empty('🌿', Y.L('يومك فاضي النهاردة — ضيف أول حاجة بالزرار +', 'Your day is clear — add something with +'))) +
        '</div>' +
        '<div class="grid c3" id="homeStats"></div>';
      Y.bindTaskItems(el);
      el.querySelector('#addTaskBtn').onclick = function () { Y.taskForm(null); };
      /* top 3 */
      var box = el.querySelector('#top3Box');
      function drawTop3() {
        var items = db().top3[today] || [];
        box.innerHTML = items.map(function (x, i) {
          return '<div class="item' + (x.done ? ' done' : '') + '"><button class="check' + (x.done ? ' on' : '') + '" data-top="' + i + '">' + (x.done ? '✓' : '') + '</button>' +
            '<div class="grow"><div class="title">' + Y.esc(x.text) + '</div></div>' +
            '<button class="iconBtn" data-topdel="' + i + '">🗑️</button></div>';
        }).join('') +
        (items.length < 3
          ? '<div class="row" style="margin-top:10px"><input id="topInput" placeholder="' + Y.L('اكتب حاجة مهمة لليوم…', 'One important thing…') + '" style="flex:1">' +
            '<button class="btn small" id="topAdd">' + Y.t('add') + '</button></div>'
          : '<p class="muted">' + Y.L('خلصت ' + items.filter(function (x) { return x.done; }).length + ' من 3 — ', 'Done ' + items.filter(function (x) { return x.done; }).length + ' of 3 — ') +
            (items.every(function (x) { return x.done; }) ? Y.L('يوم عظيم! 🎉', 'Great day! 🎉') : Y.L('كمّل، انت قدّها 💪', 'Keep going 💪')) + '</p>');
        box.querySelectorAll('[data-top]').forEach(function (b) {
          b.onclick = function () { items[+b.dataset.top].done = !items[+b.dataset.top].done; Y.save(); Y.rerender(); };
        });
        box.querySelectorAll('[data-topdel]').forEach(function (b) {
          b.onclick = function () { items.splice(+b.dataset.topdel, 1); Y.save(); Y.rerender(); };
        });
        var addBtn = box.querySelector('#topAdd');
        if (addBtn) addBtn.onclick = function () {
          var v = box.querySelector('#topInput').value.trim(); if (!v) return;
          if (!db().top3[today]) db().top3[today] = [];
          db().top3[today].push({ text: v, done: false }); Y.save(); Y.rerender();
        };
      }
      drawTop3();
      /* quick stats */
      var habitsDone = db().habits.filter(function (h) { return h.log && h.log[today]; }).length;
      var spentToday = db().expenses.filter(function (e) { return e.date === today; })
        .reduce(function (s, e) { return s + (+e.amount || 0); }, 0);
      var prayersDone = Object.keys(db().prayerLog[today] || {}).filter(function (k) { return db().prayerLog[today][k]; }).length;
      el.querySelector('#homeStats').innerHTML =
        '<div class="card stat"><div class="num">' + tasks.filter(function (t) { return t.done; }).length + '/' + tasks.length + '</div><div class="lbl">' + Y.L('مهام خلصت', 'Tasks done') + '</div></div>' +
        '<div class="card stat"><div class="num">' + habitsDone + '/' + db().habits.length + '</div><div class="lbl">' + Y.L('عادات النهاردة', 'Habits today') + '</div></div>' +
        '<div class="card stat"><div class="num">' + prayersDone + '/5</div><div class="lbl">' + Y.L('صلوات', 'Prayers') + '</div></div>' +
        '<div class="card stat"><div class="num">' + Y.fmtMoney(spentToday) + '</div><div class="lbl">' + Y.L('مصاريف النهاردة', 'Spent today') + '</div></div>';
      Y.getWeather().then(function (w) {
        var n = el.querySelector('#homeWeather'); if (n) n.textContent = '🌡️ ' + Y.weatherText(w);
      });
      Y.getPrayerTimes().then(function (p) {
        var n = el.querySelector('#homePrayer'); if (!n) return;
        if (!p) { n.textContent = '🕌 ' + Y.L('فعّل الموقع أو اكتب مدينتك في الإعدادات لمواعيد الصلاة', 'Enable location or set your city in Settings for prayer times'); return; }
        var nx = Y.nextPrayer(p.times);
        n.textContent = '🕌 ' + Y.L('الصلاة الجاية: ', 'Next prayer: ') + nx.name + ' ' + Y.fmtTime(nx.time) + ' (' + Y.countdownText(nx.time, nx.tomorrow) + ')';
      });
    }
  };

  /* ---------- TASKS page ---------- */
  Y.pages.tasks = {
    icon: '✅', title: function () { return Y.t('tasks'); },
    render: function (el) {
      var filter = Y.route.params.filter || 'upcoming';
      var today = Y.todayStr();
      var all = db().tasks.slice().sort(Y.taskSort);
      var list = all.filter(function (t) {
        if (filter === 'today') return t.date === today;
        if (filter === 'done') return t.done;
        if (filter === 'overdue') return !t.done && t.date && t.date < today;
        return !t.done && (!t.date || t.date >= today);
      });
      el.innerHTML = '<h1 class="pageTitle">✅ ' + Y.t('tasks') + '</h1>' +
        '<p class="sub">' + Y.L('مهام ومواعيد بأولويات وتذكير تختاره بنفسك', 'Tasks & appointments with priorities and your own reminders') + '</p>' +
        '<div class="spread" style="margin-bottom:14px"><div class="seg">' +
        [['upcoming', Y.L('الجاية', 'Upcoming')], ['today', Y.t('today')], ['overdue', Y.L('فاتت', 'Overdue')], ['done', Y.L('خلصت', 'Done')]]
          .map(function (f) { return '<button data-f="' + f[0] + '" class="' + (filter === f[0] ? 'active' : '') + '">' + f[1] + '</button>'; }).join('') +
        '</div><button class="btn" id="addBtn">+ ' + Y.t('add') + '</button></div>' +
        '<div class="card">' + (list.length ? list.map(function (t) { return Y.taskItemHtml(t, true); }).join('')
          : Y.empty('✅', Y.L('مفيش حاجة هنا', 'Nothing here'))) + '</div>';
      el.querySelectorAll('[data-f]').forEach(function (b) {
        b.onclick = function () { Y.go('tasks', { filter: b.dataset.f }); };
      });
      el.querySelector('#addBtn').onclick = function () { Y.taskForm(null); };
      Y.bindTaskItems(el);
    }
  };

  /* ---------- CALENDAR ---------- */
  Y.pages.calendar = {
    icon: '🗓️', title: function () { return Y.t('calendar'); },
    render: function (el) {
      var view = Y.route.params.view || 'month';
      var cursor = Y.route.params.cursor || Y.todayStr();
      var calType = db().settings.calendarType;
      var cur = new Date(cursor + 'T12:00:00');
      function dayCell(dateStr, dim) {
        var evs = Y.eventsOn(dateStr);
        var d = new Date(dateStr + 'T12:00:00');
        var label = calType === 'hijri'
          ? (Y.hijriParts(d) ? Y.hijriParts(d).day : d.getDate())
          : d.getDate();
        return '<button class="calDay' + (dateStr === Y.todayStr() ? ' today' : '') + (dim ? ' dim' : '') + '" data-day="' + dateStr + '">' +
          '<b>' + label + '</b>' +
          (calType === 'hijri' ? '<div class="muted" style="font-size:10px">' + d.getDate() + '/' + (d.getMonth() + 1) + '</div>' : '') +
          '<div class="dots">' + evs.slice(0, 6).map(function (e) {
            return '<span class="dot ' + (e.type === 'lec' ? 'lec' : e.type === 'sub' ? 'sub' : e.type === 'exam' ? 'exam' : 'task') + '"></span>';
          }).join('') + '</div>' +
          (view === 'week' ? evs.map(function (e) {
            return '<div class="muted" style="font-size:11px">' + (e.time ? Y.fmtTime(e.time) + ' ' : '') + Y.esc(e.title) + '</div>';
          }).join('') : '') + '</button>';
      }
      var title, grid = '';
      var dayNames = Y.lang === 'ar' ? ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']
        : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      if (view === 'month') {
        var first = new Date(cur.getFullYear(), cur.getMonth(), 1);
        title = calType === 'hijri' ? Y.hijriDate(cur)
          : new Intl.DateTimeFormat(Y.lang === 'ar' ? 'ar-EG' : 'en-GB', { month: 'long', year: 'numeric' }).format(cur);
        var start = new Date(first); start.setDate(1 - first.getDay());
        grid = dayNames.map(function (n) { return '<div class="calHead">' + n + '</div>'; }).join('');
        for (var i = 0; i < 42; i++) {
          var d = new Date(start); d.setDate(start.getDate() + i);
          grid += dayCell(Y.todayStr(d), d.getMonth() !== cur.getMonth());
        }
      } else {
        var sunday = new Date(cur); sunday.setDate(cur.getDate() - cur.getDay());
        title = Y.L('أسبوع ', 'Week of ') + Y.fmtDate(Y.todayStr(sunday));
        grid = dayNames.map(function (n) { return '<div class="calHead">' + n + '</div>'; }).join('');
        for (var j = 0; j < 7; j++) {
          var dd = new Date(sunday); dd.setDate(sunday.getDate() + j);
          grid += dayCell(Y.todayStr(dd), false);
        }
      }
      el.innerHTML = '<h1 class="pageTitle">🗓️ ' + Y.t('calendar') + '</h1>' +
        '<div class="spread" style="margin:10px 0 14px">' +
        '<div class="row"><button class="btn ghost small" id="prevBtn">‹</button><b>' + Y.esc(title) + '</b><button class="btn ghost small" id="nextBtn">›</button>' +
        '<button class="btn ghost small" id="todayBtn">' + Y.t('today') + '</button></div>' +
        '<div class="row"><div class="seg">' +
        '<button data-v="week" class="' + (view === 'week' ? 'active' : '') + '">' + Y.L('أسبوع', 'Week') + '</button>' +
        '<button data-v="month" class="' + (view === 'month' ? 'active' : '') + '">' + Y.L('شهر', 'Month') + '</button></div>' +
        '<div class="seg"><button data-c="gregorian" class="' + (calType === 'gregorian' ? 'active' : '') + '">' + Y.L('ميلادي', 'Gregorian') + '</button>' +
        '<button data-c="hijri" class="' + (calType === 'hijri' ? 'active' : '') + '">' + Y.L('هجري', 'Hijri') + '</button></div></div></div>' +
        '<div class="calGrid">' + grid + '</div>' +
        '<p class="muted" style="margin-top:12px"><span class="dot lec" style="display:inline-block"></span> ' + Y.L('محاضرة', 'Lecture') +
        ' · <span class="dot sub" style="display:inline-block"></span> ' + Y.L('تسليم', 'Submission') +
        ' · <span class="dot exam" style="display:inline-block"></span> ' + Y.L('امتحان', 'Exam') +
        ' · <span class="dot task" style="display:inline-block"></span> ' + Y.L('مهمة/معاد', 'Task') + '</p>' +
        '<div id="dayDetail"></div>';
      function shift(n) {
        var d = new Date(cursor + 'T12:00:00');
        if (view === 'month') d.setMonth(d.getMonth() + n); else d.setDate(d.getDate() + 7 * n);
        Y.go('calendar', { view: view, cursor: Y.todayStr(d) });
      }
      el.querySelector('#prevBtn').onclick = function () { shift(-1); };
      el.querySelector('#nextBtn').onclick = function () { shift(1); };
      el.querySelector('#todayBtn').onclick = function () { Y.go('calendar', { view: view, cursor: Y.todayStr() }); };
      el.querySelectorAll('[data-v]').forEach(function (b) { b.onclick = function () { Y.go('calendar', { view: b.dataset.v, cursor: cursor }); }; });
      el.querySelectorAll('[data-c]').forEach(function (b) {
        b.onclick = function () { db().settings.calendarType = b.dataset.c; Y.save(); Y.rerender(); };
      });
      el.querySelectorAll('[data-day]').forEach(function (b) {
        b.onclick = function () {
          var dateStr = b.dataset.day, evs = Y.eventsOn(dateStr);
          var icons = { lec: '🎓', sub: '📥', exam: '📝', task: '✅' };
          el.querySelector('#dayDetail').innerHTML = '<div class="card"><div class="spread"><h2>' + Y.fmtDate(dateStr) +
            ' <span class="muted" style="font-size:13px">' + Y.hijriDate(new Date(dateStr + 'T12:00:00')) + '</span></h2>' +
            '<button class="btn small" id="addDay">+ ' + Y.t('add') + '</button></div>' +
            (evs.length ? evs.map(function (e) {
              return '<div class="item"><span style="font-size:19px">' + icons[e.type] + '</span><div class="grow"><div class="title">' +
                Y.esc(e.title) + '</div><div class="muted">' + (e.time ? '🕐 ' + Y.fmtTime(e.time) : Y.L('طول اليوم', 'All day')) + '</div></div></div>';
            }).join('') : Y.empty('🌿', Y.L('اليوم ده فاضي', 'This day is clear'))) + '</div>';
          el.querySelector('#addDay').onclick = function () { Y.taskForm(null, { date: dateStr }); };
          el.querySelector('#dayDetail').scrollIntoView({ behavior: 'smooth' });
        };
      });
    }
  };

  /* ---------- SEARCH ---------- */
  Y.pages.search = {
    icon: '🔍', title: function () { return Y.t('search'); },
    render: function (el) {
      el.innerHTML = '<h1 class="pageTitle">🔍 ' + Y.t('search') + '</h1>' +
        '<input id="q" placeholder="' + Y.t('searchPh') + '" style="font-size:17px;padding:14px">' +
        '<div id="results" style="margin-top:16px"></div>';
      var input = el.querySelector('#q'), out = el.querySelector('#results');
      setTimeout(function () { input.focus(); }, 60);
      function run() {
        var q = (input.value || '').trim().toLowerCase();
        if (!q) { out.innerHTML = Y.empty('🔍', Y.L('اكتب كلمة وهدوّر في كل حاجة: مهام، ملاحظات، مصاريف، صفحات، كتب، روابط', 'Type a word to search tasks, notes, expenses, pages, books, links')); return; }
        var has = function (s) { return String(s || '').toLowerCase().indexOf(q) >= 0; };
        var groups = [];
        var tasks = db().tasks.filter(function (t) { return has(t.title) || has(t.notes); });
        if (tasks.length) groups.push({ t: '✅ ' + Y.t('tasks'), html: tasks.map(function (t) { return Y.taskItemHtml(t, true); }).join('') });
        var notes = db().notes.filter(function (n) { return has(n.title) || has(n.body); });
        if (notes.length) groups.push({ t: '📝 ' + Y.t('notes'), html: notes.map(function (n) {
          return '<div class="item"><div class="grow"><div class="title">' + Y.esc(n.title) + '</div><div class="muted">' + Y.esc((n.body || '').slice(0, 90)) + '</div></div><button class="btn ghost small" data-goto="notes">' + Y.L('افتح', 'Open') + '</button></div>';
        }).join('') });
        var exps = db().expenses.filter(function (e) { return has(e.title) || has(e.category); });
        if (exps.length) groups.push({ t: '💰 ' + Y.t('expenses'), html: exps.map(function (e) {
          return '<div class="item"><div class="grow"><div class="title">' + Y.esc(e.title) + '</div><div class="muted">' + Y.fmtDate(e.date) + ' · ' + Y.esc(e.category) + '</div></div><b>' + Y.fmtMoney(e.amount) + '</b></div>';
        }).join('') });
        var pages = db().pages.filter(function (p) { return has(p.title) || has(p.body); });
        if (pages.length) groups.push({ t: '🗂️ ' + Y.t('pages'), html: pages.map(function (p) {
          return '<div class="item"><div class="grow"><div class="title">' + Y.esc(p.title) + '</div></div><button class="btn ghost small" data-page="' + p.id + '">' + Y.L('افتح', 'Open') + '</button></div>';
        }).join('') });
        var books = db().books.filter(function (b) { return has(b.title) || has(b.author); });
        if (books.length) groups.push({ t: '📚 ' + Y.t('books'), html: books.map(function (b) {
          return '<div class="item"><div class="grow"><div class="title">' + Y.esc(b.title) + '</div><div class="muted">' + Y.esc(b.author || '') + '</div></div><button class="btn ghost small" data-goto="books">' + Y.L('افتح', 'Open') + '</button></div>';
        }).join('') });
        var links = db().links.filter(function (l) { return has(l.title) || has(l.url) || has(l.category); });
        if (links.length) groups.push({ t: '🔗 ' + Y.t('links'), html: links.map(function (l) {
          return '<div class="item"><div class="grow"><div class="title">' + Y.esc(l.title) + '</div><div class="muted">' + Y.esc(l.url) + '</div></div><a class="btn ghost small" href="' + Y.esc(l.url) + '" target="_blank" rel="noopener">' + Y.L('افتح', 'Open') + '</a></div>';
        }).join('') });
        out.innerHTML = groups.length
          ? groups.map(function (g) { return '<div class="card"><h3>' + g.t + '</h3>' + g.html + '</div>'; }).join('')
          : Y.empty('🤷', Y.L('ملقيتش حاجة فيها «' + q + '»', 'No results for “' + q + '”'));
        Y.bindTaskItems(out);
        out.querySelectorAll('[data-goto]').forEach(function (b) { b.onclick = function () { Y.go(b.dataset.goto); }; });
        out.querySelectorAll('[data-page]').forEach(function (b) { b.onclick = function () { Y.go('pages', { id: b.dataset.page }); }; });
      }
      input.addEventListener('input', run); run();
    }
  };

  /* ---------- SUMMARIES ---------- */
  Y.morningText = function () {
    var today = Y.todayStr(), tasks = Y.tasksOn(today);
    var lines = ['☀️ ' + Y.L('ملخص الصبح — ', 'Morning summary — ') + Y.fmtDate(today)];
    var w = db().cache.weather; if (w) lines.push('🌡️ ' + Y.weatherText(w));
    if (tasks.length) {
      lines.push(Y.L('يومك النهاردة:', 'Your day:'));
      tasks.forEach(function (t) { lines.push('• ' + (t.time ? Y.fmtTime(t.time) + ' ' : '') + t.title); });
    } else lines.push(Y.L('يومك فاضي النهاردة 🌿', 'Your day is clear 🌿'));
    var top3 = db().top3[today] || [];
    lines.push(top3.length
      ? '⭐ ' + Y.L('أهم 3: ', 'Top 3: ') + top3.map(function (x) { return x.text; }).join('، ')
      : '⭐ ' + Y.L('لسه مخترتش أهم 3 حاجات لليوم — اختارهم من صفحة يومي', "You haven't picked today's top 3 yet"));
    return lines.join('\n');
  };
  Y.eveningText = function () {
    var today = Y.todayStr(), tomorrow = Y.addDays(today, 1);
    var tasks = Y.tasksOn(today);
    var done = tasks.filter(function (t) { return t.done; }), missed = tasks.filter(function (t) { return !t.done; });
    var top3 = db().top3[today] || [];
    var studyMin = db().studySessions.filter(function (s) { return s.date === today; })
      .reduce(function (a, s) { return a + (s.minutes || 0); }, 0);
    var prayers = Object.keys(db().prayerLog[today] || {}).filter(function (k) { return db().prayerLog[today][k]; }).length;
    var lines = ['🌙 ' + Y.L('ملخص آخر اليوم — ', 'Evening summary — ') + Y.fmtDate(today)];
    lines.push('✅ ' + Y.L('خلّصت: ', 'Done: ') + (done.length ? done.map(function (t) { return t.title; }).join('، ') : Y.L('—', '—')));
    lines.push('⏳ ' + Y.L('لسه/فاتك: ', 'Missed: ') + (missed.length ? missed.map(function (t) { return t.title; }).join('، ') : Y.L('مفيش، برافو! 🎉', 'None, well done! 🎉')));
    if (top3.length) lines.push('⭐ ' + Y.L('أهم 3: خلّصت ', 'Top 3: done ') + top3.filter(function (x) { return x.done; }).length + '/3');
    if (studyMin) lines.push('📚 ' + Y.L('ذاكرت ', 'Studied ') + Math.floor(studyMin / 60) + Y.L(' س ', 'h ') + (studyMin % 60) + Y.L(' د', 'm'));
    lines.push('🕌 ' + Y.L('صليت ', 'Prayed ') + prayers + '/5');
    var tm = Y.tasksOn(tomorrow);
    lines.push('🌅 ' + Y.L('بكره: ', 'Tomorrow: ') + (tm.length
      ? tm.map(function (t) { return (t.time ? Y.fmtTime(t.time) + ' ' : '') + t.title; }).join('، ')
      : Y.L('يوم فاضي', 'a clear day')));
    return lines.join('\n');
  };
  Y.pages.summaries = {
    icon: '🌅', title: function () { return Y.t('summaries'); },
    render: function (el) {
      var s = db().settings;
      el.innerHTML = '<h1 class="pageTitle">🌅 ' + Y.t('summaries') + '</h1>' +
        '<p class="sub">' + Y.L('بيوصلوك كإشعار في الوقت اللي تختاره، وتقدر تقراهم هنا أي وقت', 'Delivered as notifications at your chosen times; readable here anytime') + '</p>' +
        '<div class="card"><div class="spread"><h2>☀️ ' + Y.L('ملخص الصبح', 'Morning summary') + '</h2>' +
        '<span class="chip">' + Y.fmtTime(s.morningTime) + '</span></div>' +
        '<pre style="white-space:pre-wrap;font-family:inherit;margin:0">' + Y.esc(Y.morningText()) + '</pre></div>' +
        '<div class="card"><div class="spread"><h2>🌙 ' + Y.L('ملخص آخر اليوم', 'Evening summary') + '</h2>' +
        '<span class="chip">' + Y.fmtTime(s.eveningTime) + '</span></div>' +
        '<pre style="white-space:pre-wrap;font-family:inherit;margin:0">' + Y.esc(Y.eveningText()) + '</pre></div>' +
        '<div class="card"><h3>⏰ ' + Y.L('أوقات الملخصات', 'Summary times') + '</h3>' +
        '<div class="grid c2"><div><label>' + Y.L('ملخص الصبح', 'Morning') + '</label><input type="time" id="mTime" value="' + s.morningTime + '"></div>' +
        '<div><label>' + Y.L('ملخص آخر اليوم', 'Evening') + '</label><input type="time" id="eTime" value="' + s.eveningTime + '"></div></div>' +
        '<button class="btn" id="saveTimes" style="margin-top:14px">' + Y.t('save') + '</button> ' +
        '<button class="btn ghost" id="testNotif">' + Y.L('جرّب إشعار', 'Test notification') + '</button></div>';
      el.querySelector('#saveTimes').onclick = function () {
        s.morningTime = el.querySelector('#mTime').value || '10:00';
        s.eveningTime = el.querySelector('#eTime').value || '22:00';
        Y.save(); Y.toast(Y.t('saved')); Y.rerender();
      };
      el.querySelector('#testNotif').onclick = function () {
        Y.requestNotifyPermission().then(function () {
          Y.showNotification('☀️ ' + Y.L('ملخص الصبح', 'Morning summary'), Y.morningText().split('\n').slice(1, 3).join(' · '), 'test');
        });
      };
      Y.getWeather().then(function () { /* refresh cache for text */ });
    }
  };

  /* ---------- WEEKLY REPORT ---------- */
  Y.pages.report = {
    icon: '📊', title: function () { return Y.t('report'); },
    render: function (el) {
      var today = Y.todayStr(), days = [];
      for (var i = 6; i >= 0; i--) days.push(Y.addDays(today, -i));
      var weekTasks = db().tasks.filter(function (t) { return days.indexOf(t.date) >= 0; });
      var doneTasks = weekTasks.filter(function (t) { return t.done; });
      var pct = weekTasks.length ? Math.round(doneTasks.length / weekTasks.length * 100) : 0;
      var studyBySubject = {};
      db().studySessions.filter(function (s) { return days.indexOf(s.date) >= 0; }).forEach(function (s) {
        studyBySubject[s.subjectTitle || '—'] = (studyBySubject[s.subjectTitle || '—'] || 0) + (s.minutes || 0);
      });
      var weekExp = db().expenses.filter(function (e) { return days.indexOf(e.date) >= 0; });
      var expTotal = weekExp.reduce(function (a, e) { return a + (+e.amount || 0); }, 0);
      var expByCat = {};
      weekExp.forEach(function (e) { expByCat[e.category] = (expByCat[e.category] || 0) + (+e.amount || 0); });
      var maxCat = Math.max.apply(null, Object.values(expByCat).concat([1]));
      var prayers = days.reduce(function (a, d) {
        return a + Object.keys(db().prayerLog[d] || {}).filter(function (k) { return db().prayerLog[d][k]; }).length;
      }, 0);
      var top3Total = 0, top3Done = 0;
      days.forEach(function (d) {
        (db().top3[d] || []).forEach(function (x) { top3Total++; if (x.done) top3Done++; });
      });
      var sleepWeek = db().sleep.filter(function (s) { return days.indexOf(s.date) >= 0; });
      var avgSleep = sleepWeek.length ? (sleepWeek.reduce(function (a, s) { return a + (+s.hours || 0); }, 0) / sleepWeek.length).toFixed(1) : '—';
      var waterTotal = days.reduce(function (a, d) { return a + (db().water[d] || 0); }, 0);
      var exCount = db().exercise.filter(function (e) { return days.indexOf(e.date) >= 0; }).length;
      function bars(obj, fmt) {
        var keys = Object.keys(obj);
        if (!keys.length) return '<p class="muted">' + Y.t('empty') + '</p>';
        var max = Math.max.apply(null, keys.map(function (k) { return obj[k]; }).concat([1]));
        return '<div class="bars">' + keys.map(function (k) {
          return '<div class="bar"><span>' + fmt(obj[k]) + '</span><i style="height:' + Math.max(4, obj[k] / max * 80) + 'px"></i><span>' + Y.esc(k) + '</span></div>';
        }).join('') + '</div>';
      }
      el.innerHTML = '<h1 class="pageTitle">📊 ' + Y.t('report') + '</h1>' +
        '<p class="sub">' + Y.fmtDate(days[0]) + ' ← ' + Y.fmtDate(today) + '</p>' +
        '<div class="grid c3">' +
        '<div class="card stat"><div class="num">' + pct + '%</div><div class="lbl">' + Y.L('إنجاز المهام', 'Task completion') + ' (' + doneTasks.length + '/' + weekTasks.length + ')</div></div>' +
        '<div class="card stat"><div class="num">' + prayers + '/35</div><div class="lbl">' + Y.L('صلوات الأسبوع', 'Prayers this week') + '</div></div>' +
        '<div class="card stat"><div class="num">' + (Object.values(studyBySubject).reduce(function(a,b){return a+b;},0)/60).toFixed(1) + '</div><div class="lbl">' + Y.L('ساعات مذاكرة الأسبوع', 'Study hours this week') + '</div></div></div>' +
        '<div class="card"><h3>📚 ' + Y.L('ساعات المذاكرة لكل مادة', 'Study hours per subject') + '</h3>' +
        bars(studyBySubject, function (m) { return (m / 60).toFixed(1) + Y.L('س', 'h'); }) + '</div>' +
        '<div class="card"><h3>💰 ' + Y.L('مصاريف الأسبوع: ', 'Week expenses: ') + Y.fmtMoney(expTotal) + '</h3>' +
        bars(expByCat, function (v) { return Math.round(v); }) + '</div>' +
        '<div class="card"><h3>🔥 ' + Y.L('العادات والسلاسل', 'Habits & streaks') + '</h3>' +
        (db().habits.length ? db().habits.map(function (h) {
          var cnt = days.filter(function (d) { return h.log && h.log[d]; }).length;
          return '<div class="item"><div class="grow"><div class="title">' + Y.esc(h.title) + '</div>' +
            '<div class="progress" style="margin-top:6px"><i style="width:' + (cnt / 7 * 100) + '%"></i></div></div>' +
            '<span class="chip">🔥 ' + Y.habitStreak(h) + '</span><span class="chip">' + cnt + '/7</span></div>';
        }).join('') : Y.empty('🔥')) + '</div>' +
        '<div class="card"><h3>🏃 ' + Y.L('الصحة', 'Health') + '</h3><div class="grid c3">' +
        '<div class="stat"><div class="num">' + avgSleep + '</div><div class="lbl">' + Y.L('متوسط النوم (ساعة)', 'Avg sleep (h)') + '</div></div>' +
        '<div class="stat"><div class="num">' + waterTotal + '</div><div class="lbl">' + Y.L('كوبايات مية', 'Glasses of water') + '</div></div>' +
        '<div class="stat"><div class="num">' + exCount + '</div><div class="lbl">' + Y.L('مرات رياضة/جيم', 'Workouts') + '</div></div></div></div>' +
        '<button class="btn ghost" onclick="window.print()">🖨️ ' + Y.L('طباعة / PDF', 'Print / PDF') + '</button>';
    }
  };
})();
/* Youmy settings, backup/export (Gmail/Firebase sync lives in js/cloud-sync.js) */
(function () {
  'use strict';
  var db = function () { return Y.db; };

  Y.pages.settings = {
    icon: '⚙️', title: function () { return Y.t('settings'); },
    render: function (el) {
      var s = db().settings;
      el.innerHTML = '<h1 class="pageTitle">⚙️ ' + Y.t('settings') + '</h1>' +
        '<div class="card"><h3>🎨 ' + Y.L('المظهر واللغة', 'Appearance & language') + '</h3>' +
        '<label>' + Y.L('الثيم', 'Theme') + '</label><div class="seg" id="themeSeg">' +
        [['white', '⚪ ' + Y.L('أبيض', 'White')], ['sand', '🏜️ ' + Y.L('رمال هادي', 'Calm Sand')], ['black', '⚫ ' + Y.L('أسود', 'Black')], ['dusk', '🌆 ' + Y.L('غسق هادي', 'Calm Dusk')], ['neon', '💜 ' + Y.L('نيون', 'Neon')]]
          .map(function (t) { return '<button data-th="' + t[0] + '" class="' + (s.theme === t[0] ? 'active' : '') + '">' + t[1] + '</button>'; }).join('') + '</div>' +
        '<label style="margin-top:14px">' + Y.L('اللغة', 'Language') + '</label><div class="seg" id="langSeg">' +
        '<button data-lg="ar" class="' + (Y.lang === 'ar' ? 'active' : '') + '">العربية</button>' +
        '<button data-lg="en" class="' + (Y.lang === 'en' ? 'active' : '') + '">English</button></div>' +
        '<label style="margin-top:14px">' + Y.L('التقويم', 'Calendar') + '</label><div class="seg" id="calSeg">' +
        '<button data-cal="gregorian" class="' + (s.calendarType === 'gregorian' ? 'active' : '') + '">' + Y.L('ميلادي', 'Gregorian') + '</button>' +
        '<button data-cal="hijri" class="' + (s.calendarType === 'hijri' ? 'active' : '') + '">' + Y.L('هجري', 'Hijri') + '</button></div></div>' +

        '<div class="card"><h3>🔐 ' + Y.L('القفل والأمان', 'Lock & security') + '</h3>' +
        '<div class="row"><button class="btn ghost" id="changePin">' + Y.L('تغيير الرقم السري PIN', 'Change PIN') + '</button>' +
        '<button class="btn ghost" id="lockNow">🔒 ' + Y.L('اقفل دلوقتي', 'Lock now') + '</button></div>' +
        '<p class="muted">' + Y.L('على التليفون اختار طريقة الفتح اللي تعجبك — واحدة أو الاتنين مع بعض، والرقم السري شغال دايمًا.', 'On your phone pick how to unlock — one method or both; the PIN always works.') + '</p>' +
        '<label class="row" style="font-size:15px;color:var(--text)"><input type="checkbox" id="lockFingerprint" style="width:auto" ' + (s.lockFingerprint !== false ? 'checked' : '') + '> 👆 ' + Y.L('فتح بالبصمة', 'Fingerprint unlock') + '</label>' +
        '<label class="row" style="font-size:15px;color:var(--text)"><input type="checkbox" id="lockFace" style="width:auto" ' + (s.lockFace ? 'checked' : '') + '> 🙂 ' + Y.L('فتح بالوجه', 'Face unlock') + '</label>' +
        '<p class="muted">' + Y.L('الوجه بيشتغل لو تليفونك بيدعمه ومسجل وشك في إعدادات التليفون.', 'Face unlock needs a phone that supports it with your face enrolled in phone settings.') + '</p></div>' +

        '<div class="card"><h3>🔔 ' + Y.L('الإشعارات والملخصات', 'Notifications & summaries') + '</h3>' +
        '<div class="grid c2"><div><label>' + Y.L('ملخص الصبح', 'Morning summary') + '</label><input type="time" id="mTime" value="' + s.morningTime + '"></div>' +
        '<div><label>' + Y.L('ملخص آخر اليوم', 'Evening summary') + '</label><input type="time" id="eTime" value="' + s.eveningTime + '"></div></div>' +
        '<label class="row" style="font-size:15px;color:var(--text);margin-top:12px"><input type="checkbox" id="prayerNotify" style="width:auto" ' + (s.prayerNotify ? 'checked' : '') + '> ' + Y.L('إشعار عند كل صلاة', 'Notify at each prayer') + '</label>' +
        '<label class="row" style="font-size:15px;color:var(--text)"><input type="checkbox" id="adhan" style="width:auto" ' + (s.adhan ? 'checked' : '') + '> ' + Y.L('تشغيل الأذان مع إشعار الصلاة', 'Play adhan with prayer notification') + '</label>' +
        '<label>' + Y.L('رابط صوت أذان (اختياري — لو فاضي هنستخدم تنبيه صوتي)', 'Adhan audio URL (optional)') + '</label>' +
        '<input id="adhanUrl" dir="ltr" placeholder="https://…" value="' + Y.esc(s.adhanUrl) + '">' +
        '<div class="row" style="margin-top:14px"><button class="btn" id="saveNotif">' + Y.t('save') + '</button>' +
        '<button class="btn ghost" id="askPerm">' + Y.L('تفعيل إشعارات المتصفح', 'Enable browser notifications') + '</button></div></div>' +

        '<div class="card"><h3>📍 ' + Y.L('المكان (للطقس ومواعيد الصلاة)', 'Location (weather & prayer times)') + '</h3>' +
        '<p class="muted">' + (s.lat != null
          ? Y.L('الموقع متسجل: ', 'Saved location: ') + s.lat.toFixed(3) + ', ' + s.lon.toFixed(3)
          : Y.L('الموقع مش متسجل لسه', 'Location not saved yet')) + '</p>' +
        '<div class="row"><button class="btn ghost" id="geoBtn">' + Y.L('استخدم موقعي الحالي', 'Use my location') + '</button></div>' +
        '<label>' + Y.L('أو اكتب المدينة يدويًا (مثال: Cairo أو القاهرة, Egypt)', 'Or type your city (e.g. Cairo, Egypt)') + '</label>' +
        '<input id="cityInput" value="' + Y.esc(s.city) + '">' +
        '<button class="btn" id="saveCity" style="margin-top:12px">' + Y.t('save') + '</button></div>' +

        '<div class="card"><h3>☁️ ' + Y.L('حسابك والمزامنة', 'Your account & sync') + '</h3>' +
        '<p class="muted">' + Y.L('سجّل دخولك بالجيميل مرة واحدة، وبياناتك هتبقى واحدة على اللاب والتليفون على طول — أي تعديل هنا يوصل هناك في لحظتها.', 'Sign in with Gmail once and your data stays the same on laptop and phone — every change syncs in real time.') + '</p>' +
        '<div class="row" style="margin-top:14px;flex-wrap:wrap" id="cloudBtns"></div>' +
        '<p class="muted" id="cloudStatus"></p></div>' +

        '<div class="card"><h3>🤖 ' + Y.L('وصول الذكاء الاصطناعي', 'AI access') + '</h3>' +
        '<p class="muted">' + Y.L('تقدر تدي أي مساعد ذكاء اصطناعي تثق فيه مفتاح خاص بيه، يقرأ بياناتك أو يضيف لك مهام ومصاريف بصلاحيات انت اللي تحددها. المفتاح بيظهر مرة واحدة بس وقت إنشائه، وتقدر تلغيه في أي وقت.', 'Give an AI assistant you trust its own key to read your data or add tasks/expenses, with permissions you choose. The key is shown only once when created, and you can revoke it anytime.') + '</p>' +
        '<div id="aiBox"></div></div>' +

        '<div class="card"><h3>🔄 ' + Y.L('التحديثات', 'Updates') + '</h3>' +
        '<p class="muted">' + Y.L('نسختك الحالية: ', 'Current version: ') + '<b dir="ltr">' + Y.appVersion + '</b>' +
        (Y.updateConfigured() ? '' : '<br>' + Y.L('التحديث التلقائي هيشتغل أول ما توصل البرنامج بمستودع GitHub بتاعك (خطوة واحدة في ملف «ابدأ-من-هنا»).', 'Auto-update starts once you connect your GitHub repo (one step in the start guide).')) + '</p>' +
        '<label class="row" style="font-size:15px;color:var(--text)"><input type="checkbox" id="autoUpdate" style="width:auto" ' + (s.autoUpdate !== false ? 'checked' : '') + '> ' + Y.L('شيّك على تحديثات تلقائيًا كل ما البرنامج يفتح', 'Check for updates automatically on start') + '</label>' +
        '<div class="row" style="margin-top:12px"><button class="btn" id="checkUpdate">🔄 ' + Y.L('شيّك على تحديثات دلوقتي', 'Check for updates now') + '</button></div></div>' +

        '<div class="card"><h3>💾 ' + Y.L('النسخة الاحتياطية والتصدير', 'Backup & export') + '</h3>' +
        '<div class="row" style="flex-wrap:wrap">' +
        '<button class="btn" id="backupBtn">⬇️ ' + Y.L('تنزيل نسخة احتياطية (JSON)', 'Download backup (JSON)') + '</button>' +
        '<label class="btn ghost" style="margin:0">⬆️ ' + Y.L('استعادة نسخة', 'Restore backup') + '<input type="file" id="restoreInput" accept=".json,application/json" style="display:none"></label>' +
        '<button class="btn ghost" id="expCsv">📊 ' + Y.L('المصاريف Excel (CSV)', 'Expenses CSV') + '</button>' +
        '<button class="btn ghost" id="schedCsv">📅 ' + Y.L('الجدول Excel (CSV)', 'Schedule CSV') + '</button>' +
        '<button class="btn ghost" onclick="window.print()">🖨️ ' + Y.L('طباعة / PDF', 'Print / PDF') + '</button></div>' +
        '<p class="muted">' + Y.L('النسخة الاحتياطية فيها كل بياناتك ما عدا الملفات المرفقة الكبيرة (دي محفوظة على الجهاز).', 'Backup includes all your data except large attachments (kept on-device).') + '</p></div>' +

        '<div class="card"><h3>ℹ️ ' + Y.L('عن يومي والمصادر', 'About & sources') + '</h3>' +
        '<p class="muted" style="line-height:1.9">' +
        Y.L('نص المصحف بالرسم العثماني من مشروع تنزيل (Tanzil) كما هو دون تعديل', 'Quran text (Uthmani) from the Tanzil project, unmodified') +
        ': <a href="https://tanzil.net" target="_blank" rel="noopener">tanzil.net</a><br>' +
        Y.L('الأذكار من كتاب حصن المسلم للشيخ سعيد بن علي بن وهف القحطاني', 'Adhkar from Hisnul Muslim by Sheikh Sa\'id bin Ali bin Wahf Al-Qahtani') +
        ' (<a href="https://github.com/rn0x/Adhkar-json" target="_blank" rel="noopener">github.com/rn0x/Adhkar-json</a>)<br>' +
        Y.L('مواعيد الصلاة: Aladhan (الهيئة المصرية العامة للمساحة)', 'Prayer times: Aladhan (Egyptian General Authority)') +
        ' · <a href="https://aladhan.com" target="_blank" rel="noopener">aladhan.com</a><br>' +
        Y.L('الطقس: Open-Meteo', 'Weather: Open-Meteo') +
        ' · <a href="https://open-meteo.com" target="_blank" rel="noopener">open-meteo.com</a><br>' +
        Y.L('الكتب: Internet Archive و Open Library (مجاني وقانوني فقط)', 'Books: Internet Archive & Open Library (free & legal only)') +
        '</p></div>';

      el.querySelectorAll('#themeSeg button').forEach(function (b) {
        b.onclick = function () { s.theme = b.dataset.th; localStorage.setItem('youmy_theme', s.theme); Y.save(); Y.applyTheme(); Y.rerender(); };
      });
      el.querySelectorAll('#langSeg button').forEach(function (b) {
        b.onclick = function () { Y.setLang(b.dataset.lg); Y.rerender(); };
      });
      el.querySelectorAll('#calSeg button').forEach(function (b) {
        b.onclick = function () { s.calendarType = b.dataset.cal; Y.save(); Y.rerender(); };
      });
      el.querySelector('#lockFingerprint').onchange = function (e) {
        s.lockFingerprint = e.target.checked; Y.save(); Y.toast(Y.t('saved'));
      };
      el.querySelector('#lockFace').onchange = function (e) {
        s.lockFace = e.target.checked; Y.save(); Y.toast(Y.t('saved'));
      };
      el.querySelector('#changePin').onclick = function () { Y.changePinFlow(); };
      el.querySelector('#lockNow').onclick = function () { Y.lockApp(); };
      el.querySelector('#saveNotif').onclick = function () {
        s.morningTime = el.querySelector('#mTime').value || '10:00';
        s.eveningTime = el.querySelector('#eTime').value || '22:00';
        s.prayerNotify = el.querySelector('#prayerNotify').checked;
        s.adhan = el.querySelector('#adhan').checked;
        s.adhanUrl = el.querySelector('#adhanUrl').value.trim();
        Y.save(); Y.toast(Y.t('saved'));
      };
      el.querySelector('#askPerm').onclick = function () {
        Y.requestNotifyPermission().then(function (p) {
          Y.toast(p === 'granted' ? Y.L('الإشعارات اتفعّلت ✓', 'Notifications enabled ✓')
            : Y.L('الإشعارات مش مفعّلة من المتصفح', 'Notifications not enabled in browser'));
        });
      };
      el.querySelector('#geoBtn').onclick = function () {
        s.lat = null; s.lon = null;
        Y.getCoords().then(function (co) {
          if (co) { db().cache.prayer = null; db().cache.weather = null; Y.save(); Y.toast(Y.L('اتسجل موقعك ✓', 'Location saved ✓')); Y.rerender(); }
          else Y.toast(Y.L('معرفتش أوصل لموقعك — اكتب المدينة يدويًا', 'Could not get location — type your city'));
        });
      };
      el.querySelector('#saveCity').onclick = function () {
        s.city = el.querySelector('#cityInput').value.trim();
        s.lat = null; s.lon = null;
        db().cache.prayer = null; db().cache.weather = null; Y.save(); Y.toast(Y.t('saved'));
      };
      el.querySelector('#autoUpdate').onchange = function (e) {
        s.autoUpdate = e.target.checked; Y.save();
        Y.toast(s.autoUpdate ? Y.L('التحديث التلقائي شغال ✓', 'Auto-update on ✓')
          : Y.L('التحديث التلقائي اتقفل', 'Auto-update off'));
      };
      el.querySelector('#checkUpdate').onclick = function () {
        Y.toast(Y.L('بشيّك على تحديثات…', 'Checking for updates…'));
        Y.checkForUpdates(false);
      };
      /* backup / export */
      el.querySelector('#backupBtn').onclick = function () {
        Y.download('youmy-backup-' + Y.todayStr() + '.json', JSON.stringify(db(), null, 2), 'application/json');
      };
      el.querySelector('#restoreInput').onchange = function (e) {
        var f = e.target.files[0]; if (!f) return;
        f.text().then(function (txt) {
          try {
            var data = JSON.parse(txt);
            if (!data || data.version !== 1 || !data.settings) throw new Error('bad');
            Y.confirm(Y.L('استعادة النسخة هتستبدل بياناتك الحالية. متأكد؟', 'Restoring will replace current data. Sure?'), function () {
              Y.replaceDb(data); Y.applyTheme(); Y.toast(Y.L('تمت الاستعادة ✓', 'Restored ✓')); Y.go('home');
            });
          } catch (err) { Y.toast(Y.L('الملف ده مش نسخة يومي صالحة', 'Not a valid Youmy backup')); }
        });
      };
      el.querySelector('#expCsv').onclick = function () {
        var rows = [[Y.L('التاريخ', 'Date'), Y.L('العنوان', 'Title'), Y.L('التصنيف', 'Category'), Y.L('المبلغ', 'Amount')]];
        db().expenses.slice().sort(function (a, b) { return a.date.localeCompare(b.date); })
          .forEach(function (e) { rows.push([e.date, e.title, e.category, e.amount]); });
        Y.download('youmy-expenses.csv', Y.csv(rows), 'text/csv;charset=utf-8');
      };
      el.querySelector('#schedCsv').onclick = function () {
        var rows = [[Y.L('التاريخ', 'Date'), Y.L('الوقت', 'Time'), Y.L('العنوان', 'Title'), Y.L('النوع', 'Type'), Y.L('الحالة', 'Status')]];
        db().tasks.slice().sort(Y.taskSort).forEach(function (t) {
          rows.push([t.date, t.time, t.title, t.kind === 'appt' ? Y.L('معاد', 'Appointment') : Y.L('مهمة', 'Task'),
            t.done ? Y.L('خلصت', 'Done') : Y.L('لسه', 'Pending')]);
        });
        Y.download('youmy-schedule.csv', Y.csv(rows), 'text/csv;charset=utf-8');
      };
      /* ---------- حسابك والمزامنة + وصول الذكاء الاصطناعي ----------
         Firebase sync, one Gmail button, no keys (js/cloud-sync.js).
         The cards re-render live via Y.onCloudStatus; the subscription is
         dropped automatically once this settings page leaves the DOM. */
      var cStatus = el.querySelector('#cloudStatus');
      var cBtns = el.querySelector('#cloudBtns');
      var aiBox = el.querySelector('#aiBox');
      var aiKeys = null; /* null = not loaded yet */
      function fmtSyncTime(ts) {
        if (!ts) return '';
        var d = new Date(ts);
        return d.toLocaleDateString(Y.lang === 'ar' ? 'ar-EG' : 'en-GB') + ' ' +
          String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      }
      function copyText(text, doneMsg) {
        function fallback() {
          var ta = document.createElement('textarea');
          ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); } catch (e) {}
          ta.remove();
          Y.toast(doneMsg);
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { Y.toast(doneMsg); }, fallback);
        } else fallback();
      }
      function scopeLabel(scopes) {
        var names = { read: Y.L('قراءة', 'Read'), add: Y.L('إضافة', 'Add'), edit: Y.L('تعديل', 'Edit') };
        return (scopes || []).map(function (s) { return names[s] || s; }).join(' + ');
      }

      function renderCloud() {
        if (!document.body.contains(cBtns)) return; /* page left the DOM */
        var st = Y.cloudStatus();
        if (!st.configured) {
          cBtns.innerHTML = '<button class="btn" id="cloudSignIn">G ' +
            Y.L('سجّل دخولك بالجيميل', 'Sign in with Gmail') + '</button>';
          cStatus.textContent = Y.L('غير متصل — المزامنة لسه بتتجهز، هتشتغل قريب.', 'Not connected — sync is being set up, coming soon.');
        } else if (st.connected) {
          cBtns.innerHTML =
            '<button class="btn ghost" id="cloudSyncNow">🔄 ' + Y.L('زامن دلوقتي', 'Sync now') + '</button>' +
            '<button class="btn ghost" id="cloudSignOut">' + Y.L('تسجيل خروج', 'Sign out') + '</button>';
          cStatus.textContent = '✅ ' + Y.L('متصل', 'Connected') + (st.email ? ' · ' + st.email : '') +
            (st.isAdmin ? ' · 👑 ' + Y.L('انت الأدمن', 'You are the admin') : '') +
            (st.online ? (st.pendingSync ? ' · ' + Y.L('فيه تغييرات بتتزامن…', 'Syncing changes…') : '')
              : ' · ' + Y.L('مفيش نت دلوقتي — تغييراتك محفوظة وهتتزامن لوحدها أول ما النت يرجع', 'No internet now — your changes are saved and will sync automatically when it returns')) +
            (st.lastSyncAt ? ' · ' + Y.L('آخر مزامنة: ', 'Last sync: ') + fmtSyncTime(st.lastSyncAt) : '');
        } else {
          cBtns.innerHTML = '<button class="btn" id="cloudSignIn">G ' +
            Y.L('سجّل دخولك بالجيميل', 'Sign in with Gmail') + '</button>';
          cStatus.textContent = Y.L('غير متصل', 'Not connected');
        }
        var inBtn = el.querySelector('#cloudSignIn');
        if (inBtn) inBtn.onclick = function () {
          cStatus.textContent = Y.L('هيفتح المتصفح تسجّل دخولك بالجيميل…', 'Opening browser to sign in with Gmail…');
          Y.cloudSignIn().then(function () {
            Y.toast(Y.L('اتصلت بالجيميل ✓ بياناتك بتتزامن دلوقتي', 'Connected ✓ your data is syncing'));
            renderCloud(); renderAi();
          }).catch(function (e) {
            var msg = e && e.message;
            var code = (e && e.code) || msg || 'unknown';
            cStatus.textContent = '⚠️ ' + (msg === 'not-configured'
              ? Y.L('المزامنة لسه بتتجهز، هتشتغل قريب.', 'Sync is being set up, coming soon.')
              : msg === 'offline'
                ? Y.L('محتاج نت عشان تسجّل دخولك أول مرة.', 'You need internet for the first sign-in.')
                : Y.L('معرفتش أكمل تسجيل الدخول، جرّب تاني.', 'Sign-in did not finish, try again.') +
                  ' (' + code + ')');
          });
        };
        var nowBtn = el.querySelector('#cloudSyncNow');
        if (nowBtn) nowBtn.onclick = function () {
          cStatus.textContent = Y.t('loading');
          Y.syncNow().then(function () {
            Y.toast(Y.L('تمت المزامنة ✓', 'Synced ✓')); renderCloud();
          }).catch(function () {
            cStatus.textContent = '⚠️ ' + Y.L('المزامنة ما كملتش — اتأكد إن فيه نت وجرّب تاني.', 'Sync failed — check internet and retry.');
          });
        };
        var outBtn = el.querySelector('#cloudSignOut');
        if (outBtn) outBtn.onclick = function () {
          Y.cloudSignOut().then(function () { aiKeys = null; renderCloud(); renderAi(); });
        };
      }

      function renderAi() {
        if (!document.body.contains(aiBox)) return;
        var st = Y.cloudStatus();
        if (!st.configured) {
          aiBox.innerHTML = '<p class="muted">' + Y.L('لسه بتتجهز — هتشتغل مع المزامنة قريب.', 'Being set up — coming with sync soon.') + '</p>';
          return;
        }
        if (!st.connected) {
          aiBox.innerHTML = '<p class="muted">' + Y.L('سجّل دخولك بالجيميل الأول من كارت «حسابك والمزامنة» اللي فوق، وبعدين اعمل مفاتيحك من هنا.', 'Sign in with Gmail first (card above), then create your keys here.') + '</p>';
          return;
        }
        aiBox.innerHTML =
          '<label>' + Y.L('اسم المفتاح (مثال: Muse، ChatGPT…)', 'Key name (e.g. Muse, ChatGPT…)') + '</label>' +
          '<input id="aiLabel" placeholder="' + Y.L('اسم يفكّرك المفتاح ده لمين', 'A name so you remember whose key this is') + '">' +
          '<div class="row" style="flex-wrap:wrap;margin-top:10px">' +
          '<label class="row" style="font-size:15px;color:var(--text)"><input type="checkbox" id="aiScopeRead" style="width:auto" checked> ' + Y.L('قراءة', 'Read') + '</label>' +
          '<label class="row" style="font-size:15px;color:var(--text)"><input type="checkbox" id="aiScopeAdd" style="width:auto" checked> ' + Y.L('إضافة', 'Add') + '</label>' +
          '<label class="row" style="font-size:15px;color:var(--text)"><input type="checkbox" id="aiScopeEdit" style="width:auto"> ' + Y.L('تعديل', 'Edit') + '</label></div>' +
          '<div class="row" style="margin-top:12px;flex-wrap:wrap">' +
          '<button class="btn" id="aiCreate">🔑 ' + Y.L('اعمل مفتاح جديد', 'Create new key') + '</button>' +
          '<button class="btn ghost" id="aiCopyInstructions">📋 ' + Y.L('نسخ تعليمات للـ AI', 'Copy AI instructions') + '</button></div>' +
          '<div id="aiKeyOnce"></div>' +
          '<div id="aiKeyList" style="margin-top:14px"><p class="muted">' + Y.t('loading') + '</p></div>';

        aiBox.querySelector('#aiCopyInstructions').onclick = function () {
          copyText(Y.aiInstructionsText(), Y.L('اتنسخت التعليمات ✓ الصقها للـ AI واديله المفتاح لوحده', 'Instructions copied ✓ paste them to the AI, give it the key separately'));
        };
        aiBox.querySelector('#aiCreate').onclick = function () {
          var label = aiBox.querySelector('#aiLabel').value.trim();
          var scopes = [];
          if (aiBox.querySelector('#aiScopeRead').checked) scopes.push('read');
          if (aiBox.querySelector('#aiScopeAdd').checked) scopes.push('add');
          if (aiBox.querySelector('#aiScopeEdit').checked) scopes.push('edit');
          if (!scopes.length) {
            Y.toast(Y.L('اختار صلاحية واحدة على الأقل', 'Pick at least one permission'));
            return;
          }
          var btn = aiBox.querySelector('#aiCreate');
          btn.disabled = true;
          Y.aiCreateKey(label, scopes).then(function (res) {
            btn.disabled = false;
            if (!res || !res.key) throw new Error('no-key');
            /* Shown ONCE — it is not stored anywhere in the app. */
            aiBox.querySelector('#aiKeyOnce').innerHTML =
              '<div class="card" style="margin-top:14px"><h3>🔑 ' + Y.L('مفتاحك الجديد', 'Your new key') +
              (label ? ' — ' + Y.esc(label) : '') + '</h3>' +
              '<p class="muted">⚠️ ' + Y.L('المفتاح ده هيظهر مرة واحدة بس ومش هيظهر تاني أبدًا. انسخه دلوقتي واحفظه في مكان أمان، واديه بس للـ AI اللي انت واثق فيه.', 'This key is shown only once and never again. Copy it now, keep it somewhere safe, and give it only to an AI you trust.') + '</p>' +
              '<input id="aiKeyValue" dir="ltr" readonly value="' + Y.esc(res.key) + '">' +
              '<div class="row" style="margin-top:10px"><button class="btn" id="aiCopyKey">📋 ' + Y.L('نسخ المفتاح', 'Copy key') + '</button></div></div>';
            aiBox.querySelector('#aiCopyKey').onclick = function () {
              copyText(res.key, Y.L('اتنسخ المفتاح ✓', 'Key copied ✓'));
            };
            aiKeys = null; loadAiKeys();
          }).catch(function (e) {
            btn.disabled = false;
            var code = (e && (e.code || e.message)) || '';
            Y.toast(code === 'permission-denied'
              ? Y.L('معرفتش أعمل المفتاح — غالبًا قواعد Firestore الجديدة لسه ما اتنشرتش. انشرها من Firebase Console الأول وبعدين جرّب تاني.', 'Could not create the key — the new Firestore rules are probably not published yet. Publish them in the Firebase Console first, then retry.')
              : code === 'too-many-keys'
                ? Y.L('عندك 10 مفاتيح شغالة — الغي واحد الأول وبعدين اعمل جديد.', 'You already have 10 active keys — revoke one first.')
                : code === 'crypto-unavailable'
                  ? Y.L('المتصفح/الجهاز ده مش داعم إنشاء مفاتيح آمنة (WebCrypto). جرّب من تطبيق يومي على اللابتوب.', 'This browser/device cannot create secure keys (WebCrypto unavailable). Try the Youmy app on your laptop.')
                  : Y.L('معرفتش أعمل المفتاح — اتأكد إن فيه نت وجرّب تاني.', 'Could not create the key — check internet and retry.'));
          });
        };
        loadAiKeys();
      }

      function loadAiKeys() {
        var listEl = aiBox.querySelector('#aiKeyList');
        if (!listEl) return;
        Y.aiListKeys().then(function (keys) {
          aiKeys = keys || [];
          if (!document.body.contains(listEl)) return;
          if (!aiKeys.length) {
            listEl.innerHTML = '<p class="muted">' + Y.L('لسه معملتش أي مفاتيح.', 'No keys yet.') + '</p>';
            return;
          }
          listEl.innerHTML = '<h3>' + Y.L('مفاتيحك الحالية', 'Your current keys') + '</h3>' +
            aiKeys.map(function (k) {
              return '<div class="item"><div class="grow"><div class="title">🔑 ' +
                Y.esc(k.label || Y.L('من غير اسم', 'Unnamed')) + '</div>' +
                '<div class="muted">' + Y.esc(scopeLabel(k.scopes)) +
                (k.lastUsedAt ? ' · ' + Y.L('آخر استخدام: ', 'Last used: ') + fmtSyncTime(k.lastUsedAt) : ' · ' + Y.L('لسه ما اتستخدمش', 'Not used yet')) +
                '</div></div>' +
                '<button class="btn ghost small" data-revoke="' + Y.esc(k.id) + '">' + Y.L('إلغاء', 'Revoke') + '</button></div>';
            }).join('');
          listEl.querySelectorAll('[data-revoke]').forEach(function (b) {
            b.onclick = function () {
              var m = Y.modal('<h2>' + Y.L('تلغي المفتاح ده؟', 'Revoke this key?') + '</h2>' +
                '<p class="muted">' + Y.L('الـ AI اللي معاه المفتاح مش هيقدر يوصل لبياناتك تاني.', 'The AI holding it will lose access to your data.') + '</p>' +
                '<div class="row" style="margin-top:16px">' +
                '<button class="btn danger" id="rvYes">' + Y.L('إلغاء المفتاح', 'Revoke key') + '</button>' +
                '<button class="btn ghost" id="rvNo">' + Y.t('cancel') + '</button></div>');
              m.querySelector('#rvNo').onclick = Y.closeModal;
              m.querySelector('#rvYes').onclick = function () {
                Y.closeModal();
                Y.aiRevokeKey(b.dataset.revoke).then(function () {
                  Y.toast(Y.L('اتلغى المفتاح ✓', 'Key revoked ✓'));
                  aiKeys = null; loadAiKeys();
                }).catch(function () {
                  Y.toast(Y.L('معرفتش ألغي المفتاح — جرّب تاني.', 'Could not revoke the key — try again.'));
                });
              };
            };
          });
        }).catch(function () {
          if (document.body.contains(listEl)) {
            listEl.innerHTML = '<p class="muted">⚠️ ' + Y.L('معرفتش أجيب قائمة المفاتيح — اتأكد إن فيه نت.', 'Could not load your keys — check internet.') + '</p>';
          }
        });
      }

      renderCloud();
      renderAi();
      var unsubCloud = Y.onCloudStatus(function () {
        if (!document.body.contains(cBtns)) { unsubCloud(); return; }
        renderCloud();
        /* AI card depends on sign-in state; refresh it only when the
           signed-in-ness actually flips, so typing a label isn't lost. */
        var nowConnected = Y.cloudStatus().connected;
        if (nowConnected !== renderAi._wasConnected) {
          renderAi._wasConnected = nowConnected;
          renderAi();
        }
      });
      renderAi._wasConnected = Y.cloudStatus().connected;
    }
  };
})();
