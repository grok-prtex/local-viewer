/** 表の並べ替え・絞り込み・検索の計算（画面に依存しない部分）。メモリ上の表と、SQL へ渡す条件の両方で同じ解釈を使います。 */

export type SortDir = 'asc' | 'desc';
export interface SortState { col: number; dir: SortDir; }

/** 数値フィルター／テキストフィルターの比較 */
export type PredOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'contains' | 'notcontains' | 'starts' | 'ends';
export interface Pred { op: PredOp; a: string; b?: string; }

/**
 * 1 列の絞り込み。
 * - values：これらの値だけを残す（null は空白／NULL）。空配列は 0 件。
 * - exclude：これらの値を除く（値の種類が多く一覧が打ち切られたとき用。一覧に無い値は残す）
 * - pred：数値／テキストの条件。values / exclude と同時なら AND
 */
export interface ColFilter { values?: Array<string | null>; exclude?: Array<string | null>; pred?: Pred; }

/** 表の見え方の指定。filters は列ごとの絞り込み、query は表全体のキーワード */
export interface ViewState { sort: SortState | null; filters: ColFilter[]; query: string; }
export const emptyView = (nc: number): ViewState => ({ sort: null, filters: Array.from({ length: nc }, () => ({})), query: '' });
export const isActiveFilter = (f?: ColFilter) => !!f && (f.values != null || f.exclude != null || !!f.pred);
export const isPlainView = (v: ViewState) => !v.sort && !v.query.trim() && v.filters.every((f) => !isActiveFilter(f));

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

/** 空欄・NULL は、並べ替えの向きに関わらず最後に置く。値一覧では同じ「空白」として扱う */
export const isBlank = (v: string | null | undefined) => v == null || v.trim() === '';
export const cellKey = (v: string | null | undefined): string | null => (isBlank(v) ? null : v!);
const sameValue = (a: string | null | undefined, b: string | null | undefined) => cellKey(a) === cellKey(b);
const inList = (list: Array<string | null>, v: string | null) => list.some((x) => sameValue(x, v));

/** 列の値の標本が、すべて数値（空欄を除く）か */
export function isNumericColumn(sample: (string | null)[]): boolean {
  let n = 0;
  for (const v of sample) { if (isBlank(v)) continue; if (parseNum(v!) == null) return false; n++; }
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
    for (let i = 0; i < n; i++) { const r = out[i]; const v = val(r); const k = isBlank(v) ? null : parseNum(v!); if (k == null) empties.push(r); else { keys.set(r, k); rows.push(r); } }
    rows.sort((a, b) => sign * cmpNum(keys.get(a)!, keys.get(b)!) || a - b);
  } else {
    const keys = new Map<number, string>();
    for (let i = 0; i < n; i++) { const r = out[i]; const v = val(r); if (isBlank(v)) empties.push(r); else { keys.set(r, v!); rows.push(r); } }
    rows.sort((a, b) => sign * cmpText(keys.get(a)!, keys.get(b)!) || a - b);
  }
  let k = 0; for (const r of rows) out[k++] = r; for (const r of empties) out[k++] = r;
  return out;
}

export interface CmpFilter { op: '' | '=' | '!=' | '>' | '>=' | '<' | '<='; arg: string; }
/** 先頭に = != > >= < <= を付けると比較。ふつうの文字は「含む」（大文字小文字を区別しない） */
export function parseFilter(text: string): CmpFilter | null {
  const s = text.trim(); if (!s) return null;
  const m = /^(>=|<=|!=|>|<|=)\s*(.*)$/.exec(s);
  if (m) return { op: m[1] as CmpFilter['op'], arg: m[2].trim() };
  return { op: '', arg: s };
}
export function matchCmp(f: CmpFilter, v: string | null): boolean {
  if (f.op === '') return v != null && v.toLowerCase().includes(f.arg.toLowerCase());
  if (v == null) return f.op === '!=' ? f.arg !== '' : false;
  const a = parseNum(v), b = parseNum(f.arg);
  const c = a != null && b != null ? cmpNum(a, b) : (a == null) !== (b == null) && f.op !== '=' && f.op !== '!=' ? NaN : cmpText(v.toLowerCase(), f.arg.toLowerCase());
  if (Number.isNaN(c)) return false; // 数値と文字は大小を比べない
  switch (f.op) { case '=': return c === 0; case '!=': return c !== 0; case '>': return c > 0; case '>=': return c >= 0; case '<': return c < 0; default: return c <= 0; }
}

