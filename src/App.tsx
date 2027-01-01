import Prefs from './Prefs';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { detectFormat, extOf, FORMATS, formatInfo, type FormatKind } from './detect';
import { Loading, ErrorBox } from './ui';
import { size } from './viewers/Mail';
import { loadSession, saveSession, clearSession, touchSession } from './session';
import { t, useLang } from './i18n';
import { emit, watchOpen, siteHook } from './events';
import type { FileNav } from './nav';
import { landingPage, preferredAccept } from './Landing';
import './landing.css';

const PdfViewer = lazy(() => import('./viewers/PdfViewer'));
const EmlViewer = lazy(() => import('./viewers/EmlViewer'));
const MsgViewer = lazy(() => import('./viewers/MsgViewer'));
const CadViewer = lazy(() => import('./viewers/CadViewer'));
const DxfViewer = lazy(() => import('./viewers/DxfViewer'));
const SheetViewer = lazy(() => import('./viewers/SheetViewer'));
const ZipViewer = lazy(() => import('./viewers/ZipViewer'));
const ImageViewer = lazy(() => import('./viewers/ImageViewer'));
const MediaViewer = lazy(() => import('./viewers/MediaViewer'));
const TextViewer = lazy(() => import('./viewers/TextViewer'));
const SqlViewer = lazy(() => import('./viewers/SqlViewer'));
const SqlDumpViewer = lazy(() => import('./viewers/SqlDumpViewer'));
const JoblibViewer = lazy(() => import('./viewers/JoblibViewer'));
const AccessViewer = lazy(() => import('./viewers/AccessViewer'));
const NotebookViewer = lazy(() => import('./viewers/NotebookViewer'));
const ModelViewer = lazy(() => import('./viewers/ModelViewer'));
const ArchiveViewer = lazy(() => import('./viewers/ArchiveViewer'));
const ParquetViewer = lazy(() => import('./viewers/ParquetViewer'));
const MboxViewer = lazy(() => import('./viewers/MboxViewer'));
const FontViewer = lazy(() => import('./viewers/FontViewer'));
const IfcViewer = lazy(() => import('./viewers/IfcViewer'));
const PsdViewer = lazy(() => import('./viewers/PsdViewer'));

/** siblings: 一緒に選ばれたファイル（OBJ の .mtl・テクスチャ、glTF の .bin・画像など） */
interface Opened { file: File; kind: FormatKind; siblings?: File[]; via?: string; nav?: FileNav; loadError?: boolean; }
const GROUPS = ['Office', 'Mail', 'CAD', 'BIM', 'Image', 'Media', 'Archive', 'Font', 'Text', 'Code'] as const;
/** 複数ファイルを一度に選んだとき、主に表示するファイル（3D モデル本体を優先） */
function mainFile(files: File[]): File {
  const rank = (f: File) => { const e = extOf(f.name); return e === 'gltf' || e === 'glb' ? 0 : e === 'obj' ? 1 : e === '3mf' || e === 'ply' || e === 'stl' ? 2 : 9; };
  return [...files].sort((a, b) => rank(a) - rank(b))[0];
}
const isReady = (k: FormatKind) => FORMATS.some((f) => f.kind === k && f.ready);

