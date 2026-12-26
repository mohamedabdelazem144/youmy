/* Youmy quick-add: manual, voice (Arabic parsing), photo OCR — always confirm before save */
(function () {
  'use strict';
  var db = function () { return Y.db; };

  Y.quickAdd = function () {
    Y.sheet(Y.L('إضافة سريعة', 'Quick add'), [
      { icon: '✅', label: Y.L('مهمة / معاد', 'Task / appointment'), fn: function () { Y.taskForm(null); } },
      { icon: '🎙️', label: Y.L('بصوتك — قول اللي عايزه', 'By voice — say it'), fn: function () { Y.voiceAddFlow(); } },
      { icon: '📷', label: Y.L('بصورة — جدول أو ورقة', 'By photo — schedule or paper'), fn: function () { Y.photoAddFlow(); } },
      { icon: '💰', label: Y.L('مصروف', 'Expense'), fn: function () { Y.go('expenses'); } },
      { icon: '📝', label: Y.L('ملاحظة', 'Note'), fn: function () { Y.go('notes'); } },
      { icon: '🎙️', label: Y.L('ملاحظة صوتية', 'Voice note'), fn: function () { Y.voiceNoteFlow(); } },
      { icon: '🛒', label: Y.L('حاجة للمشتريات', 'Shopping item'), fn: function () { Y.go('shopping'); } },
      { icon: '🔥', label: Y.L('عادة جديدة', 'New habit'), fn: function () { Y.go('habits'); } }
    ]);
  };

  /* ---- Arabic voice parsing ---- */
  function normalizeDigits(s) {
    return s.replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); })
      .replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); });
  }
  Y.parseArabicTask = function (raw) {
    var text = normalizeDigits(String(raw || '')).trim();
    var date = Y.todayStr(), time = '';
    var weekdays = { 'الاحد': 0, 'الأحد': 0, 'الاثنين': 1, 'الاتنين': 1, 'الثلاثاء': 2, 'التلات': 2,
      'الاربعاء': 3, 'الأربعاء': 3, 'الخميس': 4, 'الجمعة': 5, 'السبت': 6 };
    if (/بعد\s*بكره|بعد\s*بكرة|بعد\s*غد/.test(text)) {
      date = Y.addDays(date, 2);
      text = text.replace(/بعد\s*(بكره|بكرة|غد)/, '');
    } else if (/بكره|بكرة|غدًا|غدا/.test(text)) {
      date = Y.addDays(date, 1);
      text = text.replace(/بكره|بكرة|غدًا|غدا/, '');
    } else if (/النهاردة|النهارده|اليوم/.test(text)) {
      text = text.replace(/النهاردة|النهارده|اليوم/, '');
    } else {
      for (var name in weekdays) {
        if (text.indexOf(name) >= 0) {
          var target = weekdays[name], cur = new Date().getDay();
          var diff = (target - cur + 7) % 7 || 7;
          date = Y.addDays(date, diff);
          text = text.replace(name, '');
          break;
        }
      }
    }
    var timeMatch = text.match(/الساعة\s*(\d{1,2})(?:[:.](\d{2}))?\s*(صباحًا|صباحا|الصبح|مساءً|مساء|بالليل|ظهرًا|العصر|المغرب)?/);
    if (timeMatch) {
      var h = parseInt(timeMatch[1], 10), min = timeMatch[2] || '00';
      var ap = timeMatch[3] || '';
      if (/مساء|بالليل|العصر|المغرب/.test(ap) && h < 12) h += 12;
      if (/صباح|الصبح/.test(ap) && h === 12) h = 0;
      if (!ap && h >= 1 && h <= 7) h += 12; /* "الساعة 7" alone usually means 7pm */
      time = String(h).padStart(2, '0') + ':' + min;
      text = text.replace(timeMatch[0], '');
    }
    var title = text
      .replace(/^(فكرني|ذكرني|فكّرني|ذكّرني|ضيف|أضف|عايز|عاوز)\s*/g, '')
      .replace(/\s+/g, ' ').trim();
    if (!title) title = raw;
    return { title: title, date: date, time: time };
  };

  function draftConfirm(draft, sourceLabel) {
    Y.form({
      title: '✏️ ' + Y.L('راجع قبل الحفظ', 'Review before saving'),
      note: sourceLabel || '',
      fields: [
        { k: 'title', label: Y.t('title'), required: true, value: draft.title },
        { k: 'date', label: Y.t('date'), type: 'date', value: draft.date || Y.todayStr() },
        { k: 'time', label: Y.t('time'), type: 'time', value: draft.time || '' },
        { k: 'priority', label: Y.L('الأولوية', 'Priority'), type: 'select', value: 'med',
          options: [{ v: 'high', l: Y.L('عالية 🔴', 'High') }, { v: 'med', l: Y.L('متوسطة 🟡', 'Medium') }, { v: 'low', l: Y.L('منخفضة 🟢', 'Low') }] },
        { k: 'reminder', label: Y.L('التذكير', 'Reminder'), type: 'select', value: '30', options: Y.reminderOptions() }
      ],
      onSubmit: function (v) {
        var data = { title: v.title, kind: 'task', date: v.date, time: v.time,
          durationMin: 60, priority: v.priority, notes: '', placeId: null,
          reminderMin: v.reminder === '' ? null : parseInt(v.reminder, 10) };
        data.reminders = data.reminderMin == null ? [] : [data.reminderMin];
        var conflict = Y.findConflict(data, null);
        if (conflict && conflict.suggestion) {
          Y.toast(Y.L('⚠️ تعارض مع «' + conflict.task.title + '» — أقرب وقت فاضي ' + Y.fmtTime(conflict.suggestion),
            '⚠️ Conflict — nearest free slot ' + conflict.suggestion));
        }
        db().tasks.push(Object.assign({ id: Y.uid(), done: false, created: Date.now() }, data));
        Y.save(); Y.toast(Y.t('saved')); Y.go('tasks');
      }
    });
  }

  Y.voiceAddFlow = function () {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    var m = Y.modal('<h2>🎙️ ' + Y.L('ضيف بصوتك', 'Add by voice') + '</h2>' +
      '<p class="muted">' + Y.L('قول مثلًا: «فكرني أذاكر Image Processing بكره الساعة 7»', 'Say e.g. “Remind me to study tomorrow at 7”') + '</p>' +
      '<div style="text-align:center;margin:16px 0"><button class="bigTap" id="vaMic" style="width:130px;height:130px"><span style="font-size:44px">🎙️</span></button>' +
      '<p class="muted" id="vaStatus">' + (SR ? Y.L('دوس الميكروفون واتكلم', 'Tap the mic and speak')
        : Y.L('التعرف على الصوت مش متاح على الجهاز ده — اكتب تحت بدل كده', 'Speech recognition unavailable here — type below')) + '</p></div>' +
      '<input id="vaText" placeholder="' + Y.L('…أو اكتب هنا', '…or type here') + '">' +
      '<div class="row" style="margin-top:14px"><button class="btn" id="vaGo">' + Y.L('جهّزها لي', 'Prepare it') + '</button>' +
      '<button class="btn ghost" id="vaCancel">' + Y.t('cancel') + '</button></div>');
    var input = m.querySelector('#vaText'), status = m.querySelector('#vaStatus');
    m.querySelector('#vaMic').onclick = function () {
      if (!SR) { input.focus(); return; }
      var recog = new SR();
      recog.lang = Y.lang === 'ar' ? 'ar-EG' : 'en-US';
      recog.interimResults = true;
      status.textContent = '🔴 ' + Y.L('بسمعك… اتكلم', 'Listening…');
      recog.onresult = function (e) {
        var txt = '';
        for (var i = 0; i < e.results.length; i++) txt += e.results[i][0].transcript;
        input.value = txt;
      };
      recog.onend = function () { status.textContent = Y.L('راجع النص ودوس «جهّزها لي»', 'Review and tap Prepare'); };
      recog.onerror = function () {
        status.textContent = Y.L('معرفتش أسمعك (التعرف على الصوت بيحتاج نت غالبًا) — اكتب بدل كده', 'Could not hear you (needs internet usually) — type instead');
      };
      try { recog.start(); } catch (e) {}
    };
    m.querySelector('#vaCancel').onclick = Y.closeModal;
    m.querySelector('#vaGo').onclick = function () {
      var v = input.value.trim();
      if (!v) { Y.toast(Y.L('قول أو اكتب حاجة الأول', 'Say or type something first')); return; }
      Y.closeModal();
      draftConfirm(Y.parseArabicTask(v), '🎙️ «' + v + '»');
    };
  };

  /* ---- photo OCR ---- */
  function guessDateFromLine(line) {
    var weekdays = { 'الاحد': 0, 'الأحد': 0, 'الاثنين': 1, 'الثلاثاء': 2, 'الاربعاء': 3, 'الأربعاء': 3, 'الخميس': 4, 'الجمعة': 5, 'السبت': 6,
      'sunday': 0, 'monday': 1, 'tuesday': 2, 'wednesday': 3, 'thursday': 4, 'friday': 5, 'saturday': 6 };
    var lower = line.toLowerCase();
    for (var name in weekdays) {
      if (lower.indexOf(name) >= 0) {
        var diff = (weekdays[name] - new Date().getDay() + 7) % 7;
        return Y.addDays(Y.todayStr(), diff);
      }
    }
    var dm = line.match(/(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?/);
    if (dm) {
      var year = dm[3] ? (dm[3].length === 2 ? '20' + dm[3] : dm[3]) : new Date().getFullYear();
      return year + '-' + String(dm[2]).padStart(2, '0') + '-' + String(dm[1]).padStart(2, '0');
    }
    return Y.todayStr();
  }
  function guessTimeFromLine(line) {
    var tm = normalizeDigits(line).match(/(\d{1,2})[:.](\d{2})\s*(am|pm|ص|م)?/i);
    if (!tm) return '';
    var h = parseInt(tm[1], 10);
    if (/pm|م/i.test(tm[3] || '') && h < 12) h += 12;
    if (/am|ص/i.test(tm[3] || '') && h === 12) h = 0;
    return String(h).padStart(2, '0') + ':' + tm[2];
  }
  Y.photoAddFlow = function () {
    var m = Y.modal('<h2>📷 ' + Y.L('ضيف بصورة', 'Add by photo') + '</h2>' +
      '<p class="muted">' + Y.L('صوّر جدول محاضرات أو ورقة تسليمات أو سكرين شات، وهنقرأ النص ونوزّعه على الأيام — وانت تأكد وتصلّح قبل الحفظ. دقة القراءة بتختلف حسب وضوح الصورة، فراجع كل حاجة.', 'Photograph a schedule or paper; we read the text and distribute it across days — you confirm and fix before saving. Accuracy varies with photo clarity.') + '</p>' +
      '<label class="btn" style="margin:0">📷 ' + Y.L('اختار صورة / صوّر', 'Choose / take photo') +
      '<input type="file" id="photoInput" accept="image/*" capture="environment" style="display:none"></label>' +
      '<div id="photoBox" style="margin-top:14px"></div>' +
      '<div class="row" style="margin-top:14px"><button class="btn ghost" id="photoCancel">' + Y.t('cancel') + '</button></div>');
    m.querySelector('#photoCancel').onclick = Y.closeModal;
    m.querySelector('#photoInput').onchange = function (e) {
      var file = e.target.files[0]; if (!file) return;
      var box = m.querySelector('#photoBox');
      var url = URL.createObjectURL(file);
      box.innerHTML = '<img class="preview" src="' + url + '"><p class="muted" id="ocrStatus">🔍 ' +
        Y.L('بقرأ الصورة… (أول مرة بيحمّل مكتبة القراءة، محتاج نت)', 'Reading photo… (first time loads OCR library, needs internet)') + '</p><div id="draftBox"></div>';
      var load = window.Tesseract ? Promise.resolve()
        : Y.loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
      load.then(function () {
        return window.Tesseract.recognize(file, 'ara+eng');
      }).then(function (res) {
        var text = (res && res.data && res.data.text) || '';
        var lines = text.split('\n').map(function (l) { return l.trim(); })
          .filter(function (l) { return l.length >= 3; }).slice(0, 30);
        showDrafts(box, lines, text);
      }).catch(function () {
        var st = box.querySelector('#ocrStatus');
        if (st) st.textContent = Y.L('معرفتش أقرأ الصورة تلقائيًا (ممكن مفيش نت لتحميل مكتبة القراءة). الصورة قدامك — ضيف العناصر يدويًا من تحت.', 'Could not read automatically (OCR library may need internet). Add items manually below.');
        showDrafts(box, [], '');
      });
    };
    function showDrafts(box, lines, rawText) {
      var st = box.querySelector('#ocrStatus');
      if (st && lines.length) st.textContent = Y.L('لقيت ' + lines.length + ' سطر — علّم على اللي عايز تحفظه وصلّح التاريخ والوقت:', 'Found ' + lines.length + ' lines — tick what to save and fix dates/times:');
      var draftBox = box.querySelector('#draftBox');
      var rows = lines.length ? lines : [''];
      draftBox.innerHTML = rows.map(function (line, i) {
        return '<div class="row" style="margin:8px 0;flex-wrap:nowrap;align-items:flex-start">' +
          '<input type="checkbox" data-draft-check="' + i + '" style="width:auto;margin-top:12px" ' + (line ? 'checked' : '') + '>' +
          '<div style="flex:1"><input data-draft-title="' + i + '" value="' + Y.esc(line) + '" placeholder="' + Y.L('العنوان', 'Title') + '">' +
          '<div class="row" style="margin-top:5px;flex-wrap:nowrap"><input type="date" data-draft-date="' + i + '" value="' + guessDateFromLine(line) + '">' +
          '<input type="time" data-draft-time="' + i + '" value="' + guessTimeFromLine(line) + '"></div></div></div>';
      }).join('') +
      '<div class="row" style="margin-top:12px"><button class="btn" id="saveDrafts">✅ ' + Y.L('احفظ المحدد', 'Save selected') + '</button>' +
      '<button class="btn ghost" id="addDraftRow">+ ' + Y.L('سطر يدوي', 'Manual row') + '</button></div>' +
      (rawText ? '<details style="margin-top:12px"><summary class="muted">' + Y.L('النص الكامل اللي اتقرأ', 'Full extracted text') + '</summary>' +
        '<pre style="white-space:pre-wrap;font-family:inherit">' + Y.esc(rawText) + '</pre></details>' : '');
      draftBox.querySelector('#addDraftRow').onclick = function () {
        rows.push('');
        showDrafts(box, rows, rawText);
      };
      draftBox.querySelector('#saveDrafts').onclick = function () {
        var saved = 0;
        draftBox.querySelectorAll('[data-draft-check]').forEach(function (cb) {
          if (!cb.checked) return;
          var i = cb.dataset.draftCheck;
          var title = draftBox.querySelector('[data-draft-title="' + i + '"]').value.trim();
          if (!title) return;
          db().tasks.push({ id: Y.uid(), title: title, kind: 'task',
            date: draftBox.querySelector('[data-draft-date="' + i + '"]').value || Y.todayStr(),
            time: draftBox.querySelector('[data-draft-time="' + i + '"]').value || '',
            durationMin: 60, priority: 'med', notes: '', placeId: null, reminderMin: 30, reminders: [30], repeatWeekly: false, alarm: false,
            done: false, created: Date.now() });
          saved++;
        });
        Y.save(); Y.closeModal();
        Y.toast(Y.L('اتحفظ ' + saved + ' عنصر ✓', 'Saved ' + saved + ' items ✓'));
        Y.go('calendar');
      };
    }
  };
})();
