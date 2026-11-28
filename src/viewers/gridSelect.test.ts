import { describe, it, expect } from 'vitest';
import { allSel, cellSel, colSel, extendTo, moveSel, rangeOf, rowSel, toTsv, tsvField } from './gridSelect';

const NR = 10, NC = 4;
const mv = (s: ReturnType<typeof cellSel>, key: string, o: Partial<{ shift: boolean; ctrl: boolean; page: number }> = {}) =>
  moveSel(s, key, { shift: false, ctrl: false, page: 5, ...o }, NR, NC);

describe('選択範囲', () => {
  it('1 セル・範囲（逆向きのドラッグでも正規化）', () => {
    expect(rangeOf(cellSel(2, 1), NR, NC)).toEqual({ r0: 2, r1: 2, c0: 1, c1: 1 });
    expect(rangeOf(extendTo(cellSel(5, 3), 2, 1), NR, NC)).toEqual({ r0: 2, r1: 5, c0: 1, c1: 3 });
  });
  it('行番号は全列、列見出しは全行、全選択は全体', () => {
    expect(rangeOf(rowSel(3), NR, NC)).toEqual({ r0: 3, r1: 3, c0: 0, c1: 3 });
    expect(rangeOf(extendTo(rowSel(3), 6, 0), NR, NC)).toEqual({ r0: 3, r1: 6, c0: 0, c1: 3 });
    expect(rangeOf(colSel(2), NR, NC)).toEqual({ r0: 0, r1: 9, c0: 2, c1: 2 });
    expect(rangeOf(extendTo(colSel(2), 0, 0), NR, NC)).toEqual({ r0: 0, r1: 9, c0: 0, c1: 2 });
    expect(rangeOf(allSel(NR, NC), NR, NC)).toEqual({ r0: 0, r1: 9, c0: 0, c1: 3 });
  });
});

describe('キー移動', () => {
  it('矢印は 1 つ動き、端で止まる', () => {
    expect(mv(cellSel(0, 0), 'ArrowDown')).toMatchObject({ ar: 1, ac: 0, mode: 'cell' });
    expect(mv(cellSel(0, 0), 'ArrowUp')).toMatchObject({ ar: 0, ac: 0 });
    expect(mv(cellSel(0, 0), 'ArrowLeft')).toMatchObject({ ar: 0, ac: 0 });
    expect(mv(cellSel(9, 3), 'ArrowDown')).toMatchObject({ ar: 9 });
    expect(mv(cellSel(9, 3), 'ArrowRight')).toMatchObject({ ac: 3 });
  });
  it('Ctrl+矢印は端、Home/End、Ctrl+Home/End、PageUp/PageDown', () => {
    expect(mv(cellSel(4, 2), 'ArrowDown', { ctrl: true })).toMatchObject({ ar: 9, ac: 2 });
    expect(mv(cellSel(4, 2), 'ArrowLeft', { ctrl: true })).toMatchObject({ ar: 4, ac: 0 });
    expect(mv(cellSel(4, 2), 'Home')).toMatchObject({ ar: 4, ac: 0 });
    expect(mv(cellSel(4, 2), 'End')).toMatchObject({ ar: 4, ac: 3 });
    expect(mv(cellSel(4, 2), 'Home', { ctrl: true })).toMatchObject({ ar: 0, ac: 0 });
    expect(mv(cellSel(4, 2), 'End', { ctrl: true })).toMatchObject({ ar: 9, ac: 3 });
    expect(mv(cellSel(4, 2), 'PageDown')).toMatchObject({ ar: 9 });
    expect(mv(cellSel(4, 2), 'PageUp')).toMatchObject({ ar: 0 });
  });
  it('Shift+矢印は起点を残して範囲を広げる', () => {
    let s = mv(cellSel(2, 1), 'ArrowDown', { shift: true })!;
    s = mv(s, 'ArrowRight', { shift: true })!;
    expect(s).toMatchObject({ ar: 2, ac: 1, fr: 3, fc: 2 });
    expect(rangeOf(s, NR, NC)).toEqual({ r0: 2, r1: 3, c0: 1, c1: 2 });
    s = mv(s, 'ArrowUp', { shift: true })!; s = mv(s, 'ArrowUp', { shift: true })!;
    expect(rangeOf(s, NR, NC)).toEqual({ r0: 1, r1: 2, c0: 1, c1: 2 });
    // 範囲があるとき Shift なしで動くと、起点のセルから 1 つ動いて 1 セルに戻る
    expect(mv(s, 'ArrowDown')).toMatchObject({ mode: 'cell', ar: 3, fr: 3 });
  });
  it('関係のないキー・空の表では動かない', () => {
    expect(mv(cellSel(0, 0), 'a')).toBeNull();
    expect(moveSel(cellSel(0, 0), 'ArrowDown', { shift: false, ctrl: false, page: 5 }, 0, 0)).toBeNull();
  });
});

describe('TSV コピー', () => {
  it('Excel と同じ引用符の規則（タブ・改行・" を含む値だけ囲み、" は二重に）', () => {
    expect(tsvField('abc')).toBe('abc');
    expect(tsvField('a\tb')).toBe('"a\tb"');
    expect(tsvField('1行目\n2行目')).toBe('"1行目\n2行目"');
    expect(tsvField('say "hi"')).toBe('"say ""hi"""');
    expect(tsvField('')).toBe('');
  });
  it('範囲を行ごとにタブ区切り、NULL は空欄', () => {
    const data: (string | null)[][] = [['a', 'b', 'c'], ['d', null, 'f\tg'], ['h', 'i', 'j']];
    const cell = (r: number, c: number) => data[r][c];
    expect(toTsv({ r0: 0, r1: 1, c0: 0, c1: 2 }, cell)).toBe('a\tb\tc\nd\t\t"f\tg"');
    expect(toTsv({ r0: 2, r1: 2, c0: 1, c1: 1 }, cell)).toBe('i');
  });
});