export default function App() {
  const lang = useLang();
  const landing = landingPage();
  const [stack, setStack] = useState<Opened[]>([]);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const current = stack[stack.length - 1];
  // 形式ごとの入口ページでファイルを表示している間は、静的な説明を隠してビューアを広く使います
  useEffect(() => {
    const viewing = !!current;
    document.documentElement.classList.toggle('lv-viewing', viewing);
    return () => document.documentElement.classList.remove('lv-viewing');
  }, [landing, current]);
  const [restored, setRestored] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  // 設置先の追加スクリプト（/site.js）があれば、トップ画面の差し込み口を渡します。標準では何もしません
  const siteSlot = useCallback((el: HTMLDivElement | null) => { if (el) siteHook()?.home?.(el, lang); }, [lang]);
  // 開いたファイルの表示結果（成否・時間の目安）をページ内のイベントとして知らせます（送信はしません。ファイル名は含めません）
  useEffect(() => {
    if (!current || !body.current) return;
    return watchOpen(body.current, { ext: extOf(current.file.name), kind: current.kind, size: current.file.size, via: current.via ?? 'restore' });
  }, [current]);

  useEffect(() => {
    (async () => {
      try {
        const items = await loadSession();
        const opened: Opened[] = [];
        for (const { file, siblings } of items) {
          const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
          opened.push({ file, kind: detectFormat(file.name, head), siblings });
        }
        if (opened.length) setStack(opened);
      } catch { /* IndexedDB が使えない環境では復元しません */ }
      setRestored(true);
    })();
    const t = setInterval(() => { touchSession().catch(() => {}); }, 15_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { if (restored) saveSession(stack.map((o) => ({ file: o.file, siblings: o.siblings }))).catch(() => {}); }, [stack, restored]);
  const dropRef = useRef<HTMLDivElement>(null);
  const focusDropAfterClose = useRef(false);
  const goHome = (erase: boolean) => {
    epoch.current++;
    setStack([]);
    if (erase) { emit('feature_use', { feature: 'clear' }); clearSession().catch(() => {}); }
    focusDropAfterClose.current = true;
  };
  const pendingJump = useRef(false);
  const focusOpenTarget = () => {
    const el = document.getElementById('lv-open') ?? dropRef.current;
    if (!el) return false;
    el.focus();
    el.scrollIntoView({ block: 'center' });
    return true;
  };
  useEffect(() => {
    if (current || !restored) return;
    if (focusDropAfterClose.current || pendingJump.current) {
      if (focusOpenTarget()) {
        focusDropAfterClose.current = false;
        pendingJump.current = false;
      }
    }
  }, [current, restored]);
  const jumpToOpen = () => {
    pendingJump.current = true;
    if (focusOpenTarget()) pendingJump.current = false;
  };

  // 画面の世代。読み込みの途中で「戻る」「閉じる／消去」「別のファイルを開く」などが行われたら進め、
  // 遅れて届いた古い読み込み結果は捨てます（連続した前後移動は最後の操作だけを反映します）
  const epoch = useRef(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const open = useCallback(async (file: File, replace: boolean, siblings?: File[], via = 'picker', nav?: FileNav) => {
    const mine = ++epoch.current;
    const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    if (!alive.current || mine !== epoch.current) return;
    const o: Opened = { file, kind: detectFormat(file.name, head), siblings: siblings?.filter((f) => f !== file), via, nav };
    setStack((s) => (replace ? [o] : [...s, o]));
    window.scrollTo(0, 0);
  }, []);
  const openChild = useCallback((f: File, siblings?: File[], nav?: FileNav) => open(f, false, siblings, 'child', nav), [open]);
  // アーカイブ内の前後移動は、いまの画面を置き換えます（戻る先は一覧のまま）
  const navigate = useCallback(async (index: number) => {
    const from = stackRef.current;
    const cur = from[from.length - 1];
    if (!cur?.nav || index < 0 || index >= cur.nav.names.length) return;
    const mine = ++epoch.current;
    const stale = () => !alive.current || mine !== epoch.current;
    // いまの画面がまだ移動元のままのときだけ置き換えます
    const swap = (o: Opened) => setStack((s) => (stale() || s[s.length - 1] !== cur ? s : [...s.slice(0, -1), o]));
    const nav: FileNav = { ...cur.nav, index };
    let file: File;
    try {
      file = await cur.nav.load(index);
    } catch (e) {
      // 取り出せなかったときも、その位置のエラー画面として前後移動ボタンを残します
      console.warn('nav load failed', e);
      if (!stale()) swap({ file: new File([new Uint8Array([0])], nav.names[index]), kind: 'image', via: 'child', nav, loadError: true });
      return;
    }
    const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    if (stale()) return;
    swap({ file, kind: detectFormat(file.name, head), via: 'child', nav });
  }, []);
  const openList = useCallback((list: FileList | null | undefined, via = 'picker') => {
    const fs = list ? Array.from(list) : []; if (!fs.length) return;
    const main = mainFile(fs); open(main, true, fs.length > 1 ? fs : undefined, fs.length > 1 ? via + '_multi' : via);
  }, [open]);
  const canOpen = useCallback((n: string, d: Uint8Array) => isReady(detectFormat(n, d.subarray(0, 1024))), []);
  const canOpenName = useCallback((n: string) => isReady(detectFormat(n, new Uint8Array())), []);

  useEffect(() => {
    const over = (e: DragEvent) => { e.preventDefault(); setDrag(true); };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDrag(false); };
    const drop = (e: DragEvent) => { e.preventDefault(); setDrag(false); openList(e.dataTransfer?.files, 'drop'); };
    window.addEventListener('dragover', over); window.addEventListener('dragleave', leave); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop); };
  }, [openList]);

  const picker = (
    <input ref={input} type="file" hidden multiple data-testid="file-input" accept={landing ? preferredAccept(landing.exts) : undefined}
      onChange={(e) => { openList(e.target.files); e.target.value = ''; }} />
  );

  return (
    <div className={'app' + (drag ? ' dragging' : '')}>
      <button type="button" className="skip-link" data-testid="skip-open"
        onClick={jumpToOpen}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); jumpToOpen(); } }}>{t('ファイルを開く')}</button>
      <header className="top">
        <a className="brand" href="/" onClick={(e) => { if (landing) return; e.preventDefault(); goHome(false); }}>
          <Mark />
          <span className="title">{t('なんでもローカルビューア')}</span>
        </a>
        <p className="quiet" data-testid="quiet-privacy">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="2" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></svg>
          {t('ファイルはブラウザの中だけで処理します')}
        </p>
        <Prefs />
      </header>
      {picker}
      <main key={lang}>
        {!restored ? <Loading>{t('準備しています')}</Loading> : !current ? (
          <>
            <div className={'drop' + (drag ? ' over' : '')} onClick={() => input.current?.click()} data-testid="drop-zone" id="lv-open"
              ref={dropRef} role="button" tabIndex={0} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}>
              <div className="drop-title">{t('ここにドロップ')}</div>
              <div className="drop-sub">{t('または')} <span className="link">{t('ファイルを選ぶ')}</span></div>
              <div className="drop-note">{t('「このファイル、開けない」と思ったら、まずここに入れてみてください。')}</div>
            </div>
            {!landing && <section className="formats">
              <h2>{t('対応形式')}</h2>
              <div className="groups">
                {GROUPS.map((g) => (
                  <div className="group" key={g}>
                    <div className="label mono" data-group={g}>{g === 'Code' ? t('プログラム') : g === 'Font' ? t('フォント') : g.toUpperCase()}</div>
                    <ul>
                      {FORMATS.filter((f) => f.group === g).map((f) => (
                        <li key={f.label}>
                          <span className="fmt">{t(f.label)}</span>
                          <span className="mono exts">{f.exts.map((x) => '.' + x).join(' ')}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>}
            {!landing && <section className="about">
              <h2>{t('しくみ')}</h2>
              <p>{t('読み込んだファイルは、お使いのブラウザの中だけで解析して表示します。ファイルをサーバーへアップロードすることは一切ありません。再読み込みしても表示が消えないよう、開いたファイルはこのタブを閉じるまでブラウザ内（IndexedDB）に一時的に残します。「閉じる／消去」を押すと、すぐに消去します。')}</p>
              <p>{t('通信の制限はブラウザのセキュリティ設定（Content-Security-Policy）でも強制しているため、万一の不具合があってもファイルの内容が外部へ送られることはありません。')}</p>
              <p>{t('ブラウザの開発者ツールの「ネットワーク」で、ファイルを開いたときに外部のサイトへ通信していないことを確認できます。')}</p>
            </section>}
            <div className="site-slot" ref={siteSlot} data-testid="site-slot" />
          </>
        ) : (
          <section className="viewer">
            <div className="viewer-head">
              <div className="crumbs">
                {stack.length > 1 && <button className="ghost" data-testid="back" onClick={() => { emit('feature_use', { feature: 'back' }); epoch.current++; setStack((s) => s.slice(0, -1)); }}>{t('戻る')}</button>}
                <div>
                  <div className="fname" data-testid="file-name">{current.file.name}</div>
                  <div className="mono meta">{(['image', 'video', 'audio'].includes(current.kind) ? null : (formatInfo(current.kind, extOf(current.file.name)) ? t(formatInfo(current.kind, extOf(current.file.name))!.label) : null)) ?? (extOf(current.file.name).toUpperCase() || t('不明な形式'))} · {size(current.file.size)}</div>
                </div>
              </div>
              <div className="head-actions">
                <button id="lv-open" onClick={() => input.current?.click()}>{t('別のファイルを開く')}</button>
                <button className="ghost" onClick={() => goHome(true)} data-testid="clear">{t('閉じる／消去')}</button>
              </div>
            </div>
            <div className="viewer-body" ref={body} key={stack.length + current.file.name}>
              <Suspense fallback={<Loading>{t('表示の準備をしています')}</Loading>}>
                <Viewer o={current} openChild={openChild} canOpen={canOpen} canOpenName={canOpenName} onNavigate={navigate} />
              </Suspense>
            </div>
          </section>
        )}
      </main>
      <footer className="foot">
        <div className="foot-panel">
          <div className="foot-spec">
            <div className="foot-cell foot-id">
              <div className="foot-brand"><Mark /><span>a-ef</span><span className="sep">·</span><span>{t('ユーティリティを、すぐに。')}</span></div>
            </div>
            <section className="foot-cell foot-decl" aria-labelledby="foot-decl-title">
              <h2 className="foot-key" id="foot-decl-title">{t('ファイルの扱いに関する宣言')}</h2>
              <ol className="decl">
                <li><span className="decl-no">{t('第1')}</span><span>{t('ファイルを外へ送りません。ファイルの読み込みと表示は、このブラウザの中だけで行います。')}</span></li>
                <li><span className="decl-no">{t('第2')}</span><span>{t('ファイルを残しません。タブを閉じれば、開いた内容も消えます。')}</span></li>
                <li><span className="decl-no">{t('第3')}</span><span>{t('ファイルを書き換えません。編集も変換もせず、表示のみに徹します。')}</span></li>
              </ol>
            </section>
            <nav className="foot-cell foot-links" aria-labelledby="foot-links-title">
              <h2 className="foot-key" id="foot-links-title">{t('リンク')}</h2>
              <ul>
                <li><a href="https://github.com/grok-prtex/local-viewer" target="_blank" rel="noopener noreferrer" data-testid="source-link"><small>{t('ソース')}</small>{t('ソースコード（GitHub）')}</a></li>
                <li><a href={`https://github.com/grok-prtex/local-viewer/commit/${__COMMIT__.replace('-dirty', '')}`} target="_blank" rel="noopener noreferrer" data-testid="commit"><small>{t('コミット')}</small><span className="hash">{__COMMIT__}</span></a></li>
                <li><a href="/licenses.txt" target="_blank" rel="noopener" data-testid="licenses-link"><small>{t('ライセンス')}</small>{t('ライセンス表記')}</a></li>
                <li><a href="/formats/" data-testid="formats-link"><small>{t('対応形式')}</small>{t('対応形式の案内')}</a></li>
                <li><a href="/about-files/" data-testid="about-files-link"><small>{t('ファイルの扱い')}</small>{t('ファイルを送らないしくみ')}</a></li>
                <li><a href="/changes/" data-testid="changes-link"><small>{t('更新')}</small>{t('更新履歴')}</a></li>
                <li><a href="/faq/" data-testid="faq-link"><small>{t('質問')}</small>{t('よくある質問')}</a></li>
                <li><a href="/contact/" data-testid="contact-link"><small>{t('連絡')}</small>{t('お問い合わせ')}</a></li>
                <li><a href="/terms/" data-testid="terms-link"><small>{t('規約')}</small>{t('利用規約')}</a></li>
                <li><a href="/privacy/" data-testid="privacy-link"><small>{t('個人情報')}</small>{t('プライバシーポリシー')}</a></li>
                <li><a href="/sitemap/" data-testid="sitemap-link"><small>{t('一覧')}</small>{t('サイトマップ')}</a></li>
              </ul>
            </nav>
          </div>
          <div className="foot-base"><span>{t('ファイルはブラウザの中だけで処理します')}</span><span>{t('表示専用')}</span><span data-testid="site-version">{t('版')} {__VERSION__} · {__VERSION_DATE__}</span></div>
        </div>
      </footer>
    </div>
  );
}

/** a-ef の4マスロゴ（右上の1マスだけ Jade） */
function Mark() {
  return (
    <svg className="mark" viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <rect x="3" y="3" width="15.5" height="15.5" rx="3.4" className="mk-ink" />
      <rect x="21.5" y="3" width="15.5" height="15.5" rx="3.4" className="mk-signal" />
      <rect x="3" y="21.5" width="15.5" height="15.5" rx="3.4" className="mk-ink" />
      <rect x="21.5" y="21.5" width="15.5" height="15.5" rx="3.4" className="mk-ink" />
    </svg>
  );
}

function EmptyFile({ file }: { file: File }) {
  const ext = extOf(file.name);
  return (
    <div className="empty-file" role="status" data-testid="empty-file">
      <div className="empty-icon mono" aria-hidden>0 B</div>
      <div>
        <p className="empty-title">{t('中身が空のファイルです')}</p>
        <dl className="empty-meta mono">
          <dt>{t('ファイル名')}</dt><dd>{file.name}</dd>
          <dt>{t('拡張子')}</dt><dd>{ext ? '.' + ext : t('なし')}</dd>
          <dt>{t('サイズ')}</dt><dd>{t('0 バイト')}</dd>
        </dl>
        <p className="hint">{t('表示できる内容がありません。保存や書き出しが途中で止まった可能性があります。')}</p>
      </div>
    </div>
  );
}

function Viewer({ o, openChild, canOpen, canOpenName, onNavigate }: { o: Opened; openChild: (f: File, siblings?: File[], nav?: FileNav) => void; canOpen: (n: string, d: Uint8Array) => boolean; canOpenName: (n: string) => boolean; onNavigate: (index: number) => void }) {
  const { file, kind } = o;
  // 0 バイトはどの形式でも解析せず、空ファイルとして案内します
  if (file.size === 0 && !o.loadError) return <EmptyFile file={file} />;
  switch (kind) {
    case 'pdf': return <PdfViewer file={file} />;
    case 'eml': return <EmlViewer file={file} onOpen={openChild} canOpen={canOpen} />;
    case 'msg': return <MsgViewer file={file} onOpen={openChild} canOpen={canOpen} />;
    case 'stl': case 'step': case 'iges': case 'u3d': return <CadViewer file={file} kind={kind} />;
    case 'ifc': return <IfcViewer file={file} />;
    case 'bimnative': return <ErrorBox>{t('Revit/Archicad形式は開けません。IFCで書き出してください')}<br />{t('Revit の場合は［ファイル］→［書き出し］→［IFC］、Archicad の場合は［ファイル］→［名前を付けて保存］で IFC を選ぶと、このビューアで開けるファイルになります。')}</ErrorBox>;
    case 'dxf': return <DxfViewer file={file} />;
    case 'csv': return <SheetViewer file={file} csv />;
    case 'image': return <ImageViewer file={file} nav={o.nav} onNavigate={onNavigate} loadError={o.loadError} />;
    case 'psd': return <PsdViewer file={file} />;
    case 'video': case 'audio': return <MediaViewer file={file} kind={kind} />;
    case 'text': return <TextViewer file={file} />;
    case 'ipynb': return <NotebookViewer file={file} />;
    case 'sqlite': return <SqlViewer file={file} />;
    case 'sqldump': return <SqlDumpViewer file={file} />;
    case 'joblib': return <JoblibViewer file={file} />;
    case 'access': return <AccessViewer file={file} />;
    case 'zip': return <ZipViewer file={file} onOpen={openChild} canOpenName={canOpenName} />;
    case 'archive': return <ArchiveViewer file={file} onOpen={openChild} canOpenName={canOpenName} canOpen={canOpen} />;
    case 'model3d': return <ModelViewer file={file} siblings={o.siblings ?? []} />;
    case 'tsv': return <SheetViewer file={file} csv tsv />;
    case 'parquet': return <ParquetViewer file={file} />;
    case 'mbox': return <MboxViewer file={file} onOpen={openChild} />;
    case 'font': return <FontViewer file={file} />;
    default: return <ErrorBox>{t('この形式のファイルには、まだ対応していません。対応形式の一覧をご確認ください。')}</ErrorBox>;
  }
}
