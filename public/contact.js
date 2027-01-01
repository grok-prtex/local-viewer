// お問い合わせフォーム。入力した文字だけを /api/contact へ送ります（ファイルは扱いません）。
(function () {
  var form = document.getElementById('contact-form');
  if (!form) return;
  var status = document.getElementById('contact-status');
  var button = form.querySelector('button[type="submit"]');
  function say(text, kind) { status.textContent = text; status.className = 'contact-status' + (kind ? ' ' + kind : ''); }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var email = form.email.value.trim();
    var message = form.message.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { say('返信先メールアドレスを正しく入力してください。', 'err'); form.email.focus(); return; }
    if (!message) { say('本文を入力してください。', 'err'); form.message.focus(); return; }
    var tokenEl = form.querySelector('[name="cf-turnstile-response"]');
    var token = tokenEl ? tokenEl.value : '';
    if (!token) { say('送信前の確認が終わっていません。少し待ってから、もう一度お試しください。', 'err'); return; }
    button.disabled = true;
    say('送信しています…');
    fetch('/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: form.name.value.trim(), email: email, kind: form.kind.value, message: message, token: token })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j.ok, status: r.status, j: j }; }); })
      .then(function (res) {
        if (res.ok) { form.reset(); say('送信しました。ありがとうございます。返事が必要な場合は、返信先のメールアドレスへお返事します。', 'ok'); }
        else if (res.status === 429) say('送信が続いています。しばらく時間をおいてからお試しください。', 'err');
        else say('送信できませんでした。時間をおいてもう一度お試しいただくか、view@a-ef.com へメールでお送りください。', 'err');
      })
      .catch(function () { say('送信できませんでした。通信の状態を確かめて、もう一度お試しください。', 'err'); })
      .then(function () { button.disabled = false; if (window.turnstile) window.turnstile.reset(); });
  });
})();
