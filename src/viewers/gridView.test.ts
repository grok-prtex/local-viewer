import { describe, it, expect } from 'vitest';
import {
  buildOrder, cellKey, collectValues, commitValueFilter, cmpNum, emptyView, findCells, isActiveFilter,
  isNumericColumn, isPlainView, matchColFilter, matchPred, mergeValueCounts, nextSort, otherFiltersOk,
  parseFilter, parseNum, sortIndices, sortValueList, VALUE_LIST_LIMIT, type ColFilter, type Pred, type ViewState,
} from './gridView';

const src = (rows: (string | null)[][]) => ({ nrows: rows.length, ncols: rows[0]?.length ?? 0, cell: (r: number, c: number) => rows[r][c] });
const F = (...xs: (string | ColFilter)[]): ColFilter[] => xs.map((x) => (typeof x === 'string' ? predOf(x) : x));
const predOf = (text: string): ColFilter => {
  const f = parseFilter(text); if (!f) return {};
  if (f.op === '') return { pred: { op: 'contains', a: f.arg } };
  const op = ({ '=': 'eq', '!=': 'neq', '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte' } as const)[f.op];
  return { pred: { op, a: f.arg } };
};
const view = (rows: (string | null)[][], sort: ViewState['sort'], filters: (string | ColFilter)[] = [], first = 0) =>
  Array.from(buildOrder(src(rows), { sort, filters: filters.length ? F(...filters) : rows[0].map(() => ({})), query: '' }, first) ?? []);

describe('数値の読み取りと比較', () => {
  it('整数は 2^53 を超えても正確（BigInt）、小数・指数も読む、数でないものは null', () => {
    expect(parseNum('42')).toBe(42);
    expect(parseNum('9007199254740993')).toBe(9007199254740993n);
    expect(parseNum('-9223372036854775808')).toBe(-9223372036854775808n);
    expect(parseNum('1.5e3')).toBe(1500);
    expect(parseNum('.5')).toBe(0.5);
    for (const s of ['', 'abc', '1,000', '12px', '0x10', 'NaN']) expect(parseNum(s)).toBeNull();
  });
  it('…993 と …992 を区別して比べる', () => {
    expect(cmpNum(9007199254740993n, 9007199254740992n)).toBe(1);
    expect(cmpNum(9007199254740992n, 9007199254740993n)).toBe(-1);
    expect(cmpNum(5, 9007199254740993n)).toBe(-1);
    expect(cmpNum(1.5, 1.5)).toBe(0);
  });
  it('列が数値かどうか（空欄は無視、1 つでも文字なら文字列）', () => {
    expect(isNumericColumn(['1', '2.5', '', null, '-3'])).toBe(true);
    expect(isNumericColumn(['1', 'a'])).toBe(false);
    expect(isNumericColumn(['', null])).toBe(false);
  });
});

describe('並べ替え', () => {
  const rows = [['10'], ['9'], ['9007199254740993'], ['9007199254740992'], [''], ['-5'], [null]];
  it('数値は数値として（10 が 9 より後）、BigInt も正しく、空欄は常に最後', () => {
    expect(view(rows, { col: 0, dir: 'asc' })).toEqual([5, 1, 0, 3, 2, 4, 6]);
    expect(view(rows, { col: 0, dir: 'desc' })).toEqual([2, 3, 0, 1, 5, 4, 6]);
  });
  it('文字列は数字を含む自然順（部品2 < 部品10）で、同じ値は元の順を保つ', () => {
    const t = [['部品10', 'a'], ['部品2', 'b'], ['部品2', 'c'], ['りんご', 'd']];
    expect(view(t, { col: 0, dir: 'asc' })).toEqual([3, 1, 2, 0]);
    expect(view(t, { col: 0, dir: 'desc' })).toEqual([0, 1, 2, 3]);
  });
  it('並べ替えなし・絞り込みなしなら null（元の順）', () => {
    expect(buildOrder(src(rows), emptyView(1))).toBeNull();
    expect(isPlainView(emptyView(3))).toBe(true);
    expect(isActiveFilter({})).toBe(false);
    expect(isActiveFilter({ values: [] })).toBe(true);
  });
  it('sortIndices は元の配列を変えない', () => {
    const idx = Int32Array.from([0, 1, 2]);
    const out = sortIndices(idx, (r) => ['b', 'c', 'a'][r], 'asc', false);
    expect(Array.from(out)).toEqual([2, 0, 1]); expect(Array.from(idx)).toEqual([0, 1, 2]);
  });
  it('先頭の固定行（項目名）は並べ替え・絞り込みの対象にしない', () => {
    const t = [['名前', '数量'], ['b', '10'], ['a', '9'], ['c', '100']];
    expect(view(t, { col: 1, dir: 'desc' }, [], 1)).toEqual([3, 1, 2]);
    expect(view(t, null, ['', '>=10'], 1)).toEqual([1, 3]);
  });
  it('並べ替えボタンの順序：昇順 → 降順 → 解除、別の列は昇順から', () => {
    let s = nextSort(null, 2); expect(s).toEqual({ col: 2, dir: 'asc' });
    s = nextSort(s, 2); expect(s).toEqual({ col: 2, dir: 'desc' });
    expect(nextSort(s, 2)).toBeNull();
    expect(nextSort({ col: 2, dir: 'desc' }, 1)).toEqual({ col: 1, dir: 'asc' });
  });
});

