/**
 * 画面の操作を、ページ内だけのイベント（window の "lv:event"）として知らせます。
 * - このリポジトリのコードは、どこにも送信しません（通信は一切しません）。聞く側がいなければ何も起きません
 * - 中身はファイルの形式（対応形式の拡張子だけ）、サイズと時間の目安、成否、使った機能の種類です。ファイル名・中身は含めません
 * - 設置する人が独自に追加スクリプト（/site.js）を置いたときだけ、そのスクリプトが受け取れます（README「設置先ごとの追加スクリプト」）
 */
import { FORMATS } from './detect';

const KNOWN_EXTS = new Set(FORMATS.flatMap((f) => f.exts));

export type Params = Record<string, string | number>;
export interface LvEventDetail { name: string; params: Params }

export function emit(name: string, params: Params = {}) {
  try { window.dispatchEvent(new CustomEvent<LvEventDetail>('lv:event', { detail: { name, params } })); } catch { /* 古い環境 */ }
}

/** 設置先の追加スクリプト（/site.js）が用意する、トップ画面の差し込み口。何も置かなければ空のままです */
interface SiteHook { home?: (el: HTMLElement, lang: string) => void }
export const siteHook = (): SiteHook | undefined => (window as unknown as { lvSite?: SiteHook }).lvSite;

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
 * 表示領域を見張り、読み込み中の表示が消えたら成功、エラー表示が出たら失敗として file_open を 1 回知らせます。
 * 戻り値は見張りの停止関数です
 */
export function watchOpen(el: HTMLElement, info: { ext: string; kind: string; size: number; via: string }): () => void {
  const t0 = performance.now();
  let done = false, settled = 0;
  const base = { file_ext: extBucket(info.ext), file_kind: info.kind, size_bucket: sizeBucket(info.size), open_via: info.via };
  const finish = (result: string) => {
    if (done) return; done = true; obs.disconnect(); clearTimeout(timer); clearTimeout(settled);
    emit('file_open', { ...base, result, load_bucket: msBucket(performance.now() - t0) });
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
