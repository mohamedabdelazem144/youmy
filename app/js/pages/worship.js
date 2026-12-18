/* Youmy worship: prayer times/tracking, adhkar, tasbeeh, Quran, Ramadan, qibla */
(function () {
  'use strict';
  var db = function () { return Y.db; };
  var VIEWS = [
    ['prayer', '🕌', 'الصلوات', 'Prayers'], ['adhkar', '📿', 'الأذكار', 'Adhkar'],
    ['tasbeeh', '🔢', 'السبحة', 'Tasbeeh'], ['quran', '📖', 'المصحف', 'Quran'],
    ['ramadan', '🌙', 'رمضان والصيام', 'Ramadan & fasting'], ['qibla', '🧭', 'القبلة', 'Qibla']
  ];
  Y.pages.worship = {
    icon: '🕌', title: function () { return Y.t('worship'); },
    render: function (el) {
      var view = Y.route.params.view || 'prayer';
      el.innerHTML = '<h1 class="pageTitle">🕌 ' + Y.t('worship') + '</h1>' +
        '<div class="seg" style="margin:8px 0 16px">' + VIEWS.map(function (v) {
          return '<button data-v="' + v[0] + '" class="' + (view === v[0] ? 'active' : '') + '">' + v[1] + ' ' + Y.L(v[2], v[3]) + '</button>';
        }).join('') + '</div><div id="worshipBody"></div>';
      el.querySelectorAll('[data-v]').forEach(function (b) {
        b.onclick = function () { Y.go('worship', { view: b.dataset.v }); };
      });
      var body = el.querySelector('#worshipBody');
      ({ prayer: renderPrayer, adhkar: renderAdhkar, tasbeeh: renderTasbeeh,
         quran: renderQuran, ramadan: renderRamadan, qibla: renderQibla }[view] || renderPrayer)(body);
    }
  };

  function eidNote() {
    var hp = Y.hijriParts(new Date());
    if (!hp) return '';
    var notes = [];
    if (hp.month === 9) notes.push(Y.L('🌙 انت في رمضان — صلاة عيد الفطر يوم 1 شوال بعد الشروق بحوالي ربع ساعة (وقت تقريبي).', 'Ramadan — Eid al-Fitr prayer on 1 Shawwal, ~15 min after sunrise (approx).'));
    if (hp.month === 10 && hp.day === 1) notes.push(Y.L('🎉 النهاردة 1 شوال — عيد الفطر! صلاة العيد بعد الشروق بحوالي ربع ساعة (تقريبي).', 'Today is 1 Shawwal — Eid al-Fitr! Prayer ~15 min after sunrise (approx).'));
    if (hp.month === 12 && hp.day === 10) notes.push(Y.L('🎉 النهاردة 10 ذو الحجة — عيد الأضحى! صلاة العيد بعد الشروق بحوالي ربع ساعة (تقريبي).', 'Today is 10 Dhul-Hijjah — Eid al-Adha! Prayer ~15 min after sunrise (approx).'));
    if (hp.month === 12 && hp.day < 10) notes.push(Y.L('🐑 عيد الأضحى يوم 10 ذو الحجة — صلاة العيد بعد الشروق بحوالي ربع ساعة (تقريبي).', 'Eid al-Adha on 10 Dhul-Hijjah — prayer ~15 min after sunrise (approx).'));
    if (!notes.length) notes.push(Y.L('🎉 صلاة عيد الفطر: 1 شوال، وصلاة عيد الأضحى: 10 ذو الحجة — بعد الشروق بحوالي ربع ساعة (وقت تقريبي، تأكد من المسجد).', 'Eid prayers: 1 Shawwal & 10 Dhul-Hijjah, ~15 min after sunrise (approx).'));
    return '<div class="okBox">' + notes.join('<br>') + '</div>';
  }

  function renderPrayer(el) {
    var today = Y.todayStr();
    var log = db().prayerLog[today] || {};
    el.innerHTML = eidNote() +
      '<div class="card"><div class="spread"><h3>🕌 ' + Y.L('مواعيد الصلاة النهاردة', "Today's prayer times") + '</h3>' +
      '<span class="muted">' + Y.hijriDate() + '</span></div><div id="prayerList">' + Y.t('loading') + '</div>' +
      '<p class="muted">' + Y.L('حسب موقعك — الهيئة المصرية العامة للمساحة (Aladhan). الإشعار بدون أذان افتراضيًا، وتقدر تفعّل الأذان من الإعدادات.', 'By your location — Egyptian General Authority (Aladhan). Notifications are silent by default; enable adhan in Settings.') + '</p></div>';
    Y.getPrayerTimes().then(function (p) {
      var box = el.querySelector('#prayerList'); if (!box) return;
      if (!p) {
        box.innerHTML = '<div class="warnBox">' + Y.L('مش عارف أجيب المواعيد — فعّل الموقع أو اكتب مدينتك في الإعدادات، واتصل بالنت أول مرة.', 'Cannot fetch times — enable location or set your city in Settings, and go online once.') + '</div>' +
          '<button class="btn" onclick="Y.go(\'settings\')">' + Y.t('settings') + '</button>';
        return;
      }
      var nx = Y.nextPrayer(p.times);
      box.innerHTML = Y.PRAYERS.map(function (pr) {
        var key = pr[0], isNext = nx && nx.key === key && !nx.tomorrow;
        var trackable = key !== 'Sunrise';
        return '<div class="prayerRow' + (isNext ? ' next' : '') + '"><span>' + Y.L(pr[1], pr[2]) +
          (isNext ? ' <span class="chip">' + Y.L('الجاية', 'Next') + ' · ' + Y.countdownText(p.times[key], false) + '</span>' : '') + '</span>' +
          '<span class="row"><b>' + Y.fmtTime(p.times[key]) + '</b>' +
          (trackable ? '<button class="btn ' + (log[key] ? '' : 'ghost') + ' small" data-prayed="' + key + '">' +
            (log[key] ? '✓ ' + Y.L('صليت', 'Prayed') : Y.L('صليت؟', 'Prayed?')) + '</button>' : '') +
          '</span></div>';
      }).join('');
      box.querySelectorAll('[data-prayed]').forEach(function (b) {
        b.onclick = function () {
          if (!db().prayerLog[today]) db().prayerLog[today] = {};
          db().prayerLog[today][b.dataset.prayed] = !db().prayerLog[today][b.dataset.prayed];
          Y.save(); Y.rerender();
        };
      });
    });
  }

  /* ---------- adhkar ---------- */
  function renderAdhkar(el) {
    var catIdx = Y.route.params.cat;
    el.innerHTML = '<div class="card">' + Y.t('loading') + '</div>';
    Y.loadData('adhkar', 'YOUMY_ADHKAR').then(function (data) {
      if (catIdx == null) {
        el.innerHTML = '<div class="card"><h3>📿 ' + Y.L('أبواب الأذكار', 'Adhkar chapters') + '</h3>' +
          '<input id="adhkarSearch" placeholder="' + Y.L('دوّر في الأبواب…', 'Search chapters…') + '" style="margin-bottom:12px">' +
          '<div id="adhkarList"></div>' +
          '<p class="muted" style="margin-top:12px">' + Y.L('المصدر: كتاب حصن المسلم للشيخ سعيد بن علي بن وهف القحطاني', 'Source: Hisnul Muslim by Sheikh Sa\'id bin Ali bin Wahf Al-Qahtani') +
          ' — <a href="https://github.com/rn0x/Adhkar-json" target="_blank" rel="noopener">github.com/rn0x/Adhkar-json</a></p></div>';
        var list = el.querySelector('#adhkarList');
        function draw(q) {
          list.innerHTML = data.categories.map(function (c, i) {
            if (q && c.title.indexOf(q) < 0) return '';
            return '<button class="treeItem" data-cat="' + i + '"><span>📿</span><span class="grow">' + Y.esc(c.title) +
              '</span><span class="chip">' + c.items.length + '</span></button>';
          }).join('') || Y.empty('📿');
          list.querySelectorAll('[data-cat]').forEach(function (b) {
            b.onclick = function () { Y.go('worship', { view: 'adhkar', cat: +b.dataset.cat }); };
          });
        }
        draw('');
        el.querySelector('#adhkarSearch').addEventListener('input', function (e) { draw(e.target.value.trim()); });
        return;
      }
      var cat = data.categories[catIdx];
      var counts = {};
      el.innerHTML = '<button class="btn ghost small" id="adhkarBack">‹ ' + Y.L('كل الأبواب', 'All chapters') + '</button>' +
        '<h2 style="margin:14px 0">' + Y.esc(cat.title) + '</h2>' +
        cat.items.map(function (it, i) {
          return '<div class="card"><p class="dhikrText" style="margin:0">' + Y.esc(it.text) + '</p>' +
            '<div class="spread" style="margin-top:12px"><span class="chip">' + Y.L('التكرار: ', 'Repeat: ') + it.count + '</span>' +
            '<button class="btn" data-dhikr="' + i + '" style="min-width:130px;justify-content:center">' +
            '<span data-count="' + i + '">0</span> / ' + it.count + '</button></div></div>';
        }).join('');
      el.querySelector('#adhkarBack').onclick = function () { Y.go('worship', { view: 'adhkar' }); };
      el.querySelectorAll('[data-dhikr]').forEach(function (b) {
        b.onclick = function () {
          var i = +b.dataset.dhikr, target = cat.items[i].count;
          counts[i] = Math.min(target, (counts[i] || 0) + 1);
          b.querySelector('[data-count]').textContent = counts[i];
          if (navigator.vibrate) navigator.vibrate(counts[i] >= target ? [120, 60, 120] : 25);
          if (counts[i] >= target) b.style.opacity = '.55';
        };
      });
    }).catch(function () {
      el.innerHTML = '<div class="card">' + Y.empty('📿', Y.L('معرفتش أحمّل الأذكار', 'Could not load adhkar')) + '</div>';
    });
  }

  /* ---------- tasbeeh ---------- */
  function renderTasbeeh(el) {
    var today = Y.todayStr();
    if (!db().tasbeehLog[today]) db().tasbeehLog[today] = {};
    var log = db().tasbeehLog[today];
    var free = Y._tasbeehFree || { text: 'سبحان الله', count: 0, target: 100 };
    Y._tasbeehFree = free;
    el.innerHTML =
      '<div class="card" style="text-align:center"><h3>🔢 ' + Y.L('السبحة الإلكترونية', 'Electronic tasbeeh') + '</h3>' +
      '<div class="row" style="justify-content:center"><input id="freeText" value="' + Y.esc(free.text) + '" style="max-width:260px;text-align:center;font-size:18px">' +
      '<input id="freeTarget" type="number" min="1" value="' + free.target + '" style="max-width:100px" title="' + Y.L('الهدف', 'Target') + '"></div>' +
      '<button class="bigTap" id="freeTap"><span class="n" id="freeCount">' + free.count + '</span><span>' + Y.L('دوس للتسبيح', 'Tap to count') + '</span></button>' +
      '<div class="row" style="justify-content:center"><button class="btn ghost small" id="freeReset">↺ ' + Y.L('تصفير', 'Reset') + '</button></div></div>' +
      '<div class="card"><div class="spread"><h3>🎯 ' + Y.L('أهداف التسابيح اليومية', 'Daily tasbeeh targets') + '</h3>' +
      '<div class="row"><button class="btn small" id="addTarget">+ ' + Y.t('add') + '</button>' +
      (db().tasbeehTargets.length ? '<button class="btn ghost small" id="delAllTargets">' + Y.L('مسح الكل', 'Delete all') + '</button>' : '') +
      '</div></div><p class="muted">' + Y.L('التقدم بيتصفّر كل يوم جديد. دوس على الهدف عشان تعدّ.', 'Progress resets daily. Tap a target to count.') + '</p>' +
      (db().tasbeehTargets.length ? db().tasbeehTargets.map(function (t) {
        var done = log[t.id] || 0;
        return '<div class="item"><div class="grow"><div class="title dhikrText" style="font-size:17px">' + Y.esc(t.text) + '</div>' +
          '<div class="progress" style="margin-top:7px"><i style="width:' + Math.min(100, done / t.target * 100) + '%"></i></div>' +
          '<div class="muted" style="margin-top:4px">' + done + ' / ' + t.target + (done >= t.target ? ' ✅' : '') + '</div></div>' +
          '<button class="btn" data-tap-target="' + t.id + '" style="min-width:76px;justify-content:center;font-size:18px">+1</button>' +
          '<button class="iconBtn" data-edit-target="' + t.id + '">✏️</button></div>';
      }).join('') : Y.empty('📿', Y.L('مفيش أهداف — ضيف هدفك اليومي', 'No targets — add your daily target'))) + '</div>';
    el.querySelector('#freeTap').onclick = function () {
      free.text = el.querySelector('#freeText').value;
      free.target = parseInt(el.querySelector('#freeTarget').value, 10) || 100;
      free.count++;
      el.querySelector('#freeCount').textContent = free.count;
      if (navigator.vibrate) navigator.vibrate(free.count % free.target === 0 ? [150, 70, 150] : 25);
      if (free.count % free.target === 0) Y.toast('🎉 ' + Y.L('وصلت لـ ', 'Reached ') + free.count);
    };
    el.querySelector('#freeReset').onclick = function () {
      free.count = 0; el.querySelector('#freeCount').textContent = '0';
    };
    el.querySelectorAll('[data-tap-target]').forEach(function (b) {
      b.onclick = function () {
        var id = b.dataset.tapTarget;
        var t = db().tasbeehTargets.find(function (x) { return x.id === id; });
        log[id] = (log[id] || 0) + 1;
        if (navigator.vibrate) navigator.vibrate(log[id] === t.target ? [150, 70, 150] : 25);
        if (log[id] === t.target) Y.toast('🎉 ' + Y.L('خلّصت هدف: ', 'Target done: ') + t.text);
        Y.save(); Y.rerender();
      };
    });
    function targetForm(t) {
      t = t || {};
      Y.form({ title: Y.L('هدف تسبيح يومي', 'Daily tasbeeh target'), fields: [
        { k: 'text', label: Y.L('الذكر', 'Dhikr'), required: true, value: t.text || '', placeholder: Y.L('مثال: أستغفر الله', 'e.g. Astaghfirullah') },
        { k: 'target', label: Y.L('العدد اليومي', 'Daily count'), type: 'number', min: 1, required: true, value: t.target || 100 }
      ], onDelete: t.id ? function () {
        db().tasbeehTargets = db().tasbeehTargets.filter(function (x) { return x.id !== t.id; });
        Y.save(); Y.rerender();
      } : null, onSubmit: function (v) {
        if (t.id) Object.assign(t, v); else db().tasbeehTargets.push(Object.assign({ id: Y.uid() }, v));
        Y.save(); Y.rerender();
      } });
    }
    el.querySelector('#addTarget').onclick = function () { targetForm(null); };
    el.querySelectorAll('[data-edit-target]').forEach(function (b) {
      b.onclick = function () { targetForm(db().tasbeehTargets.find(function (x) { return x.id === b.dataset.editTarget; })); };
    });
    var delAll = el.querySelector('#delAllTargets');
    if (delAll) delAll.onclick = function () {
      Y.confirm(Y.L('مسح كل أهداف التسابيح؟', 'Delete all tasbeeh targets?'), function () {
        db().tasbeehTargets = []; Y.save(); Y.rerender();
      });
    };
  }

  /* ---------- Quran ---------- */
  function renderQuran(el) {
    var surahNo = Y.route.params.surah;
    el.innerHTML = '<div class="card">' + Y.t('loading') + '</div>';
    Y.loadData('quran', 'YOUMY_QURAN').then(function (data) {
      var today = Y.todayStr();
      var wird = db().settings.wird;
      var wirdDone = db().wirdLog[today] || 0;
      if (!surahNo) {
        var pos = db().quranPos, bm = db().quranBookmark;
        el.innerHTML =
          '<div class="card"><div class="spread"><h3>📖 ' + Y.L('المصحف الشريف', 'The Holy Quran') + '</h3>' +
          '<button class="btn small" id="resumeBtn">▶️ ' + Y.L('كمّل من مكان ما وقفت', 'Resume') +
          ' (' + Y.esc((data.surahs[pos.surah - 1] || {}).name || '') + ' ' + pos.ayah + ')</button></div>' +
          (bm ? '<p class="muted">🔖 ' + Y.L('العلامة: ', 'Bookmark: ') + Y.esc((data.surahs[bm.surah - 1] || {}).name || '') +
            ' — ' + Y.L('آية ', 'ayah ') + bm.ayah +
            ' <button class="btn ghost small" id="bmBtn">' + Y.L('روح للعلامة', 'Go to bookmark') + '</button></p>' : '') +
          '<div class="spread" style="margin-top:8px"><div>🌿 <b>' + Y.L('الورد اليومي: ', 'Daily wird: ') + '</b>' +
          wirdDone + ' / ' + wird.amount + ' ' + (wird.unit === 'pages' ? Y.L('صفحة', 'pages') : Y.L('آية', 'ayahs')) +
          '<div class="progress" style="margin-top:6px;min-width:180px"><i style="width:' + Math.min(100, wirdDone / wird.amount * 100) + '%"></i></div></div>' +
          '<button class="btn ghost small" id="wirdSettings">⚙️ ' + Y.L('إعدادات الورد', 'Wird settings') + '</button></div>' +
          '<p class="muted" style="margin-top:10px">' + Y.L('النص بالرسم العثماني من مشروع تنزيل (Tanzil) كما هو دون تعديل', 'Uthmani text from the Tanzil project, unmodified') +
          ' — <a href="https://tanzil.net" target="_blank" rel="noopener">tanzil.net</a></p></div>' +
          '<div class="card"><input id="surahSearch" placeholder="' + Y.L('دوّر على سورة…', 'Search surah…') + '" style="margin-bottom:12px">' +
          '<div id="surahList"></div></div>';
        var list = el.querySelector('#surahList');
        function draw(q) {
          list.innerHTML = data.surahs.filter(function (s) {
            return !q || s.name.indexOf(q) >= 0 || s.englishName.toLowerCase().indexOf(q.toLowerCase()) >= 0 || String(s.number) === q;
          }).map(function (s) {
            return '<button class="treeItem" data-surah="' + s.number + '"><span class="chip">' + s.number + '</span>' +
              '<span class="grow" style="font-size:18px">' + Y.esc(s.name) + '</span>' +
              '<span class="muted">' + s.ayahs.length + ' ' + Y.L('آية', 'ayahs') + '</span></button>';
          }).join('') || Y.empty('📖');
          list.querySelectorAll('[data-surah]').forEach(function (b) {
            b.onclick = function () { Y.go('worship', { view: 'quran', surah: +b.dataset.surah }); };
          });
        }
        draw('');
        el.querySelector('#surahSearch').addEventListener('input', function (e) { draw(e.target.value.trim()); });
        el.querySelector('#resumeBtn').onclick = function () {
          Y.go('worship', { view: 'quran', surah: pos.surah, ayah: pos.ayah });
        };
        var bmBtn = el.querySelector('#bmBtn');
        if (bmBtn) bmBtn.onclick = function () { Y.go('worship', { view: 'quran', surah: bm.surah, ayah: bm.ayah }); };
        el.querySelector('#wirdSettings').onclick = function () {
          Y.form({ title: Y.L('الورد اليومي', 'Daily wird'), fields: [
            { k: 'amount', label: Y.L('المقدار', 'Amount'), type: 'number', min: 1, value: wird.amount },
            { k: 'unit', label: Y.L('الوحدة', 'Unit'), type: 'select', value: wird.unit,
              options: [{ v: 'pages', l: Y.L('صفحات', 'Pages') }, { v: 'ayahs', l: Y.L('آيات', 'Ayahs') }] },
            { k: 'remind', label: Y.L('فكّرني بالورد', 'Remind me'), type: 'checkbox', value: wird.remind },
            { k: 'time', label: Y.L('وقت التذكير', 'Reminder time'), type: 'time', value: wird.time }
          ], onSubmit: function (v) { Object.assign(wird, v); Y.save(); Y.rerender(); } });
        };
        return;
      }
      var surah = data.surahs[surahNo - 1];
      if (!surah) { Y.go('worship', { view: 'quran' }); return; }
      var focusAyah = Y.route.params.ayah || 1;
      el.innerHTML =
        '<div class="spread"><button class="btn ghost small" id="qBack">‹ ' + Y.L('كل السور', 'All surahs') + '</button>' +
        '<div class="row"><button class="btn ghost small" id="fontMinus">A−</button>' +
        '<button class="btn ghost small" id="fontPlus">A+</button></div></div>' +
        '<div class="card" style="margin-top:12px"><h2 style="text-align:center;font-size:26px">' + Y.esc(surah.name) + '</h2>' +
        (surahNo !== 9 ? '<p class="quranText" style="text-align:center">بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ</p>' : '') +
        '<p class="quranText" id="quranBody" dir="rtl">' + surah.ayahs.map(function (a, i) {
          var text = a;
          /* strip leading basmala from first ayah (except Al-Fatiha) for display flow; stored text untouched */
          return '<span data-ayah="' + (i + 1) + '">' + Y.esc(text) +
            ' <span class="ayahNum">﴿' + (i + 1) + '﴾</span> </span>';
        }).join('') + '</p>' +
        '<div class="row" style="justify-content:center;margin-top:14px">' +
        '<button class="btn" id="markRead">✅ ' + Y.L('خلّصت قراءة السورة دي', 'Finished this surah') + '</button>' +
        '<button class="btn ghost" id="bookmarkBtn">🔖 ' + Y.L('علامة هنا', 'Bookmark here') + '</button>' +
        (surahNo < 114 ? '<button class="btn ghost" id="nextSurah">' + Y.L('السورة اللي بعدها ›', 'Next surah ›') + '</button>' : '') +
        '</div></div>';
      var body = el.querySelector('#quranBody');
      var fontSize = db().settings.quranFont || 27;
      body.style.fontSize = fontSize + 'px';
      el.querySelector('#fontPlus').onclick = function () {
        fontSize = Math.min(44, fontSize + 2); body.style.fontSize = fontSize + 'px';
        db().settings.quranFont = fontSize; Y.save();
      };
      el.querySelector('#fontMinus').onclick = function () {
        fontSize = Math.max(18, fontSize - 2); body.style.fontSize = fontSize + 'px';
        db().settings.quranFont = fontSize; Y.save();
      };
      /* tap an ayah = save resume position */
      body.querySelectorAll('[data-ayah]').forEach(function (sp) {
        sp.style.cursor = 'pointer';
        sp.onclick = function () {
          db().quranPos = { surah: surahNo, ayah: +sp.dataset.ayah };
          Y.save(); Y.toast(Y.L('اتحفظ مكانك: آية ', 'Position saved: ayah ') + sp.dataset.ayah);
        };
      });
      var focusEl = body.querySelector('[data-ayah="' + focusAyah + '"]');
      if (focusEl && focusAyah > 1) {
        focusEl.style.background = 'var(--surface2)';
        setTimeout(function () { focusEl.scrollIntoView({ block: 'center' }); }, 100);
      }
      db().quranPos = { surah: surahNo, ayah: focusAyah }; Y.save();
      el.querySelector('#qBack').onclick = function () { Y.go('worship', { view: 'quran' }); };
      el.querySelector('#bookmarkBtn').onclick = function () {
        db().quranBookmark = { surah: surahNo, ayah: db().quranPos.ayah };
        Y.save(); Y.toast(Y.L('اتحطت العلامة 🔖', 'Bookmark saved 🔖'));
      };
      el.querySelector('#markRead').onclick = function () {
        var add = wird.unit === 'pages'
          ? Math.max(1, (surah.pages[surah.pages.length - 1] || 1) - (surah.pages[0] || 1) + 1)
          : surah.ayahs.length;
        db().wirdLog[today] = (db().wirdLog[today] || 0) + add;
        db().quranPos = { surah: Math.min(114, surahNo + 1), ayah: 1 };
        Y.save();
        Y.toast(db().wirdLog[today] >= wird.amount
          ? Y.L('خلّصت وردك النهاردة 🎉', "Today's wird complete 🎉")
          : Y.L('اتسجلت القراءة في وردك ✓', 'Reading added to your wird ✓'));
        Y.go('worship', { view: 'quran' });
      };
      var ns = el.querySelector('#nextSurah');
      if (ns) ns.onclick = function () { Y.go('worship', { view: 'quran', surah: surahNo + 1 }); };
    }).catch(function () {
      el.innerHTML = '<div class="card">' + Y.empty('📖', Y.L('معرفتش أحمّل المصحف', 'Could not load the Quran')) + '</div>';
    });
  }

  /* ---------- Ramadan / fasting ---------- */
  function renderRamadan(el) {
    var today = Y.todayStr(), s = db().settings;
    var hp = Y.hijriParts(new Date());
    var isRamadan = hp && hp.month === 9;
    el.innerHTML =
      '<div class="card" style="text-align:center"><div style="font-size:46px">🌙</div>' +
      '<h2>' + (isRamadan ? Y.L('رمضان كريم يا محمد 🌙', 'Ramadan Kareem 🌙') : Y.L('رمضان والصيام', 'Ramadan & fasting')) + '</h2>' +
      '<p class="muted">' + Y.hijriDate() + '</p><div id="ramadanTimes">' + Y.t('loading') + '</div></div>' +
      '<div class="card"><div class="spread"><h3>🍽️ ' + Y.L('صيام النهاردة', "Today's fast") + '</h3>' +
      '<button class="btn ' + (db().fasting[today] ? '' : 'ghost') + '" id="fastToday">' +
      (db().fasting[today] ? '✓ ' + Y.L('صايم النهاردة', 'Fasting today') : Y.L('علّم إنك صايم', 'Mark fasting')) + '</button></div>' +
      '<p class="muted">' + Y.L('أيام الصيام المسجلة: ', 'Fasting days logged: ') +
      Object.keys(db().fasting).filter(function (d) { return db().fasting[d]; }).length + '</p></div>' +
      '<div class="card"><h3>🔔 ' + Y.L('تذكيرات رمضان', 'Ramadan reminders') + '</h3>' +
      '<label class="row" style="font-size:15px;color:var(--text)"><input type="checkbox" id="remSuhoor" style="width:auto" ' + (s.ramadan.suhoor ? 'checked' : '') + '> ' + Y.L('تذكير السحور (قبل الفجر)', 'Suhoor reminder (before Fajr)') + '</label>' +
      '<label class="row" style="font-size:15px;color:var(--text)"><input type="checkbox" id="remIftar" style="width:auto" ' + (s.ramadan.iftar ? 'checked' : '') + '> ' + Y.L('تذكير الفطار (عند المغرب)', 'Iftar reminder (at Maghrib)') + '</label>' +
      '<label class="row" style="font-size:15px;color:var(--text)"><input type="checkbox" id="remTaraweeh" style="width:auto" ' + (s.ramadan.taraweeh ? 'checked' : '') + '> ' + Y.L('تذكير التراويح', 'Taraweeh reminder') + '</label>' +
      '<label>' + Y.L('وقت التراويح', 'Taraweeh time') + '</label><input type="time" id="taraweehTime" value="' + s.ramadan.taraweehTime + '">' +
      '<button class="btn" id="saveRamadan" style="margin-top:12px">' + Y.t('save') + '</button></div>';
    el.querySelector('#fastToday').onclick = function () {
      db().fasting[today] = !db().fasting[today]; Y.save(); Y.rerender();
    };
    el.querySelector('#saveRamadan').onclick = function () {
      s.ramadan.suhoor = el.querySelector('#remSuhoor').checked;
      s.ramadan.iftar = el.querySelector('#remIftar').checked;
      s.ramadan.taraweeh = el.querySelector('#remTaraweeh').checked;
      s.ramadan.taraweehTime = el.querySelector('#taraweehTime').value || '20:30';
      Y.save(); Y.toast(Y.t('saved'));
    };
    Y.getPrayerTimes().then(function (p) {
      var box = el.querySelector('#ramadanTimes'); if (!box) return;
      if (!p) { box.innerHTML = '<p class="muted">' + Y.L('فعّل الموقع أو اكتب مدينتك في الإعدادات', 'Enable location or set your city in Settings') + '</p>'; return; }
      var now = Y.nowTime();
      var iftar = p.times.Maghrib, suhoor = p.times.Imsak || p.times.Fajr;
      var next = now < iftar
        ? { lbl: Y.L('الفطار (المغرب)', 'Iftar (Maghrib)'), time: iftar, tomorrow: false }
        : { lbl: Y.L('السحور (الإمساك)', 'Suhoor (Imsak)'), time: suhoor, tomorrow: true };
      box.innerHTML = '<div class="grid c2">' +
        '<div class="stat"><div class="num">' + Y.fmtTime(suhoor) + '</div><div class="lbl">🌅 ' + Y.L('السحور / الإمساك', 'Suhoor / Imsak') + '</div></div>' +
        '<div class="stat"><div class="num">' + Y.fmtTime(iftar) + '</div><div class="lbl">🌇 ' + Y.L('الفطار (المغرب)', 'Iftar (Maghrib)') + '</div></div></div>' +
        '<p style="font-size:18px">⏳ ' + next.lbl + ' ' + Y.countdownText(next.time, next.tomorrow) + '</p>';
    });
  }

  /* ---------- Qibla ---------- */
  function renderQibla(el) {
    el.innerHTML = '<div class="card" style="text-align:center"><h3>🧭 ' + Y.L('اتجاه القبلة', 'Qibla direction') + '</h3>' +
      '<div id="qiblaBox">' + Y.t('loading') + '</div></div>';
    Y.getCoords().then(function (co) {
      var box = el.querySelector('#qiblaBox'); if (!box) return;
      if (!co) {
        box.innerHTML = '<p class="muted">' + Y.L('محتاج موقعك عشان أحسب اتجاه القبلة — فعّل الموقع من الإعدادات.', 'Location needed to compute qibla — enable it in Settings.') + '</p>' +
          '<button class="btn" onclick="Y.go(\'settings\')">' + Y.t('settings') + '</button>';
        return;
      }
      var kaabaLat = 21.4225 * Math.PI / 180, kaabaLon = 39.8262 * Math.PI / 180;
      var lat = co.lat * Math.PI / 180, dLon = kaabaLon - co.lon * Math.PI / 180;
      var y = Math.sin(dLon), x = Math.cos(lat) * Math.tan(kaabaLat) - Math.sin(lat) * Math.cos(dLon);
      var bearing = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
      var dirs = Y.lang === 'ar' ? ['الشمال', 'الشمال الشرقي', 'الشرق', 'الجنوب الشرقي', 'الجنوب', 'الجنوب الغربي', 'الغرب', 'الشمال الغربي']
        : ['North', 'North-East', 'East', 'South-East', 'South', 'South-West', 'West', 'North-West'];
      var dirName = dirs[Math.round(bearing / 45) % 8];
      box.innerHTML = '<div class="compass"><div class="kaaba">🕋</div>' +
        '<div class="needle" id="qiblaNeedle" style="transform:rotate(' + bearing + 'deg)"><i></i></div></div>' +
        '<p style="font-size:19px">' + Y.L('القبلة عند ', 'Qibla at ') + '<b>' + Math.round(bearing) + '°</b> ' +
        Y.L('من الشمال (' + dirName + ')', 'from North (' + dirName + ')') + '</p>' +
        '<p class="muted" id="qiblaHint">' + Y.L('وجّه أعلى التليفون ناحية السهم. لو البوصلة مش متاحة، استخدم الدرجات مع أي بوصلة.', 'Point the top of your phone along the arrow. If compass is unavailable, use the degrees.') + '</p>' +
        '<button class="btn ghost" id="compassBtn">' + Y.L('تفعيل بوصلة الجهاز', 'Enable device compass') + '</button>';
      var needle = box.querySelector('#qiblaNeedle');
      function onOrient(e) {
        var heading = e.webkitCompassHeading != null ? e.webkitCompassHeading
          : (e.alpha != null ? 360 - e.alpha : null);
        if (heading == null) return;
        needle.style.transform = 'rotate(' + (bearing - heading) + 'deg)';
        box.querySelector('#qiblaHint').textContent =
          Y.L('البوصلة شغالة — لفّ التليفون لحد ما السهم يبقى لفوق 🕋', 'Compass live — turn until the arrow points up 🕋');
      }
      box.querySelector('#compassBtn').onclick = function () {
        if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') {
          DeviceOrientationEvent.requestPermission().then(function (r) {
            if (r === 'granted') window.addEventListener('deviceorientation', onOrient);
          }).catch(function () {});
        } else if (window.DeviceOrientationEvent) {
          window.addEventListener('deviceorientationabsolute', onOrient);
          window.addEventListener('deviceorientation', onOrient);
        } else {
          Y.toast(Y.L('البوصلة مش متاحة على الجهاز ده — استخدم الدرجات', 'Compass unavailable — use the degrees'));
        }
      };
    });
  }
})();
