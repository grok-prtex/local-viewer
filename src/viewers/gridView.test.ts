import { describe, it, expect } from 'vitest';
import { buildOrder, cmpNum, emptyView, findCells, isNumericColumn, matchFilter, nextSort, parseFilter, parseNum, sortIndices } from './gridView';

const src = (rows: (string | null)[][]) => ({ nrows: rows.length, ncols: rows[0]?.length ?? 0, cell: (r: number, c: number) => rows[r][c] });
const order = (rows: (string | null)[][], sort: { col: number; dir: 'asc' | 'desc' } | null, filters: string[] = [], first = 0) =>
  Array.from(buildOrder(src(rows), { sort, filters: filters.length ? filters : rows[0].map(() => ''), query: '' }, first) ?? []);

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
    expect(order(rows, { col: 0, dir: 'asc' })).toEqual([5, 1, 0, 3, 2, 4, 6]);
    expect(order(rows, { col: 0, dir: 'desc' })).toEqual([2, 3, 0, 1, 5, 4, 6]);
  });
  it('文字列は数字を含む自然順（部品2 < 部品10）で、同じ値は元の順を保つ', () => {
    const t = [['部品10', 'a'], ['部品2', 'b'], ['部品2', 'c'], ['りんご', 'd']];
    expect(order(t, { col: 0, dir: 'asc' })).toEqual([3, 1, 2, 0]);
    expect(order(t, { col: 0, dir: 'desc' })).toEqual([0, 1, 2, 3]);
  });
  it('並べ替えなし・絞り込みなしなら null（元の順）', () => {
    expect(buildOrder(src(rows), emptyView(1))).toBeNull();
  });
  it('sortIndices は元の配列を変えない', () => {
    const idx = Int32Array.from([0, 1, 2]);
    const out = sortIndices(idx, (r) => ['b', 'c', 'a'][r], 'asc', false);
    expect(Array.from(out)).toEqual([2, 0, 1]); expect(Array.from(idx)).toEqual([0, 1, 2]);
  });
  it('先頭の固定行（項目名）は並べ替え・絞り込みの対象にしない', () => {
    const t = [['名前', '数量'], ['b', '10'], ['a', '9'], ['c', '100']];
    expect(order(t, { col: 1, dir: 'desc' }, [], 1)).toEqual([3, 1, 2]);
    expect(order(t, null, ['', '>=10'], 1)).toEqual([1, 3]);
  });
  it('並べ替えボタンの順序：昇順 → 降順 → 解除、別の列は昇順から', () => {
    let s = nextSort(null, 2); expect(s).toEqual({ col: 2, dir: 'asc' });
    s = nextSort(s, 2); expect(s).toEqual({ col: 2, dir: 'desc' });
    expect(nextSort(s, 2)).toBeNull();
    expect(nextSort({ col: 2, dir: 'desc' }, 1)).toEqual({ col: 1, dir: 'asc' });
  });
});

describe('絞り込み', () => {
  it('ふつうの文字は含む（大文字小文字を区別しない）、先頭の記号は比較', () => {
    expect(parseFilter('  ')).toBeNull();
    expect(parseFilter('abc')).toEqual({ op: '', arg: 'abc' });
    expect(parseFilter('>= 10')).toEqual({ op: '>=', arg: '10' });
    expect(parseFilter('!=x')).toEqual({ op: '!=', arg: 'x' });
  });
  it('一致の判定', () => {
    const m = (f: string, v: string | null) => matchFilter(parseFilter(f)!, v);
    expect(m('ボルト', 'ボルトM6')).toBe(true); expect(m('ABC', 'xabcx')).toBe(true); expect(m('x', null)).toBe(false);
    expect(m('>9', '10')).toBe(true); expect(m('>9', '9')).toBe(false); expect(m('<=9', '9')).toBe(true);
    expect(m('>9007199254740992', '9007199254740993')).toBe(true); // BigInt も正確
    expect(m('=9007199254740992', '9007199254740993')).toBe(false);
    expect(m('=abc', 'ABC')).toBe(true); expect(m('!=abc', 'abd')).toBe(true); expect(m('!=abc', 'ABC')).toBe(false);
    expect(m('>5', 'abc')).toBe(false); // 数値と文字は大小を比べない
  });
  it('列ごとの絞り込みは AND、絞り込みのあとに並べ替え', () => {
    const t = [['a', '3'], ['b', '1'], ['ab', '2'], ['c', '5']];
    expect(order(t, null, ['a', ''])).toEqual([0, 2]);
    expect(order(t, { col: 1, dir: 'asc' }, ['a', ''])).toEqual([2, 0]);
    expect(order(t, null, ['a', '>2'])).toEqual([0]);
    expect(order(t, null, ['zzz', ''])).toEqual([]);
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
