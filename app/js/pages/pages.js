/* Youmy nested pages, subjects + study timer, notes, links, places, vault */
(function () {
  'use strict';
  var db = function () { return Y.db; };
  function childrenOf(parentId) {
    return db().pages.filter(function (p) { return p.parentId === parentId; })
      .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
  }
  function pageTitle(p) { return Y.lang === 'en' && p.titleEn ? p.titleEn : p.title; }
  Y.pageTitle = pageTitle;
  function ancestors(p) {
    var out = [], cur = p;
    while (cur && cur.parentId) {
      cur = db().pages.find(function (x) { return x.id === cur.parentId; });
      if (cur) out.unshift(cur);
    }
    return out;
  }
  function kindIcon(p) {
    return p.kind === 'subject' ? '🎓' : p.kind === 'language' ? '🌍' : p.kind === 'heading' ? '🗂️' : '📄';
  }
  function addPageForm(parentId, presetKind) {
    Y.form({
      title: Y.L('صفحة جديدة', 'New page'),
      fields: [
        { k: 'title', label: Y.t('title'), required: true, placeholder: Y.L('مثال: Image Processing', 'e.g. Image Processing') },
        { k: 'kind', label: Y.L('النوع', 'Type'), type: 'select', value: presetKind || 'page', options: [
          { v: 'page', l: Y.L('📄 صفحة عادية', '📄 Page') },
          { v: 'heading', l: Y.L('🗂️ عنوان رئيسي (جواه صفحات)', '🗂️ Heading (contains pages)') },
          { v: 'subject', l: Y.L('🎓 مادة دراسية (محاضرات وتسليمات ودرجات)', '🎓 Subject (lectures, submissions, grades)') }
        ] }
      ],
      onSubmit: function (v) {
        var sibs = childrenOf(parentId);
        var pg = { id: Y.uid(), parentId: parentId, title: v.title, kind: v.kind,
          order: sibs.length, body: '', items: v.kind === 'subject' ? { lectures: [], submissions: [], exams: [], grades: [] } : null };
        db().pages.push(pg); Y.save(); Y.go('pages', { id: pg.id });
      }
    });
  }
  function movePage(p, dir) {
    var sibs = childrenOf(p.parentId), i = sibs.indexOf(p), j = i + dir;
    if (j < 0 || j >= sibs.length) return;
    var tmp = sibs[i].order; sibs[i].order = sibs[j].order; sibs[j].order = tmp;
    if (sibs[i].order === sibs[j].order) { sibs[i].order = j; sibs[j].order = i; }
    Y.save(); Y.rerender();
  }

  Y.pages.pages = {
    icon: '🗂️', title: function () { return Y.t('pages'); },
    render: function (el) {
      var id = Y.route.params.id || null;
      var page = id ? db().pages.find(function (p) { return p.id === id; }) : null;
      if (id && !page) { Y.go('pages'); return; }
      if (page && page.kind === 'language' && Y.renderLanguagePage) { Y.renderLanguagePage(el, page); return; }
      var kids = childrenOf(id);
      var crumbs = page ? ancestors(page) : [];
      var html = '';
      if (page) {
        html += '<div class="crumb"><button data-crumb="">' + Y.t('pages') + '</button>' +
          crumbs.map(function (c) { return ' ‹ <button data-crumb="' + c.id + '">' + Y.esc(pageTitle(c)) + '</button>'; }).join('') +
          ' ‹ <b>' + Y.esc(pageTitle(page)) + '</b></div>' +
          '<div class="spread"><h1 class="pageTitle">' + kindIcon(page) + ' ' + Y.esc(pageTitle(page)) + '</h1>' +
          '<div class="row"><button class="btn ghost small" id="renameBtn">✏️ ' + Y.L('إعادة تسمية', 'Rename') + '</button>' +
          '<button class="btn ghost small" id="delPageBtn">🗑️</button></div></div>';
      } else {
        html += '<h1 class="pageTitle">🗂️ ' + Y.t('pages') + '</h1>' +
          '<p class="sub">' + Y.L('كل حاجة منظمة زي Notion: عناوين رئيسية، وجواها صفحات، وجواها صفحات…', 'Organized like Notion: headings, pages inside pages…') + '</p>';
      }
      html += '<div class="spread" style="margin:12px 0"><h3 style="margin:0">' +
        (page ? Y.L('الصفحات اللي جوه', 'Sub-pages') : Y.L('العناوين الرئيسية', 'Main headings')) + '</h3>' +
        '<div class="row">' +
        (page && page.title === 'مواد' ? '<button class="btn small" id="addSubjectBtn">🎓 ' + Y.L('مادة جديدة', 'New subject') + '</button>' : '') +
        '<button class="btn small" id="addPageBtn">+ ' + Y.L('صفحة / عنوان', 'Page / heading') + '</button></div></div>';
      html += kids.length ? kids.map(function (p) {
        return '<div class="treeItem"><span style="font-size:21px">' + kindIcon(p) + '</span>' +
          '<button class="grow" data-open="' + p.id + '" style="background:none;border:0;text-align:start;color:var(--text);font-size:16px;font-weight:600;padding:0">' +
          Y.esc(pageTitle(p)) + ' <span class="muted" style="font-size:12px">' +
          (childrenOf(p.id).length ? '(' + childrenOf(p.id).length + ')' : '') + '</span></button>' +
          '<button class="iconBtn" data-up="' + p.id + '">⬆️</button>' +
          '<button class="iconBtn" data-down="' + p.id + '">⬇️</button></div>';
      }).join('') : '<div class="card">' + Y.empty('🗂️', Y.L('مفيش صفحات هنا لسه — ضيف أول صفحة', 'No pages yet — add the first one')) + '</div>';
      if (page) {
        html += '<div class="card"><h3>📝 ' + Y.L('ملاحظات الصفحة', 'Page notes') + '</h3>' +
          '<textarea id="pageBody" rows="5" placeholder="' + Y.L('اكتب أي حاجة هنا…', 'Write anything here…') + '">' + Y.esc(page.body || '') + '</textarea>' +
          '<button class="btn small" id="saveBody" style="margin-top:10px">' + Y.t('save') + '</button></div>';
        if (page.kind === 'subject') html += '<div id="subjectBox"></div>';
        html += '<div class="card" id="attachBox"></div>';
      }
      el.innerHTML = html;
      el.querySelectorAll('[data-crumb]').forEach(function (b) {
        b.onclick = function () { Y.go('pages', b.dataset.crumb ? { id: b.dataset.crumb } : {}); };
      });
      el.querySelectorAll('[data-open]').forEach(function (b) {
        b.onclick = function () { Y.go('pages', { id: b.dataset.open }); };
      });
      el.querySelectorAll('[data-up]').forEach(function (b) {
        b.onclick = function () { movePage(db().pages.find(function (p) { return p.id === b.dataset.up; }), -1); };
      });
      el.querySelectorAll('[data-down]').forEach(function (b) {
        b.onclick = function () { movePage(db().pages.find(function (p) { return p.id === b.dataset.down; }), 1); };
      });
      el.querySelector('#addPageBtn').onclick = function () { addPageForm(id); };
      var asb = el.querySelector('#addSubjectBtn');
      if (asb) asb.onclick = function () { addPageForm(id, 'subject'); };
      if (page) {
        el.querySelector('#renameBtn').onclick = function () {
          Y.form({ title: Y.L('إعادة تسمية', 'Rename'),
            fields: [{ k: 'title', label: Y.t('title'), required: true, value: page.title }],
            onSubmit: function (v) { page.title = v.title; page.titleEn = ''; Y.save(); Y.rerender(); } });
        };
        el.querySelector('#delPageBtn').onclick = function () {
          Y.confirm(Y.L('حذف الصفحة وكل اللي جواها؟', 'Delete this page and everything inside?'), function () {
            var toDel = [page.id];
            for (var i = 0; i < toDel.length; i++) {
              db().pages.forEach(function (p) { if (p.parentId === toDel[i]) toDel.push(p.id); });
            }
            db().files.filter(function (f) { return toDel.indexOf(f.ownerId) >= 0; })
              .forEach(function (f) { Y.fileDel(f.id); });
            db().files = db().files.filter(function (f) { return toDel.indexOf(f.ownerId) < 0; });
            db().pages = db().pages.filter(function (p) { return toDel.indexOf(p.id) < 0; });
            Y.save(); Y.go('pages', page.parentId ? { id: page.parentId } : {});
          });
        };
        el.querySelector('#saveBody').onclick = function () {
          page.body = el.querySelector('#pageBody').value; Y.save(); Y.toast(Y.t('saved'));
        };
        Y.renderAttachments(el.querySelector('#attachBox'), 'page', page.id, Y.rerender);
        if (page.kind === 'subject') renderSubject(el.querySelector('#subjectBox'), page);
      }
    }
  };

  /* ---------- subject sections + study timer ---------- */
  function itemSection(page, key, icon, titleAr, titleEn, withTime, extra) {
    var items = (page.items[key] || []).slice().sort(function (a, b) {
      return (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '');
    });
    return '<div class="card"><div class="spread"><h3>' + icon + ' ' + Y.L(titleAr, titleEn) + '</h3>' +
      '<button class="btn small" data-add="' + key + '">+ ' + Y.t('add') + '</button></div>' +
      (items.length ? items.map(function (it) {
        return '<div class="item"><div class="grow"><div class="title">' + Y.esc(it.title) + '</div>' +
          '<div class="muted">' + (it.date ? Y.fmtDate(it.date) : '') + (it.time ? ' · 🕐 ' + Y.fmtTime(it.time) : '') +
          (it.repeatWeekly ? ' · 🔁 ' + Y.L('كل أسبوع', 'Weekly') : '') +
          (it.place ? ' · 📍 ' + Y.esc(it.place) : '') +
          (extra ? extra(it) : '') + '</div></div>' +
          '<button class="iconBtn" data-edit-item="' + key + ':' + it.id + '">✏️</button></div>';
      }).join('') : '<p class="muted">' + Y.t('empty') + '</p>') + '</div>';
  }
  function subjectItemForm(page, key, item) {
    item = item || {};
    var isGrade = key === 'grades';
    var fields = [{ k: 'title', label: Y.t('title'), required: true, value: item.title || '' }];
    if (isGrade) {
      fields.push({ k: 'score', label: Y.L('الدرجة', 'Score'), type: 'number', value: item.score || '', step: 'any' });
      fields.push({ k: 'total', label: Y.L('من', 'Out of'), type: 'number', value: item.total || 100, step: 'any' });
    } else {
      fields.push({ k: 'date', label: Y.t('date'), type: 'date', value: item.date || Y.todayStr() });
      fields.push({ k: 'time', label: Y.t('time'), type: 'time', value: item.time || '' });
      if (key === 'lectures') {
        fields.push({ k: 'place', label: Y.L('المكان / القاعة', 'Place / hall'), value: item.place || '' });
        fields.push({ k: 'repeatWeekly', label: Y.L('بتتكرر كل أسبوع', 'Repeats weekly'), type: 'checkbox', value: !!item.repeatWeekly });
      }
    }
    fields.push({ k: 'notes', label: Y.t('notesLbl'), type: 'textarea', value: item.notes || '' });
    Y.form({
      title: Y.L('إضافة / تعديل', 'Add / edit'), fields: fields,
      onDelete: item.id ? function () {
        page.items[key] = page.items[key].filter(function (x) { return x.id !== item.id; });
        Y.save(); Y.rerender();
      } : null,
      onSubmit: function (v) {
        if (item.id) Object.assign(item, v);
        else page.items[key].push(Object.assign({ id: Y.uid() }, v));
        Y.save(); Y.rerender();
      }
    });
  }
  Y._timer = null;
  function renderSubject(box, page) {
    if (!page.items) page.items = { lectures: [], submissions: [], exams: [], grades: [] };
    var today = Y.todayStr();
    var weekDays = []; for (var i = 6; i >= 0; i--) weekDays.push(Y.addDays(today, -i));
    var todayMin = db().studySessions.filter(function (s) { return s.subjectId === page.id && s.date === today; })
      .reduce(function (a, s) { return a + s.minutes; }, 0);
    var weekMin = db().studySessions.filter(function (s) { return s.subjectId === page.id && weekDays.indexOf(s.date) >= 0; })
      .reduce(function (a, s) { return a + s.minutes; }, 0);
    var grades = page.items.grades || [];
    var gradePct = grades.length && grades.reduce(function (a, g) { return a + (+g.total || 0); }, 0)
      ? Math.round(grades.reduce(function (a, g) { return a + (+g.score || 0); }, 0) /
          grades.reduce(function (a, g) { return a + (+g.total || 0); }, 0) * 100) : null;
    box.innerHTML =
      '<div class="card"><h3>⏱️ ' + Y.L('مؤقت المذاكرة', 'Study timer') + '</h3>' +
      '<div class="timerBig" id="timerDisplay">--:--</div>' +
      '<p class="muted" style="text-align:center" id="timerMode">' + Y.L('جاهز؟ دوس ابدأ', 'Ready? Press start') + '</p>' +
      '<div class="row" style="justify-content:center">' +
      '<button class="btn" id="timerStart">▶️ ' + Y.L('ابدأ مذاكرة', 'Start studying') + '</button>' +
      '<button class="btn ghost" id="timerBreak">☕ ' + Y.L('راحة', 'Break') + '</button>' +
      '<button class="btn ghost" id="timerStop">⏹️ ' + Y.L('وقف وسجّل', 'Stop & log') + '</button></div>' +
      '<div class="grid c2" style="margin-top:14px">' +
      '<div><label>' + Y.L('دقايق المذاكرة', 'Study minutes') + '</label><input type="number" id="studyMin" min="1" value="' + db().settings.study.studyMin + '"></div>' +
      '<div><label>' + Y.L('دقايق الراحة', 'Break minutes') + '</label><input type="number" id="breakMin" min="1" value="' + db().settings.study.breakMin + '"></div></div>' +
      '<div class="grid c3" style="margin-top:10px">' +
      '<div class="stat"><div class="num">' + (todayMin / 60).toFixed(1) + '</div><div class="lbl">' + Y.L('ساعات مذاكرة النهاردة', 'Study hours today') + '</div></div>' +
      '<div class="stat"><div class="num">' + (weekMin / 60).toFixed(1) + '</div><div class="lbl">' + Y.L('ساعات الأسبوع', 'Hours this week') + '</div></div>' +
      '<div class="stat"><div class="num">' + (gradePct == null ? '—' : gradePct + '%') + '</div><div class="lbl">' + Y.L('متوسط الدرجات', 'Grade average') + '</div></div></div></div>' +
      itemSection(page, 'lectures', '🎓', 'المحاضرات', 'Lectures', true) +
      itemSection(page, 'submissions', '📥', 'التسليمات', 'Submissions', true) +
      itemSection(page, 'exams', '📝', 'الامتحانات', 'Exams', true) +
      itemSection(page, 'grades', '🏅', 'الدرجات', 'Grades', false, function (g) {
        return ' · ' + g.score + '/' + g.total + (g.total ? ' (' + Math.round(g.score / g.total * 100) + '%)' : '');
      });
    box.querySelectorAll('[data-add]').forEach(function (b) {
      b.onclick = function () { subjectItemForm(page, b.dataset.add, null); };
    });
    box.querySelectorAll('[data-edit-item]').forEach(function (b) {
      b.onclick = function () {
        var parts = b.dataset.editItem.split(':');
        subjectItemForm(page, parts[0], page.items[parts[0]].find(function (x) { return x.id === parts[1]; }));
      };
    });
    /* timer */
    var disp = box.querySelector('#timerDisplay'), modeLbl = box.querySelector('#timerMode');
    function fmtLeft(ms) {
      var s = Math.max(0, Math.ceil(ms / 1000));
      return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    }
    function tick() {
      if (!Y._timer) { disp.textContent = '--:--'; return; }
      var left = Y._timer.endsAt - Date.now();
      disp.textContent = fmtLeft(left);
      modeLbl.textContent = (Y._timer.mode === 'study' ? '📚 ' + Y.L('بتذاكر', 'Studying') : '☕ ' + Y.L('راحة', 'Break')) +
        ' — ' + Y.esc(Y._timer.subjectTitle);
      if (left <= 0) finishTimer(true);
    }
    function logSession() {
      if (!Y._timer || Y._timer.mode !== 'study') return;
      var mins = Math.round((Date.now() - Y._timer.startedAt) / 60000);
      if (mins >= 1) {
        db().studySessions.push({ id: Y.uid(), subjectId: page.id, subjectTitle: page.title,
          date: Y.todayStr(), minutes: mins });
        Y.save();
      }
    }
    function finishTimer(completed) {
      var wasStudy = Y._timer && Y._timer.mode === 'study';
      logSession();
      clearInterval(Y._timer && Y._timer.interval);
      Y._timer = null;
      if (completed) {
        if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
        Y.showNotification(wasStudy ? '🎉 ' + Y.L('خلصت جلسة المذاكرة!', 'Study session done!')
          : '☕ ' + Y.L('الراحة خلصت، يلا نكمل', 'Break over, back to it'), page.title, 'timer');
        try {
          var ctx = new (window.AudioContext || window.webkitAudioContext)();
          var o = ctx.createOscillator(); o.frequency.value = 880; o.connect(ctx.destination);
          o.start(); o.stop(ctx.currentTime + 0.4);
        } catch (e) {}
      }
      Y.rerender();
    }
    function startTimer(mode) {
      db().settings.study.studyMin = parseInt(box.querySelector('#studyMin').value, 10) || 25;
      db().settings.study.breakMin = parseInt(box.querySelector('#breakMin').value, 10) || 5;
      Y.save();
      if (Y._timer) { logSession(); clearInterval(Y._timer.interval); }
      var mins = mode === 'study' ? db().settings.study.studyMin : db().settings.study.breakMin;
      Y._timer = { mode: mode, subjectId: page.id, subjectTitle: page.title,
        startedAt: Date.now(), endsAt: Date.now() + mins * 60000, interval: setInterval(tick, 500) };
      tick();
    }
    box.querySelector('#timerStart').onclick = function () { startTimer('study'); };
    box.querySelector('#timerBreak').onclick = function () { startTimer('break'); };
    box.querySelector('#timerStop').onclick = function () {
      if (!Y._timer) { Y.toast(Y.L('المؤقت مش شغال', 'Timer is not running')); return; }
      finishTimer(false); Y.toast(Y.L('اتسجلت الجلسة ✓', 'Session logged ✓'));
    };
    if (Y._timer) { clearInterval(Y._timer.interval); Y._timer.interval = setInterval(tick, 500); tick(); }
  }

  /* ---------- NOTES + voice notes ---------- */
  function noteForm(note) {
    note = note || {};
    Y.form({
      title: note.id ? Y.L('تعديل ملاحظة', 'Edit note') : Y.L('ملاحظة جديدة', 'New note'),
      fields: [
        { k: 'title', label: Y.t('title'), required: true, value: note.title || '' },
        { k: 'body', label: Y.L('النص', 'Text'), type: 'textarea', value: note.body || '' }
      ],
      onDelete: note.id ? function () {
        db().files.filter(function (f) { return f.ownerId === note.id; }).forEach(function (f) { Y.fileDel(f.id); });
        db().files = db().files.filter(function (f) { return f.ownerId !== note.id; });
        db().notes = db().notes.filter(function (n) { return n.id !== note.id; });
        Y.save(); Y.rerender();
      } : null,
      onSubmit: function (v) {
        if (note.id) Object.assign(note, v, { updated: Date.now() });
        else db().notes.unshift(Object.assign({ id: Y.uid(), created: Date.now(), updated: Date.now() }, v));
        Y.save(); Y.rerender();
      }
    });
  }
  Y.pages.notes = {
    icon: '📝', title: function () { return Y.t('notes'); },
    render: function (el) {
      el.innerHTML = '<h1 class="pageTitle">📝 ' + Y.t('notes') + '</h1>' +
        '<p class="sub">' + Y.L('ملاحظات مكتوبة وصوتية — سجّل فكرتك بصوتك وتتحول لكتابة', 'Written & voice notes — record an idea and get it transcribed') + '</p>' +
        '<div class="row" style="margin-bottom:14px"><button class="btn" id="addNote">+ ' + Y.L('ملاحظة', 'Note') + '</button>' +
        '<button class="btn ghost" id="voiceNote">🎙️ ' + Y.L('ملاحظة صوتية', 'Voice note') + '</button></div>' +
        '<div id="notesList">' + (db().notes.length ? db().notes.map(function (n) {
          return '<div class="card"><div class="spread"><h3>' + Y.esc(n.title) + '</h3>' +
            '<span class="muted">' + Y.fmtDate(Y.todayStr(new Date(n.updated || n.created))) + '</span></div>' +
            '<p style="white-space:pre-wrap;margin:0">' + Y.esc(n.body || '') + '</p>' +
            '<div data-audio="' + n.id + '"></div>' +
            '<div class="row" style="margin-top:10px"><button class="btn ghost small" data-edit-note="' + n.id + '">✏️ ' + Y.t('edit') + '</button></div>' +
            '<div data-attach="' + n.id + '" style="margin-top:12px"></div></div>';
        }).join('') : '<div class="card">' + Y.empty('📝') + '</div>') + '</div>';
      el.querySelector('#addNote').onclick = function () { noteForm(null); };
      el.querySelector('#voiceNote').onclick = function () { Y.voiceNoteFlow(); };
      el.querySelectorAll('[data-edit-note]').forEach(function (b) {
        b.onclick = function () { noteForm(db().notes.find(function (n) { return n.id === b.dataset.editNote; })); };
      });
      el.querySelectorAll('[data-attach]').forEach(function (box) {
        Y.renderAttachments(box, 'note', box.dataset.attach, Y.rerender);
      });
      el.querySelectorAll('[data-audio]').forEach(function (box) {
        var f = db().files.find(function (x) { return x.ownerType === 'voicenote' && x.ownerId === box.dataset.audio; });
        if (!f) return;
        Y.fileGet(f.id).then(function (blob) {
          if (blob) box.innerHTML = '<audio controls src="' + URL.createObjectURL(blob) + '"></audio>';
        });
      });
    }
  };
  Y.voiceNoteFlow = function () {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    var m = Y.modal('<h2>🎙️ ' + Y.L('ملاحظة صوتية', 'Voice note') + '</h2>' +
      '<p class="muted" id="vnStatus">' + Y.L('دوس تسجيل واتكلم، وهنحوّل كلامك لكتابة ونحفظ الصوت كمان.', 'Press record and speak; we transcribe and keep the audio.') + '</p>' +
      '<textarea id="vnText" rows="4" placeholder="' + Y.L('النص هيظهر هنا…', 'Transcript appears here…') + '"></textarea>' +
      '<div class="row" style="margin-top:14px"><button class="btn" id="vnRec">🔴 ' + Y.L('ابدأ التسجيل', 'Start recording') + '</button>' +
      '<button class="btn ghost" id="vnSave">' + Y.t('save') + '</button>' +
      '<button class="btn ghost" id="vnCancel">' + Y.t('cancel') + '</button></div>');
    var recorder = null, chunks = [], recog = null, recording = false;
    var status = m.querySelector('#vnStatus'), text = m.querySelector('#vnText'), recBtn = m.querySelector('#vnRec');
    recBtn.onclick = function () {
      if (recording) {
        recording = false;
        if (recorder && recorder.state !== 'inactive') recorder.stop();
        if (recog) try { recog.stop(); } catch (e) {}
        recBtn.textContent = '🔴 ' + Y.L('ابدأ التسجيل', 'Start recording');
        status.textContent = Y.L('خلصنا — راجع النص ودوس حفظ', 'Done — review the text and save');
        return;
      }
      if (!navigator.mediaDevices || !window.MediaRecorder) {
        status.textContent = Y.L('التسجيل الصوتي مش متاح على الجهاز/المتصفح ده. اكتب الملاحظة بنفسك هنا ودوس حفظ.', 'Audio recording is not available here. Type your note and save.');
        if (!SR) return;
      }
      recording = true;
      recBtn.textContent = '⏹️ ' + Y.L('وقف التسجيل', 'Stop');
      status.textContent = '🔴 ' + Y.L('بسجّل… اتكلم', 'Recording… speak now');
      if (navigator.mediaDevices && window.MediaRecorder) {
        navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
          recorder = new MediaRecorder(stream); chunks = [];
          recorder.ondataavailable = function (e) { chunks.push(e.data); };
          recorder.onstop = function () { stream.getTracks().forEach(function (t) { t.stop(); }); };
          recorder.start();
        }).catch(function () {
          status.textContent = Y.L('معرفتش أوصل للميكروفون — اسمح بالميكروفون أو اكتب بنفسك.', 'Microphone blocked — allow it or type instead.');
        });
      }
      if (SR) {
        recog = new SR(); recog.lang = 'ar-EG'; recog.interimResults = true; recog.continuous = true;
        recog.onresult = function (e) {
          var final = '';
          for (var i = 0; i < e.results.length; i++) if (e.results[i].isFinal) final += e.results[i][0].transcript + ' ';
          if (final) text.value = (text.value + ' ' + final).trim();
        };
        recog.onerror = function () {
          status.textContent = Y.L('التحويل لكتابة مش متاح دلوقتي (بيحتاج نت غالبًا) — الصوت هيتحفظ وتقدر تكتب بنفسك.', 'Transcription unavailable (usually needs internet) — audio will still be saved.');
        };
        try { recog.start(); } catch (e) {}
      } else {
        status.textContent = Y.L('بسجّل الصوت… (التحويل لكتابة مش مدعوم هنا، اكتب النص بنفسك)', 'Recording audio… (transcription not supported here, type the text)');
      }
    };
    m.querySelector('#vnCancel').onclick = Y.closeModal;
    m.querySelector('#vnSave').onclick = function () {
      var body = text.value.trim();
      var note = { id: Y.uid(), title: body ? body.slice(0, 40) : Y.L('ملاحظة صوتية', 'Voice note'),
        body: body, created: Date.now(), updated: Date.now() };
      db().notes.unshift(note);
      var finish = function () { Y.save(); Y.closeModal(); Y.go('notes'); Y.toast(Y.t('saved')); };
      if (chunks.length) {
        var blob = new Blob(chunks, { type: (recorder && recorder.mimeType) || 'audio/webm' });
        blob.name = 'voice-' + note.id + '.webm';
        Y.attachFile(blob, 'voicenote', note.id).then(finish).catch(finish);
      } else finish();
    };
  };

  /* ---------- LINKS ---------- */
  Y.pages.links = {
    icon: '🔗', title: function () { return Y.t('links'); },
    render: function (el) {
      var cats = {};
      db().links.forEach(function (l) { (cats[l.category || Y.L('عام', 'General')] = cats[l.category || Y.L('عام', 'General')] || []).push(l); });
      el.innerHTML = '<h1 class="pageTitle">🔗 ' + Y.t('links') + '</h1>' +
        '<p class="sub">' + Y.L('فيديوهات ومقالات وروابط عايز ترجعلها، مصنفة بعناوين', 'Videos, articles and links to come back to, grouped by heading') + '</p>' +
        '<button class="btn" id="addLink" style="margin-bottom:14px">+ ' + Y.L('رابط', 'Link') + '</button>' +
        (Object.keys(cats).length ? Object.keys(cats).map(function (cat) {
          return '<div class="card"><h3>🏷️ ' + Y.esc(cat) + '</h3>' + cats[cat].map(function (l) {
            return '<div class="item"><span style="font-size:19px">🔗</span><div class="grow"><div class="title">' + Y.esc(l.title) + '</div>' +
              '<div class="muted" dir="ltr" style="text-align:start">' + Y.esc(l.url) + '</div></div>' +
              '<a class="btn ghost small" href="' + Y.esc(l.url) + '" target="_blank" rel="noopener">' + Y.L('افتح', 'Open') + '</a>' +
              '<button class="iconBtn" data-del-link="' + l.id + '">🗑️</button></div>';
          }).join('') + '</div>';
        }).join('') : '<div class="card">' + Y.empty('🔗') + '</div>');
      el.querySelector('#addLink').onclick = function () {
        Y.form({ title: Y.L('رابط جديد', 'New link'), fields: [
          { k: 'title', label: Y.t('title'), required: true },
          { k: 'url', label: 'URL', required: true, placeholder: 'https://…' },
          { k: 'category', label: Y.L('التصنيف / العنوان', 'Category heading'), placeholder: Y.L('مثال: كورسات، فيديوهات مفيدة', 'e.g. Courses, Useful videos') }
        ], onSubmit: function (v) {
          if (!/^https?:\/\//i.test(v.url)) v.url = 'https://' + v.url;
          db().links.push(Object.assign({ id: Y.uid() }, v)); Y.save(); Y.rerender();
        } });
      };
      el.querySelectorAll('[data-del-link]').forEach(function (b) {
        b.onclick = function () {
          Y.confirm(Y.t('confirmDelete'), function () {
            db().links = db().links.filter(function (l) { return l.id !== b.dataset.delLink; });
            Y.save(); Y.rerender();
          });
        };
      });
    }
  };

  /* ---------- PLACES ---------- */
  Y.pages.places = {
    icon: '📍', title: function () { return Y.t('places'); },
    render: function (el) {
      el.innerHTML = '<h1 class="pageTitle">📍 ' + Y.t('places') + '</h1>' +
        '<p class="sub">' + Y.L('أماكن بتربطها بمواعيدك وتفتحها على الخريطة بضغطة', 'Places linked to appointments, opened in maps with one tap') + '</p>' +
        '<button class="btn" id="addPlace" style="margin-bottom:14px">+ ' + Y.L('مكان', 'Place') + '</button>' +
        '<div class="card">' + (db().places.length ? db().places.map(function (p) {
          var linked = db().tasks.filter(function (t) { return t.placeId === p.id && !t.done; });
          return '<div class="item"><span style="font-size:20px">📍</span><div class="grow"><div class="title">' + Y.esc(p.name) + '</div>' +
            '<div class="muted">' + Y.esc(p.query || '') +
            (linked.length ? ' · ' + Y.L('مرتبط بـ: ', 'Linked: ') + linked.map(function (t) { return Y.esc(t.title); }).join('، ') : '') + '</div></div>' +
            '<button class="btn ghost small" data-maps="' + Y.esc(p.query || p.name) + '">🗺️ ' + Y.L('الخريطة', 'Maps') + '</button>' +
            '<button class="iconBtn" data-edit-place="' + p.id + '">✏️</button></div>';
        }).join('') : Y.empty('📍')) + '</div>';
      function placeForm(p) {
        p = p || {};
        Y.form({ title: Y.L('مكان', 'Place'), fields: [
          { k: 'name', label: Y.L('اسم المكان', 'Place name'), required: true, value: p.name || '', placeholder: Y.L('مثال: الجامعة', 'e.g. University') },
          { k: 'query', label: Y.L('العنوان أو الإحداثيات (للبحث في الخريطة)', 'Address or coordinates (maps search)'), value: p.query || '', placeholder: Y.L('مثال: جامعة القاهرة', 'e.g. Cairo University') }
        ], onDelete: p.id ? function () {
          db().places = db().places.filter(function (x) { return x.id !== p.id; }); Y.save(); Y.rerender();
        } : null, onSubmit: function (v) {
          if (p.id) Object.assign(p, v); else db().places.push(Object.assign({ id: Y.uid() }, v));
          Y.save(); Y.rerender();
        } });
      }
      el.querySelector('#addPlace').onclick = function () { placeForm(null); };
      el.querySelectorAll('[data-maps]').forEach(function (b) { b.onclick = function () { Y.openMaps(b.dataset.maps); }; });
      el.querySelectorAll('[data-edit-place]').forEach(function (b) {
        b.onclick = function () { placeForm(db().places.find(function (p) { return p.id === b.dataset.editPlace; })); };
      });
    }
  };

  /* ---------- VAULT ---------- */
  Y.pages.vault = {
    icon: '🗄️', title: function () { return Y.t('vault'); },
    render: function (el) {
      if (!Y._vaultUnlocked) {
        el.innerHTML = '<h1 class="pageTitle">🗄️ ' + Y.t('vault') + '</h1>' +
          '<div class="card" style="text-align:center;padding:36px 18px"><div style="font-size:52px">🔐</div>' +
          '<p>' + Y.L('الخزنة مقفولة — دخّل الرقم السري عشان تفتحها', 'Vault is locked — enter your PIN to open it') + '</p>' +
          '<button class="btn" id="unlockVault">' + Y.L('افتح الخزنة', 'Unlock vault') + '</button></div>';
        el.querySelector('#unlockVault').onclick = function () {
          (Y.verifyVaultPinPrompt || Y.verifyPinPrompt)(function () { Y._vaultUnlocked = true; Y.rerender(); });
        };
        return;
      }
      var files = db().files.filter(function (f) { return f.ownerType === 'vault'; });
      el.innerHTML = '<h1 class="pageTitle">🗄️ ' + Y.t('vault') + '</h1>' +
        '<p class="sub">' + Y.L('بطاقة، كارنيه جامعة، أوراق مهمة — محفوظة على جهازك ومقفولة برقمك السري', 'ID, university card, important papers — on your device, behind your PIN') + '</p>' +
        '<div class="row" style="margin-bottom:14px"><label class="btn" style="margin:0">+ ' + Y.L('ضيف مستند', 'Add document') +
        '<input type="file" id="vaultInput" multiple accept="image/*,.pdf,.doc,.docx" style="display:none"></label>' +
        '<button class="btn ghost" id="lockVault">🔒 ' + Y.L('اقفل الخزنة', 'Lock vault') + '</button>' +
        '<button class="btn ghost" id="vaultPinBtn">🔑 ' + Y.L('رقم سري للخزنة لوحدها', 'Vault-only PIN') + '</button></div>' +
        '<div class="grid c2" id="vaultGrid">' + (files.length ? files.map(function (f) {
          return '<div class="card" style="margin:0"><div data-thumb="' + f.id + '"></div>' +
            '<div class="title" style="font-weight:700;margin-top:8px">' + Y.esc(f.name) + '</div>' +
            '<div class="muted">' + Math.max(1, Math.round(f.size / 1024)) + ' KB · ' + Y.fmtDate(Y.todayStr(new Date(f.created))) + '</div>' +
            '<div class="row" style="margin-top:10px"><button class="btn ghost small" data-open="' + f.id + '">👁️ ' + Y.L('افتح', 'Open') + '</button>' +
            '<button class="btn ghost small" data-dl="' + f.id + '">⬇️</button>' +
            '<button class="btn ghost small" data-del="' + f.id + '">🗑️</button></div></div>';
        }).join('') : '<div class="card">' + Y.empty('🗄️', Y.L('الخزنة فاضية — ضيف صورة بطاقتك أو كارنيه الجامعة', 'Vault is empty — add your ID or university card')) + '</div>') + '</div>';
      el.querySelector('#lockVault').onclick = function () { Y._vaultUnlocked = false; Y.rerender(); };
      el.querySelector('#vaultPinBtn').onclick = function () { if (Y.changeVaultPinFlow) Y.changeVaultPinFlow(); };
      el.querySelector('#vaultInput').onchange = function (e) {
        Promise.all(Array.prototype.slice.call(e.target.files).map(function (f) {
          return Y.attachFile(f, 'vault', 'vault');
        })).then(function () { Y.toast(Y.t('saved')); Y.rerender(); });
      };
      files.forEach(function (f) {
        if (!/^image\//.test(f.mime)) return;
        Y.fileGet(f.id).then(function (blob) {
          var box = el.querySelector('[data-thumb="' + f.id + '"]');
          if (blob && box) box.innerHTML = '<img class="preview" src="' + URL.createObjectURL(blob) + '">';
        });
      });
      el.querySelectorAll('[data-open]').forEach(function (b) {
        b.onclick = function () { Y.openFile(db().files.find(function (f) { return f.id === b.dataset.open; }), false); };
      });
      el.querySelectorAll('[data-dl]').forEach(function (b) {
        b.onclick = function () { Y.openFile(db().files.find(function (f) { return f.id === b.dataset.dl; }), true); };
      });
      el.querySelectorAll('[data-del]').forEach(function (b) {
        b.onclick = function () {
          Y.confirm(Y.t('confirmDelete'), function () {
            Y.fileDel(b.dataset.del);
            db().files = db().files.filter(function (f) { return f.id !== b.dataset.del; });
            Y.save(); Y.rerender();
          });
        };
      });
    }
  };
})();
