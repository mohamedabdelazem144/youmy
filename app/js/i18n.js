/* Youmy i18n — Arabic default, English toggle, remembers last language */
window.Y = window.Y || {};
Y.lang = localStorage.getItem('youmy_lang') || 'ar';
Y.L = function (ar, en) { return Y.lang === 'ar' ? ar : (en || ar); };
Y.setLang = function (l) {
  Y.lang = l; localStorage.setItem('youmy_lang', l);
  document.documentElement.lang = l;
  document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
};
Y.STR = {
  appName: ['يومي', 'Youmy'],
  tagline: ['منظّم حياتك', 'Your life organizer'],
  home: ['يومي', 'My Day'], tasks: ['مهام ومواعيد', 'Tasks & Appointments'],
  calendar: ['التقويم', 'Calendar'], pages: ['صفحاتي', 'My Pages'],
  expenses: ['المصاريف', 'Expenses'], habits: ['العادات', 'Habits'],
  health: ['الصحة', 'Health'], worship: ['العبادة', 'Worship'],
  notes: ['الملاحظات', 'Notes'], shopping: ['المشتريات', 'Shopping'],
  occasions: ['المناسبات', 'Occasions'], books: ['الكتب', 'Books'],
  languages: ['اللغات', 'Languages'], links: ['روابط محفوظة', 'Saved Links'],
  places: ['أماكن محفوظة', 'Saved Places'], vault: ['خزنة المستندات', 'Document Vault'],
  focus: ['وضع التركيز', 'Focus Mode'], report: ['التقرير الأسبوعي', 'Weekly Report'],
  summaries: ['الملخصات', 'Summaries'], search: ['بحث', 'Search'],
  settings: ['الإعدادات', 'Settings'], more: ['المزيد', 'More'],
  add: ['إضافة', 'Add'], save: ['حفظ', 'Save'], cancel: ['إلغاء', 'Cancel'],
  delete: ['حذف', 'Delete'], edit: ['تعديل', 'Edit'], done: ['تم', 'Done'],
  title: ['العنوان', 'Title'], date: ['التاريخ', 'Date'], time: ['الوقت', 'Time'],
  notesLbl: ['ملاحظات', 'Notes'], amount: ['المبلغ', 'Amount'],
  today: ['النهاردة', 'Today'], tomorrow: ['بكره', 'Tomorrow'],
  confirmDelete: ['متأكد إنك عايز تحذف؟', 'Are you sure you want to delete?'],
  saved: ['اتحفظ ✓', 'Saved ✓'], deleted: ['اتحذف', 'Deleted'],
  searchPh: ['دوّر في كل حاجة…', 'Search everything…'],
  empty: ['مفيش حاجة هنا لسه', 'Nothing here yet'],
  loading: ['جاري التحميل…', 'Loading…'],
  offline: ['محتاج إنترنت للخطوة دي', 'This step needs internet'],
  lock: ['قفل', 'Lock']
};
Y.t = function (k) { var s = Y.STR[k]; return s ? Y.L(s[0], s[1]) : k; };
