/* Youmy UI helpers */
(function () {
  'use strict';
  Y.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  Y.fmtMoney = function (n) {
    return (Math.round((+n || 0) * 100) / 100).toLocaleString(Y.lang === 'ar' ? 'ar-EG' : 'en-US') + ' ' + Y.db.settings.currency;
  };
  Y.fmtDate = function (dateStr) {
    if (!dateStr) return '';
    var d = new Date(dateStr + 'T12:00:00');
    try {
      return new Intl.DateTimeFormat(Y.lang === 'ar' ? 'ar-EG' : 'en-GB',
        { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(d);
    } catch (e) { return dateStr; }
  };
  Y.hijriDate = function (d) {
    d = d || new Date();
    try {
      return new Intl.DateTimeFormat('ar-SA-u-ca-islamic', { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
    } catch (e) { return ''; }
  };
  Y.hijriParts = function (d) {
    try {
      var parts = new Intl.DateTimeFormat('en-u-ca-islamic', { day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(d || new Date());
      var o = {}; parts.forEach(function (p) { o[p.type] = parseInt(p.value, 10); });
      return o;
    } catch (e) { return null; }
  };
  Y.fmtTime = function (t) {
    if (!t) return '';
    var p = t.split(':'), h = +p[0], m = p[1];
    if (Y.lang === 'ar') {
      var ap = h < 12 ? 'ص' : 'م'; var h12 = h % 12 || 12;
      return h12 + ':' + m + ' ' + ap;
    }
    return t;
  };
  Y.toast = function (msg) {
    var root = document.getElementById('toastRoot');
    var el = document.createElement('div'); el.className = 'toast'; el.textContent = msg;
    root.appendChild(el);
    setTimeout(function () { el.remove(); }, 3400);
  };
  Y.modal = function (html) {
    var root = document.getElementById('modalRoot');
    root.innerHTML = '<div class="modalBack"><div class="modal">' + html + '</div></div>';
    var back = root.firstChild;
    back.addEventListener('click', function (e) { if (e.target === back) Y.closeModal(); });
    return back.querySelector('.modal');
  };
  Y.closeModal = function () { document.getElementById('modalRoot').innerHTML = ''; };
  Y.confirm = function (msg, onYes) {
    var m = Y.modal('<h2>' + Y.esc(msg) + '</h2><div class="row" style="margin-top:16px">' +
      '<button class="btn danger" id="cfYes">' + Y.t('delete') + '</button>' +
      '<button class="btn ghost" id="cfNo">' + Y.t('cancel') + '</button></div>');
    m.querySelector('#cfYes').onclick = function () { Y.closeModal(); onYes(); };
    m.querySelector('#cfNo').onclick = Y.closeModal;
  };
  /* Generic form. fields: {k,label,type,value,options:[{v,l}],required,step,min,placeholder}
     types: text, textarea, number, date, time, select, checkbox, color, password */
  Y.form = function (opts) {
    var html = '<h2>' + Y.esc(opts.title) + '</h2>';
    if (opts.note) html += '<p class="muted">' + Y.esc(opts.note) + '</p>';
    opts.fields.forEach(function (f) {
      var v = f.value == null ? '' : f.value;
      if (f.type === 'checkbox') {
        html += '<label class="row" style="font-size:15px;color:var(--text)"><input type="checkbox" data-k="' + f.k + '" style="width:auto" ' + (v ? 'checked' : '') + '> ' + Y.esc(f.label) + '</label>';
      } else if (f.type === 'select') {
        html += '<label>' + Y.esc(f.label) + '</label><select data-k="' + f.k + '">' +
          f.options.map(function (o) {
            return '<option value="' + Y.esc(o.v) + '"' + (String(o.v) === String(v) ? ' selected' : '') + '>' + Y.esc(o.l) + '</option>';
          }).join('') + '</select>';
      } else if (f.type === 'textarea') {
        html += '<label>' + Y.esc(f.label) + '</label><textarea data-k="' + f.k + '" rows="4" placeholder="' + Y.esc(f.placeholder || '') + '">' + Y.esc(v) + '</textarea>';
      } else {
        html += '<label>' + Y.esc(f.label) + '</label><input data-k="' + f.k + '" type="' + (f.type || 'text') + '" value="' + Y.esc(v) + '"' +
          (f.step ? ' step="' + f.step + '"' : '') + (f.min != null ? ' min="' + f.min + '"' : '') +
          ' placeholder="' + Y.esc(f.placeholder || '') + '">';
      }
    });
    html += '<div class="row" style="margin-top:20px"><button class="btn" id="fmSave">' + Y.t('save') + '</button>' +
      '<button class="btn ghost" id="fmCancel">' + Y.t('cancel') + '</button>' +
      (opts.onDelete ? '<button class="btn danger" id="fmDel" style="margin-inline-start:auto">' + Y.t('delete') + '</button>' : '') + '</div>';
    var m = Y.modal(html);
    var first = m.querySelector('input,textarea,select'); if (first) setTimeout(function () { first.focus(); }, 60);
    m.querySelector('#fmCancel').onclick = Y.closeModal;
    if (opts.onDelete) m.querySelector('#fmDel').onclick = function () {
      Y.confirm(Y.t('confirmDelete'), function () { opts.onDelete(); });
    };
    m.querySelector('#fmSave').onclick = function () {
      var out = {}, ok = true;
      opts.fields.forEach(function (f) {
        var el = m.querySelector('[data-k="' + f.k + '"]');
        var val = f.type === 'checkbox' ? el.checked : el.value.trim ? el.value.trim() : el.value;
        if (f.type === 'number') val = val === '' ? 0 : parseFloat(val);
        if (f.required && (val === '' || val == null)) { ok = false; el.style.outline = '2px solid var(--danger)'; }
        out[f.k] = val;
      });
      if (!ok) { Y.toast(Y.L('في خانة مطلوبة فاضية', 'A required field is empty')); return; }
      if (opts.onSubmit(out) !== false) Y.closeModal();
    };
    return m;
  };
  Y.sheet = function (title, items) {
    /* items: {icon,label,fn} */
    var m = Y.modal('<h2>' + Y.esc(title) + '</h2><div style="margin-top:14px">' +
      items.map(function (it, i) {
        return '<button class="sheetBtn" data-i="' + i + '"><span class="ic">' + it.icon + '</span>' + Y.esc(it.label) + '</button>';
      }).join('') + '</div>');
    m.querySelectorAll('.sheetBtn').forEach(function (b) {
      b.onclick = function () { Y.closeModal(); items[+b.dataset.i].fn(); };
    });
  };
  Y.empty = function (icon, msg) {
    return '<div class="empty"><span class="big">' + (icon || '🌿') + '</span>' + Y.esc(msg || Y.t('empty')) + '</div>';
  };
  Y.download = function (name, content, mime) {
    var blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    if (window.YoumyNative && YoumyNative.downloadFile) {
      var r = new FileReader();
      r.onload = function () { YoumyNative.downloadFile(name, String(r.result).split(',')[1], blob.type); };
      r.readAsDataURL(blob); return;
    }
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  };
  Y.csv = function (rows) {
    return '\uFEFF' + rows.map(function (r) {
      return r.map(function (c) { return '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\r\n');
  };
  Y.priChip = function (p) {
    if (!p) return '';
    var lbl = { high: Y.L('عالية', 'High'), med: Y.L('متوسطة', 'Medium'), low: Y.L('منخفضة', 'Low') }[p] || p;
    return '<span class="chip pri-' + p + '">' + lbl + '</span>';
  };
  /* attachments block for an owner; call after render with container */
  Y.renderAttachments = function (container, ownerType, ownerId, rerender) {
    var files = Y.db.files.filter(function (f) { return f.ownerType === ownerType && f.ownerId === ownerId; });
    container.innerHTML =
      '<div class="spread"><h3>📎 ' + Y.L('الملفات المرفقة', 'Attachments') + '</h3>' +
      '<label class="btn ghost small" style="margin:0">' + Y.L('+ إرفاق ملف', '+ Attach file') +
      '<input type="file" multiple style="display:none"></label></div>' +
      (files.length ? files.map(function (f) {
        return '<div class="item"><span style="font-size:20px" data-thumb="' + f.id + '">📄</span><div class="grow"><div class="title">' + Y.esc(f.name) + '</div>' +
          '<div class="muted">' + Math.max(1, Math.round(f.size / 1024)) + ' KB</div></div>' +
          '<button class="iconBtn" data-open="' + f.id + '" title="فتح">👁️</button>' +
          '<button class="iconBtn" data-dl="' + f.id + '" title="تنزيل">⬇️</button>' +
          '<button class="iconBtn" data-del="' + f.id + '" title="حذف">🗑️</button></div>';
      }).join('') : '<p class="muted">' + Y.L('مفيش ملفات مرفقة. تقدر ترفق أي نوع ملف (PDF، Word، صور…).', 'No attachments. Any file type works (PDF, Word, images…).') + '</p>');
    files.forEach(function (f) {
      if (!/^image\//.test(f.mime)) return;
      Y.fileGet(f.id).then(function (blob) {
        var box = container.querySelector('[data-thumb="' + f.id + '"]');
        if (blob && box) box.innerHTML = '<img class="attachThumb" src="' + URL.createObjectURL(blob) + '" alt="">';
      });
    });
    var input = container.querySelector('input[type=file]');
    input.onchange = function () {
      var list = Array.prototype.slice.call(input.files);
      Promise.all(list.map(function (f) { return Y.attachFile(f, ownerType, ownerId); }))
        .then(function () { Y.toast(Y.t('saved')); if (rerender) rerender(); });
    };
    container.querySelectorAll('[data-open]').forEach(function (b) {
      b.onclick = function () { Y.openFile(Y.db.files.find(function (f) { return f.id === b.dataset.open; }), false); };
    });
    container.querySelectorAll('[data-dl]').forEach(function (b) {
      b.onclick = function () { Y.openFile(Y.db.files.find(function (f) { return f.id === b.dataset.dl; }), true); };
    });
    container.querySelectorAll('[data-del]').forEach(function (b) {
      b.onclick = function () {
        Y.confirm(Y.t('confirmDelete'), function () {
          Y.fileDel(b.dataset.del);
          Y.db.files = Y.db.files.filter(function (f) { return f.id !== b.dataset.del; });
          Y.save(); if (rerender) rerender();
        });
      };
    });
  };
  Y.pages = {}; /* page registry: id -> {icon, title(), render(el, params)} */
  Y.route = { page: 'home', params: {} };
  Y.go = function (page, params) {
    Y.route = { page: page, params: params || {} };
    if (Y.renderApp) Y.renderApp();
    window.scrollTo(0, 0);
  };
  Y.rerender = function () { if (Y.renderApp) Y.renderApp(); };
})();
