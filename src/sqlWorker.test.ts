import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import initSqlJs from 'sql.js';

/** public/sql-worker.js（Web Worker）をそのまま読み込み、メッセージを送って結果を確かめます */
async function makeWorker() {
  const SQL = await initSqlJs();
  const sent: any[] = [];
  const sandbox: any = { Uint8Array, JSON, Number, String, RegExp, console, importScripts: () => {}, initSqlJs: () => Promise.resolve(SQL), self: { postMessage: (m: unknown) => sent.push(m) } };
  vm.runInNewContext(readFileSync('public/sql-worker.js', 'utf8'), sandbox);
  const call = async (data: object) => { sent.length = 0; await sandbox.self.onmessage({ data }); return sent[0]; };
  // 開いてから問い合わせる（本物と同じく、開いたデータベースは Worker の中に残る）
  const post = async (data: any) => {
    if (data.buffer) { const o = await call({ id: 1, op: 'open', buffer: data.buffer }); if (data.sql == null) return o; }
    return call({ id: 2, op: 'query', sql: data.sql, user: true });
  };
  const db = (sql: string) => { const d = new SQL.Database(); d.run(sql); const b = d.export(); d.close(); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
  return { post, db, call };
}

describe('SQLite ワーカー：整数と 0 件', () => {
  it('2^53 前後・int64 の境界値を丸めず、REAL・TEXT・NULL はそのまま', async () => {
    const { post, db } = await makeWorker();
    const buffer = db(`CREATE TABLE t (v INTEGER, r REAL, s TEXT);
      INSERT INTO t VALUES (9007199254740991, 1.5, 'a'), (9007199254740992, 2.5, NULL), (9007199254740993, 3.5, 'c'),
        (9223372036854775807, 0.1, ''), (-9223372036854775808, -0.5, 'd'), (-9007199254740993, 0, 'e'), (0, 1e300, 'f');`);
    const r = await post({ buffer, sql: 'SELECT * FROM t' });
    expect(r.ok).toBe(true);
    const vals = r.result[0].values;
    expect(r.result[0].columns).toEqual(['v', 'r', 's']);
    expect(vals.map((x: any[]) => String(x[0]))).toEqual(['9007199254740991', '9007199254740992', '9007199254740993', '9223372036854775807', '-9223372036854775808', '-9007199254740993', '0']);
    expect(vals.map((x: any[]) => x[1])).toEqual([1.5, 2.5, 3.5, 0.1, -0.5, 0, 1e300]);
    expect(vals.map((x: any[]) => x[2])).toEqual(['a', null, 'c', '', 'd', 'e', 'f']);
    // 式の結果も丸めない
    const e = await post({ buffer, sql: 'SELECT 9007199254740993 + 2 AS x, 9007199254740993 AS y' });
    expect(e.result[0].values[0].map(String)).toEqual(['9007199254740995', '9007199254740993']);
  });
  it('結果が 0 行でも列名を返す・複数文や PRAGMA・書き込みの拒否', async () => {
    const { post, db } = await makeWorker();
    const buffer = db('CREATE TABLE t (id INTEGER, 名前 TEXT); INSERT INTO t VALUES (1, \'a\');');
    const z = await post({ buffer, sql: 'SELECT id, 名前 FROM t WHERE id > 100' });
    expect(z.result).toHaveLength(1);
    expect(z.result[0].columns).toEqual(['id', '名前']);
    expect(z.result[0].values).toEqual([]);
    expect(z.truncated).toBe(false);
    const p = await post({ buffer, sql: 'PRAGMA table_info(t)' });
    expect(p.result[0].columns).toContain('name');
    const w = await post({ buffer, sql: 'DELETE FROM t' });
    expect(w).toEqual({ id: 2, ok: false, error: 'readonly' });
    const meta = await post({ buffer });
    expect(meta.counts).toEqual({ t: 1 });
    expect(meta.rowid).toEqual({ t: true });
  });
  it('結果が多すぎるときは先頭 10 万行で打ち切る', async () => {
    const { post, db } = await makeWorker();
    const buffer = db('CREATE TABLE t (i INTEGER);');
    const r = await post({ buffer, sql: 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 100005) SELECT x FROM c' });
    expect(r.result[0].values).toHaveLength(100000);
    expect(r.truncated).toBe(true);
  });
  it('開いたまま問い合わせを重ねられる・テーブルは rowid の有無を返す・閉じられる', async () => {
    const { call, db } = await makeWorker();
    const buffer = db('CREATE TABLE a (x); CREATE TABLE w (k TEXT PRIMARY KEY, v) WITHOUT ROWID; CREATE VIEW vw AS SELECT * FROM a; INSERT INTO a VALUES (1), (2);');
    const o = await call({ id: 1, op: 'open', buffer });
    expect(o.rowid).toEqual({ a: true, w: false, vw: false });
    expect(o.id).toBe(1);
    const q1 = await call({ id: 2, op: 'query', sql: 'SELECT COUNT(*) FROM a' });
    const q2 = await call({ id: 3, op: 'query', sql: 'SELECT x FROM a ORDER BY x DESC' });
    expect([q1.id, String(q1.result[0].values[0][0]), q2.id, q2.result[0].values.map(String)]).toEqual([2, '2', 3, ['2', '1']]);
    // 画面が作る SQL（user なし）は内部用。利用者の書いた SQL（user あり）だけ読み取り専用に制限
    expect((await call({ id: 4, op: 'query', sql: 'DROP TABLE a', user: true })).error).toBe('readonly');
    await call({ id: 5, op: 'close' });
    expect((await call({ id: 6, op: 'query', sql: 'SELECT 1' })).ok).toBe(false);
  });
});
