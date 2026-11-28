import { describe, it, expect } from 'vitest';
import initSqlJs from 'sql.js';
import { colFilterSql, countQuery, distinctQuery, qid, sqlLit, tableQuery } from './sqlQuery';
import { emptyView, parseFilter, type ColFilter, type ViewState } from './gridView';

const pred = (text: string): ColFilter => {
  const f = parseFilter(text); if (!f) return {};
  if (f.op === '') return { pred: { op: 'contains', a: f.arg } };
  const op = ({ '=': 'eq', '!=': 'neq', '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte' } as const)[f.op];
  return { pred: { op, a: f.arg } };
};
const view = (p: Partial<ViewState>, nc = 3): ViewState => {
  const e = emptyView(nc);
  return { ...e, ...p, filters: p.filters ?? e.filters };
};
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
  it('識別子の二重引用符をエスケープし、数値リテラルは引用しない（BigInt の桁を保つ）', () => {
    expect(qid('a"b')).toBe('"a""b"');
    expect(sqlLit('9007199254740993')).toBe('9007199254740993');
    expect(sqlLit("O'Brien")).toBe("'O''Brien'");
  });
  it('並べ替え：数値は数値順で BigInt も正確、NULL・空欄は最後、同じ値は rowid で安定', async () => {
    const { q } = await db();
    const asc = ids(q(tableQuery(T, COLS, view({ sort: { col: 2, dir: 'asc' } }), true, 100, 0)));
    expect(asc).toEqual([6, 7, 2, 8, 1, 4, 3, 5]);
    const desc = ids(q(tableQuery(T, COLS, view({ sort: { col: 2, dir: 'desc' } }), true, 100, 0)));
    expect(desc).toEqual([3, 4, 1, 2, 8, 7, 6, 5]); // 9 が 2 件（id 2 と 8）は rowid 順
    const p1 = ids(q(tableQuery(T, COLS, view({ sort: { col: 2, dir: 'desc' } }), true, 3, 0)));
    const p2 = ids(q(tableQuery(T, COLS, view({ sort: { col: 2, dir: 'desc' } }), true, 3, 3)));
    const p3 = ids(q(tableQuery(T, COLS, view({ sort: { col: 2, dir: 'desc' } }), true, 3, 6)));
    expect([...p1, ...p2, ...p3]).toEqual(desc);
  });
  it('列の絞り込み：含む（% や _ は文字として）、比較（BigInt 正確）、AND', async () => {
    const { q } = await db();
    const run = (f: ColFilter[]) => ids(q(tableQuery(T, COLS, view({ filters: f }), true, 100, 0)));
    expect(run([{}, pred('apple'), {}])).toEqual([2, 3]);
    expect(run([{}, pred('%'), {}])).toEqual([3, 7]);
    expect(run([{}, pred('_'), {}])).toEqual([2]);
    expect(run([{}, {}, pred('>9007199254740992')])).toEqual([3]);
    expect(run([{}, {}, pred('=9007199254740993')])).toEqual([3]);
    expect(run([{}, {}, pred('<=9')])).toEqual([2, 6, 7, 8]);
    expect(run([{}, pred('=bob'), {}])).toEqual([8]);
    expect(run([{}, pred('apple'), pred('>=9007199254740993')])).toEqual([3]);
    expect(run([{}, pred('zzz'), {}])).toEqual([]);
    expect(colFilterSql('a', {})).toBeNull();
  });
  it('値一覧の選択・除外、テキスト／数値条件、空白', async () => {
    const { q } = await db();
    const run = (f: ColFilter[]) => ids(q(tableQuery(T, COLS, view({ filters: f }), true, 100, 0)));
    expect(run([{}, { values: ['りんご', 'Bob'] }, {}])).toEqual([1, 8]);
    expect(run([{}, { values: [null] }, {}])).toEqual([5, 6]); // NULL と空欄
    expect(run([{}, { exclude: ['りんご'] }, {}])).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(run([{}, { pred: { op: 'starts', a: 'a' } }, {}])).toEqual([2, 3]);
    expect(run([{}, { pred: { op: 'ends', a: '%' } }, {}])).toEqual([7]);
    expect(run([{}, { pred: { op: 'notcontains', a: 'a' } }, {}])).toEqual([1, 4, 5, 6, 7, 8]);
    expect(run([{}, {}, { pred: { op: 'between', a: '3', b: '10' } }])).toEqual([1, 2, 7, 8]);
    expect(run([{}, { values: ['apple%x', 'みかん'] }, { pred: { op: 'gt', a: '9007199254740992' } }])).toEqual([3]);
    expect(run([{}, { values: [] }, {}])).toEqual([]);
    expect(run([{}, { values: ["x'; DROP TABLE t; --"] }, {}])).toEqual([]);
  });
  it('全体検索：全列の OR、件数は絞り込み後', async () => {
    const { q } = await db();
    const v = view({ query: 'APPLE' });
    expect(ids(q(tableQuery(T, COLS, v, true, 100, 0)))).toEqual([2, 3]);
    expect(q(countQuery(T, COLS, v))).toEqual([['2']]);
    expect(q(countQuery(T, COLS, view({})))).toEqual([['8']]);
    expect(q(countQuery(T, COLS, view({ query: '9007199254740993' })))).toEqual([['1']]);
    expect(q(countQuery(T, COLS, view({ query: "x'; DROP TABLE t; --" })))).toEqual([['0']]);
  });
  it('値一覧の SQL：件数・打ち切り・他列の条件・検索。今の列の絞り込みは外す。BigInt を保つ', async () => {
    const { q } = await db();
    const all = q(distinctQuery(T, COLS, view({}), 1, 100));
    // name, count。空白は先、そのあと name 順
    const names = all.map((r) => r[0]);
    expect(names.slice(0, 2)).toEqual(expect.arrayContaining([null, ''])); // NULL と空欄は別行で返る（呼び出し側で足す）
    expect(Number(all.find((r) => r[0] === 'りんご')?.[1])).toBe(1);
    const cap = q(distinctQuery(T, COLS, view({}), 1, 3));
    expect(cap).toHaveLength(3);
    // 他列（v >= 9）を効かせ、name の現在の絞り込みは無視
    const v: ViewState = view({ filters: [{}, pred('zzz'), pred('>=9')] });
    const names2 = q(distinctQuery(T, COLS, v, 1, 100)).map((r) => r[0]);
    expect(names2).toEqual(expect.arrayContaining(['りんご', 'Apple_pie', 'apple%x', 'みかん', 'Bob']));
    expect(names2).not.toContain('100%');
    const search = q(distinctQuery(T, COLS, view({}), 1, 100, 'APPLE'));
    expect(search.map((r) => r[0])).toEqual(['Apple_pie', 'apple%x']);
    const big = q(distinctQuery(T, COLS, view({}), 2, 100));
    expect(big.map((r) => r[0])).toEqual(expect.arrayContaining(['9007199254740993', '9007199254740992']));
    expect(big.find((r) => r[0] === '9007199254740993')?.[0]).toBe('9007199254740993');
    expect(q(distinctQuery(T, COLS, view({}), 1, 100, "x'; DROP TABLE t; --"))).toEqual([]);
  });
  it('rowid がないとき（ビューなど）は ORDER BY に入れない', () => {
    expect(tableQuery('v', ['a'], view({}, 1), false, 10, 0)).toBe('SELECT * FROM "v" LIMIT 10 OFFSET 0');
  });
});