describe('絞り込み', () => {
  it('ふつうの文字は含む、先頭の記号は比較', () => {
    expect(parseFilter('  ')).toBeNull();
    expect(parseFilter('abc')).toEqual({ op: '', arg: 'abc' });
    expect(parseFilter('>= 10')).toEqual({ op: '>=', arg: '10' });
    expect(parseFilter('!=x')).toEqual({ op: '!=', arg: 'x' });
  });
  it('数値・文字の比較と BigInt', () => {
    const m = (p: Pred, v: string | null) => matchPred(p, v);
    expect(m({ op: 'contains', a: 'ボルト' }, 'ボルトM6')).toBe(true);
    expect(m({ op: 'contains', a: 'ABC' }, 'xabcx')).toBe(true);
    expect(m({ op: 'contains', a: 'x' }, null)).toBe(false);
    expect(m({ op: 'notcontains', a: 'x' }, null)).toBe(true);
    expect(m({ op: 'notcontains', a: 'ab' }, 'xabcx')).toBe(false);
    expect(m({ op: 'starts', a: 'ボ' }, 'ボルト')).toBe(true);
    expect(m({ op: 'starts', a: 'ト' }, 'ボルト')).toBe(false);
    expect(m({ op: 'ends', a: 'ト' }, 'ボルト')).toBe(true);
    expect(m({ op: 'gt', a: '9' }, '10')).toBe(true);
    expect(m({ op: 'gt', a: '9' }, '9')).toBe(false);
    expect(m({ op: 'lte', a: '9' }, '9')).toBe(true);
    expect(m({ op: 'gt', a: '9007199254740992' }, '9007199254740993')).toBe(true);
    expect(m({ op: 'eq', a: '9007199254740992' }, '9007199254740993')).toBe(false);
    expect(m({ op: 'eq', a: 'abc' }, 'ABC')).toBe(true);
    expect(m({ op: 'neq', a: 'abc' }, 'abd')).toBe(true);
    expect(m({ op: 'neq', a: 'abc' }, 'ABC')).toBe(false);
    expect(m({ op: 'gt', a: '5' }, 'abc')).toBe(false);
    expect(m({ op: 'between', a: '2', b: '10' }, '10')).toBe(true);
    expect(m({ op: 'between', a: '2', b: '10' }, '1')).toBe(false);
  });
  it('値一覧の選択・除外と条件は AND、複数列も AND、そのあとに並べ替え', () => {
    const t = [['a', '3'], ['b', '1'], ['ab', '2'], ['c', '5'], [null, '4'], ['', '0']];
    expect(view(t, null, ['a', ''])).toEqual([0, 2]);
    expect(view(t, { col: 1, dir: 'asc' }, ['a', ''])).toEqual([2, 0]);
    expect(view(t, null, ['a', '>2'])).toEqual([0]);
    expect(view(t, null, ['zzz', ''])).toEqual([]);
    expect(view(t, null, [{ values: ['a', 'c'] }, {}])).toEqual([0, 3]);
    expect(view(t, null, [{ values: [null] }, {}])).toEqual([4, 5]); // NULL と空欄は同じ「空白」
    expect(view(t, null, [{ exclude: ['a'] }, {}])).toEqual([1, 2, 3, 4, 5]);
    expect(view(t, null, [{ values: ['a', 'ab', 'c'], pred: { op: 'starts', a: 'a' } }, {}])).toEqual([0, 2]);
    expect(view(t, null, [{ values: [] }, {}])).toEqual([]);
    expect(matchColFilter({ values: ['a'] }, 'a')).toBe(true);
    expect(matchColFilter({ values: ['a'] }, 'b')).toBe(false);
    expect(cellKey('  ')).toBeNull();
    expect(cellKey('x')).toBe('x');
  });
});

