/* Youmy auto-update (GitHub Releases) — core side.
   Windows: electron-updater in main.js (download + restart dialog native).
   Android: native bridge checks GitHub, shows dialog, downloads + installs.
   Browser/PWA: no native bridge -> updates arrive by refreshing the page. */
(function () {
  'use strict';
  var cfg = window.YOUMY_UPDATE || {};
  Y.appVersion = cfg.version || '1.1.0';
  Y.updateConfigured = function () {
    return !!(cfg.owner && cfg.repo && cfg.owner !== 'YOUR_GITHUB_USERNAME');
  };

  /* Returns a Promise<{status, version?}>; status one of:
     not-configured | checking | up-to-date | available | downloading |
     ready | error | browser */
  Y.checkForUpdates = function (silent) {
    var native = Y.native && Y.native();
    if (!Y.updateConfigured()) {
      if (!silent) Y.toast(Y.L('التحديث التلقائي لسه ما اتوصلش بمستودع GitHub — شوف ملف «ابدأ-من-هنا»',
        'Auto-update is not connected to a GitHub repo yet — see the start guide'));
      return Promise.resolve({ status: 'not-configured' });
    }
    if (!native || !native.checkForUpdates) {
      if (!silent) Y.toast(Y.L('انت على نسخة المتصفح — حدّث الصفحة عشان توصلك أحدث نسخة',
        'Browser version — refresh the page to get the latest'));
      return Promise.resolve({ status: 'browser' });
    }
    try {
      /* Windows bridge ignores args (config in package.json);
         Android bridge needs owner/repo/silent. */
      var r = native.checkForUpdates(cfg.owner, cfg.repo, !!silent);
      return Promise.resolve(r).then(function (res) {
        if (typeof res === 'string') { try { res = JSON.parse(res); } catch (e) { res = { status: res }; } }
        res = res || { status: 'checking' };
        if (!silent) {
          if (res.status === 'up-to-date') Y.toast(Y.L('انت على أحدث نسخة ✓', 'You are on the latest version ✓'));
          else if (res.status === 'available' || res.status === 'downloading')
            Y.toast(Y.L('فيه تحديث جديد بينزّل دلوقتي…', 'A new update is downloading…'));
          else if (res.status === 'error')
            Y.toast(Y.L('معرفتش أشيّك على تحديثات — اتأكد من النت', 'Could not check for updates — check your connection'));
        }
        return res;
      }).catch(function () {
        if (!silent) Y.toast(Y.L('معرفتش أشيّك على تحديثات — اتأكد من النت', 'Could not check for updates'));
        return { status: 'error' };
      });
    } catch (e) {
      return Promise.resolve({ status: 'error' });
    }
  };

  /* Silent check shortly after boot (if the user left auto-check on). */
  Y.initUpdater = function () {
    var native = Y.native && Y.native();
    if (native && native.onUpdateEvent) {
      try {
        native.onUpdateEvent(function (ev) {
          if (!ev) return;
          if (ev.type === 'available')
            Y.toast(Y.L('فيه تحديث جديد (' + (ev.version || '') + ') بينزّل في الخلفية…',
              'New update (' + (ev.version || '') + ') downloading in background…'));
          else if (ev.type === 'downloaded')
            Y.toast(Y.L('التحديث جاهز — هيتثبت لما تعيد تشغيل البرنامج ✓',
              'Update ready — it installs when you restart the app ✓'));
        });
      } catch (e) {}
    }
    var s = Y.db && Y.db.settings;
    if (s && s.autoUpdate === false) return;
    setTimeout(function () { Y.checkForUpdates(true); }, 6000);
  };
})();