const PRED_TO_CMP: Record<Extract<PredOp, 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte'>, CmpFilter['op']> = {
  eq: '=', neq: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=',
};

export function matchPred(p: Pred, v: string | null): boolean {
  const a = p.a;
  switch (p.op) {
    case 'contains': return v != null && v.toLowerCase().includes(a.toLowerCase());
    case 'notcontains': return v == null || !v.toLowerCase().includes(a.toLowerCase());
    case 'starts': return v != null && v.toLowerCase().startsWith(a.toLowerCase());
    case 'ends': return v != null && v.toLowerCase().endsWith(a.toLowerCase());
    case 'between': return matchCmp({ op: '>=', arg: a }, v) && matchCmp({ op: '<=', arg: p.b ?? '' }, v);
    default: return matchCmp({ op: PRED_TO_CMP[p.op], arg: a }, v);
  }
}

export function matchColFilter(f: ColFilter | undefined, v: string | null): boolean {
  if (!f || !isActiveFilter(f)) return true;
  const key = cellKey(v);
  if (f.values && !inList(f.values, key)) return false;
  if (f.exclude && inList(f.exclude, key)) return false;
  if (f.pred) return matchPred(f.pred, v);
  return true;
}

/** 条件が足りない（値が空など）pred は無視する */
export function validPred(p: Pred | undefined | null): Pred | undefined {
  if (!p) return undefined;
  if (!p.a.trim() && p.op !== 'eq' && p.op !== 'neq') return undefined;
  if (p.op === 'between' && !p.b?.trim()) return undefined;
  return p;
}

/** 表全体のキーワード：大文字小文字を区別せず、含むセルが一致 */
export const matchQuery = (qLower: string, v: string | null) => qLower !== '' && v != null && v.toLowerCase().includes(qLower);

export interface RowSource { nrows: number; ncols: number; cell(r: number, c: number): string | null; }

/**
 * メモリ上の表に絞り込みと並べ替えを当てて、見せる行（元の行番号）の並びを返します。
 * firstRow：先頭から数えて固定する行数（項目名の行など。絞り込み・並べ替えの対象にしない）
 */
