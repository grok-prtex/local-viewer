/** 表の並べ替え・絞り込み・検索の計算（画面に依存しない部分）。メモリ上の表と、SQL へ渡す条件の両方で同じ解釈を使います。 */

export type SortDir = 'asc' | 'desc';
export interface SortState { col: number; dir: SortDir; }
/** 表の見え方の指定。filters は列ごとの絞り込み、query は表全体のキーワード */
export interface ViewState { sort: SortState | null; filters: string[]; query: string; }
export const emptyView = (nc: number): ViewState => ({ sort: null, filters: Array.from({ length: nc }, () => ''), query: '' });
export const isPlainView = (v: ViewState) => !v.sort && !v.query.trim() && v.filters.every((f) => !f.trim());

const INT = /^[+-]?\d+$/;
const NUM = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
/** 数値として読める文字列（整数は 2^53 を超えても正確に比べられるよう BigInt） */
export function parseNum(s: string): number | bigint | null {
  const x = s.trim();
  if (INT.test(x)) { const n = Number(x); return Number.isSafeInteger(n) ? n : BigInt(x); }
  if (NUM.test(x)) { const n = Number(x); return Number.isFinite(n) ? n : null; }
  return null;
}
export function cmpNum(a: number | bigint, b: number | bigint): number {
  if (typeof a === 'bigint' && typeof b === 'bigint') return a < b ? -1 : a > b ? 1 : 0;
  const x = Number(a), y = Number(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
const collator = new Intl.Collator(['ja', 'en'], { numeric: true });
export const cmpText = (a: string, b: string) => collator.compare(a, b);

/** 空欄・NULL は、並べ替えの向きに関わらず最後に置く */
const blank = (v: string | null) => v == null || v.trim() === '';

/** 列の値の標本が、すべて数値（空欄を除く）か */
export function isNumericColumn(sample: (string | null)[]): boolean {
  let n = 0;
  for (const v of sample) { if (blank(v)) continue; if (parseNum(v!) == null) return false; n++; }
  return n > 0;
}

/** 行番号の並び（idx）を、列の値 vals（行ごと）で並べ替えた新しい配列にします */
export function sortIndices(idx: ArrayLike<number>, val: (r: number) => string | null, dir: SortDir, numeric: boolean): Int32Array {
  const n = idx.length;
  const out = Int32Array.from(idx as ArrayLike<number>);
  const sign = dir === 'asc' ? 1 : -1;
  const empties: number[] = [];
  const rows: number[] = [];
  if (numeric) {
    const keys = new Map<number, number | bigint>();
    for (let i = 0; i < n; i++) { const r = out[i]; const v = val(r); const k = blank(v) ? null : parseNum(v!); if (k == null) empties.push(r); else { keys.set(r, k); rows.push(r); } }
    rows.sort((a, b) => sign * cmpNum(keys.get(a)!, keys.get(b)!) || a - b);
  } else {
    const keys = new Map<number, string>();
    for (let i = 0; i < n; i++) { const r = out[i]; const v = val(r); if (blank(v)) empties.push(r); else { keys.set(r, v!); rows.push(r); } }
    rows.sort((a, b) => sign * cmpText(keys.get(a)!, keys.get(b)!) || a - b);
  }
  let k = 0; for (const r of rows) out[k++] = r; for (const r of empties) out[k++] = r;
  return out;
}

export interface Filter { op: '' | '=' | '!=' | '>' | '>=' | '<' | '<='; arg: string; }
/** 絞り込みの書き方：ふつうの文字は「含む」（大文字小文字を区別しない）、先頭に = != > >= < <= を付けると比較 */
export function parseFilter(text: string): Filter | null {
  const s = text.trim(); if (!s) return null;
  const m = /^(>=|<=|!=|>|<|=)\s*(.*)$/.exec(s);
  if (m) return { op: m[1] as Filter['op'], arg: m[2].trim() };
  return { op: '', arg: s };
}
export function matchFilter(f: Filter, v: string | null): boolean {
  if (f.op === '') return v != null && v.toLowerCase().includes(f.arg.toLowerCase());
  if (v == null) return f.op === '!=' ? f.arg !== '' : false;
  const a = parseNum(v), b = parseNum(f.arg);
  const c = a != null && b != null ? cmpNum(a, b) : (a == null) !== (b == null) && f.op !== '=' && f.op !== '!=' ? NaN : cmpText(v.toLowerCase(), f.arg.toLowerCase());
  if (Number.isNaN(c)) return false; // 数値と文字は大小を比べない
  switch (f.op) { case '=': return c === 0; case '!=': return c !== 0; case '>': return c > 0; case '>=': return c >= 0; case '<': return c < 0; default: return c <= 0; }
}

/** 表全体のキーワード：大文字小文字を区別せず、含むセルが一致 */
export const matchQuery = (qLower: string, v: string | null) => qLower !== '' && v != null && v.toLowerCase().includes(qLower);

export interface RowSource { nrows: number; ncols: number; cell(r: number, c: number): string | null; }

/**
 * メモリ上の表に絞り込みと並べ替えを当てて、見せる行（元の行番号）の並びを返します。
 * firstRow：先頭から数えて固定する行数（項目名の行など。絞り込み・並べ替えの対象にしない）
 */
export function buildOrder(src: RowSource, v: ViewState, firstRow = 0): Int32Array | null {
  const fs = v.filters.map((f) => parseFilter(f));
  const active = fs.some(Boolean);
  if (!active && !v.sort) return null;
  let idx: Int32Array;
  if (active) {
    const keep: number[] = [];
    for (let r = firstRow; r < src.nrows; r++) {
      let ok = true;
      for (let c = 0; c < fs.length && ok; c++) { const f = fs[c]; if (f && !matchFilter(f, src.cell(r, c))) ok = false; }
      if (ok) keep.push(r);
    }
    idx = Int32Array.from(keep);
  } else {
    idx = new Int32Array(Math.max(0, src.nrows - firstRow)); for (let i = 0; i < idx.length; i++) idx[i] = firstRow + i;
  }
  if (!v.sort) return idx;
  const { col, dir } = v.sort;
  const sample: (string | null)[] = []; const step = Math.max(1, Math.floor(idx.length / 2000));
  for (let i = 0; i < idx.length; i += step) sample.push(src.cell(idx[i], col));
  return sortIndices(idx, (r) => src.cell(r, col), dir, isNumericColumn(sample));
}

/** 並べ替えボタンの順序：昇順 → 降順 → 解除 */
export function nextSort(cur: SortState | null, col: number): SortState | null {
  if (!cur || cur.col !== col) return { col, dir: 'asc' };
  return cur.dir === 'asc' ? { col, dir: 'desc' } : null;
}

/** 一致セルの一覧（行, 列）。多すぎるときは max 件で打ち切る */
export function findCells(nrows: number, ncols: number, cell: (r: number, c: number) => string | null, q: string, max = 20000): { hits: [number, number][]; capped: boolean } {
  const ql = q.trim().toLowerCase(); const hits: [number, number][] = [];
  if (!ql) return { hits, capped: false };
  for (let r = 0; r < nrows; r++) for (let c = 0; c < ncols; c++) {
    if (matchQuery(ql, cell(r, c))) { if (hits.length >= max) return { hits, capped: true }; hits.push([r, c]); }
  }
  return { hits, capped: false };
}
