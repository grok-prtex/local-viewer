// 英語表示のときに、日本語の静的な本文の下へ併記する英語の要約。日本語の本文は英語表示でも隠さずに残します
// （検索エンジンは英語の設定で画面を描画するため）。
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function topEnglish(n) {
  return '<section class="top-doc lp static-en" lang="en" data-static-en>\n'
    + '<h2>About Anything Local Viewer</h2>\n'
    + '<p>Anything Local Viewer opens PDF, STEP, DXF, STL, 3MF, IFC, images, email files, spreadsheets, databases and archives in your browser. There is nothing to install and no sign-up. Drop a file onto the page, or choose a file, and it opens right there.</p>\n'
    + '<p>Your files are not uploaded. They are read and displayed inside your browser only. The Japanese text above explains what the viewer can do, how to use it, the supported formats (' + n + ' kinds), and answers common questions. <a href="/formats/">See the list of supported formats</a>.</p>\n'
    + '</section>\n';
}
export function landingEnglish(l, others) {
  return '<div class="landing-en lp static-en" lang="en" data-static-en>\n'
    + '<h2>About this page</h2>\n'
    + '<p>This page opens ' + esc(l.name) + ' files (' + l.exts.map((x) => '.' + esc(x)).join(', ') + ') in your browser. Drop a file onto the box above, or choose a file. '
    + 'Besides ' + esc(l.name) + ', ' + others + ' other kinds of files can be opened here as well. <a href="/formats/">See all supported formats</a>.</p>\n'
    + '<p>Files are not uploaded. They are read and displayed inside your browser only. The Japanese text above describes what this page can do, the steps, common problems and limitations.</p>\n'
    + '</div>\n';
}
