/* Youmy books (halal, free & legal only) + languages */
(function () {
  'use strict';
  var db = function () { return Y.db; };

  /* HARD blocklist — sexual/erotic content is never shown, even if free */
  var BLOCK = ['erotic', 'erotica', 'sex', 'sexual', 'porn', 'adult fiction', 'kama sutra', 'kamasutra',
    'lust', 'seduc', 'bdsm', 'fetish', 'hentai', 'playboy', 'penthouse', 'nude', 'nudity',
    'جنسي', 'جنسية', 'إباحي', 'اباحي', 'بورن', 'شهوة', 'شهواني', 'عري', 'كاماسوترا', 'مثير للشهوة'];
  function isBlocked(text) {
    var t = String(text || '').toLowerCase();
    return BLOCK.some(function (w) { return t.indexOf(w) >= 0; });
  }

  Y.pages.books = {
    icon: '📚', title: function () { return Y.t('books'); },
    render: function (el) {
      var view = Y.route.params.view || 'shelf';
      if (view === 'read' && Y.route.params.bookId) { renderReader(el, Y.route.params.bookId); return; }
      el.innerHTML = '<h1 class="pageTitle">📚 ' + Y.t('books') + '</h1>' +
        '<div class="okBox">✅ ' + Y.L('هنا كتب حلال ومجانية ومسموح بتنزيلها قانونًا بس (من Internet Archive وOpen Library). أي كتاب جنسي ممنوع تمامًا حتى لو مجاني، والكتب المدفوعة بنعرض أماكن شرائها أو قراءتها بدل أي نسخة مقرصنة.',
          'Only halal, free, legally downloadable books (Internet Archive & Open Library). Sexual books are never shown; paid books show buy/read options instead of pirated copies.') + '</div>' +
        '<div class="card"><h3>🔍 ' + Y.L('ابحث عن كتاب', 'Search for a book') + '</h3>' +
        '<div class="row"><input id="bookQ" placeholder="' + Y.L('اسم الكتاب…', 'Book title…') + '" style="flex:1">' +
        '<button class="btn" id="bookSearch">' + Y.t('search') + '</button></div>' +
        '<div id="bookResults" style="margin-top:12px"></div></div>' +
        '<div class="card"><h3>📖 ' + Y.L('مكتبتي', 'My library') + '</h3>' +
        (db().books.length ? db().books.map(function (b) {
          return '<div class="item">' +
            (b.cover ? '<img class="bookCover" src="' + Y.esc(b.cover) + '" alt="">' : '<div class="bookCover" style="display:flex;align-items:center;justify-content:center;font-size:30px">📕</div>') +
            '<div class="grow"><div class="title">' + Y.esc(b.title) + '</div>' +
            '<div class="muted">' + Y.esc(b.author || '') + (b.page ? ' · ' + Y.L('وقفت عند صفحة ', 'Stopped at page ') + b.page : '') + '</div>' +
            '<div class="row" style="margin-top:8px">' +
            '<button class="btn small" data-read="' + b.id + '">📖 ' + Y.L('اقرأ', 'Read') + '</button>' +
            '<button class="btn ghost small" data-dl-book="' + b.id + '">⬇️ PDF</button>' +
            '<button class="btn ghost small" data-del-book="' + b.id + '">🗑️</button></div></div></div>';
        }).join('') : Y.empty('📚', Y.L('مكتبتك فاضية — ابحث عن كتاب وضيفه', 'Your library is empty — search and add a book'))) + '</div>';

      el.querySelectorAll('[data-read]').forEach(function (b) {
        b.onclick = function () { Y.go('books', { view: 'read', bookId: b.dataset.read }); };
      });
      el.querySelectorAll('[data-dl-book]').forEach(function (b) {
        b.onclick = function () {
          var book = db().books.find(function (x) { return x.id === b.dataset.dlBook; });
          downloadBook(book);
        };
      });
      el.querySelectorAll('[data-del-book]').forEach(function (b) {
        b.onclick = function () {
          Y.confirm(Y.t('confirmDelete'), function () {
            db().books = db().books.filter(function (x) { return x.id !== b.dataset.delBook; });
            Y.save(); Y.rerender();
          });
        };
      });
      function doSearch() {
        var q = el.querySelector('#bookQ').value.trim();
        var out = el.querySelector('#bookResults');
        if (!q) return;
        if (isBlocked(q)) {
          out.innerHTML = '<div class="warnBox">🚫 ' + Y.L('البحث ده ممنوع — الكتب الجنسية مش متاحة في يومي.', 'This search is not allowed in Youmy.') + '</div>';
          return;
        }
        out.innerHTML = Y.t('loading');
        var iaUrl = 'https://archive.org/advancedsearch.php?q=' +
          encodeURIComponent('(' + q + ') AND mediatype:texts') +
          '&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator&fl%5B%5D=description&fl%5B%5D=subject&fl%5B%5D=collection&fl%5B%5D=access-restricted-item' +
          '&rows=25&output=json';
        var olUrl = 'https://openlibrary.org/search.json?title=' + encodeURIComponent(q) + '&limit=10';
        Promise.all([
          fetch(iaUrl).then(function (r) { return r.json(); }).catch(function () { return null; }),
          fetch(olUrl).then(function (r) { return r.json(); }).catch(function () { return null; })
        ]).then(function (res) {
          var ia = res[0], ol = res[1];
          var docs = (ia && ia.response && ia.response.docs) || [];
          var free = docs.filter(function (d) {
            var coll = [].concat(d.collection || []).join(' ');
            if (d['access-restricted-item'] === true || d['access-restricted-item'] === 'true') return false;
            if (/inlibrary|lending|printdisabled/.test(coll)) return false;
            if (isBlocked(d.title) || isBlocked([].concat(d.subject || []).join(' ')) || isBlocked(d.description)) return false;
            return true;
          }).slice(0, 12);
          var html = '';
          if (free.length) {
            html += '<h4>✅ ' + Y.L('متاح مجانًا وبشكل قانوني (PDF)', 'Free & legal PDF available') + '</h4>' +
              free.map(function (d, i) {
                return '<div class="item"><img class="bookCover" src="https://archive.org/services/img/' + Y.esc(d.identifier) + '" alt="">' +
                  '<div class="grow"><div class="title">' + Y.esc(d.title || d.identifier) + '</div>' +
                  '<div class="muted">' + Y.esc([].concat(d.creator || []).join('، ')) + '</div>' +
                  '<div class="row" style="margin-top:8px"><button class="btn small" data-add-ia="' + i + '">+ ' +
                  Y.L('ضيف لمكتبتي واقرأ', 'Add to library & read') + '</button></div></div></div>';
              }).join('');
          } else {
            html += '<div class="warnBox">' + Y.L('ملقيتش نسخة مجانية قانونية للكتاب ده. دي أماكن شرائه أو قراءته بشكل قانوني:', 'No free legal copy found. Here is where to buy/read it legally:') + '</div>';
          }
          var olDocs = ((ol && ol.docs) || []).filter(function (d) {
            return !isBlocked(d.title) && !isBlocked([].concat(d.subject || []).join(' '));
          }).slice(0, 6);
          if (olDocs.length || !free.length) {
            html += '<h4>🛒 ' + Y.L('شراء / قراءة قانونية', 'Buy / read legally') + '</h4>' +
              (olDocs.length ? olDocs.map(function (d) {
                return '<div class="item"><div class="grow"><div class="title">' + Y.esc(d.title) + '</div>' +
                  '<div class="muted">' + Y.esc([].concat(d.author_name || []).join('، ')) +
                  (d.first_publish_year ? ' · ' + d.first_publish_year : '') + '</div></div>' +
                  '<a class="btn ghost small" target="_blank" rel="noopener" href="https://openlibrary.org' + Y.esc(d.key) + '">Open Library</a>' +
                  '<a class="btn ghost small" target="_blank" rel="noopener" href="https://www.google.com/search?tbm=bks&q=' +
                  encodeURIComponent(d.title + ' ' + ([].concat(d.author_name || [])[0] || '')) + '">Google Books</a></div>';
              }).join('')
              : '<div class="row"><a class="btn ghost small" target="_blank" rel="noopener" href="https://openlibrary.org/search?q=' +
                encodeURIComponent(q) + '">Open Library</a>' +
                '<a class="btn ghost small" target="_blank" rel="noopener" href="https://www.google.com/search?tbm=bks&q=' +
                encodeURIComponent(q) + '">Google Books</a></div>');
          }
          out.innerHTML = html;
          out.querySelectorAll('[data-add-ia]').forEach(function (b) {
            b.onclick = function () {
              var d = free[+b.dataset.addIa];
              var existing = db().books.find(function (x) { return x.iaId === d.identifier; });
              if (!existing) {
                existing = { id: Y.uid(), title: d.title || d.identifier,
                  author: [].concat(d.creator || []).join('، '), iaId: d.identifier,
                  cover: 'https://archive.org/services/img/' + d.identifier, page: 1, added: Date.now() };
                db().books.push(existing); Y.save();
              }
              Y.go('books', { view: 'read', bookId: existing.id });
            };
          });
        }).catch(function () {
          out.innerHTML = '<div class="warnBox">' + Y.t('offline') + '</div>';
        });
      }
      el.querySelector('#bookSearch').onclick = doSearch;
      el.querySelector('#bookQ').addEventListener('keydown', function (e) { if (e.key === 'Enter') doSearch(); });
    }
  };
  function bookPdfUrl(book) {
    return 'https://archive.org/download/' + book.iaId + '/' + book.iaId + '.pdf';
  }
  function downloadBook(book) {
    Y.toast(Y.L('بنزّل الكتاب…', 'Downloading book…'));
    fetch(bookPdfUrl(book)).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.blob();
    }).then(function (blob) {
      Y.download(book.title.replace(/[\\/:*?"<>|]/g, '') + '.pdf', blob, 'application/pdf');
    }).catch(function () {
      window.open(bookPdfUrl(book), '_blank');
    });
  }
  function renderReader(el, bookId) {
    var book = db().books.find(function (b) { return b.id === bookId; });
    if (!book) { Y.go('books'); return; }
    el.innerHTML = '<div class="spread"><button class="btn ghost small" id="readerBack">‹ ' + Y.L('مكتبتي', 'My library') + '</button>' +
      '<b>' + Y.esc(book.title) + '</b>' +
      '<button class="btn ghost small" id="readerDl">⬇️ PDF</button></div>' +
      '<div class="card" style="margin-top:12px;text-align:center"><div id="pdfBox">' + Y.t('loading') + '</div>' +
      '<div class="row" style="justify-content:center;margin-top:12px">' +
      '<button class="btn ghost" id="pdfPrev">‹ ' + Y.L('السابقة', 'Prev') + '</button>' +
      '<span id="pdfPageLbl" class="chip">…</span>' +
      '<button class="btn ghost" id="pdfNext">' + Y.L('التالية', 'Next') + ' ›</button></div></div>';
    el.querySelector('#readerBack').onclick = function () { Y.go('books'); };
    el.querySelector('#readerDl').onclick = function () { downloadBook(book); };
    var pdfDoc = null, pageNum = book.page || 1;
    function drawPage() {
      if (!pdfDoc) return;
      pdfDoc.getPage(pageNum).then(function (page) {
        var box = el.querySelector('#pdfBox');
        var scale = Math.min(2, (box.clientWidth || 700) / page.getViewport({ scale: 1 }).width);
        var viewport = page.getViewport({ scale: scale });
        box.innerHTML = '<canvas class="pdfPage"></canvas>';
        var canvas = box.querySelector('canvas');
        canvas.width = viewport.width; canvas.height = viewport.height;
        page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport });
        el.querySelector('#pdfPageLbl').textContent =
          Y.L('صفحة ', 'Page ') + pageNum + ' / ' + pdfDoc.numPages;
        book.page = pageNum; Y.save();
      });
    }
    el.querySelector('#pdfPrev').onclick = function () { if (pageNum > 1) { pageNum--; drawPage(); } };
    el.querySelector('#pdfNext').onclick = function () {
      if (pdfDoc && pageNum < pdfDoc.numPages) { pageNum++; drawPage(); }
    };
    var load = window.pdfjsLib ? Promise.resolve()
      : Y.loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
    load.then(function () {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      return window.pdfjsLib.getDocument(bookPdfUrl(book)).promise;
    }).then(function (doc) {
      pdfDoc = doc;
      pageNum = Math.min(pageNum, doc.numPages);
      drawPage();
    }).catch(function () {
      var box = el.querySelector('#pdfBox');
      if (box) box.innerHTML = '<div class="warnBox">' +
        Y.L('القارئ الداخلي محتاج نت أول مرة (مكتبة pdf.js) أو الكتاب مش متاح كـ PDF مباشر. تقدر تنزّله وتقراه على جهازك.', 'In-app reader needs internet once (pdf.js) or direct PDF unavailable. Download it instead.') +
        '</div><button class="btn" id="pdfFallbackDl">⬇️ ' + Y.L('تنزيل PDF', 'Download PDF') + '</button>';
      var fb = el.querySelector('#pdfFallbackDl');
      if (fb) fb.onclick = function () { downloadBook(book); };
    });
  }

  /* ---------- LANGUAGES ---------- */
  var LEVELS = [
    ['A1', 'مبتدئ'], ['A2', 'مبتدئ متقدم'], ['B1', 'متوسط'],
    ['B2', 'متوسط متقدم'], ['C1', 'متقدم'], ['C2', 'إتقان']
  ];
  Y.LEVELS = LEVELS;
  var RESOURCES = {
    en: [['BBC Learning English', 'https://www.bbc.co.uk/learningenglish'], ['VOA Learning English', 'https://learningenglish.voanews.com'], ['British Council', 'https://learnenglish.britishcouncil.org']],
    fr: [['TV5Monde — Apprendre le français', 'https://apprendre.tv5monde.com'], ['RFI Savoirs', 'https://savoirs.rfi.fr']],
    de: [['DW — Learn German', 'https://learngerman.dw.com'], ['Goethe-Institut (free exercises)', 'https://www.goethe.de/en/spr/ueb.html']],
    es: [['Instituto Cervantes — AVE Global (free demo)', 'https://ave.cervantes.es'], ['RTVE — Español', 'https://www.rtve.es']],
    tr: [['Yunus Emre Enstitüsü', 'https://www.yee.org.tr'], ['TRT Türkçe', 'https://www.trt.net.tr']],
    it: [['Rai — Imparare l\'italiano', 'https://www.rai.it'], ['Università per Stranieri di Perugia', 'https://www.unistrapg.it']],
    pt: [['Instituto Camões', 'https://www.instituto-camoes.pt']],
    ru: [['Russian for Everyone (free)', 'https://www.russianforeveryone.com']],
    zh: [['ChinesePod (free lessons)', 'https://www.chinesepod.com']],
    ja: [['NHK World — Easy Japanese', 'https://www.nhk.or.jp/lesson/english/']],
    ko: [['Talk To Me In Korean (free)', 'https://talktomeinkorean.com']],
    ar: [['الجزيرة — تعلّم العربية', 'https://learning.aljazeera.net']]
  };
  function genericResources(code, enName) {
    var list = [
      ['🎧 ' + Y.L('استماع', 'Listening') + ' — ' + Y.L('فيديوهات يوتيوب بـ', 'YouTube in ') + enName,
        'https://www.youtube.com/results?search_query=' + encodeURIComponent('learn ' + enName + ' listening practice')],
      ['📖 ' + Y.L('قراءة', 'Reading') + ' — Wikipedia (' + code + ')', 'https://' + code + '.wikipedia.org'],
      ['🗣️ ' + Y.L('نطق الكلمات', 'Pronunciation') + ' — Forvo', 'https://forvo.com/languages/' + code + '/'],
      ['📝 ' + Y.L('جمل وأمثلة', 'Example sentences') + ' — Tatoeba', 'https://tatoeba.org/en/sentences/search?query=&from=' + code],
      ['🧠 ' + Y.L('حفظ الكلمات', 'Vocabulary') + ' — Anki', 'https://apps.ankiweb.net'],
      ['🎮 ' + Y.L('تدريب يومي', 'Daily practice') + ' — Duolingo', 'https://www.duolingo.com'],
      ['💬 ' + Y.L('محادثة مع ناطقين', 'Speaking practice') + ' — italki Community', 'https://www.italki.com/community']
    ];
    (RESOURCES[code] || []).forEach(function (r) { list.unshift(['⭐ ' + r[0], r[1]]); });
    return list;
  }
  function makePlan(level, langAr) {
    var mins = { A1: [10, 10, 5, 5], A2: [15, 15, 10, 5], B1: [20, 20, 15, 10],
      B2: [30, 25, 20, 15], C1: [40, 30, 25, 20], C2: [45, 40, 30, 25] }[level] || [15, 15, 10, 5];
    var focus = {
      A1: ['الحروف والأصوات والتحيات', 'كلمات الحياة اليومية (أكل، بيت، عيلة)', 'الأرقام والوقت والأيام', 'تقديم نفسك بجمل بسيطة', 'أسئلة بسيطة: إيه؟ فين؟ إمتى؟', 'مراجعة الأسبوع + محادثة قصيرة'],
      A2: ['الماضي البسيط وحكاية يومك', 'التسوق والأسعار والمواصلات', 'وصف الناس والأماكن', 'خطط المستقبل القريب', 'محادثة في مطعم/محل', 'مراجعة + كتابة فقرة قصيرة'],
      B1: ['حكاية تجربة كاملة بالماضي', 'التعبير عن رأيك وسببك', 'نصوص قصيرة وفهم الفكرة العامة', 'مقارنات وشروط بسيطة', 'مكالمة/محادثة 10 دقايق', 'مراجعة + تلخيص نص'],
      B2: ['مناقشة موضوعات عامة بثقة', 'قراءة مقالات وفهم التفاصيل', 'كتابة رأي منظم بمقدمة وخاتمة', 'استماع لبودكاست وفهم الحجج', 'تعبيرات اصطلاحية شائعة', 'مراجعة + عرض قصير بصوتك'],
      C1: ['تحليل مقالات متقدمة ونقدها', 'كتابة أكاديمية/مهنية دقيقة', 'مناقشات معقدة ومفردات دقيقة', 'استماع محاضرات وتدوين ملاحظات', 'فروق دقيقة بين المرادفات', 'مراجعة + كتابة مقال كامل'],
      C2: ['قراءة أدبية وتحليل أسلوب', 'كتابة بطلاقة شبه كاملة', 'مناقشة أي موضوع بعمق', 'استماع مواد أصلية بسرعة طبيعية', 'تعبيرات نادرة وبلاغة', 'مراجعة + مشروع كتابة/عرض']
    }[level];
    var plan = [];
    for (var week = 0; week < 4; week++) {
      for (var day = 0; day < 6; day++) {
        plan.push({
          id: Y.uid(), done: false,
          text: Y.L('اليوم ' + (week * 6 + day + 1) + ' — ' + focus[day] + ' (' + langAr + ')\n' +
            '🎧 اسمع ' + mins[0] + ' دقيقة من روابط الاستماع تحت\n' +
            '📖 اقرأ ' + mins[1] + ' دقيقة وطلّع 5 كلمات جديدة\n' +
            '🗣️ اتكلم/اكتب ' + mins[2] + ' دقايق عن موضوع اليوم\n' +
            '🧠 راجع كلماتك ' + mins[3] + ' دقايق بالفلاش كاردز',
            'Day ' + (week * 6 + day + 1) + ' — ' + focus[day])
        });
      }
    }
    return plan;
  }
  Y.pages.languages = {
    icon: '🌍', title: function () { return Y.t('languages'); },
    render: function (el) {
      var mine = db().pages.filter(function (p) { return p.kind === 'language'; });
      el.innerHTML = '<h1 class="pageTitle">🌍 ' + Y.t('languages') + '</h1>' +
        '<p class="sub">' + Y.L('دوّر على أي لغة في العالم واختارها — هتتعملها صفحة بخطة تعلم سهلة واحترافية على مستواك', 'Search any language — we create its page with an easy professional plan for your level') + '</p>' +
        (mine.length ? '<div class="card"><h3>' + Y.L('لغاتي', 'My languages') + '</h3>' + mine.map(function (p) {
          var done = (p.lang.plan || []).filter(function (d) { return d.done; }).length;
          return '<button class="treeItem" data-lang-page="' + p.id + '"><span style="font-size:21px">🌍</span>' +
            '<span class="grow">' + Y.esc(p.title) + ' <span class="chip">' + Y.esc(p.lang.levelLabel || p.lang.level) + '</span></span>' +
            '<span class="muted">' + done + '/' + (p.lang.plan || []).length + ' ' + Y.L('يوم', 'days') + '</span></button>';
        }).join('') + '</div>' : '') +
        '<div class="card"><h3>🔍 ' + Y.L('كل اللغات', 'All languages') + '</h3>' +
        '<label>' + Y.L('اختار لغة من القائمة', 'Pick a language from the list') + '</label>' +
        '<select id="langPick" style="margin-bottom:12px"><option value="">' +
        Y.L('— اختار لغة —', '— Choose a language —') + '</option></select>' +
        '<input id="langSearch" placeholder="' + Y.L('أو اكتب اسم اللغة بالعربي أو English…', 'Or type a language name…') + '" style="margin-bottom:12px">' +
        '<div id="langList">' + Y.t('loading') + '</div></div>';
      el.querySelectorAll('[data-lang-page]').forEach(function (b) {
        b.onclick = function () { Y.go('pages', { id: b.dataset.langPage }); };
      });
      Y.loadData('languages', 'YOUMY_LANGUAGES').then(function (data) {
        var list = el.querySelector('#langList'); if (!list) return;
        /* dropdown with every language; picking one = tapping it below */
        var pick = el.querySelector('#langPick');
        if (pick) {
          pick.innerHTML = '<option value="">' + Y.L('— اختار لغة —', '— Choose a language —') + '</option>' +
            data.languages.map(function (l) {
              return '<option value="' + l.code + '">' + Y.esc(l.ar) + ' (' + Y.esc(l.en) + ')</option>';
            }).join('');
          pick.onchange = function () {
            if (!pick.value) return;
            var btn = list.querySelector('[data-code="' + pick.value + '"]');
            if (btn) { btn.click(); return; }
            draw(pick.value);
            var btn2 = list.querySelector('[data-code="' + pick.value + '"]');
            if (btn2) btn2.click();
          };
        }
        function draw(q) {
          var items = data.languages.filter(function (l) {
            return !q || l.ar.indexOf(q) >= 0 || l.en.toLowerCase().indexOf(q.toLowerCase()) >= 0 || l.code === q.toLowerCase();
          }).slice(0, 60);
          list.innerHTML = items.map(function (l) {
            return '<button class="treeItem" data-code="' + l.code + '"><span class="grow">' + Y.esc(l.ar) +
              ' <span class="muted">(' + Y.esc(l.en) + ')</span></span><span class="chip">' + l.code + '</span></button>';
          }).join('') || Y.empty('🌍');
          list.querySelectorAll('[data-code]').forEach(function (b) {
            b.onclick = function () {
              var lang = data.languages.find(function (l) { return l.code === b.dataset.code; });
              var existing = db().pages.find(function (p) { return p.kind === 'language' && p.lang.code === lang.code; });
              if (existing) { Y.go('pages', { id: existing.id }); return; }
              Y.form({ title: '🌍 ' + lang.ar + ' (' + lang.en + ')',
                note: Y.L('مستواك إيه في اللغة دي؟ الخطة هتتظبط على مستواك.', 'Your level? The plan adapts to it.'),
                fields: [{ k: 'level', label: Y.L('المستوى', 'Level'), type: 'select', value: 'A1',
                  options: LEVELS.map(function (lv) { return { v: lv[0], l: lv[1] + ' (' + lv[0] + ')' }; }) }],
                onSubmit: function (v) {
                  var lvl = LEVELS.find(function (x) { return x[0] === v.level; });
                  var pg = { id: Y.uid(), parentId: null, title: lang.ar, kind: 'language',
                    order: db().pages.length, body: '', items: null,
                    lang: { code: lang.code, ar: lang.ar, en: lang.en, level: v.level,
                      levelLabel: lvl[1] + ' (' + lvl[0] + ')',
                      plan: makePlan(v.level, lang.ar),
                      words: (lang.words || []).map(function (w) {
                        return { id: Y.uid(), w: w.w, meaning: w.meaning, pron: w.pron, known: false };
                      }) } };
                  db().pages.push(pg); Y.save();
                  Y.toast(Y.L('اتعملت صفحة ' + lang.ar + ' 🎉', lang.en + ' page created 🎉'));
                  Y.go('pages', { id: pg.id });
                } });
            };
          });
        }
        draw('');
        el.querySelector('#langSearch').addEventListener('input', function (e) { draw(e.target.value.trim()); });
      });
    }
  };
  Y.renderLanguagePage = function (el, page) {
    var L = page.lang;
    var doneDays = L.plan.filter(function (d) { return d.done; }).length;
    var dayIndex = Math.floor(Date.now() / 86400000);
    var dailyWords = L.words.length ? [0, 1, 2].map(function (i) { return L.words[(dayIndex + i) % L.words.length]; }) : [];
    el.innerHTML =
      '<div class="crumb"><button id="langBack">' + Y.t('languages') + '</button> ‹ <b>' + Y.esc(page.title) + '</b></div>' +
      '<div class="spread"><h1 class="pageTitle">🌍 ' + Y.esc(L.ar) + ' <span class="muted" style="font-size:16px">(' + Y.esc(L.en) + ')</span></h1>' +
      '<span class="chip" style="font-size:14px">' + Y.esc(L.levelLabel) + '</span></div>' +
      '<div class="card"><div class="spread"><h3>📈 ' + Y.L('تقدمك', 'Your progress') + '</h3>' +
      '<button class="btn ghost small" id="changeLevel">' + Y.L('تغيير المستوى', 'Change level') + '</button></div>' +
      '<div class="progress"><i style="width:' + (L.plan.length ? doneDays / L.plan.length * 100 : 0) + '%"></i></div>' +
      '<p class="muted">' + Y.L('خلّصت ' + doneDays + ' من ' + L.plan.length + ' يوم في الخطة', 'Done ' + doneDays + ' of ' + L.plan.length + ' plan days') + '</p></div>' +
      (dailyWords.length ? '<div class="card"><h3>✨ ' + Y.L('كلمات النهاردة', "Today's words") + '</h3>' +
        dailyWords.map(function (w) {
          return '<div class="item"><div class="grow"><div class="title" dir="auto">' + Y.esc(w.w) +
            ' <span class="muted">(' + Y.esc(w.pron || '') + ')</span></div>' +
            '<div class="muted">' + Y.esc(w.meaning) + '</div></div></div>';
        }).join('') + '</div>' : '') +
      '<div class="card"><h3>🔗 ' + Y.L('روابط تعلم مجانية', 'Free learning links') + '</h3>' +
      genericResources(L.code, L.en).map(function (r) {
        return '<div class="item"><div class="grow"><a href="' + Y.esc(r[1]) + '" target="_blank" rel="noopener">' + Y.esc(r[0]) + '</a></div></div>';
      }).join('') + '</div>' +
      '<div class="card"><h3>🗓️ ' + Y.L('خطة التعلم اليومية (قابلة للتعديل)', 'Daily learning plan (editable)') + '</h3>' +
      L.plan.map(function (d, i) {
        return '<div class="item' + (d.done ? ' done' : '') + '">' +
          '<button class="check' + (d.done ? ' on' : '') + '" data-plan-done="' + i + '">' + (d.done ? '✓' : '') + '</button>' +
          '<div class="grow"><div style="white-space:pre-wrap" class="title">' + Y.esc(d.text) + '</div></div>' +
          '<button class="iconBtn" data-plan-edit="' + i + '">✏️</button></div>';
      }).join('') + '</div>' +
      '<div class="card"><div class="spread"><h3>🧠 ' + Y.L('دفتر الكلمات والمراجعة', 'Words notebook & review') + '</h3>' +
      '<div class="row"><button class="btn small" id="addWord">+ ' + Y.L('كلمة', 'Word') + '</button>' +
      '<button class="btn ghost small" id="flashBtn">🃏 ' + Y.L('فلاش كاردز', 'Flashcards') + '</button></div></div>' +
      (L.words.length ? L.words.map(function (w, i) {
        return '<div class="item"><div class="grow"><div class="title" dir="auto">' + Y.esc(w.w) +
          ' <span class="muted">(' + Y.esc(w.pron || '') + ')</span></div>' +
          '<div class="muted">' + Y.esc(w.meaning) + '</div></div>' +
          '<button class="iconBtn" data-del-word="' + i + '">🗑️</button></div>';
      }).join('') : '<p class="muted">' + Y.L('ضيف كلماتك هنا وراجعها بالفلاش كاردز', 'Add your words and review with flashcards') + '</p>') + '</div>' +
      '<div class="card" id="attachBox"></div>' +
      '<button class="btn danger" id="delLang">' + Y.L('حذف صفحة اللغة', 'Delete language page') + '</button>';
    el.querySelector('#langBack').onclick = function () { Y.go('languages'); };
    Y.renderAttachments(el.querySelector('#attachBox'), 'page', page.id, Y.rerender);
    el.querySelector('#changeLevel').onclick = function () {
      Y.form({ title: Y.L('تغيير المستوى', 'Change level'),
        note: Y.L('تغيير المستوى هيعمل خطة جديدة (الخطة الحالية هتتمسح).', 'Changing level creates a new plan.'),
        fields: [{ k: 'level', label: Y.L('المستوى', 'Level'), type: 'select', value: L.level,
          options: LEVELS.map(function (lv) { return { v: lv[0], l: lv[1] + ' (' + lv[0] + ')' }; }) }],
        onSubmit: function (v) {
          var lvl = LEVELS.find(function (x) { return x[0] === v.level; });
          L.level = v.level; L.levelLabel = lvl[1] + ' (' + lvl[0] + ')';
          L.plan = makePlan(v.level, L.ar);
          Y.save(); Y.rerender();
        } });
    };
    el.querySelectorAll('[data-plan-done]').forEach(function (b) {
      b.onclick = function () {
        var d = L.plan[+b.dataset.planDone]; d.done = !d.done; Y.save(); Y.rerender();
      };
    });
    el.querySelectorAll('[data-plan-edit]').forEach(function (b) {
      b.onclick = function () {
        var d = L.plan[+b.dataset.planEdit];
        Y.form({ title: Y.L('تعديل يوم في الخطة', 'Edit plan day'),
          fields: [{ k: 'text', label: Y.L('الخطة', 'Plan'), type: 'textarea', value: d.text }],
          onSubmit: function (v) { d.text = v.text; Y.save(); Y.rerender(); } });
      };
    });
    el.querySelector('#addWord').onclick = function () {
      Y.form({ title: Y.L('كلمة جديدة', 'New word'), fields: [
        { k: 'w', label: Y.L('الكلمة', 'Word'), required: true },
        { k: 'meaning', label: Y.L('معناها', 'Meaning'), required: true },
        { k: 'pron', label: Y.L('النطق (بالعربي)', 'Pronunciation') }
      ], onSubmit: function (v) {
        L.words.push(Object.assign({ id: Y.uid(), known: false }, v)); Y.save(); Y.rerender();
      } });
    };
    el.querySelectorAll('[data-del-word]').forEach(function (b) {
      b.onclick = function () { L.words.splice(+b.dataset.delWord, 1); Y.save(); Y.rerender(); };
    });
    el.querySelector('#flashBtn').onclick = function () {
      if (!L.words.length) { Y.toast(Y.L('ضيف كلمات الأول', 'Add words first')); return; }
      var idx = 0, flipped = false;
      var m = Y.modal('<h2>🃏 ' + Y.L('مراجعة الكلمات', 'Word review') + '</h2>' +
        '<div class="flashCard card" id="flashCard" style="margin-top:14px"></div>' +
        '<div class="row" style="justify-content:center"><button class="btn ghost" id="flashPrev">‹</button>' +
        '<button class="btn" id="flashFlip">' + Y.L('اقلب البطاقة', 'Flip') + '</button>' +
        '<button class="btn ghost" id="flashNext">›</button>' +
        '<button class="btn ghost" id="flashClose">' + Y.L('خلاص', 'Done') + '</button></div>');
      function draw() {
        var w = L.words[idx % L.words.length];
        m.querySelector('#flashCard').innerHTML = flipped
          ? '<div class="w">' + Y.esc(w.meaning) + '</div><div class="muted">' + Y.esc(w.w) + '</div>'
          : '<div class="w" dir="auto">' + Y.esc(w.w) + '</div><div class="muted">(' + Y.esc(w.pron || '') + ')</div>';
      }
      draw();
      m.querySelector('#flashFlip').onclick = function () { flipped = !flipped; draw(); };
      m.querySelector('#flashCard').onclick = function () { flipped = !flipped; draw(); };
      m.querySelector('#flashNext').onclick = function () { idx++; flipped = false; draw(); };
      m.querySelector('#flashPrev').onclick = function () { idx = Math.max(0, idx - 1); flipped = false; draw(); };
      m.querySelector('#flashClose').onclick = Y.closeModal;
    };
    el.querySelector('#delLang').onclick = function () {
      Y.confirm(Y.t('confirmDelete'), function () {
        db().pages = db().pages.filter(function (p) { return p.id !== page.id; });
        Y.save(); Y.go('languages');
      });
    };
  };
})();
