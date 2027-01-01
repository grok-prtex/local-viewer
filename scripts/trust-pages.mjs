// お問い合わせ・利用規約・プライバシーポリシー・ファイルの扱い・更新履歴のページを dist に書き出します。
// 更新履歴は CHANGELOG.md（正本）から作ります。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const assetVersion = (name) => createHash('sha256').update(readFileSync(new URL('../public/' + name, import.meta.url))).digest('hex').slice(0, 12);
const CONTACT_VERSION = assetVersion('contact.js');
const CONTACT_CSS_VERSION = assetVersion('contact.css');
const LP_CSS_VERSION = assetVersion('lp.css');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function readChangelog() {
  const src = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  const entries = [];
  let cur = null;
  for (const line of src.split('\n')) {
    const m = line.match(/^## (\S+)（(\d{4}-\d{2}-\d{2})）\s*$/);
    if (m) { cur = { version: m[1], date: m[2], items: [] }; entries.push(cur); continue; }
    if (cur && /^\s*- /.test(line)) cur.items.push(line.replace(/^\s*- /, '').trim());
  }
  return entries;
}

const CONTACT = 'view@a-ef.com';

function contactBody(sitekey) {
  return `<p class="crumbs"><a href="/">トップ</a> › お問い合わせ</p>
<div class="contact-intro">
  <div><p class="lp-code">CONTACT</p>
  <h1>お問い合わせ</h1></div>
  <p class="lead">不具合のご連絡、こうなったら便利という要望、そのほかのご質問を受け付けています。返事が必要な場合は、返信先のメールアドレスへお返事します。</p>
</div>
<div class="contact-layout">
<form class="contact-form" id="contact-form" action="/api/contact" method="post" novalidate data-testid="contact-form" aria-labelledby="contact-form-title">
  <div class="contact-card-head"><h2 id="contact-form-title">フォームから送る</h2><p><span class="req">必須</span> の項目を入力してください。</p></div>
  <div class="contact-fields">
  <div class="contact-pair">
  <div class="field"><label for="cf-name"><span>お名前</span><span class="opt">任意</span></label><input id="cf-name" name="name" type="text" maxlength="80" autocomplete="name"></div>
  <div class="field"><label for="cf-email"><span>返信先メールアドレス</span><span class="opt">任意</span></label><input id="cf-email" name="email" type="email" maxlength="200" autocomplete="email" aria-describedby="contact-email-help"><p class="field-help" id="contact-email-help">お返事が必要な場合だけ入力してください。</p></div>
  </div>
  <div class="field field-kind"><label for="cf-kind"><span>種類</span><span class="req">必須</span></label><div class="contact-select"><select id="cf-kind" name="kind" required><option value="不具合">不具合</option><option value="要望">要望</option><option value="その他">その他</option></select></div></div>
  <div class="field"><label for="cf-message"><span>本文</span><span class="req">必須</span></label><textarea id="cf-message" name="message" rows="8" maxlength="4000" required aria-describedby="contact-note"></textarea></div>
  </div>
  <div class="contact-submit-area">
  <div class="contact-note"><p class="contact-note-title">送信前にご確認ください</p>
  <p class="note" id="contact-note" data-testid="contact-note">送るのは入力した文字だけです。ファイルは添付できません。開いたファイルの中身が送られることもありません。不具合のときは、ファイルの形式（拡張子）と、どんな表示になったかを書いていただけると助かります。</p></div>
  <div class="cf-turnstile" data-sitekey="${esc(sitekey)}" data-language="ja"></div>
  <p class="contact-status" id="contact-status" role="status" aria-live="polite" data-testid="contact-status"></p>
  <div class="contact-confirm" id="contact-confirm" role="group" aria-labelledby="contact-confirm-text" hidden data-testid="contact-confirm">
    <p id="contact-confirm-text">返信先が空欄です。このまま送るとお返事できませんが、送信しますか？</p>
    <div class="contact-confirm-actions">
      <button class="cta" type="button" id="contact-confirm-send" data-testid="contact-confirm-send">送信する</button>
      <button class="contact-back" type="button" id="contact-confirm-back" data-testid="contact-confirm-back">戻って入力する</button>
    </div>
  </div>
  <button class="cta" type="submit" data-testid="contact-submit">送信する</button>
  </div>
</form>
<aside class="contact-aside" aria-label="お問い合わせの補足">
  <section class="contact-side-card">
    <p class="lp-code">EMAIL</p>
    <h2>メールでのお問い合わせ</h2>
    <p>フォームを使わずに、次のメールアドレスへ直接送ることもできます。</p>
    <a class="contact-mail" href="mailto:${CONTACT}"><span>${CONTACT}</span><span class="contact-mail-arrow" aria-hidden="true">→</span></a>
  </section>
  <section class="contact-side-card">
    <p class="lp-code">PRIVACY</p>
    <h2>送っていただいた内容について</h2>
    <p>送っていただいた内容の扱いは、プライバシーポリシーをご覧ください。</p>
    <a class="contact-privacy" href="/privacy/">プライバシーポリシーを読む <span aria-hidden="true">→</span></a>
  </section>
</aside>
</div>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
<script src="/contact.js?v=${CONTACT_VERSION}" defer></script>`;
}

const terms = `<p class="crumbs"><a href="/">トップ</a> › 利用規約</p>
<p class="lp-code">TERMS</p>
<h1>利用規約</h1>
<p class="lead">この利用規約は、なんでもローカルビューア（https://view.a-ef.com、以下「本サイト」）を使うときの決まりです。本サイトを使った時点で、この規約に同意したものとします。</p>
<h2>1. 本サイトについて</h2>
<p>本サイトは、PDF・CAD・画像・メールなどのファイルを、お使いのブラウザの中だけで表示するための無料の道具です。表示専用で、編集・変換・保存の機能はありません。</p>
<h2>2. ファイルの扱い</h2>
<p>開いたファイルは、お使いのブラウザの中だけで処理し、サーバーへアップロードしません。くわしくは <a href="/about-files/">ファイルの扱い</a> をご覧ください。</p>
<h2>3. 禁止すること</h2>
<ul class="can"><li>本サイトの運営を妨げる行為、過度な負荷をかける行為</li><li>お問い合わせフォームを使った宣伝や、関係のない内容の大量送信</li><li>法令や公序良俗に反する使い方</li></ul>
<h2>4. 免責</h2>
<p>本サイトは、表示の正確さや、いつでも使えることを保証しません。表示の崩れや、開けないファイルがあることがあります。本サイトを使ったことで生じた損害について、運営者は責任を負いません。大切なファイルは、元のファイルを必ず残してください。</p>
<h2>5. 変更</h2>
<p>本サイトの内容やこの規約は、予告なく変えることがあります。変更は、このページと <a href="/changes/">更新履歴</a> に載せます。</p>
<h2>6. 連絡先</h2>
<p>この規約についての連絡は、<a href="/contact/">お問い合わせ</a> または <a href="mailto:${CONTACT}">${CONTACT}</a> へお願いします。</p>
<p class="note">制定日: 2027-01-01</p>`;

const privacy = `<p class="crumbs"><a href="/">トップ</a> › プライバシーポリシー</p>
<p class="lp-code">PRIVACY</p>
<h1>プライバシーポリシー</h1>
<p class="lead">なんでもローカルビューア（以下「本サイト」）が扱う情報について説明します。</p>
<h2>開いたファイル</h2>
<p>開いたファイルの中身とファイル名は、サーバーへ送りません。ブラウザの中だけで処理します。再読み込みしても表示が消えないように、タブを閉じるまでブラウザ内（IndexedDB）に一時的に残し、「閉じる／消去」を押すかタブを閉じると消えます。</p>
<h2>アクセス解析（Google アナリティクス）</h2>
<p>本サイトは、改善のために Google アナリティクス（GA4）で匿名の利用統計を集めています。集めるのは、見たページ、開いたファイルの形式（拡張子）、大まかなサイズと読み込み時間の範囲、表示できたかどうか、使った機能（言語やテーマの切り替えなど）です。ファイル名とファイルの中身は送りません。</p>
<p>統計は、いったん本サイト自身のサーバー（/api/m）へ送り、そこから Google へ転送します。ブラウザから Google へ直接通信することはありません。端末の区別には、ブラウザに保存したランダムな ID を使います。Cookie による広告目的の追跡はしません。ブラウザの Do Not Track またはグローバル・プライバシー・コントロールを有効にしている場合と、トップページの「利用統計を送らない」を選んだ場合は送りません。</p>
<p>Google による情報の扱いは、<a href="https://policies.google.com/technologies/partner-sites" rel="noopener">Google のサービスを使用するサイトやアプリから収集した情報の Google による使用</a> をご覧ください。</p>
<h2>ブラウザに保存するもの</h2>
<p>言語とテーマの設定、利用統計を送るかどうか、利用統計用のランダムな ID を、お使いのブラウザに保存します。</p>
<h2>お問い合わせで受け取る情報</h2>
<p>お問い合わせフォームでは、お名前（任意）、返信先メールアドレス（任意）、種類、本文を受け取ります。送るのは入力した文字だけで、ファイルは送れません。あわせて、迷惑な送信を防ぐために Cloudflare Turnstile が、ブラウザの種類や IP アドレスなどの技術的な情報を確認します。</p>
<p>受け取った内容は、メールで運営者に届き、返事と改善のために使います。それ以外の目的には使わず、本人の同意なく第三者に渡しません（法令による場合を除きます）。メールの送受信には Cloudflare のメール転送を使います。</p>
<h2>サーバーの記録</h2>
<p>本サイトは Cloudflare で配信しています。Cloudflare は、配信と安全のために、IP アドレスなどのアクセス情報を記録することがあります。</p>
<h2>連絡先</h2>
<p><a href="/contact/">お問い合わせ</a> または <a href="mailto:${CONTACT}">${CONTACT}</a></p>
<p class="note">制定日: 2027-01-01</p>`;

function aboutBody(n) {
  return `<p class="crumbs"><a href="/">トップ</a> › ファイルの扱い</p>
<p class="lp-code">LOCAL</p>
<h1>ファイルは、あなたのブラウザの中だけで開きます</h1>
<p class="lead">なんでもローカルビューアは、ドロップしたファイルをサーバーへアップロードしません。ファイルを読むのも、絵や形にするのも、すべてお使いのパソコンやスマートフォンのブラウザの中で行います。だから、外に出したくない図面や書類も、気にせず開いて確かめられます。</p>

<h2>ファイルの流れ</h2>
<figure class="flow" aria-labelledby="flow-cap">
<svg viewBox="0 0 720 300" role="img" aria-label="ファイルは端末の中のブラウザだけで処理され、サーバーへは送られないことを示す図" xmlns="http://www.w3.org/2000/svg">
  <rect x="8" y="8" width="440" height="284" rx="18" class="fl-device"/>
  <text x="28" y="38" class="fl-label">あなたのパソコン・スマートフォン</text>
  <rect x="28" y="56" width="400" height="216" rx="12" class="fl-browser"/>
  <text x="48" y="84" class="fl-label">ブラウザ</text>
  <rect x="48" y="104" width="110" height="64" rx="10" class="fl-box"/>
  <text x="103" y="132" text-anchor="middle" class="fl-text">ファイル</text>
  <text x="103" y="152" text-anchor="middle" class="fl-sub">ドロップ・選ぶ</text>
  <path d="M162 136 H206" class="fl-arrow"/>
  <rect x="210" y="104" width="110" height="64" rx="10" class="fl-box"/>
  <text x="265" y="132" text-anchor="middle" class="fl-text">読み込み</text>
  <text x="265" y="152" text-anchor="middle" class="fl-sub">ブラウザ内で解析</text>
  <path d="M324 136 H368" class="fl-arrow"/>
  <rect x="372" y="104" width="56" height="64" rx="10" class="fl-box fl-signal"/>
  <text x="400" y="141" text-anchor="middle" class="fl-text">表示</text>
  <rect x="48" y="192" width="380" height="60" rx="10" class="fl-box"/>
  <text x="238" y="218" text-anchor="middle" class="fl-text">一時保存（このタブを閉じるまで）</text>
  <text x="238" y="238" text-anchor="middle" class="fl-sub">「閉じる／消去」かタブを閉じると消えます</text>
  <rect x="520" y="80" width="190" height="120" rx="14" class="fl-server"/>
  <text x="615" y="130" text-anchor="middle" class="fl-text">本サイトのサーバー</text>
  <text x="615" y="154" text-anchor="middle" class="fl-sub">ファイルは届きません</text>
  <path d="M450 140 H516" class="fl-blocked"/>
  <path d="M474 128 L492 152 M492 128 L474 152" class="fl-x"/>
</svg>
<figcaption id="flow-cap">ファイルは端末の中だけで処理され、サーバーへは送られません。</figcaption>
</figure>

<h2>このサイトが通信する先</h2>
<p>ファイルは送りませんが、ページを表示するための通信はあります。どこへ、何を送るかをすべて書きます。</p>
<div class="tbl-wrap"><table class="comm">
<thead><tr><th>通信する先</th><th>いつ</th><th>送るもの</th></tr></thead>
<tbody>
<tr><td>本サイト（view.a-ef.com）</td><td>ページを開いたとき</td><td>ページやプログラム、書体などの表示に必要なファイルの要求だけです。</td></tr>
<tr><td>本サイト（view.a-ef.com/api/m）から Google アナリティクス</td><td>ページを見たとき、ファイルを開いたとき、機能を使ったとき</td><td>見たページ、開いたファイルの形式（拡張子）、大まかなサイズと読み込み時間、表示できたかどうか、使った機能。ファイル名と中身は送りません。止めたいときは、トップページの「利用統計を送らない」を選んでください。</td></tr>
<tr><td>Cloudflare Turnstile（Cloudflare）</td><td>お問い合わせページを開いたときだけ</td><td>迷惑な送信を防ぐための確認です。ブラウザの種類や IP アドレスなどの技術的な情報を確認します。</td></tr>
<tr><td>本サイト（view.a-ef.com/api/contact）</td><td>お問い合わせを送信したときだけ</td><td>フォームに入力した文字（お名前・返信先メールアドレス・種類・本文）だけです。</td></tr>
</tbody></table></div>
<p>これ以外の外部サービス（広告、外部の書体配信、外部のプログラム配布など）は読み込みません。</p>

<h2>自分で確かめる方法</h2>
<ol class="steps">
<li><strong>通信の一覧を見る。</strong>パソコンの Chrome や Edge で、ページの上で右クリックして「検証」を選び、「ネットワーク」（通信）タブを開きます。そのあとファイルをドロップしてください。一覧に出るのは、最初にページを読み込んだときのファイルと、利用統計の送信（m）だけです。開いたファイルの中身が送られていないことは、各行を選んで「ペイロード」を見ると確かめられます。</li>
<li><strong>ネットを切って開く。</strong>一度ページを開いたあと、Wi-Fi を切るか機内モードにしてから、ファイルをドロップしてください。サーバーと通信できなくても、ファイルはそのまま表示されます。処理が端末の中だけで終わっている証拠です。</li>
<li><strong>ソースコードを見る。</strong>プログラムは <a href="https://github.com/grok-prtex/local-viewer" rel="noopener">GitHub</a> で公開しています。公開中の画面が、そのソースから作ったものと同じかどうかは、ファイルごとの照合値（<a href="/build-manifest.sha256">build-manifest.sha256</a>）で確かめられます。</li>
</ol>
<p>ブラウザのセキュリティ設定（Content-Security-Policy）でも、ファイルの内容を外部へ送れないように通信先をこのサイト自身に限っています。お問い合わせページだけは、迷惑送信の確認のために Cloudflare との通信を許しています。</p>
<p class="note">本サイトは ${n} 種類の形式に対応しています。<a href="/formats/">対応形式の一覧</a></p>`;
}

function changesBody(entries) {
  return `<p class="crumbs"><a href="/">トップ</a> › 更新履歴</p>
<p class="lp-code">CHANGES</p>
<h1>更新履歴</h1>
<p class="lead">なんでもローカルビューアの主な更新を、新しい順に書いています。<a href="/changes/feed.xml">更新のお知らせ（Atom フィード）</a>でも受け取れます。</p>
` + entries.map((e) => `<section class="change" id="v${esc(e.version)}">
<h2>版 ${esc(e.version)}<span class="change-date">${esc(e.date)}</span></h2>
<ul class="can">${e.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>
</section>`).join('\n');
}

function atom(entries, origin) {
  const base = origin || 'https://view.a-ef.com';
  const updated = entries[0] ? entries[0].date + 'T00:00:00+09:00' : '2027-01-01T00:00:00+09:00';
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="ja">
  <title>なんでもローカルビューア 更新履歴</title>
  <link href="${base}/changes/feed.xml" rel="self"/>
  <link href="${base}/changes/"/>
  <id>${base}/changes/</id>
  <updated>${updated}</updated>
${entries.map((e) => `  <entry>
    <title>版 ${esc(e.version)}（${esc(e.date)}）</title>
    <link href="${base}/changes/#v${esc(e.version)}"/>
    <id>${base}/changes/#v${esc(e.version)}</id>
    <updated>${e.date}T00:00:00+09:00</updated>
    <content type="html">${esc('<ul>' + e.items.map((i) => '<li>' + esc(i) + '</li>').join('') + '</ul>')}</content>
  </entry>`).join('\n')}
</feed>
`;
}

/** shell は gen-lp.mjs の共通の枠。戻り値は sitemap に足す URL */
export function writeTrustPages({ dist, shell, origin, formatCount }) {
  const sitekey = process.env.TURNSTILE_SITE_KEY ?? '';
  const pages = [
    ['/contact/', 'お問い合わせ', 'なんでもローカルビューアへのお問い合わせ。不具合・要望・そのほかのご連絡を受け付けます。送るのは入力した文字だけです。', contactBody(sitekey)],
    ['/terms/', '利用規約', 'なんでもローカルビューアの利用規約です。', terms],
    ['/privacy/', 'プライバシーポリシー', 'なんでもローカルビューアが扱う情報と、アクセス解析、お問い合わせの内容の扱いを説明します。', privacy],
    ['/about-files/', 'ファイルの扱い｜アップロードしないしくみ', 'なんでもローカルビューアがファイルをアップロードしないしくみ、通信する先、自分で確かめる方法を説明します。', aboutBody(formatCount)],
  ];
  const entries = readChangelog();
  pages.push(['/changes/', '更新履歴', 'なんでもローカルビューアの主な更新を新しい順に載せています。', changesBody(entries)]);
  const urls = [];
  for (const [path, title, desc, body] of pages) {
    mkdirSync(dist + path, { recursive: true });
    let html = shell({ path, title, desc, body, jsonld: [] });
    if (path === '/contact/') {
      html = html.replace('<main class="lp">', '<main class="lp lp-contact">')
        .replace('<link rel="stylesheet" href="/lp.css">', '<link rel="stylesheet" href="/lp.css?v=' + LP_CSS_VERSION + '">\n<link rel="stylesheet" href="/contact.css?v=' + CONTACT_CSS_VERSION + '">');
      // 問い合わせページだけ、Turnstile の読み込みと送信を許します
      html = html.replace(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/, (_, c) => '<meta http-equiv="Content-Security-Policy" content="' + c
        .replace("script-src 'self'", "script-src 'self' https://challenges.cloudflare.com")
        .replace("frame-src 'self'", "frame-src 'self' https://challenges.cloudflare.com")
        .replace("connect-src 'self'", "connect-src 'self' https://challenges.cloudflare.com")
        .replace("form-action 'none'", "form-action 'self'") + '">');
    }
    if (path === '/changes/') html = html.replace('</head>', '<link rel="alternate" type="application/atom+xml" title="更新履歴" href="/changes/feed.xml">\n</head>');
    writeFileSync(dist + path + 'index.html', html);
    urls.push({ loc: origin + path, pri: '0.5' });
  }
  writeFileSync(dist + 'changes/feed.xml', atom(entries, origin));
  return urls;
}
