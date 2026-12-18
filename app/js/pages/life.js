/* Youmy life pages: expenses/debts/subs, habits, health, occasions, shopping, focus */
(function () {
  'use strict';
  var db = function () { return Y.db; };

  /* ---------- EXPENSES ---------- */
  Y.pages.expenses = {
    icon: '💰', title: function () { return Y.t('expenses'); },
    render: function (el) {
      var s = db().settings, today = Y.todayStr();
      var periodStart = s.expenseLimit.period === 'weekly' ? Y.addDays(today, -6) : today.slice(0, 8) + '01';
      var periodExp = db().expenses.filter(function (e) { return e.date >= periodStart && e.date <= today; });
      var spent = periodExp.reduce(function (a, e) { return a + (+e.amount || 0); }, 0);
      var limit = s.expenseLimit.amount || 0;
      var remaining = limit - spent;
      var byCat = {};
      periodExp.forEach(function (e) { byCat[e.category] = (byCat[e.category] || 0) + (+e.amount || 0); });
      var recent = db().expenses.slice().sort(function (a, b) { return b.date.localeCompare(a.date); }).slice(0, 40);
      var debtsOpen = db().debts.filter(function (d) { return !d.settled; });
      var owedToMe = debtsOpen.filter(function (d) { return d.direction === 'toMe'; }).reduce(function (a, d) { return a + (+d.amount || 0); }, 0);
      var owedByMe = debtsOpen.filter(function (d) { return d.direction === 'byMe'; }).reduce(function (a, d) { return a + (+d.amount || 0); }, 0);

      el.innerHTML = '<h1 class="pageTitle">💰 ' + Y.t('expenses') + '</h1>' +
        (limit && remaining < limit * 0.15
          ? '<div class="warnBox">⚠️ ' + (remaining < 0
              ? Y.L('عدّيت حد المصروف بـ ', 'You exceeded your limit by ') + Y.fmtMoney(-remaining) + '!'
              : Y.L('قربت تخلّص حد المصروف — فاضل ', 'Near your spending limit — ') + Y.fmtMoney(remaining) + Y.L(' بس', ' left')) + '</div>' : '') +
        '<div class="card"><div class="spread"><h3>🎯 ' + Y.L('حد المصروف', 'Spending limit') +
        ' (' + (s.expenseLimit.period === 'weekly' ? Y.L('أسبوعي', 'Weekly') : Y.L('شهري', 'Monthly')) + ')</h3>' +
        '<button class="btn ghost small" id="setLimit">' + Y.L('تعديل الحد', 'Set limit') + '</button></div>' +
        (limit
          ? '<div class="grid c3"><div class="stat"><div class="num">' + Y.fmtMoney(limit) + '</div><div class="lbl">' + Y.L('الحد', 'Limit') + '</div></div>' +
            '<div class="stat"><div class="num">' + Y.fmtMoney(spent) + '</div><div class="lbl">' + Y.L('صرفت', 'Spent') + '</div></div>' +
            '<div class="stat"><div class="num" style="color:' + (remaining < 0 ? 'var(--danger)' : 'var(--ok)') + '">' + Y.fmtMoney(remaining) + '</div><div class="lbl">' + Y.L('فاضل', 'Remaining') + '</div></div></div>' +
            '<div class="progress" style="margin-top:10px"><i class="' + (spent > limit ? 'over' : '') + '" style="width:' + Math.min(100, spent / limit * 100) + '%"></i></div>'
          : '<p class="muted">' + Y.L('لسه محددتش حد للمصروف — حدّده وهنحسبلك فاضل كام وننبّهك لو قربت تخلّصه.', 'No limit yet — set one and we will track what remains.') + '</p>' +
            '<p>' + Y.L('صرفت الفترة دي: ', 'Spent this period: ') + '<b>' + Y.fmtMoney(spent) + '</b></p>') +
        (Object.keys(byCat).length
          ? '<div class="bars">' + Object.keys(byCat).map(function (c) {
              var max = Math.max.apply(null, Object.values(byCat).concat([1]));
              return '<div class="bar"><span>' + Math.round(byCat[c]) + '</span><i style="height:' + Math.max(4, byCat[c] / max * 80) + 'px"></i><span>' + Y.esc(c) + '</span></div>';
            }).join('') + '</div>' : '') + '</div>' +

        '<div class="card"><div class="spread"><h3>🧾 ' + Y.L('المصاريف', 'Expenses') + '</h3>' +
        '<button class="btn small" id="addExp">+ ' + Y.L('مصروف', 'Expense') + '</button></div>' +
        (recent.length ? recent.map(function (e) {
          return '<div class="item"><div class="grow"><div class="title">' + Y.esc(e.title) + '</div>' +
            '<div class="muted">' + Y.fmtDate(e.date) + ' · <span class="chip">' + Y.esc(e.category) + '</span></div></div>' +
            '<b>' + Y.fmtMoney(e.amount) + '</b><button class="iconBtn" data-edit-exp="' + e.id + '">✏️</button></div>';
        }).join('') : Y.empty('💰')) + '</div>' +

        '<div class="card"><div class="spread"><h3>🤝 ' + Y.L('الديون والسلف', 'Debts & loans') + '</h3>' +
        '<button class="btn small" id="addDebt">+ ' + Y.L('دين', 'Debt') + '</button></div>' +
        '<div class="grid c2"><div class="stat"><div class="num" style="color:var(--ok)">' + Y.fmtMoney(owedToMe) + '</div><div class="lbl">' + Y.L('ليك عند الناس', 'Owed to you') + '</div></div>' +
        '<div class="stat"><div class="num" style="color:var(--danger)">' + Y.fmtMoney(owedByMe) + '</div><div class="lbl">' + Y.L('عليك للناس', 'You owe') + '</div></div></div>' +
        (db().debts.length ? db().debts.map(function (d) {
          return '<div class="item' + (d.settled ? ' done' : '') + '"><button class="check' + (d.settled ? ' on' : '') + '" data-settle="' + d.id + '">' + (d.settled ? '✓' : '') + '</button>' +
            '<div class="grow"><div class="title">' + (d.direction === 'toMe' ? '⬅️ ' + Y.L('ليك عند ', 'Owed by ') : '➡️ ' + Y.L('عليك لـ ', 'You owe ')) + Y.esc(d.person) + '</div>' +
            '<div class="muted">' + Y.esc(d.note || '') + (d.date ? ' · ' + Y.fmtDate(d.date) : '') + (d.settled ? ' · ' + Y.L('اتسدد ✓', 'Settled ✓') : '') + '</div></div>' +
            '<b>' + Y.fmtMoney(d.amount) + '</b><button class="iconBtn" data-edit-debt="' + d.id + '">✏️</button></div>';
        }).join('') : '<p class="muted">' + Y.L('مفيش ديون مسجلة', 'No debts recorded') + '</p>') + '</div>' +

        '<div class="card"><div class="spread"><h3>🔁 ' + Y.L('الاشتراكات والفواتير', 'Subscriptions & bills') + '</h3>' +
        '<button class="btn small" id="addSub">+ ' + Y.L('اشتراك', 'Subscription') + '</button></div>' +
        (db().subs.length ? db().subs.map(function (sub) {
          return '<div class="item"><div class="grow"><div class="title">' + Y.esc(sub.title) + '</div>' +
            '<div class="muted">' + Y.L('التجديد/الدفع: ', 'Renews: ') + Y.fmtDate(sub.nextDate) +
            ' · ' + Y.L('تذكير قبلها بـ ', 'Remind ') + (sub.remindDays || 2) + Y.L(' يوم', ' days before') + '</div></div>' +
            '<b>' + Y.fmtMoney(sub.amount) + '</b>' +
            '<button class="btn ghost small" data-pay-sub="' + sub.id + '">' + Y.L('دفعت ✓', 'Paid ✓') + '</button>' +
            '<button class="iconBtn" data-edit-sub="' + sub.id + '">✏️</button></div>';
        }).join('') : '<p class="muted">' + Y.L('مفيش اشتراكات — ضيف اشتراك النت أو الجيم مثلًا وهنفكّرك قبل التجديد', 'No subscriptions yet') + '</p>') + '</div>';

      function expForm(e) {
        e = e || {};
        Y.form({ title: Y.L('مصروف', 'Expense'), fields: [
          { k: 'title', label: Y.L('صرفت في إيه؟', 'What did you spend on?'), required: true, value: e.title || '' },
          { k: 'amount', label: Y.t('amount') + ' (' + s.currency + ')', type: 'number', step: 'any', min: 0, required: true, value: e.amount || '' },
          { k: 'category', label: Y.L('التصنيف', 'Category'), type: 'select', value: e.category || s.expenseCategories[0],
            options: s.expenseCategories.map(function (c) { return { v: c, l: c }; }).concat([{ v: '__new', l: Y.L('+ تصنيف جديد…', '+ New category…') }]) },
          { k: 'newCategory', label: Y.L('اسم التصنيف الجديد (لو اخترته)', 'New category name'), value: '' },
          { k: 'date', label: Y.t('date'), type: 'date', value: e.date || today }
        ], onDelete: e.id ? function () {
          db().expenses = db().expenses.filter(function (x) { return x.id !== e.id; }); Y.save(); Y.rerender();
        } : null, onSubmit: function (v) {
          if (v.category === '__new') {
            v.category = v.newCategory || Y.L('أخرى', 'Other');
            if (s.expenseCategories.indexOf(v.category) < 0) s.expenseCategories.push(v.category);
          }
          delete v.newCategory;
          if (e.id) Object.assign(e, v); else db().expenses.push(Object.assign({ id: Y.uid() }, v));
          Y.save(); Y.rerender();
        } });
      }
      el.querySelector('#addExp').onclick = function () { expForm(null); };
      el.querySelectorAll('[data-edit-exp]').forEach(function (b) {
        b.onclick = function () { expForm(db().expenses.find(function (x) { return x.id === b.dataset.editExp; })); };
      });
      el.querySelector('#setLimit').onclick = function () {
        Y.form({ title: Y.L('حد المصروف', 'Spending limit'), fields: [
          { k: 'amount', label: Y.L('الحد (' + s.currency + ') — صفر يعني مفيش حد', 'Limit (0 = none)'), type: 'number', step: 'any', min: 0, value: limit },
          { k: 'period', label: Y.L('الفترة', 'Period'), type: 'select', value: s.expenseLimit.period,
            options: [{ v: 'monthly', l: Y.L('شهري', 'Monthly') }, { v: 'weekly', l: Y.L('أسبوعي', 'Weekly') }] },
          { k: 'currency', label: Y.L('العملة', 'Currency'), value: s.currency }
        ], onSubmit: function (v) {
          s.expenseLimit = { amount: v.amount, period: v.period };
          s.currency = v.currency || s.currency;
          Y.save(); Y.rerender();
        } });
      };
      function debtForm(d) {
        d = d || {};
        Y.form({ title: Y.L('دين / سلفة', 'Debt / loan'), fields: [
          { k: 'person', label: Y.L('الشخص', 'Person'), required: true, value: d.person || '' },
          { k: 'direction', label: Y.L('الاتجاه', 'Direction'), type: 'select', value: d.direction || 'toMe',
            options: [{ v: 'toMe', l: Y.L('ليّا عنده (هو مديون لي)', 'He owes me') }, { v: 'byMe', l: Y.L('عليّا ليه (أنا مديون له)', 'I owe him') }] },
          { k: 'amount', label: Y.t('amount'), type: 'number', step: 'any', min: 0, required: true, value: d.amount || '' },
          { k: 'date', label: Y.t('date'), type: 'date', value: d.date || today },
          { k: 'note', label: Y.t('notesLbl'), value: d.note || '' }
        ], onDelete: d.id ? function () {
          db().debts = db().debts.filter(function (x) { return x.id !== d.id; }); Y.save(); Y.rerender();
        } : null, onSubmit: function (v) {
          if (d.id) Object.assign(d, v); else db().debts.push(Object.assign({ id: Y.uid(), settled: false }, v));
          Y.save(); Y.rerender();
        } });
      }
      el.querySelector('#addDebt').onclick = function () { debtForm(null); };
      el.querySelectorAll('[data-edit-debt]').forEach(function (b) {
        b.onclick = function () { debtForm(db().debts.find(function (x) { return x.id === b.dataset.editDebt; })); };
      });
      el.querySelectorAll('[data-settle]').forEach(function (b) {
        b.onclick = function () {
          var d = db().debts.find(function (x) { return x.id === b.dataset.settle; });
          d.settled = !d.settled; Y.save(); Y.rerender();
        };
      });
      function subForm(sub) {
        sub = sub || {};
        Y.form({ title: Y.L('اشتراك / فاتورة', 'Subscription / bill'), fields: [
          { k: 'title', label: Y.t('title'), required: true, value: sub.title || '', placeholder: Y.L('مثال: اشتراك الجيم', 'e.g. Gym') },
          { k: 'amount', label: Y.t('amount'), type: 'number', step: 'any', min: 0, value: sub.amount || '' },
          { k: 'nextDate', label: Y.L('تاريخ التجديد/الدفع الجاي', 'Next renewal date'), type: 'date', value: sub.nextDate || today },
          { k: 'cycleMonths', label: Y.L('بيتجدد كل كام شهر؟', 'Renews every (months)'), type: 'number', min: 1, value: sub.cycleMonths || 1 },
          { k: 'remindDays', label: Y.L('فكّرني قبلها بكام يوم؟', 'Remind days before'), type: 'number', min: 0, value: sub.remindDays == null ? 2 : sub.remindDays },
          { k: 'category', label: Y.L('تصنيف المصروف عند الدفع', 'Expense category when paid'), type: 'select',
            value: sub.category || 'فواتير', options: s.expenseCategories.map(function (c) { return { v: c, l: c }; }) }
        ], onDelete: sub.id ? function () {
          Y.cancelNotify('sub-' + sub.id);
          db().subs = db().subs.filter(function (x) { return x.id !== sub.id; }); Y.save(); Y.rerender();
        } : null, onSubmit: function (v) {
          if (sub.id) Object.assign(sub, v); else db().subs.push(Object.assign({ id: Y.uid() }, v));
          Y.save(); Y.rerender();
        } });
      }
      el.querySelector('#addSub').onclick = function () { subForm(null); };
      el.querySelectorAll('[data-edit-sub]').forEach(function (b) {
        b.onclick = function () { subForm(db().subs.find(function (x) { return x.id === b.dataset.editSub; })); };
      });
      el.querySelectorAll('[data-pay-sub]').forEach(function (b) {
        b.onclick = function () {
          var sub = db().subs.find(function (x) { return x.id === b.dataset.paySub; });
          db().expenses.push({ id: Y.uid(), title: sub.title, amount: sub.amount,
            category: sub.category || 'فواتير', date: today });
          var d = new Date(sub.nextDate + 'T12:00:00');
          d.setMonth(d.getMonth() + (sub.cycleMonths || 1));
          sub.nextDate = Y.todayStr(d);
          Y.save(); Y.toast(Y.L('اتسجل الدفع في المصاريف والتجديد الجاي ', 'Payment recorded; next renewal ') + Y.fmtDate(sub.nextDate));
          Y.rerender();
        };
      });
    }
  };

  /* ---------- HABITS ---------- */
  Y.habitStreak = function (h) {
    var streak = 0, d = Y.todayStr();
    if (!(h.log && h.log[d])) d = Y.addDays(d, -1);
    while (h.log && h.log[d]) { streak++; d = Y.addDays(d, -1); }
    return streak;
  };
  Y.pages.habits = {
    icon: '🔥', title: function () { return Y.t('habits'); },
    render: function (el) {
      var today = Y.todayStr();
      var last7 = []; for (var i = 6; i >= 0; i--) last7.push(Y.addDays(today, -i));
      el.innerHTML = '<h1 class="pageTitle">🔥 ' + Y.t('habits') + '</h1>' +
        '<p class="sub">' + Y.L('علّم على عادتك كل يوم وحافظ على السلسلة', 'Check your habit daily and keep the streak') + '</p>' +
        '<button class="btn" id="addHabit" style="margin-bottom:14px">+ ' + Y.L('عادة', 'Habit') + '</button>' +
        (db().habits.length ? db().habits.map(function (h) {
          var doneToday = !!(h.log && h.log[today]);
          return '<div class="card"><div class="item" style="border:0;padding:0">' +
            '<button class="check' + (doneToday ? ' on' : '') + '" data-habit="' + h.id + '">' + (doneToday ? '✓' : '') + '</button>' +
            '<div class="grow"><div class="title" style="font-size:17px">' + Y.esc(h.title) + '</div>' +
            '<div class="muted">🔥 ' + Y.L('سلسلة ', 'Streak ') + Y.habitStreak(h) + Y.L(' يوم', ' days') +
            (h.remindTime ? ' · ⏰ ' + Y.fmtTime(h.remindTime) : '') + '</div>' +
            '<div class="row" style="gap:4px;margin-top:7px">' + last7.map(function (d) {
              return '<span title="' + d + '" style="width:26px;height:26px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;font-size:12px;background:' +
                (h.log && h.log[d] ? 'var(--accent);color:#fff' : 'var(--surface2);color:var(--muted)') + '">' +
                new Date(d + 'T12:00:00').getDate() + '</span>';
            }).join('') + '</div></div>' +
            '<button class="iconBtn" data-edit-habit="' + h.id + '">✏️</button></div></div>';
        }).join('') : '<div class="card">' + Y.empty('🔥', Y.L('ضيف أول عادة: قراءة، رياضة، مذاكرة…', 'Add your first habit')) + '</div>');
      function habitForm(h) {
        h = h || {};
        Y.form({ title: Y.L('عادة', 'Habit'), fields: [
          { k: 'title', label: Y.L('العادة', 'Habit'), required: true, value: h.title || '', placeholder: Y.L('مثال: أقرأ 10 صفحات', 'e.g. Read 10 pages') },
          { k: 'remindTime', label: Y.L('وقت التذكير لو لسه معملتهاش', 'Reminder time if not done'), type: 'time', value: h.remindTime || '21:00' }
        ], onDelete: h.id ? function () {
          Y.cancelNotify('habit-' + h.id);
          db().habits = db().habits.filter(function (x) { return x.id !== h.id; }); Y.save(); Y.rerender();
        } : null, onSubmit: function (v) {
          if (h.id) Object.assign(h, v);
          else db().habits.push(Object.assign({ id: Y.uid(), log: {} }, v));
          Y.save(); Y.rerender();
        } });
      }
      el.querySelector('#addHabit').onclick = function () { habitForm(null); };
      el.querySelectorAll('[data-habit]').forEach(function (b) {
        b.onclick = function () {
          var h = db().habits.find(function (x) { return x.id === b.dataset.habit; });
          h.log = h.log || {};
          if (h.log[today]) delete h.log[today]; else h.log[today] = true;
          Y.save(); Y.rerender();
        };
      });
      el.querySelectorAll('[data-edit-habit]').forEach(function (b) {
        b.onclick = function () { habitForm(db().habits.find(function (x) { return x.id === b.dataset.editHabit; })); };
      });
    }
  };

  /* ---------- HEALTH ---------- */
  Y.pages.health = {
    icon: '🏃', title: function () { return Y.t('health'); },
    render: function (el) {
      var today = Y.todayStr(), s = db().settings;
      var waterToday = db().water[today] || 0;
      var sleepToday = db().sleep.find(function (x) { return x.date === today; });
      el.innerHTML = '<h1 class="pageTitle">🏃 ' + Y.t('health') + '</h1>' +
        '<div class="grid c2">' +
        '<div class="card" style="text-align:center"><h3>💧 ' + Y.L('المية', 'Water') + '</h3>' +
        '<div style="font-size:30px;letter-spacing:3px">' + '💧'.repeat(Math.min(waterToday, 12)) + '</div>' +
        '<div class="stat"><div class="num">' + waterToday + '/' + s.waterGoal + '</div><div class="lbl">' + Y.L('كوبايات النهاردة', 'Glasses today') + '</div></div>' +
        '<div class="progress"><i style="width:' + Math.min(100, waterToday / s.waterGoal * 100) + '%"></i></div>' +
        '<div class="row" style="justify-content:center;margin-top:12px">' +
        '<button class="btn" id="waterPlus">+ 💧</button><button class="btn ghost" id="waterMinus">−</button>' +
        '<button class="btn ghost small" id="waterSettings">⚙️</button></div></div>' +
        '<div class="card"><h3>😴 ' + Y.L('النوم', 'Sleep') + '</h3>' +
        '<p>' + (sleepToday ? Y.L('نمت النهاردة ', 'Slept ') + '<b>' + sleepToday.hours + '</b> ' + Y.L('ساعة', 'hours')
          : Y.L('لسه مسجلتش نوم النهاردة', "Today's sleep not logged")) + '</p>' +
        '<button class="btn" id="logSleep">' + Y.L('سجّل نوم النهاردة', "Log today's sleep") + '</button>' +
        '<div style="margin-top:10px">' + db().sleep.slice().sort(function (a, b) { return b.date.localeCompare(a.date); }).slice(0, 5).map(function (x) {
          return '<div class="item"><div class="grow">' + Y.fmtDate(x.date) + '</div><b>' + x.hours + ' ' + Y.L('ساعة', 'h') + '</b></div>';
        }).join('') + '</div></div></div>' +
        '<div class="card"><div class="spread"><h3>🏋️ ' + Y.L('الرياضة / الجيم', 'Exercise / gym') + '</h3>' +
        '<button class="btn small" id="addEx">+ ' + Y.L('تمرين', 'Workout') + '</button></div>' +
        (db().exercise.length ? db().exercise.slice().sort(function (a, b) { return b.date.localeCompare(a.date); }).slice(0, 15).map(function (e) {
          return '<div class="item"><span style="font-size:19px">🏋️</span><div class="grow"><div class="title">' + Y.esc(e.title) + '</div>' +
            '<div class="muted">' + Y.fmtDate(e.date) + (e.minutes ? ' · ' + e.minutes + ' ' + Y.L('دقيقة', 'min') : '') + '</div></div>' +
            '<button class="iconBtn" data-del-ex="' + e.id + '">🗑️</button></div>';
        }).join('') : Y.empty('🏋️')) + '</div>';
      el.querySelector('#waterPlus').onclick = function () {
        db().water[today] = waterToday + 1; Y.save(); Y.rerender();
        if (waterToday + 1 === s.waterGoal) Y.toast(Y.L('وصلت لهدف المية النهاردة 🎉', 'Water goal reached 🎉'));
      };
      el.querySelector('#waterMinus').onclick = function () {
        db().water[today] = Math.max(0, waterToday - 1); Y.save(); Y.rerender();
      };
      el.querySelector('#waterSettings').onclick = function () {
        Y.form({ title: Y.L('إعدادات المية', 'Water settings'), fields: [
          { k: 'waterGoal', label: Y.L('هدف الكوبايات في اليوم', 'Daily glasses goal'), type: 'number', min: 1, value: s.waterGoal },
          { k: 'waterRemind', label: Y.L('فكّرني أشرب مية', 'Remind me to drink'), type: 'checkbox', value: s.waterRemind },
          { k: 'waterIntervalMin', label: Y.L('كل كام دقيقة؟', 'Every (minutes)'), type: 'number', min: 15, value: s.waterIntervalMin }
        ], onSubmit: function (v) { Object.assign(s, v); Y.save(); Y.rerender(); } });
      };
      el.querySelector('#logSleep').onclick = function () {
        Y.form({ title: Y.L('نوم النهاردة', "Today's sleep"), fields: [
          { k: 'hours', label: Y.L('نمت كام ساعة؟', 'Hours slept'), type: 'number', step: 'any', min: 0, required: true, value: sleepToday ? sleepToday.hours : 7 },
          { k: 'date', label: Y.t('date'), type: 'date', value: today }
        ], onSubmit: function (v) {
          var ex = db().sleep.find(function (x) { return x.date === v.date; });
          if (ex) ex.hours = v.hours; else db().sleep.push({ id: Y.uid(), date: v.date, hours: v.hours });
          Y.save(); Y.rerender();
        } });
      };
      el.querySelector('#addEx').onclick = function () {
        Y.form({ title: Y.L('تمرين', 'Workout'), fields: [
          { k: 'title', label: Y.L('عملت إيه؟', 'What did you do?'), required: true, placeholder: Y.L('مثال: جيم — صدر وتراي', 'e.g. Gym — chest') },
          { k: 'minutes', label: Y.L('المدة (دقايق)', 'Minutes'), type: 'number', min: 0, value: 60 },
          { k: 'date', label: Y.t('date'), type: 'date', value: today }
        ], onSubmit: function (v) { db().exercise.push(Object.assign({ id: Y.uid() }, v)); Y.save(); Y.rerender(); } });
      };
      el.querySelectorAll('[data-del-ex]').forEach(function (b) {
        b.onclick = function () {
          db().exercise = db().exercise.filter(function (x) { return x.id !== b.dataset.delEx; });
          Y.save(); Y.rerender();
        };
      });
    }
  };

  /* ---------- OCCASIONS ---------- */
  Y.pages.occasions = {
    icon: '🎂', title: function () { return Y.t('occasions'); },
    render: function (el) {
      var today = Y.todayStr();
      function nextOccurrence(o) {
        var md = o.date.slice(5);
        var thisYear = today.slice(0, 4) + '-' + md;
        return thisYear >= today ? thisYear : (parseInt(today.slice(0, 4), 10) + 1) + '-' + md;
      }
      var sorted = db().occasions.slice().sort(function (a, b) { return nextOccurrence(a).localeCompare(nextOccurrence(b)); });
      el.innerHTML = '<h1 class="pageTitle">🎂 ' + Y.t('occasions') + '</h1>' +
        '<p class="sub">' + Y.L('أعياد ميلاد ومناسبات بتتكرر كل سنة، وتذكير قبلها بالمدة اللي تختارها', 'Birthdays & occasions repeating yearly, with your chosen reminder lead time') + '</p>' +
        '<button class="btn" id="addOcc" style="margin-bottom:14px">+ ' + Y.L('مناسبة', 'Occasion') + '</button>' +
        '<div class="card">' + (sorted.length ? sorted.map(function (o) {
          var next = nextOccurrence(o);
          var daysLeft = Math.round((new Date(next + 'T12:00:00') - new Date(today + 'T12:00:00')) / 86400000);
          return '<div class="item"><span style="font-size:22px">' + (o.kind === 'birthday' ? '🎂' : '🎉') + '</span>' +
            '<div class="grow"><div class="title">' + Y.esc(o.title) + '</div>' +
            '<div class="muted">' + Y.fmtDate(next) + ' · ' +
            (daysLeft === 0 ? Y.L('النهاردة! 🎉', 'Today! 🎉') : Y.L('فاضل ' + daysLeft + ' يوم', daysLeft + ' days left')) +
            ' · ' + Y.L('تذكير قبلها بـ ' + (o.remindDays || 1) + ' يوم', 'Remind ' + (o.remindDays || 1) + 'd before') + '</div></div>' +
            '<button class="iconBtn" data-edit-occ="' + o.id + '">✏️</button></div>';
        }).join('') : Y.empty('🎂')) + '</div>';
      function occForm(o) {
        o = o || {};
        Y.form({ title: Y.L('مناسبة', 'Occasion'), fields: [
          { k: 'title', label: Y.t('title'), required: true, value: o.title || '', placeholder: Y.L('مثال: عيد ميلاد ماما', "e.g. Mom's birthday") },
          { k: 'kind', label: Y.L('النوع', 'Type'), type: 'select', value: o.kind || 'birthday',
            options: [{ v: 'birthday', l: '🎂 ' + Y.L('عيد ميلاد', 'Birthday') }, { v: 'occasion', l: '🎉 ' + Y.L('مناسبة', 'Occasion') }] },
          { k: 'date', label: Y.L('التاريخ (بيتكرر كل سنة)', 'Date (repeats yearly)'), type: 'date', value: o.date || today },
          { k: 'remindDays', label: Y.L('فكّرني قبلها بكام يوم؟', 'Remind days before'), type: 'number', min: 0, value: o.remindDays == null ? 1 : o.remindDays }
        ], onDelete: o.id ? function () {
          Y.cancelNotify('occ-' + o.id);
          db().occasions = db().occasions.filter(function (x) { return x.id !== o.id; }); Y.save(); Y.rerender();
        } : null, onSubmit: function (v) {
          if (o.id) Object.assign(o, v); else db().occasions.push(Object.assign({ id: Y.uid() }, v));
          Y.save(); Y.rerender();
        } });
      }
      el.querySelector('#addOcc').onclick = function () { occForm(null); };
      el.querySelectorAll('[data-edit-occ]').forEach(function (b) {
        b.onclick = function () { occForm(db().occasions.find(function (x) { return x.id === b.dataset.editOcc; })); };
      });
    }
  };

  /* ---------- SHOPPING ---------- */
  Y.pages.shopping = {
    icon: '🛒', title: function () { return Y.t('shopping'); },
    render: function (el) {
      el.innerHTML = '<h1 class="pageTitle">🛒 ' + Y.t('shopping') + '</h1>' +
        '<p class="sub">' + Y.L('علّم على اللي جبته، ولو كتبت السعر هيتسجل في المصاريف', 'Check what you bought; add a price to record it in expenses') + '</p>' +
        '<div class="row" style="margin-bottom:14px"><input id="shopInput" placeholder="' + Y.L('عايز تجيب إيه؟', 'What do you need?') + '" style="flex:1">' +
        '<button class="btn" id="shopAdd">+ ' + Y.t('add') + '</button></div>' +
        '<div class="card">' + (db().shopping.length ? db().shopping.map(function (it) {
          return '<div class="item' + (it.bought ? ' done' : '') + '">' +
            '<button class="check' + (it.bought ? ' on' : '') + '" data-buy="' + it.id + '">' + (it.bought ? '✓' : '') + '</button>' +
            '<div class="grow"><div class="title">' + Y.esc(it.title) + '</div>' +
            (it.price ? '<div class="muted">' + Y.fmtMoney(it.price) + '</div>' : '') + '</div>' +
            '<button class="iconBtn" data-del-shop="' + it.id + '">🗑️</button></div>';
        }).join('') : Y.empty('🛒')) + '</div>' +
        (db().shopping.some(function (i) { return i.bought; })
          ? '<button class="btn ghost" id="clearBought">' + Y.L('امسح اللي اتجاب', 'Clear bought items') + '</button>' : '');
      function addItem() {
        var v = el.querySelector('#shopInput').value.trim(); if (!v) return;
        db().shopping.push({ id: Y.uid(), title: v, bought: false, price: null });
        Y.save(); Y.rerender();
      }
      el.querySelector('#shopAdd').onclick = addItem;
      el.querySelector('#shopInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') addItem(); });
      el.querySelectorAll('[data-buy]').forEach(function (b) {
        b.onclick = function () {
          var it = db().shopping.find(function (x) { return x.id === b.dataset.buy; });
          if (it.bought) { it.bought = false; Y.save(); Y.rerender(); return; }
          Y.form({ title: '🛒 ' + it.title, note: Y.L('جبته بكام؟ (سيبه فاضي لو مش عايز تسجله في المصاريف)', 'Price? (leave empty to skip expense)'),
            fields: [{ k: 'price', label: Y.L('السعر (' + db().settings.currency + ')', 'Price'), type: 'number', step: 'any', min: 0, value: '' }],
            onSubmit: function (v) {
              it.bought = true;
              if (v.price > 0) {
                it.price = v.price;
                db().expenses.push({ id: Y.uid(), title: it.title, amount: v.price,
                  category: 'تسوق', date: Y.todayStr() });
              }
              Y.save(); Y.rerender();
            } });
        };
      });
      el.querySelectorAll('[data-del-shop]').forEach(function (b) {
        b.onclick = function () {
          db().shopping = db().shopping.filter(function (x) { return x.id !== b.dataset.delShop; });
          Y.save(); Y.rerender();
        };
      });
      var cb = el.querySelector('#clearBought');
      if (cb) cb.onclick = function () {
        db().shopping = db().shopping.filter(function (i) { return !i.bought; });
        Y.save(); Y.rerender();
      };
    }
  };

  /* ---------- FOCUS MODE ---------- */
  Y.pages.focus = {
    icon: '🎯', title: function () { return Y.t('focus'); },
    render: function (el) {
      if (Y._focus && Y._focus.endsAt > Date.now()) { renderFocusActive(el); return; }
      var s = db().settings;
      el.innerHTML = '<h1 class="pageTitle">🎯 ' + Y.t('focus') + '</h1>' +
        '<p class="sub">' + Y.L('يدوي بس — انت اللي بتشغّله كل مرة بنفسك', 'Manual only — you start it yourself each time') + '</p>' +
        '<div class="warnBox">📱 ' + Y.L('قفل التطبيقات فعليًا بيحتاج تطبيق يومي على أندرويد بصلاحيات خاصة (Accessibility + إشعارات + Usage Access). هنا تقدر تجهّز الجلسة، وعلى التليفون هيتنفذ القفل بجد. على المتصفح/اللاب هتشتغل شاشة عدّ تنازلي بس.',
          'Real app blocking needs the Youmy Android app with special permissions. Here you set up the session; on the phone blocking is enforced. In browser/laptop you get the countdown screen.') + '</div>' +
        '<div class="card"><h3>⚙️ ' + Y.L('جلسة تركيز جديدة', 'New focus session') + '</h3>' +
        '<label>' + Y.L('نوع القفل', 'Lock type') + '</label><div class="seg" id="focusMode">' +
        '<button data-m="apps" class="active">' + Y.L('قفل تطبيقات معينة', 'Block selected apps') + '</button>' +
        '<button data-m="phone">' + Y.L('قفل التليفون كله', 'Lock whole phone') + '</button></div>' +
        '<div id="appsBox" style="margin-top:14px"></div>' +
        '<div id="phoneBox" class="hidden" style="margin-top:14px">' +
        '<p class="muted">📷📞 ' + Y.L('المسموح دايمًا: الكاميرا والمكالمات (تتصل وترد براحتك) + المنبهات والطوارئ.', 'Always allowed: camera & calls + alarms/emergency.') + '</p>' +
        '<label>' + Y.L('استثناءات إضافية للجلسة دي (أسماء تطبيقات، مفصولة بفاصلة)', 'Extra exceptions this session (comma-separated)') + '</label>' +
        '<input id="exceptions" placeholder="' + Y.L('مثال: واتساب، خرائط', 'e.g. WhatsApp, Maps') + '"></div>' +
        '<div class="grid c2" style="margin-top:6px">' +
        '<div><label>' + Y.L('المدة (دقايق)', 'Duration (minutes)') + '</label><input type="number" id="focusDur" value="60" min="1"></div>' +
        '<div><label>' + Y.L('فك القفل', 'Unlock type') + '</label><select id="focusStrict">' +
        '<option value="strict">' + Y.L('🔒 صارم — ميتفكش لحد ما المدة تخلص', '🔒 Strict — cannot unlock early') + '</option>' +
        '<option value="pin">' + Y.L('🔑 يتفك بالرقم السري PIN لو احتجت', '🔑 Unlock with PIN if needed') + '</option></select></div></div>' +
        '<button class="btn" id="startFocus" style="margin-top:16px;width:100%;justify-content:center;padding:15px;font-size:17px">🎯 ' +
        Y.L('ابدأ التركيز', 'Start focusing') + '</button></div>' +

        '<div class="card"><div class="spread"><h3>⏳ ' + Y.L('حد يومي لتطبيقات معينة', 'Daily app limits') + '</h3>' +
        '<button class="btn small" id="addLimit">+ ' + Y.L('حد', 'Limit') + '</button></div>' +
        '<p class="muted">' + Y.L('انت اللي بتختار التطبيقات والحد لكل تطبيق. أول ما الوقت يخلص، التطبيق يتقفل لآخر اليوم (على أندرويد).', 'You choose the apps and limits. When time runs out the app locks until end of day (on Android).') + '</p>' +
        (s.focusLimits.length ? s.focusLimits.map(function (l, i) {
          return '<div class="item"><div class="grow"><div class="title">' + Y.esc(l.name) + '</div>' +
            '<div class="muted">' + Y.esc(l.pkg || '') + '</div></div>' +
            '<span class="chip">' + l.minutes + ' ' + Y.L('دقيقة/يوم', 'min/day') + '</span>' +
            '<button class="iconBtn" data-del-limit="' + i + '">🗑️</button></div>';
        }).join('') : '<p class="muted">' + Y.L('مفيش حدود يومية', 'No daily limits') + '</p>') + '</div>' +

        '<div class="card"><h3>📖 ' + Y.L('دليل تفعيل الصلاحيات على أندرويد', 'Android permissions guide') + '</h3>' +
        '<ol style="line-height:2;margin:0;padding-inline-start:20px">' +
        '<li>' + Y.L('افتح إعدادات التليفون ← إمكانية الوصول (Accessibility) ← التطبيقات المثبتة ← فعّل «يومي».', 'Settings → Accessibility → Installed apps → enable Youmy.') + '</li>' +
        '<li>' + Y.L('الإعدادات ← التطبيقات ← يومي ← الإشعارات ← اسمح، وكمان «الوصول للإشعارات» (Notification access) عشان نكتم إشعارات التطبيقات المقفولة.', 'Settings → Apps → Youmy → Notifications, plus Notification access to mute blocked apps.') + '</li>' +
        '<li>' + Y.L('الإعدادات ← الخصوصية ← الوصول لبيانات الاستخدام (Usage access) ← فعّل «يومي» عشان الحدود اليومية تشتغل.', 'Settings → Privacy → Usage access → enable Youmy for daily limits.') + '</li>' +
        '<li>' + Y.L('اسمح لـ«يومي» بالظهور فوق التطبيقات (Display over other apps) عشان شاشة القفل تظهر.', 'Allow “Display over other apps” for the lock screen.') + '</li></ol></div>';

      var mode = 'apps', selected = {};
      var appsBox = el.querySelector('#appsBox');
      function drawApps() {
        var native = Y.native();
        if (native && native.getInstalledApps) {
          var apps = [];
          try { apps = JSON.parse(native.getInstalledApps()); } catch (e) {}
          appsBox.innerHTML = '<label>' + Y.L('اختار التطبيقات اللي هتتقفل (من غير إشعارات منها)', 'Choose apps to block (notifications muted)') + '</label>' +
            '<input id="appSearch" placeholder="' + Y.L('دوّر على تطبيق…', 'Search apps…') + '" style="margin-bottom:8px">' +
            '<div id="appList" style="max-height:280px;overflow-y:auto"></div>';
          function drawList(q) {
            appsBox.querySelector('#appList').innerHTML = apps
              .filter(function (a) { return !q || a.name.toLowerCase().indexOf(q) >= 0; })
              .map(function (a) {
                return '<label class="row" style="font-size:15px;color:var(--text);padding:6px 2px">' +
                  '<input type="checkbox" data-pkg="' + Y.esc(a.pkg) + '" data-name="' + Y.esc(a.name) + '" style="width:auto" ' +
                  (selected[a.pkg] ? 'checked' : '') + '> ' + Y.esc(a.name) + '</label>';
              }).join('') || '<p class="muted">' + Y.t('empty') + '</p>';
            appsBox.querySelectorAll('[data-pkg]').forEach(function (cb) {
              cb.onchange = function () {
                if (cb.checked) selected[cb.dataset.pkg] = cb.dataset.name;
                else delete selected[cb.dataset.pkg];
              };
            });
          }
          drawList('');
          appsBox.querySelector('#appSearch').addEventListener('input', function (e) { drawList(e.target.value.toLowerCase()); });
        } else {
          appsBox.innerHTML = '<label>' + Y.L('التطبيقات اللي هتتقفل (اسم الحزمة Package name لكل تطبيق، مفصولة بفاصلة)', 'Apps to block (package names, comma-separated)') + '</label>' +
            '<input id="manualPkgs" dir="ltr" placeholder="com.facebook.katana, com.instagram.android">' +
            '<p class="muted">' + Y.L('على تطبيق أندرويد هتظهرلك قائمة تطبيقاتك تختار منها بضغطة. اسم الحزمة بتلاقيه في إعدادات التطبيق أو رابط Play Store.', 'In the Android app you pick from your installed apps. Package names appear in app settings / Play Store URL.') + '</p>';
        }
      }
      drawApps();
      el.querySelectorAll('#focusMode button').forEach(function (b) {
        b.onclick = function () {
          mode = b.dataset.m;
          el.querySelectorAll('#focusMode button').forEach(function (x) { x.classList.toggle('active', x === b); });
          appsBox.classList.toggle('hidden', mode !== 'apps');
          el.querySelector('#phoneBox').classList.toggle('hidden', mode !== 'phone');
        };
      });
      el.querySelector('#startFocus').onclick = function () {
        var dur = parseInt(el.querySelector('#focusDur').value, 10) || 60;
        var strict = el.querySelector('#focusStrict').value === 'strict';
        var apps = [];
        if (mode === 'apps') {
          if (Object.keys(selected).length) {
            apps = Object.keys(selected).map(function (pkg) { return { name: selected[pkg], pkg: pkg }; });
          } else {
            var manual = el.querySelector('#manualPkgs');
            if (manual && manual.value.trim()) {
              apps = manual.value.split(',').map(function (p) { return { name: p.trim(), pkg: p.trim() }; }).filter(function (a) { return a.pkg; });
            }
          }
          if (!apps.length) { Y.toast(Y.L('اختار تطبيق واحد على الأقل أو اقفل التليفون كله', 'Pick at least one app or lock the whole phone')); return; }
        }
        var exceptions = mode === 'phone'
          ? el.querySelector('#exceptions').value.split(',').map(function (x) { return x.trim(); }).filter(Boolean) : [];
        var session = {
          mode: mode, durationMin: dur, strict: strict, apps: apps,
          allowed: ['camera', 'calls', 'alarms', 'emergency'].concat(exceptions),
          startedAt: Date.now(), endsAt: Date.now() + dur * 60000
        };
        Y.confirm(strict
          ? Y.L('قفل صارم لمدة ' + dur + ' دقيقة — مش هيتفك خالص لحد ما يخلص. متأكد؟', 'Strict lock for ' + dur + ' min — cannot be undone. Sure?')
          : Y.L('بدء جلسة تركيز ' + dur + ' دقيقة؟ (تقدر تفكها بالـ PIN)', 'Start ' + dur + ' min focus? (PIN unlock available)'),
          function () {
            var native = Y.native();
            if (native && native.startFocus) { try { native.startFocus(JSON.stringify(session)); } catch (e) {} }
            Y._focus = session;
            Y.rerender();
          });
      };
      el.querySelector('#addLimit').onclick = function () {
        Y.form({ title: Y.L('حد يومي لتطبيق', 'Daily app limit'), fields: [
          { k: 'name', label: Y.L('اسم التطبيق', 'App name'), required: true, placeholder: Y.L('مثال: فيسبوك', 'e.g. Facebook') },
          { k: 'pkg', label: Y.L('اسم الحزمة (Package)', 'Package name'), placeholder: 'com.facebook.katana' },
          { k: 'minutes', label: Y.L('الحد اليومي (دقايق)', 'Daily limit (minutes)'), type: 'number', min: 1, required: true, value: 60 }
        ], onSubmit: function (v) { s.focusLimits.push(v); Y.save(); Y.rerender(); } });
      };
      el.querySelectorAll('[data-del-limit]').forEach(function (b) {
        b.onclick = function () { s.focusLimits.splice(+b.dataset.delLimit, 1); Y.save(); Y.rerender(); };
      });
    }
  };
  function renderFocusActive(el) {
    var f = Y._focus;
    el.innerHTML = '<div class="card" style="text-align:center;padding:36px 18px">' +
      '<div style="font-size:56px">🎯</div><h1 class="pageTitle">' + Y.L('وقت التركيز', 'Focus time') + '</h1>' +
      '<p class="muted">' + (f.mode === 'phone'
        ? Y.L('التليفون مقفول — مسموح بس بالكاميرا والمكالمات' + (f.allowed.length > 4 ? ' و: ' + f.allowed.slice(4).join('، ') : ''), 'Phone locked — camera & calls only')
        : Y.L('التطبيقات المقفولة: ', 'Blocked apps: ') + f.apps.map(function (a) { return Y.esc(a.name); }).join('، ')) + '</p>' +
      '<div class="timerBig" id="focusCount">--:--</div>' +
      (f.strict
        ? '<p class="muted">🔒 ' + Y.L('قفل صارم — هيتفك لوحده لما الوقت يخلص', 'Strict lock — unlocks when time ends') + '</p>'
        : '<button class="btn ghost" id="focusUnlock">🔑 ' + Y.L('فك القفل بالرقم السري', 'Unlock with PIN') + '</button>') +
      '</div>';
    var count = el.querySelector('#focusCount');
    function tick() {
      var left = f.endsAt - Date.now();
      if (left <= 0) {
        clearInterval(Y._focusInterval);
        var native = Y.native();
        if (native && native.stopFocus) { try { native.stopFocus(); } catch (e) {} }
        Y._focus = null;
        Y.showNotification('🎉 ' + Y.L('جلسة التركيز خلصت!', 'Focus session complete!'), '', 'focus');
        if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
        Y.rerender(); return;
      }
      var s = Math.ceil(left / 1000);
      count.textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    }
    clearInterval(Y._focusInterval);
    Y._focusInterval = setInterval(tick, 500); tick();
    var ub = el.querySelector('#focusUnlock');
    if (ub) ub.onclick = function () {
      Y.verifyPinPrompt(function () {
        clearInterval(Y._focusInterval);
        var native = Y.native();
        if (native && native.stopFocus) { try { native.stopFocus(); } catch (e) {} }
        Y._focus = null; Y.rerender();
        Y.toast(Y.L('اتفك القفل', 'Unlocked'));
      });
    };
  }
})();