describe('値一覧', () => {
  const t = src([['a'], ['b'], ['a'], [null], [''], ['c'], ['10'], ['2']]);
  it('件数を数え、空白は 1 つにまとめ、数値なら数値順', () => {
    const r = collectValues(t, 0);
    expect(r.capped).toBe(false);
    expect(r.items.map((i) => [i.value, i.count])).toEqual([[null, 2], ['2', 1], ['10', 1], ['a', 2], ['b', 1], ['c', 1]]);
    expect(r.numeric).toBe(false); // a,b,c が混ざる
    const nums = collectValues(src([['10'], ['2'], ['10'], [null]]), 0);
    expect(nums.numeric).toBe(true);
    expect(nums.items.map((i) => i.value)).toEqual([null, '2', '10']);
  });
  it('他列の絞り込みを通った行だけを対象にし、現在列の絞り込みは見ない', () => {
    const s = src([['a', '1'], ['a', '2'], ['b', '1'], ['c', '9']]);
    const v: ViewState = { sort: null, filters: F('a', '>=2'), query: '' };
    expect(otherFiltersOk(s, v, 0, 0)).toBe(false); // 他列（数量>=2）で落ちる
    expect(otherFiltersOk(s, v, 1, 0)).toBe(true);
    expect(otherFiltersOk(s, v, 1, 1)).toBe(true); // 現在列の「a」は見ない
    const r = collectValues(s, 0, { skip: (row) => !otherFiltersOk(s, v, row, 0) });
    expect(r.items.map((i) => [i.value, i.count])).toEqual([['a', 1], ['c', 1]]);
  });
  it('検索は大文字小文字を区別せず、空白ラベルにも合う', () => {
    const s = src([['Apple'], ['BANANA'], [null], ['apricot']]);
    expect(collectValues(s, 0, { search: 'ap' }).items.map((i) => i.value)).toEqual(['Apple', 'apricot']);
    expect(collectValues(s, 0, { search: '空白' }).items.map((i) => i.value)).toEqual([null]);
    expect(collectValues(s, 0, { search: 'blanks' }).items.map((i) => i.value)).toEqual([null]);
  });
  it('種類が上限を超えたら打ち切り、既存の件数は数え続ける', () => {
    const rows = Array.from({ length: 30 }, (_, i) => [String(i)]);
    rows.push(['0'], ['1']); // 既出の値
    const r = collectValues(src(rows), 0, { limit: 10 });
    expect(r.capped).toBe(true);
    expect(r.items).toHaveLength(10);
    expect(r.items.find((i) => i.value === '0')?.count).toBe(2);
    expect(VALUE_LIST_LIMIT).toBe(10_000);
  });
  it('先頭の固定行は値一覧に入れない', () => {
    const s = src([['見出し'], ['a'], ['a']]);
    expect(collectValues(s, 0, { firstRow: 1 }).items).toEqual([{ value: 'a', count: 2 }]);
  });
  it('OK 時：全部チェックなら値の条件は付けない。一部なら残す値。打ち切り時は外す値。検索中はチェックした値だけ', () => {
    const all = commitValueFilter({ visible: ['a', 'b', null], checked: ['a', 'b', null], capped: false, searched: false });
    expect(all).toEqual({});
    const some = commitValueFilter({ visible: ['a', 'b', null], checked: ['a', null], capped: false, searched: false });
    expect(some.values).toEqual(['a', null]);
    const none = commitValueFilter({ visible: ['a', 'b'], checked: [], capped: false, searched: false });
    expect(none.values).toEqual([]);
    const cap = commitValueFilter({ visible: ['a', 'b', 'c'], checked: ['a', 'c'], capped: true, searched: false });
    expect(cap.exclude).toEqual(['b']);
    expect(cap.values).toBeUndefined();
    const search = commitValueFilter({ visible: ['ap'], checked: ['ap'], capped: true, searched: true, pred: { op: 'contains', a: 'x' } });
    expect(search.values).toEqual(['ap']);
    expect(search.pred).toEqual({ op: 'contains', a: 'x' });
    const emptyPred = commitValueFilter({ visible: ['a'], checked: ['a'], capped: false, searched: false, pred: { op: 'gt', a: '' } });
    expect(emptyPred).toEqual({});
  });
  it('NULL と空欄の件数を足し合わせる', () => {
    expect(mergeValueCounts([{ value: null, count: 2 }, { value: '', count: 3 }, { value: 'a', count: 1 }])).toEqual([
      { value: null, count: 5 }, { value: 'a', count: 1 },
    ]);
    expect(sortValueList([{ value: '10', count: 1 }, { value: '2', count: 1 }], true).map((i) => i.value)).toEqual(['2', '10']);
  });
});

describe('キーワード検索', () => {
  it('大文字小文字を区別せず一致セルを列挙、多すぎれば打ち切り', () => {
    const t = [['Apple', 'x'], ['b', 'apple pie'], [null, 'APPLE']];
    const r = findCells(3, 2, (a, b) => t[a][b], 'apple');
    expect(r.hits).toEqual([[0, 0], [1, 1], [2, 1]]); expect(r.capped).toBe(false);
    expect(findCells(3, 2, (a, b) => t[a][b], 'apple', 2)).toEqual({ hits: [[0, 0], [1, 1]], capped: true });
    expect(findCells(3, 2, (a, b) => t[a][b], '  ').hits).toEqual([]);
  });
});
