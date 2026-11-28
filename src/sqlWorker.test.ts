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
  const post = async (data: object) => { sent.length = 0; await sandbox.self.onmessage({ data }); return sent[0]; };
  const db = (sql: string) => { const d = new SQL.Database(); d.run(sql); const b = d.export(); d.close(); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
  return { post, db };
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
    expect(w).toEqual({ ok: false, error: 'readonly' });
    const meta = await post({ buffer });
    expect(meta.counts).toEqual({ t: 1 });
  });
  it('結果が多すぎるときは先頭 10 万行で打ち切る', async () => {
    const { post, db } = await makeWorker();
    const buffer = db('CREATE TABLE t (i INTEGER);');
    const r = await post({ buffer, sql: 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 100005) SELECT x FROM c' });
    expect(r.result[0].values).toHaveLength(100000);
    expect(r.truncated).toBe(true);
  });
});
