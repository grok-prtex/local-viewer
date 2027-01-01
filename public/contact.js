// お問い合わせフォーム。入力した文字だけを /api/contact へ送ります（ファイルは扱いません）。
// 返信先メールアドレスは任意です。空欄のまま送ろうとしたときは、ページ内の確認を出してから送ります。
(function () {
  var form = document.getElementById('contact-form');
  if (!form) return;
  var status = document.getElementById('contact-status');
  var button = form.querySelector('button[type="submit"]');
  var confirmBox = document.getElementById('contact-confirm');
  var confirmSend = document.getElementById('contact-confirm-send');
  var confirmBack = document.getElementById('contact-confirm-back');
  function say(text, kind) { status.textContent = text; status.className = 'contact-status' + (kind ? ' ' + kind : ''); }
  function mark(field, invalid) {
    if (invalid) { field.setAttribute('aria-invalid', 'true'); field.setAttribute('aria-describedby', field === form.message ? 'contact-note contact-status' : 'contact-status'); }
    else { field.removeAttribute('aria-invalid'); if (field === form.message) field.setAttribute('aria-describedby', 'contact-note'); else field.removeAttribute('aria-describedby'); }
    field.parentElement.classList.toggle('has-error', invalid);
  }
  function hideConfirm() { if (confirmBox) confirmBox.hidden = true; button.hidden = false; }
  [form.email, form.message].forEach(function (field) {
    field.addEventListener('input', function () { mark(field, false); });
  });
  form.email.addEventListener('input', function () { if (confirmBox && !confirmBox.hidden) hideConfirm(); });
  function send() {
    var email = form.email.value.trim();
    var message = form.message.value.trim();
    var tokenEl = form.querySelector('[name="cf-turnstile-response"]');
    var token = tokenEl ? tokenEl.value : '';
    if (!token) { say('送信前の確認が終わっていません。少し待ってから、もう一度お試しください。', 'err'); return; }
    button.disabled = true;
    if (confirmSend) confirmSend.disabled = true;
    say('送信しています…', 'sending');
    fetch('/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: form.name.value.trim(), email: email, kind: form.kind.value, message: message, token: token })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j.ok, status: r.status, j: j }; }); })
      .then(function (res) {
        if (res.ok) { form.reset(); hideConfirm(); say(email ? '送信しました。ありがとうございます。返事が必要な場合は、返信先のメールアドレスへお返事します。' : '送信しました。ありがとうございます。', 'ok'); }
        else if (res.status === 429) say('送信が続いています。しばらく時間をおいてからお試しください。', 'err');
        else say('送信できませんでした。時間をおいてもう一度お試しいただくか、view@a-ef.com へメールでお送りください。', 'err');
      })
      .catch(function () { say('送信できませんでした。通信の状態を確かめて、もう一度お試しください。', 'err'); })
      .then(function () { button.disabled = false; if (confirmSend) confirmSend.disabled = false; if (window.turnstile) window.turnstile.reset(); });
  }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    mark(form.email, false);
    mark(form.message, false);
    var email = form.email.value.trim();
    var message = form.message.value.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { say('返信先メールアドレスを正しく入力してください。', 'err'); mark(form.email, true); form.email.focus(); return; }
    if (!message) { say('本文を入力してください。', 'err'); mark(form.message, true); form.message.focus(); return; }
    if (!email && confirmBox) {
      say('', '');
      confirmBox.hidden = false;
      button.hidden = true;
      confirmSend.focus();
      return;
    }
    send();
  });
  if (confirmSend) confirmSend.addEventListener('click', function () { send(); });
  if (confirmBack) confirmBack.addEventListener('click', function () { hideConfirm(); form.email.focus(); });
})();