export function buildOrder(src: RowSource, v: ViewState, firstRow = 0): Int32Array | null {
  const fs = v.filters;
  const active = fs.some(isActiveFilter);
  if (!active && !v.sort) return null;
  let idx: Int32Array;
  if (active) {
    const keep: number[] = [];
    for (let r = firstRow; r < src.nrows; r++) {
      let ok = true;
      for (let c = 0; c < fs.length && ok; c++) { if (!matchColFilter(fs[c], src.cell(r, c))) ok = false; }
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

/** 値一覧の上限（これを超えたら検索を促す） */
export const VALUE_LIST_LIMIT = 10_000;

export interface ValueCount { value: string | null; count: number; }
export interface ValueList { items: ValueCount[]; capped: boolean; numeric: boolean; }

export const BLANK_LABELS = ['(空白セル)', '(blanks)'];
/** 一覧内検索が「空白」の行に当たるか。空の検索はすべて（空白も含む）に当たる */
export const searchMatchesBlank = (q: string, blankLabel?: string) => {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  const labels = [...BLANK_LABELS, blankLabel].filter(Boolean).map((l) => l!.toLowerCase());
  return labels.some((l) => {
    const bare = l.replace(/[()（）]/g, '');
    return l === s || bare === s || (s.length >= 2 && (l.includes(s) || bare.includes(s)));
  });
};

export function sortValueList(items: ValueCount[], numeric = isNumericColumn(items.map((i) => i.value))): ValueCount[] {
  return items.slice().sort((a, b) => {
    if (a.value == null && b.value == null) return 0;
    if (a.value == null) return -1;
    if (b.value == null) return 1;
    if (numeric) {
      const na = parseNum(a.value), nb = parseNum(b.value);
      if (na != null && nb != null) return cmpNum(na, nb) || cmpText(a.value, b.value);
    }
    return cmpText(a.value, b.value);
  });
}

/** 他列の絞り込みを通った行から、その列の値と件数を集める（多すぎるときは先頭 limit 種で打ち切り） */
export function collectValues(
  src: RowSource,
  col: number,
  opts: { firstRow?: number; skip?: (r: number) => boolean; search?: string; blankLabel?: string; limit?: number } = {},
): ValueList {
  const first = opts.firstRow ?? 0;
  const limit = opts.limit ?? VALUE_LIST_LIMIT;
  const q = (opts.search ?? '').trim().toLowerCase();
  const blankOk = !q || searchMatchesBlank(q) || (opts.blankLabel ? opts.blankLabel.toLowerCase().includes(q) : false);
  const map = new Map<string, ValueCount>();
  let capped = false;
  for (let r = first; r < src.nrows; r++) {
    if (opts.skip?.(r)) continue;
    const value = cellKey(src.cell(r, col));
    if (q) {
      if (value == null) { if (!blankOk) continue; }
      else if (!value.toLowerCase().includes(q)) continue;
    }
    const k = value == null ? '' : value;
    const cur = map.get(k);
    if (cur) cur.count++;
    else if (map.size >= limit) capped = true;
    else map.set(k, { value, count: 1 });
  }
  const items = sortValueList([...map.values()]);
  return { items, capped, numeric: isNumericColumn(items.map((i) => i.value)) };
}

/** 他列の絞り込みに通るか（現在列は見ない） */
export function otherFiltersOk(src: RowSource, v: ViewState, row: number, col: number): boolean {
  for (let c = 0; c < v.filters.length; c++) {
    if (c === col) continue;
    if (!matchColFilter(v.filters[c], src.cell(row, c))) return false;
  }
  return true;
}

/** チェック状態から、保存する絞り込みを決める */
export function commitValueFilter(opts: {
  visible: Array<string | null>;
  checked: Array<string | null>;
  capped: boolean;
  searched: boolean;
  pred?: Pred;
}): ColFilter {
  const pred = validPred(opts.pred);
  const vis = opts.visible;
  const ch = new Set(opts.checked.map((v) => (v == null ? '' : v)));
  const allVisibleChecked = vis.length > 0 && vis.every((v) => ch.has(v == null ? '' : v)) && ch.size === vis.length;
  const noneChecked = vis.every((v) => !ch.has(v == null ? '' : v));
  const f: ColFilter = {};
  if (noneChecked && vis.length) f.values = [];
  else if (opts.searched) f.values = opts.checked.map((v) => cellKey(v));
  else if (!allVisibleChecked) {
    if (opts.capped) f.exclude = vis.filter((v) => !ch.has(v == null ? '' : v)).map((v) => cellKey(v));
    else f.values = opts.checked.map((v) => cellKey(v));
  }
  if (pred) f.pred = pred;
  return f;
}

export function mergeValueCounts(items: ValueCount[]): ValueCount[] {
  const map = new Map<string, ValueCount>();
  for (const it of items) {
    const value = cellKey(it.value);
    const k = value == null ? '' : value;
    const cur = map.get(k);
    if (cur) cur.count += it.count;
    else map.set(k, { value, count: it.count });
  }
  return sortValueList([...map.values()]);
}
