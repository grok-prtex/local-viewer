// 形式ごとの紹介ページ用：テーマの反映と、匿名のページ表示の記録（同じサイトの /api/m にだけ送ります。ファイル名などは扱いません）
(function () {
  var d = document.documentElement, ls = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
  var th = ls('lv-theme');
  d.setAttribute('data-theme', th === 'dark' || (th !== 'light' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light');
  var n = navigator;
  if (ls('lv-metrics-off') === '1') return;
  if (ls('lv-metrics-force') !== '1' && (location.hostname !== 'view.a-ef.com' || n.webdriver || n.doNotTrack === '1' || n.globalPrivacyControl)) return;
  var cid = ls('lv-cid');
  if (!cid || !/^\d{1,10}\.\d{1,10}$/.test(cid)) { cid = crypto.getRandomValues(new Uint32Array(1))[0] + '.' + Math.floor(Date.now() / 1000); try { localStorage.setItem('lv-cid', cid); } catch (e) { /* 保存できない環境 */ } }
  var now = Date.now(), s = null; try { s = JSON.parse(sessionStorage.getItem('lv-ses') || 'null'); } catch (e) { s = null; }
  var sid = !s || now - s.ts > 1800000 ? Math.floor(now / 1000) : s.id;
  try { sessionStorage.setItem('lv-ses', JSON.stringify({ id: sid, ts: now })); } catch (e) { /* 保存できない環境 */ }
  var ref = ''; try { var r = document.referrer ? new URL(document.referrer) : null; if (r && r.hostname !== location.hostname) ref = r.hostname; } catch (e) { ref = ''; }
  var p = { page_path: location.pathname, session_id: sid, engagement_time_msec: 1 }; if (ref) p.page_referrer = ref;
  var debug = ls('lv-metrics-debug') === '1';
  fetch(debug ? '/api/m?debug=1' : '/api/m', { method: 'POST', keepalive: true, credentials: 'omit', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cid: cid, lang: (n.language || '').slice(0, 5), mobile: matchMedia('(pointer: coarse)').matches ? 1 : 0, events: [{ name: 'page_view', params: p }] }) })
    .then(function (r) { return debug ? r.json().then(function (j) { window.__lvMetricsLast = j; }) : null; })
    .catch(function () { /* 統計の送信失敗は無視します */ });
})();
