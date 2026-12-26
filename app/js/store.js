/* Youmy store — local-first DB (localStorage), files in IndexedDB, native bridge */
(function () {
  'use strict';
  var KEY = 'youmy_db_v1';
  Y.uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); };
  Y.todayStr = function (d) {
    d = d || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  Y.addDays = function (dateStr, n) {
    var d = new Date(dateStr + 'T12:00:00'); d.setDate(d.getDate() + n); return Y.todayStr(d);
  };
  Y.nowTime = function () {
    var d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  };

  function seed() {
    var uni = Y.uid(), courses = Y.uid(), life = Y.uid(), subjects = Y.uid();
    return {
      version: 1, updatedAt: Date.now(),
      settings: {
        theme: localStorage.getItem('youmy_theme') || 'white',
        pinHash: null, pinSalt: null,
        morningTime: '10:00', eveningTime: '22:00',
        calendarType: 'gregorian',
        expenseLimit: { amount: 0, period: 'monthly' },
        expenseCategories: ['أكل', 'مواصلات', 'جامعة', 'خروج', 'تسوق', 'فواتير', 'أخرى'],
        currency: 'ج.م',
        prayerNotify: true, adhan: false, adhanUrl: '',
        city: '', lat: null, lon: null,
        waterGoal: 8, waterIntervalMin: 120, waterRemind: false,
        wird: { amount: 5, unit: 'pages', time: '06:00', remind: false },
        ramadan: { suhoor: true, iftar: true, taraweeh: false, taraweehTime: '20:30' },
        study: { studyMin: 25, breakMin: 5, label: 'مذاكرة', breakActivity: 'quran', breakCustom: '' },
        notifButtons: [], errands: { notify: true, time: '17:00', show: 'count' },
        backup: { enabled: true, time: '02:00', lastDate: '' }, vaultPinHash: null, vaultPinSalt: null,
        focusLimits: [],
        autoUpdate: true,
        lockFingerprint: true, lockFace: false
      },
      tasks: [], expenses: [], debts: [], subs: [], habits: [],
      sleep: [], water: {}, exercise: [], occasions: [], shopping: [],
      notes: [], links: [], places: [], books: [], files: [],
      studySessions: [], prayerLog: {}, fasting: {}, top3: {}, healthPlan: null, backups: [],
      quranPos: { surah: 1, ayah: 1 }, quranBookmark: null, wirdLog: {},
      tasbeehTargets: [
        { id: Y.uid(), text: 'أستغفر الله', target: 100 },
        { id: Y.uid(), text: 'اللهم صلِّ وسلِّم على نبينا محمد', target: 1000 },
        { id: Y.uid(), text: 'سبحان الله وبحمده', target: 100 }
      ],
      tasbeehLog: {},
      pages: [
        { id: uni, parentId: null, title: 'كلية', titleEn: 'University', kind: 'heading', order: 0, body: '', items: null },
        { id: subjects, parentId: uni, title: 'مواد', titleEn: 'Subjects', kind: 'heading', order: 0, body: '', items: null },
        { id: courses, parentId: null, title: 'كورسات', titleEn: 'Courses', kind: 'heading', order: 1, body: '', items: null },
        { id: life, parentId: null, title: 'حياتي', titleEn: 'My Life', kind: 'heading', order: 2, body: '', items: null }
      ],
      cache: { weather: null, prayer: null, coords: null }
    };
  }

  var db;
  try { db = JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { db = null; }
  if (!db || db.version !== 1) { db = seed(); }
  /* fill any missing collections (forward-compat) */
  var fresh = seed();
  Object.keys(fresh).forEach(function (k) { if (db[k] === undefined) db[k] = fresh[k]; });
  Object.keys(fresh.settings).forEach(function (k) { if (db.settings[k] === undefined) db.settings[k] = fresh.settings[k]; });
  Y.db = db;

  var saveTimer = null;
  Y.save = function () {
    db.updatedAt = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(db)); }
    catch (e) { if (Y.toast) Y.toast(Y.L('مساحة التخزين مليانة!', 'Storage is full!')); }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      if (Y.scheduleAll) Y.scheduleAll();
      if (Y.syncAuto) Y.syncAuto();
    }, 600);
  };
  Y.replaceDb = function (newDb) {
    Y.db = db = newDb;
    localStorage.setItem(KEY, JSON.stringify(db));
  };

  /* ---------- IndexedDB for file blobs ---------- */
  var idbPromise = null;
  function idb() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise(function (res, rej) {
      if (!window.indexedDB) return rej(new Error('no idb'));
      var rq = indexedDB.open('youmy_files', 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore('files'); };
      rq.onsuccess = function () { res(rq.result); };
      rq.onerror = function () { rej(rq.error); };
    });
    return idbPromise;
  }
  Y.filePut = function (id, blob) {
    return idb().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction('files', 'readwrite');
        tx.objectStore('files').put(blob, id);
        tx.oncomplete = res; tx.onerror = function () { rej(tx.error); };
      });
    });
  };
  Y.fileGet = function (id) {
    return idb().then(function (d) {
      return new Promise(function (res, rej) {
        var rq = d.transaction('files').objectStore('files').get(id);
        rq.onsuccess = function () { res(rq.result || null); };
        rq.onerror = function () { rej(rq.error); };
      });
    });
  };
  Y.fileDel = function (id) {
    return idb().then(function (d) {
      return new Promise(function (res) {
        var tx = d.transaction('files', 'readwrite');
        tx.objectStore('files').delete(id);
        tx.oncomplete = res; tx.onerror = res;
      });
    }).catch(function () {});
  };
  /* attach a File/Blob: stores blob + metadata, returns meta */
  Y.attachFile = function (file, ownerType, ownerId) {
    var meta = {
      id: Y.uid(), name: file.name || ('file-' + Date.now()),
      mime: file.type || 'application/octet-stream', size: file.size || 0,
      ownerType: ownerType, ownerId: ownerId, created: Date.now()
    };
    return Y.filePut(meta.id, file).then(function () {
      Y.db.files.push(meta); Y.save(); return meta;
    });
  };
  Y.openFile = function (meta, download) {
    return Y.fileGet(meta.id).then(function (blob) {
      if (!blob) { Y.toast(Y.L('الملف مش موجود', 'File not found')); return; }
      if (window.YoumyNative && YoumyNative.downloadFile && download) {
        var r = new FileReader();
        r.onload = function () { YoumyNative.downloadFile(meta.name, String(r.result).split(',')[1], meta.mime); };
        r.readAsDataURL(blob); return;
      }
      var url = URL.createObjectURL(blob);
      if (download) {
        var a = document.createElement('a'); a.href = url; a.download = meta.name;
        document.body.appendChild(a); a.click(); a.remove();
      } else { window.open(url, '_blank'); }
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    });
  };

  /* ---------- Native bridge + web notification fallback ---------- */
  Y.native = function () { return window.YoumyNative || null; };
  var webTimers = {};
  Y.notifyAt = function (id, title, body, epochMs) {
    if (epochMs <= Date.now()) return;
    var n = Y.native();
    if (n && n.scheduleNotification) { try { n.scheduleNotification(String(id), title, body, epochMs); return; } catch (e) {} }
    clearTimeout(webTimers[id]);
    var delay = epochMs - Date.now();
    if (delay > 2147483000) return; /* setTimeout ceiling; rescheduled on next open */
    webTimers[id] = setTimeout(function () { Y.showNotification(title, body, id); }, delay);
  };
  /* extended: action buttons / alarm / open-page (native if available) */
  Y.notifyAtEx = function (id, title, body, epochMs, opts) {
    opts = opts || {};
    if (epochMs <= Date.now()) return;
    var n = Y.native();
    if (n && n.scheduleNotificationEx) {
      try {
        n.scheduleNotificationEx(String(id), title, body, epochMs,
          JSON.stringify(opts.actions || []), !!opts.alarm, opts.page || '');
        return;
      } catch (e) {}
    }
    Y.notifyAt(id, title, body, epochMs);
  };
  Y.cancelNotify = function (id) {
    var n = Y.native();
    if (n && n.cancelNotification) { try { n.cancelNotification(String(id)); } catch (e) {} }
    clearTimeout(webTimers[id]);
  };
  Y.showNotification = function (title, body, tag) {
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        if (navigator.serviceWorker && navigator.serviceWorker.controller) {
          navigator.serviceWorker.ready.then(function (reg) {
            reg.showNotification(title, { body: body, tag: String(tag || ''), icon: 'icon-192.png', dir: Y.lang === 'ar' ? 'rtl' : 'ltr' });
          });
        } else { new Notification(title, { body: body, tag: String(tag || '') }); }
      } catch (e) {}
    }
    if (Y.toast) Y.toast(title + (body ? ' — ' + body : ''));
  };
  Y.requestNotifyPermission = function () {
    if ('Notification' in window && Notification.permission === 'default') return Notification.requestPermission();
    return Promise.resolve('Notification' in window ? Notification.permission : 'unsupported');
  };
  Y.openMaps = function (query) {
    var n = Y.native();
    if (n && n.openMaps) { try { n.openMaps(query); return; } catch (e) {} }
    window.open('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query), '_blank');
  };

  /* lazy-load bundled data (script tag works from file://; fetch fallback) */
  Y.loadData = function (name, varName) {
    if (window[varName]) return Promise.resolve(window[varName]);
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = 'data/' + name + '.js';
      s.onload = function () { window[varName] ? res(window[varName]) : rej(new Error('empty')); };
      s.onerror = function () {
        fetch('data/' + name + '.json').then(function (r) { return r.json(); })
          .then(function (j) { window[varName] = j; res(j); }).catch(rej);
      };
      document.head.appendChild(s);
    });
  };
  Y.loadScript = function (src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = src;
      s.onload = res; s.onerror = rej; document.head.appendChild(s);
    });
  };
})();
