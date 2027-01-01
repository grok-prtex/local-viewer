import { LANDING } from '../scripts/landing-data.mjs';
import { FORMATS } from './detect';
import { PAGES } from '../scripts/lp-data.mjs';

type Landing = (typeof LANDING)[number];
/** 形式ごとの入口ページ（/formats/pdf/ など）なら、その文面を返します。トップページでは null */
export function landingPage(): Landing | null {
  if (typeof document === 'undefined') return null;
  const slug = document.body?.dataset.landing;
  return (slug && LANDING.find((l) => l.slug === slug)) || null;
}

export function LandingIntro({ l }: { l: Landing }) {
  return (
    <div className="landing-intro lp" data-testid="landing-intro">
      <p className="crumbs"><a href="/">トップ</a> › <a href="/formats/">対応形式の案内</a> › {l.label}</p>
      <p className="lp-code">{l.group} · {l.exts.map((x) => '.' + x).join(' ')}</p>
      <h1>{l.h1}</h1>
      <p className="lead">{l.lead}</p>
    </div>
  );
}

export function LandingDoc({ l }: { l: Landing }) {
  return (
    <div className="landing-doc lp" data-testid="landing-doc">
      <h2>できること</h2>
      <ul className="can">{l.can.map((c) => <li key={c}>{c}</li>)}</ul>
      <h2>使い方</h2>
      <ol className="steps"><li>このページの上にある枠に、{l.name} のファイル（<span className="exts">{l.exts.map((x) => '.' + x).join(' / ')}</span>）をドロップするか、「ファイルを選ぶ」から選びます。スマートフォンでは「ファイルを選ぶ」をタップします。</li><li>その場で表示されます。</li><li>「閉じる／消去」を押すと、ブラウザ内に一時保存したファイルもすぐに消去します。</li></ol>
      <h2>ファイルを送らないしくみ</h2>
      <p>読み込んだファイルは、お使いのブラウザの中だけで解析して表示します。ファイルをサーバーへアップロードすることは一切ありません。通信の制限はブラウザのセキュリティ設定（Content-Security-Policy）でも強制しています。</p>
      <h2>よくある質問</h2>
      <dl className="faq">{l.faq.map(([q, a]) => <div key={q} className="faq-item"><dt>{q}</dt><dd>{a}</dd></div>)}</dl>
      {PAGES.find((q) => q.slug === l.slug)?.trouble && <><h2>うまく開けないとき</h2>
      <dl className="faq">{PAGES.find((q) => q.slug === l.slug)!.trouble!.map(([q, a]) => <div key={q} className="faq-item"><dt>{q}</dt><dd>{a}</dd></div>)}</dl></>}
      {PAGES.find((q) => q.slug === l.slug)?.articles && <><h2>技術的な解説</h2>
      <ul>{PAGES.find((q) => q.slug === l.slug)!.articles!.map(([t, u]) => <li key={u}><a href={u}>{t}</a></li>)}</ul></>}
      <h2>ほかの形式のビューア</h2>
      <ul className="related">{LANDING.filter((o) => o.slug !== l.slug).map((o) => <li key={o.slug}><a href={`/formats/${o.slug}/`}>{o.label}<span className="mono">{o.exts.map((x) => '.' + x).join(' ')}</span></a></li>)}</ul>
      <p className="note"><a href="/">なんでもローカルビューアのトップ</a> · <a href="/formats/">対応形式の案内</a></p>
    </div>
  );
}

/** トップページの下に出す、形式ごとの入口ページへのリンク */
export function LandingLinks() {
  return (
    <section className="landing-links" data-testid="landing-links">
      <h2>形式ごとのビューア</h2>
      <ul className="related">{LANDING.map((o) => <li key={o.slug}><a href={`/formats/${o.slug}/`}>{o.label}<span className="mono">{o.exts.map((x) => '.' + x).join(' ')}</span></a></li>)}</ul>
    </section>
  );
}

/**
 * 形式ごとの入口ページのファイル選択。その形式の拡張子を先に並べ、続けて対応しているすべての拡張子を並べます。
 * 先頭にその形式が来るので選択画面でその形式が優先されつつ、accept は絞り込みの目安なので、ほかの形式も選べます。
 */
export function preferredAccept(exts: readonly string[]): string {
  const all = FORMATS.filter((f) => f.ready).flatMap((f) => f.exts);
  const first = exts.map((x) => x.toLowerCase());
  const rest = all.filter((x) => !first.includes(x));
  return [...new Set([...first, ...rest])].map((x) => '.' + x).join(',');
}
