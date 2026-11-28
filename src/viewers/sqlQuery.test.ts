import { describe, it, expect } from 'vitest';
import initSqlJs from 'sql.js';
import { countQuery, filterSql, qid, tableQuery } from './sqlQuery';
import { emptyView, type ViewState } from './gridView';

const view = (p: Partial<ViewState>, nc = 3): ViewState => ({ ...emptyView(nc), ...p });
async function db() {
  const SQL = await initSqlJs(); const d = new SQL.Database();
  d.run(`CREATE TABLE "t""x" (id INTEGER PRIMARY KEY, name TEXT, v INTEGER);
    INSERT INTO "t""x" (name, v) VALUES ('りんご', 10), ('Apple_pie', 9), ('apple%x', 9007199254740993), ('みかん', 9007199254740992), (NULL, NULL), ('', -5), ('100%', 3), ('Bob', 9);`);
  const q = (sql: string) => (d.exec(sql, undefined, { useBigInt: true })[0]?.values ?? []).map((r) => r.map((x) => (typeof x === 'bigint' ? x.toString() : x)));
  return { q, d };
}
const T = 't"x', COLS = ['id', 'name', 'v'];
const ids = (rows: unknown[][]) => rows.map((r) => Number(r[0]));

describe('SQL の組み立て', () => {
  it('識別子の二重引用符をエスケープ', () => { expect(qid('a"b')).toBe('"a""b"'); });
  it('並べ替え：数値は数値順で BigInt も正確、NULL・空欄は最後、同じ値は rowid で安定', async () => {
    const { q } = await db();
    const asc = ids(q(tableQuery(T, COLS, view({ sort: { col: 2, dir: 'asc' } }), true, 100, 0)));
    expect(asc).toEqual([6, 7, 2, 8, 1, 4, 3, 5]);
    const desc = ids(q(tableQuery(T, COLS, view({ sort: { col: 2, dir: 'desc' } }), true, 100, 0)));
    expect(desc).toEqual([3, 4, 1, 2, 8, 7, 6, 5]); // 9 が 2 件（id 2 と 8）は rowid 順
    // ページをまたいでも重複・欠落しない
    const p1 = ids(q(tableQuery(T, COLS, view({ sort: { col: 2, dir: 'desc' } }), true, 3, 0)));
    const p2 = ids(q(tableQuery(T, COLS, view({ sort: { col: 2, dir: 'desc' } }), true, 3, 3)));
    const p3 = ids(q(tableQuery(T, COLS, view({ sort: { col: 2, dir: 'desc' } }), true, 3, 6)));
    expect([...p1, ...p2, ...p3]).toEqual(desc);
  });
  it('列の絞り込み：含む（% や _ は文字として）、比較（BigInt 正確）、AND', async () => {
    const { q } = await db();
    const run = (f: string[]) => ids(q(tableQuery(T, COLS, view({ filters: f }), true, 100, 0)));
    expect(run(['', 'apple', ''])).toEqual([2, 3]);
    expect(run(['', '%', ''])).toEqual([3, 7]); // 「%」を含む名前だけ（全部ではない）
    expect(run(['', '_', ''])).toEqual([2]);
    expect(run(['', '', '>9007199254740992'])).toEqual([3]);
    expect(run(['', '', '=9007199254740993'])).toEqual([3]);
    expect(run(['', '', '<=9'])).toEqual([2, 6, 7, 8]);
    expect(run(['', '=bob', ''])).toEqual([8]);
    expect(run(['', 'apple', '>=9007199254740993'])).toEqual([3]);
    expect(run(['', 'zzz', ''])).toEqual([]);
    expect(filterSql('a', '  ')).toBeNull();
  });
  it('全体検索：全列の OR、件数は絞り込み後', async () => {
    const { q } = await db();
    const v = view({ query: 'APPLE' });
    expect(ids(q(tableQuery(T, COLS, v, true, 100, 0)))).toEqual([2, 3]);
    expect(q(countQuery(T, COLS, v))).toEqual([['2']]);
    expect(q(countQuery(T, COLS, view({})))).toEqual([['8']]);
    expect(q(countQuery(T, COLS, view({ query: '9007199254740993' })))).toEqual([['1']]);
    // 引用符を含む検索語でも壊れない・注入されない
    expect(q(countQuery(T, COLS, view({ query: "x'; DROP TABLE t; --" })))).toEqual([['0']]);
  });
  it('rowid がないとき（ビューなど）は ORDER BY に入れない', () => {
    expect(tableQuery('v', ['a'], view({}, 1), false, 10, 0)).toBe('SELECT * FROM "v" LIMIT 10 OFFSET 0');
  });
});
