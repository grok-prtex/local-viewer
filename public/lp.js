// 形式ごとの紹介ページ用：テーマの反映（通信はしません）
(function () {
  var d = document.documentElement, th = null;
  try { th = localStorage.getItem('lv-theme'); } catch (e) { /* 保存できない環境 */ }
  d.setAttribute('data-theme', th === 'dark' || (th !== 'light' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light');
})();
