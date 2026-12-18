/* ==========================================================================
   إعدادات التحديث التلقائي — المكان الوحيد اللي تعدّل فيه هو:
   windows/package.json  ->  build.publish[0].owner / repo
   ملف البناء (windows/scripts/copy-app.js و android/build.sh) بيولّد
   النسخة دي تلقائيًا من هناك. النسخة اللي هنا للمتصفح بس.
   ========================================================================== */
window.YOUMY_UPDATE = {
  owner: 'mohamedabdelazem144', /* ← اسمك على GitHub (يتغير من package.json) */
  repo: 'youmy',
  version: '1.2.0'
};
