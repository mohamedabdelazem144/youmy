/* Youmy app shell: PIN lock, navigation, notification scheduling, boot */
(function () {
  'use strict';
  var db = function () { return Y.db; };

  Y.applyTheme = function () {
    var theme = localStorage.getItem('youmy_theme') || db().settings.theme || 'white';
    db().settings.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
  };

  /* ---------- PIN ---------- */
  function hashPin(pin, salt) {
    var str = salt + ':' + pin;
    if (window.crypto && crypto.subtle && window.TextEncoder) {
      return crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)).then(function (buf) {
        return Array.prototype.map.call(new Uint8Array(buf), function (b) {
          return b.toString(16).padStart(2, '0');
        }).join('');
      }).catch(function () { return fallbackHash(str); });
    }
    return Promise.resolve(fallbackHash(str));
  }
  function fallbackHash(str) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677);
    }
    return (h2 >>> 0).toString(16) + (h1 >>> 0).toString(16);
  }
  Y.verifyPin = function (pin) {
    var s = db().settings;
    if (!s.pinHash) return Promise.resolve(true);
    return hashPin(pin, s.pinSalt).then(function (h) { return h === s.pinHash; });
  };
  function pinPadHtml(title, subtitle) {
    return '<div class="lockBox"><img src="icon-192.png" alt="">' +
      '<h1>' + Y.t('appName') + ' <span style="font-size:16px;opacity:.8">| Youmy</span></h1>' +
      '<p style="opacity:.9;margin:0">' + title + '</p>' +
      (subtitle ? '<p style="opacity:.75;font-size:13px">' + subtitle + '</p>' : '') +
      '<div class="pinDots" id="pinDots"></div><div class="err" id="pinErr"></div>' +
      '<div class="pinPad">' +
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (n) { return '<button data-pin="' + n + '">' + n + '</button>'; }).join('') +
      '<button data-pin="bio" id="bioBtn" style="font-size:15px"></button>' +
      '<button data-pin="0">0</button><button data-pin="del">⌫</button></div></div>';
  }
  function wirePinPad(root, onComplete) {
    var pin = '';
    var dots = root.querySelector('#pinDots');
    function draw() {
      dots.innerHTML = pin.split('').map(function () { return '<i class="on"></i>'; }).join('') +
        (pin.length < 4 ? '<i></i>'.repeat(4 - pin.length) : '');
    }
    draw();
    function press(v) {
      if (v === 'del') pin = pin.slice(0, -1);
      else if (v === 'bio') return;
      else if (pin.length < 8) pin += v;
      draw();
      clearTimeout(root._pinTimer);
      if (pin.length >= 4) {
        var entered = pin;
        /* wait briefly so user can type longer PINs; complete on 4+ after pause */
        root._pinTimer = setTimeout(function () { onComplete(entered); }, pin.length >= 6 ? 60 : 650);
      }
    }
    root.querySelectorAll('[data-pin]').forEach(function (b) {
      b.onclick = function () { press(b.dataset.pin); };
    });
    /* Physical keyboard (laptop): digits 0-9 + numpad, Backspace, Enter.
       Only while this lock pad is on screen; never hijack typing in inputs. */
    function onKey(e) {
      if (!dots.isConnected || root.classList.contains('hidden')) {
        document.removeEventListener('keydown', onKey);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      var t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      var k = e.key || '';
      /* Arabic-Indic ٠-٩ and Eastern Arabic ۰-۹ digits -> 0-9 */
      if (k.length === 1) {
        var c = k.charCodeAt(0);
        if (c >= 0x660 && c <= 0x669) k = String(c - 0x660);
        else if (c >= 0x6F0 && c <= 0x6F9) k = String(c - 0x6F0);
      }
      if (/^[0-9]$/.test(k)) { e.preventDefault(); press(k); }
      else if (/^Numpad[0-9]$/.test(e.code || '')) { e.preventDefault(); press(e.code.slice(6)); }
      else if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); press('del'); }
      else if (k === 'Enter' && pin.length >= 4) {
        e.preventDefault();
        clearTimeout(root._pinTimer);
        onComplete(pin);
      } else if (k === 'Escape') { e.preventDefault(); pin = ''; draw(); }
    }
    document.addEventListener('keydown', onKey);
    return {
      reset: function () { pin = ''; draw(); },
      error: function (msg) {
        root.querySelector('#pinErr').textContent = msg;
        pin = ''; draw();
        if (navigator.vibrate) navigator.vibrate(200);
      }
    };
  }
  Y.lockApp = function () {
    Y._vaultUnlocked = false;
    document.getElementById('app').classList.add('hidden');
    var lock = document.getElementById('lock');
    lock.classList.remove('hidden');
    var s = db().settings;
    if (!s.pinHash) {
      /* first open: set PIN */
      var first = null;
      lock.innerHTML = pinPadHtml(
        Y.L('أهلًا بيك في يومي يا محمد 👋', 'Welcome to Youmy, Mohamed 👋'),
        Y.L('اختار رقم سري PIN (4 أرقام أو أكتر) عشان تقفل بيه البرنامج', 'Choose a PIN (4+ digits) to lock the app'));
      var pad = wirePinPad(lock, function (pin) {
        if (!first) {
          first = pin;
          lock.querySelector('.lockBox p').textContent = Y.L('دخّله تاني للتأكيد', 'Enter it again to confirm');
          pad.reset();
        } else if (pin === first) {
          s.pinSalt = Y.uid();
          hashPin(pin, s.pinSalt).then(function (h) {
            s.pinHash = h; Y.save(); unlock();
            Y.toast(Y.L('اتعمل الرقم السري ✓', 'PIN set ✓'));
          });
        } else {
          first = null;
          pad.error(Y.L('الرقمين مش زي بعض، جرّب تاني', 'PINs do not match, try again'));
        }
      });
      return;
    }
    lock.innerHTML = pinPadHtml(Y.L('دخّل الرقم السري', 'Enter your PIN'), '');
    var pad2 = wirePinPad(lock, function (pin) {
      Y.verifyPin(pin).then(function (ok) {
        if (ok) unlock();
        else pad2.error(Y.L('الرقم السري غلط', 'Wrong PIN'));
      });
    });
    var bioBtn = lock.querySelector('#bioBtn');
    var native = Y.native();
    /* Fingerprint / face: each independently chosen in settings (either,
       both, or neither); PIN always works. Android decides which sensor
       actually runs — face needs an enrolled face on the phone. */
    var useFinger = s.lockFingerprint !== false;
    var useFace = !!s.lockFace;
    if (native && native.biometricUnlock && (useFinger || useFace)) {
      window.__youmyBiometricResult = function (ok) { if (ok) unlock(); };
      function bio(mode) { try { native.biometricUnlock(mode); } catch (e) { try { native.biometricUnlock(); } catch (e2) {} } }
      if (useFinger) {
        bioBtn.textContent = '👆';
        bioBtn.title = Y.L('بصمة', 'Fingerprint');
        bioBtn.onclick = function () { bio('fingerprint'); };
      }
      if (useFace) {
        var faceBtn = document.createElement('button');
        faceBtn.className = 'btn ghost';
        faceBtn.style.cssText = 'margin-top:16px;background:rgba(255,255,255,.16);color:#fff';
        faceBtn.textContent = '🙂 ' + Y.L('فتح بالوجه', 'Unlock with face');
        faceBtn.onclick = function () { bio('face'); };
        lock.querySelector('.lockBox').appendChild(faceBtn);
      }
      /* try the chosen method automatically (face first if both) */
      setTimeout(function () { bio(useFace ? 'face' : 'fingerprint'); }, 400);
    }
    function unlock() {
      lock.classList.add('hidden');
      lock.innerHTML = '';
      document.getElementById('app').classList.remove('hidden');
      Y.renderApp();
      Y.scheduleAll();
    }
  };
  Y.verifyPinPrompt = function (onOk) {
    if (!db().settings.pinHash) { onOk(); return; }
    var m = Y.modal('<h2>🔐 ' + Y.L('دخّل الرقم السري', 'Enter your PIN') + '</h2>' +
      '<input id="pinInput" type="password" inputmode="numeric" autocomplete="off" style="font-size:22px;text-align:center;letter-spacing:6px">' +
      '<div class="row" style="margin-top:14px"><button class="btn" id="pinOk">' + Y.L('تأكيد', 'Confirm') + '</button>' +
      '<button class="btn ghost" id="pinCancel">' + Y.t('cancel') + '</button></div>');
    var input = m.querySelector('#pinInput');
    setTimeout(function () { input.focus(); }, 60);
    function go() {
      Y.verifyPin(input.value).then(function (ok) {
        if (ok) { Y.closeModal(); onOk(); }
        else { Y.toast(Y.L('الرقم السري غلط', 'Wrong PIN')); input.value = ''; }
      });
    }
    m.querySelector('#pinOk').onclick = go;
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    m.querySelector('#pinCancel').onclick = Y.closeModal;
  };
  Y.verifyVaultPin = function (pin) {
    var st = db().settings;
    if (!st.vaultPinHash) return Y.verifyPin(pin);
    return hashPin(pin, st.vaultPinSalt).then(function (h) { return h === st.vaultPinHash; });
  };
  Y.verifyVaultPinPrompt = function (onOk) {
    var st = db().settings;
    if (!st.vaultPinHash && !st.pinHash) { onOk(); return; }
    var m = Y.modal('<h2>🔐 ' + Y.L('رقم الخزنة السري', 'Vault PIN') + '</h2>' +
      '<input id="pinInput" type="password" inputmode="numeric" autocomplete="off" style="font-size:22px;text-align:center;letter-spacing:6px">' +
      '<div class="row" style="margin-top:14px"><button class="btn" id="pinOk">' + Y.L('تأكيد', 'Confirm') + '</button>' +
      '<button class="btn ghost" id="pinCancel">' + Y.t('cancel') + '</button></div>');
    var input = m.querySelector('#pinInput');
    setTimeout(function () { input.focus(); }, 60);
    function go() {
      Y.verifyVaultPin(input.value).then(function (ok) {
        if (ok) { Y.closeModal(); onOk(); }
        else { Y.toast(Y.L('الرقم السري غلط', 'Wrong PIN')); input.value = ''; }
      });
    }
    m.querySelector('#pinOk').onclick = go;
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    m.querySelector('#pinCancel').onclick = Y.closeModal;
  };
  Y.changeVaultPinFlow = function () {
    Y.form({ title: Y.L('رقم سري للخزنة لوحدها', 'Vault-only PIN'),
      note: Y.L('رقم مختلف عن رقم البرنامج، للخزنة بس.', 'Different from the app PIN, vault only.'),
      fields: [
        { k: 'pin', label: Y.L('رقم الخزنة الجديد (4+ أرقام)', 'New vault PIN (4+ digits)'), type: 'password', required: true },
        { k: 'pin2', label: Y.L('تأكيد الرقم', 'Confirm PIN'), type: 'password', required: true }
      ], onSubmit: function (v) {
        if (!/^\d{4,}$/.test(v.pin)) { Y.toast(Y.L('لازم 4 أرقام على الأقل', 'At least 4 digits')); return false; }
        if (v.pin !== v.pin2) { Y.toast(Y.L('الرقمين مش زي بعض', 'PINs do not match')); return false; }
        var st = db().settings;
        st.vaultPinSalt = Y.uid();
        hashPin(v.pin, st.vaultPinSalt).then(function (h) {
          st.vaultPinHash = h; Y.save();
          Y.toast(Y.L('اتعمل رقم الخزنة ✓', 'Vault PIN set ✓'));
        });
      } });
  };
  Y.changePinFlow = function () {
    Y.verifyPinPrompt(function () {
      Y.form({ title: Y.L('رقم سري جديد', 'New PIN'), fields: [
        { k: 'pin', label: Y.L('الرقم السري الجديد (4+ أرقام)', 'New PIN (4+ digits)'), type: 'password', required: true },
        { k: 'pin2', label: Y.L('تأكيد الرقم السري', 'Confirm PIN'), type: 'password', required: true }
      ], onSubmit: function (v) {
        if (!/^\d{4,}$/.test(v.pin)) { Y.toast(Y.L('الرقم السري لازم 4 أرقام على الأقل', 'PIN must be at least 4 digits')); return false; }
        if (v.pin !== v.pin2) { Y.toast(Y.L('الرقمين مش زي بعض', 'PINs do not match')); return false; }
        var s = db().settings;
        s.pinSalt = Y.uid();
        hashPin(v.pin, s.pinSalt).then(function (h) { s.pinHash = h; Y.save(); Y.toast(Y.L('اتغيّر الرقم السري ✓', 'PIN changed ✓')); });
      } });
    });
  };

  /* ---------- navigation ---------- */
  var NAV = ['home', 'tasks', 'days', 'calendar', 'pages', 'expenses', 'habits', 'health', 'worship',
    'notes', 'shopping', 'occasions', 'books', 'languages', 'links', 'places', 'vault',
    'focus', 'report', 'summaries', 'settings'];
  var BOTTOM = ['home', 'tasks', 'calendar', 'worship'];
  Y.renderApp = function () {
    var pageId = Y.route.page;
    var page = Y.pages[pageId] || Y.pages.home;
    /* side nav */
    document.getElementById('sideNav').innerHTML =
      '<div class="logo"><img src="icon-192.png" alt=""><div>' + Y.t('appName') +
      '<small>Youmy · ' + Y.t('tagline') + '</small></div></div>' +
      NAV.map(function (id) {
        var p = Y.pages[id];
        return '<button class="navItem' + (id === pageId ? ' active' : '') + '" data-nav="' + id + '">' +
          '<span class="ic">' + p.icon + '</span>' + p.title() + '</button>';
      }).join('');
    /* bottom nav */
    document.getElementById('bottomNav').innerHTML =
      BOTTOM.map(function (id) {
        var p = Y.pages[id];
        return '<button class="' + (id === pageId ? 'active' : '') + '" data-nav="' + id + '">' +
          '<span class="ic">' + p.icon + '</span>' + p.title() + '</button>';
      }).join('') +
      '<button id="moreBtn" class="' + (BOTTOM.indexOf(pageId) < 0 ? 'active' : '') + '"><span class="ic">☰</span>' + Y.t('more') + '</button>';
    /* topbar */
    document.getElementById('topbar').innerHTML =
      '<button class="topBtn" id="searchBtn" style="flex:1;max-width:420px;text-align:start;color:var(--muted)">🔍 ' + Y.t('searchPh') + '</button>' +
      '<span style="flex:1"></span>' +
      '<button class="topBtn" id="themeBtn" title="' + Y.L('الثيم', 'Theme') + '">' +
      ({ white: '⚪', black: '⚫', neon: '💜', sand: '🏜️', dusk: '🌆' }[db().settings.theme] || '🎨') + '</button>' +
      '<button class="topBtn" id="langBtn">' + (Y.lang === 'ar' ? 'EN' : 'عربي') + '</button>' +
      '<button class="topBtn" id="lockBtn" title="' + Y.t('lock') + '">🔒</button>';
    document.querySelectorAll('[data-nav]').forEach(function (b) {
      b.onclick = function () { Y.go(b.dataset.nav); };
    });
    var moreBtn = document.getElementById('moreBtn');
    if (moreBtn) moreBtn.onclick = function () {
      Y.sheet(Y.t('more'), NAV.filter(function (id) { return BOTTOM.indexOf(id) < 0; }).map(function (id) {
        return { icon: Y.pages[id].icon, label: Y.pages[id].title(), fn: function () { Y.go(id); } };
      }));
    };
    document.getElementById('searchBtn').onclick = function () { Y.go('search'); };
    document.getElementById('langBtn').onclick = function () {
      Y.setLang(Y.lang === 'ar' ? 'en' : 'ar'); Y.rerender();
    };
    document.getElementById('themeBtn').onclick = function () {
      var order = ['white', 'sand', 'black', 'dusk', 'neon'];
      var next = order[(order.indexOf(db().settings.theme) + 1) % order.length];
      db().settings.theme = next;
      localStorage.setItem('youmy_theme', next);
      Y.save(); Y.applyTheme(); Y.rerender();
    };
    document.getElementById('lockBtn').onclick = function () { Y.lockApp(); };
    document.getElementById('quickAdd').onclick = function () { Y.quickAdd(); };
    /* page */
    var el = document.getElementById('page');
    el.innerHTML = '';
    page.render(el);
  };

  /* ---------- notification scheduling ---------- */
  function at(dateStr, time) { return new Date(dateStr + 'T' + (time || '09:00') + ':00').getTime(); }
  var adhanTimers = {};
  function playAdhan() {
    var s = db().settings;
    if (!s.adhan) return;
    if (s.adhanUrl) {
      try { new Audio(s.adhanUrl).play(); return; } catch (e) {}
    }
    try {
      var ctx = new (window.AudioContext || window.webkitAudioContext)();
      [660, 880, 660, 880].forEach(function (f, i) {
        var o = ctx.createOscillator(); o.frequency.value = f; o.connect(ctx.destination);
        o.start(ctx.currentTime + i * 0.45); o.stop(ctx.currentTime + i * 0.45 + 0.35);
      });
    } catch (e) {}
  }
  Y.scheduleAll = function () {
    var s = db().settings, today = Y.todayStr(), now = Date.now();
    /* tasks: multiple reminders, weekly repeats, alarm, action buttons */
    db().tasks.forEach(function (t) {
      if (!t.date) return;
      var rems = Y.taskReminders ? Y.taskReminders(t)
        : (t.reminderMin == null ? [] : [t.reminderMin]);
      if (!rems.length && !t.alarm) return;
      var occDates = [t.date];
      if (t.repeatWeekly) {
        occDates = [];
        for (var w = 0; w < 5; w++) occDates.push(Y.addDays(t.date, 7 * w));
        /* also next occurrences from today even if start date passed */
        var d0 = t.date;
        while (d0 < today) d0 = Y.addDays(d0, 7);
        for (var w2 = 0; w2 < 5; w2++) {
          var od = Y.addDays(d0, 7 * w2);
          if (occDates.indexOf(od) < 0) occDates.push(od);
        }
      }
      occDates.forEach(function (occ) {
        var doneOcc = t.repeatWeekly
          ? (t.doneDates || []).indexOf(occ) >= 0 : t.done;
        if (doneOcc) return;
        rems.forEach(function (r, ri) {
          var when = at(occ, t.time || '09:00') - r * 60000;
          if (when > now && when - now < 30 * 86400000) {
            Y.notifyAtEx('task-' + t.id + '-' + occ + '-' + ri,
              '⏰ ' + t.title,
              (t.time ? Y.fmtTime(t.time) + ' · ' : '') + Y.fmtDate(occ),
              when, { actions: Y.notifActions ? Y.notifActions() : [],
                alarm: !!t.alarm && r === 0, page: 'day', taskId: t.id, occDate: occ });
          }
        });
        if (t.alarm && t.time) {
          var aw = at(occ, t.time);
          if (aw > now && aw - now < 30 * 86400000) {
            Y.notifyAtEx('alarm-' + t.id + '-' + occ, '⏰ ' + t.title,
              Y.L('المنبه بيرن', 'Alarm ringing'), aw,
              { actions: Y.notifActions ? Y.notifActions() : [], alarm: true,
                page: 'day', taskId: t.id, occDate: occ });
          }
        }
      });
    });
    /* errands reminder: opens shopping page */
    if (s.errands && s.errands.notify && Y.errandsNotifBody) {
      [today, Y.addDays(today, 1)].forEach(function (d) {
        var body = Y.errandsNotifBody();
        if (!body) return;
        var when = at(d, s.errands.time || '17:00');
        if (when > now) Y.notifyAtEx('errands-' + d, '🧺 ' + Y.L('مشاويرك', 'Your errands'),
          body, when, { page: 'shopping' });
      });
    }
    /* habits: today + tomorrow at remind time */
    db().habits.forEach(function (h) {
      if (!h.remindTime) return;
      [today, Y.addDays(today, 1)].forEach(function (d) {
        if (h.log && h.log[d]) return;
        var when = at(d, h.remindTime);
        if (when > now) Y.notifyAt('habit-' + h.id + '-' + d, '🔥 ' + Y.L('عادتك لسه: ', 'Habit pending: ') + h.title,
          Y.L('اليوم قرب يخلص — حافظ على السلسلة!', 'Day is almost over — keep the streak!'), when);
      });
    });
    /* occasions */
    db().occasions.forEach(function (o) {
      var md = o.date.slice(5);
      var next = today.slice(0, 4) + '-' + md;
      if (next < today) next = (parseInt(today.slice(0, 4), 10) + 1) + '-' + md;
      var when = at(Y.addDays(next, -(o.remindDays || 1)), '09:00');
      if (when > now) Y.notifyAt('occ-' + o.id, '🎂 ' + o.title, Y.fmtDate(next), when);
    });
    /* subscriptions */
    db().subs.forEach(function (sub) {
      var when = at(Y.addDays(sub.nextDate, -(sub.remindDays == null ? 2 : sub.remindDays)), '09:00');
      if (when > now) Y.notifyAt('sub-' + sub.id, '🔁 ' + Y.L('تجديد قريب: ', 'Renewal soon: ') + sub.title,
        Y.fmtMoney(sub.amount) + ' · ' + Y.fmtDate(sub.nextDate), when);
    });
    /* summaries today/tomorrow */
    [today, Y.addDays(today, 1)].forEach(function (d) {
      var mWhen = at(d, s.morningTime), eWhen = at(d, s.eveningTime);
      if (mWhen > now) Y.notifyAt('summary-morning-' + d, '☀️ ' + Y.L('ملخص الصبح', 'Morning summary'),
        Y.morningText().split('\n').slice(1, 4).join(' · '), mWhen);
      if (eWhen > now) Y.notifyAt('summary-evening-' + d, '🌙 ' + Y.L('ملخص آخر اليوم', 'Evening summary'),
        Y.eveningText().split('\n').slice(1, 4).join(' · '), eWhen);
      if (s.wird.remind) {
        var wWhen = at(d, s.wird.time);
        if (wWhen > now) Y.notifyAt('wird-' + d, '📖 ' + Y.L('وردك اليومي', 'Daily wird'),
          s.wird.amount + ' ' + (s.wird.unit === 'pages' ? Y.L('صفحة', 'pages') : Y.L('آية', 'ayahs')), wWhen);
      }
      if (s.ramadan.taraweeh) {
        var tWhen = at(d, s.ramadan.taraweehTime);
        if (tWhen > now) Y.notifyAt('taraweeh-' + d, '🌙 ' + Y.L('صلاة التراويح', 'Taraweeh prayer'), '', tWhen);
      }
    });
    /* water */
    if (s.waterRemind) {
      Y.notifyAt('water-next', '💧 ' + Y.L('اشرب مية', 'Drink water'),
        Y.L('كوباية مية دلوقتي', 'A glass of water now'), now + (s.waterIntervalMin || 120) * 60000);
    }
    /* prayers + ramadan from cache/fetch */
    Y.getPrayerTimes().then(function (p) {
      if (!p) return;
      if (s.prayerNotify) {
        Y.PRAYERS.forEach(function (pr) {
          if (pr[0] === 'Sunrise') return;
          var when = at(today, p.times[pr[0]]);
          if (when > now) {
            Y.notifyAt('prayer-' + pr[0] + '-' + today, '🕌 ' + Y.L('حان وقت صلاة ', 'Time for ') + Y.L(pr[1], pr[2]),
              Y.fmtTime(p.times[pr[0]]), when);
            if (s.adhan && !Y.native()) {
              clearTimeout(adhanTimers[pr[0]]);
              adhanTimers[pr[0]] = setTimeout(playAdhan, when - now);
            }
          }
        });
      }
      if (s.ramadan.iftar) {
        var iftarWhen = at(today, p.times.Maghrib);
        if (iftarWhen > now) Y.notifyAt('iftar-' + today, '🌇 ' + Y.L('وقت الفطار — تقبل الله', 'Iftar time'), Y.fmtTime(p.times.Maghrib), iftarWhen);
      }
      if (s.ramadan.suhoor) {
        var suhoorTime = p.times.Imsak || p.times.Fajr;
        var suhoorWhen = at(Y.addDays(today, 1), suhoorTime) - 30 * 60000;
        if (suhoorWhen > now) Y.notifyAt('suhoor-' + today, '🌅 ' + Y.L('السحور — الإمساك قرب', 'Suhoor — Imsak soon'), Y.fmtTime(suhoorTime), suhoorWhen);
      }
    }).catch(function () {});
  };

  /* ---------- boot ---------- */
  Y.setLang(Y.lang);
  Y.applyTheme();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }
  /* Firebase sync: resume the Gmail session silently if already signed in
     (no-op while unconfigured/offline — the app is fully local then) */
  if (Y.cloudBoot) Y.cloudBoot();
  if (Y.initUpdater) Y.initUpdater();
  Y.lockApp();
})();
