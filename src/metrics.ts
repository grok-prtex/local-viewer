/**
 * 匿名の利用統計（Google アナリティクス 4）。
 * - ブラウザは同じサイトの /api/m にだけ送ります（外部への通信はしません。CSP connect-src 'self' のまま）
 * - サーバー（Cloudflare Pages Functions）が許可リストで検査してから GA4 Measurement Protocol に転送します
 * - ファイル名・ファイルの中身・URL のクエリは送りません。送るのは拡張子（対応形式のものだけ）、サイズと時間の目安、成否です
 * - 自動テスト（navigator.webdriver）、本番以外のホスト、Do Not Track / GPC、ユーザーが停止したときは送りません
 */
import { FORMATS } from './detect';

const CID_KEY = 'lv-cid', OFF_KEY = 'lv-metrics-off', SES_KEY = 'lv-ses', FORCE_KEY = 'lv-metrics-force', DEBUG_KEY = 'lv-metrics-debug';
const HOST = 'view.a-ef.com';
const SESSION_MS = 30 * 60_000;
const KNOWN_EXTS = new Set(FORMATS.flatMap((f) => f.exts));

const ls = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const nav = navigator as Navigator & { globalPrivacyControl?: boolean };

export const metricsOff = () => ls(OFF_KEY) === '1';
export function setMetricsOff(off: boolean) { try { if (off) localStorage.setItem(OFF_KEY, '1'); else localStorage.removeItem(OFF_KEY); } catch { /* 保存できない環境 */ } }

function enabled(): boolean {
  if (metricsOff()) return false;
  if (ls(FORCE_KEY) === '1') return true; // 動作確認用（本番の受け入れテストで使います）
  if (location.hostname !== HOST) return false;
  if (nav.webdriver) return false;
  if (nav.doNotTrack === '1' || nav.globalPrivacyControl) return false;
  return true;
}

/** 端末ごとのランダムな匿名 ID（数字.数字）。個人を特定する情報は含みません */
function clientId(): string {
  let id = ls(CID_KEY);
  if (!id || !/^\d{1,10}\.\d{1,10}$/.test(id)) {
    id = `${crypto.getRandomValues(new Uint32Array(1))[0]}.${Math.floor(Date.now() / 1000)}`;
    try { localStorage.setItem(CID_KEY, id); } catch { /* 保存できない環境 */ }
  }
  return id;
}
/** 30 分操作がなければ新しいセッション */
function session(): { id: number; first: boolean } {
  const now = Date.now();
  let s: { id: number; ts: number } | null = null;
  try { s = JSON.parse(sessionStorage.getItem(SES_KEY) ?? 'null'); } catch { s = null; }
  const first = !s || now - s.ts > SESSION_MS;
  const id = first ? Math.floor(now / 1000) : s!.id;
  try { sessionStorage.setItem(SES_KEY, JSON.stringify({ id, ts: now })); } catch { /* 保存できない環境 */ }
  return { id, first };
}

export type Params = Record<string, string | number>;
let lastTs = performance.now();
export function track(name: string, params: Params = {}) {
  if (!enabled()) return;
  const now = performance.now();
  const engagement = Math.max(1, Math.min(600_000, Math.round(now - lastTs)));
  lastTs = now;
  const s = session();
  const body = JSON.stringify({
    cid: clientId(),
    lang: (navigator.language || '').slice(0, 5),
    mobile: matchMedia('(pointer: coarse)').matches ? 1 : 0,
    events: [{ name, params: { ...params, session_id: s.id, engagement_time_msec: engagement } }],
  });
  const debug = ls(DEBUG_KEY) === '1';
  fetch(debug ? '/api/m?debug=1' : '/api/m', { method: 'POST', body, keepalive: true, headers: { 'content-type': 'application/json' }, credentials: 'omit' })
    .then(async (r) => { if (debug) (window as unknown as { __lvMetricsLast?: unknown }).__lvMetricsLast = await r.json(); })
    .catch(() => { /* 統計の送信失敗は無視します */ });
}

/** ページ表示。パスだけ送ります（クエリ・ハッシュは送りません）。参照元はホスト名だけ */
export function trackPageView() {
  let ref = '';
  try { const r = document.referrer ? new URL(document.referrer) : null; if (r && r.hostname !== location.hostname) ref = r.hostname; } catch { ref = ''; }
  track('page_view', { page_path: location.pathname, ...(ref ? { page_referrer: ref } : {}) });
}

export const extBucket = (ext: string) => (KNOWN_EXTS.has(ext) ? ext : ext ? 'other' : 'none');
export function sizeBucket(n: number): string {
  const MB = 1024 * 1024;
  if (n === 0) return '0';
  if (n < 100 * 1024) return 'lt100k';
  if (n < MB) return '100k-1m';
  if (n < 10 * MB) return '1-10m';
  if (n < 100 * MB) return '10-100m';
  if (n < 1024 * MB) return '100m-1g';
  return 'ge1g';
}
export function msBucket(ms: number): string {
  if (ms < 500) return 'lt0.5s';
  if (ms < 1000) return '0.5-1s';
  if (ms < 3000) return '1-3s';
  if (ms < 10_000) return '3-10s';
  if (ms < 30_000) return '10-30s';
  return 'ge30s';
}

/**
 * 表示領域を見張り、読み込み中の表示が消えたら成功、エラー表示が出たら失敗として file_open を 1 回送ります。
 * 戻り値は見張りの停止関数です
 */
export function watchOpen(el: HTMLElement, info: { ext: string; kind: string; size: number; via: string }): () => void {
  const t0 = performance.now();
  let done = false, settled = 0;
  const base = { file_ext: extBucket(info.ext), file_kind: info.kind, size_bucket: sizeBucket(info.size), open_via: info.via };
  const finish = (result: string) => {
    if (done) return; done = true; obs.disconnect(); clearTimeout(timer); clearTimeout(settled);
    track('file_open', { ...base, result, load_bucket: msBucket(performance.now() - t0) });
  };
  const check = () => {
    if (done) return;
    if (el.querySelector('.state.error')) return finish(el.querySelector('[data-testid="empty-file"]') ? 'empty' : 'fail');
    if (el.querySelector('[data-testid="empty-file"]')) return finish('empty');
    const busy = el.querySelector('.spinner, [data-testid="progress"]');
    clearTimeout(settled);
    // 読み込み中の表示が消えて、しばらく出直さなければ成功
    if (!busy && el.childElementCount) settled = window.setTimeout(() => { if (!el.querySelector('.state.error, .spinner, [data-testid="progress"]')) finish('ok'); else check(); }, 400);
  };
  const obs = new MutationObserver(check);
  obs.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  const timer = window.setTimeout(() => finish('timeout'), 120_000);
  check();
  return () => finish('closed');
}
