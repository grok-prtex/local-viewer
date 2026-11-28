import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import initSqlJs from 'sql.js';

/** public/sql-dump.js（Worker で読み込む部品）をそのまま読み込んで確かめます */
const sb: any = { self: {}, TextDecoder, console };
vm.runInNewContext(readFileSync('public/sql-dump.js', 'utf8'), sb);
const D = sb.self.SqlDump;

const splitAll = (text: string, opts: object, step: number) => {
  const s = new D.Splitter(opts); const ev: any[] = [];
  for (let i = 0; i < text.length; i += step) ev.push(...s.push(text.slice(i, i + step)));
  ev.push(...s.end());
  // rows は塊の切れ目が違うだけなので、1 つにまとめて比べる
  const out: any[] = [];
  for (const e of ev) { const l = out[out.length - 1]; if (e.t === 'rows' && l?.t === 'rows') l.lines.push(...e.lines); else out.push(e.t === 'rows' ? { t: 'rows', lines: [...e.lines] } : e); }
  return out;
};
const run = async (text: string, name = 'x.sql') => {
  const SQL = await initSqlJs();
  const file = new File([text], name);
  const r = await D.importFile(SQL, file, {});
  const q = (sql: string) => (r.db.exec(sql, undefined, { useBigInt: true })[0]?.values ?? []).map((row: any[]) => row.map((x) => (typeof x === 'bigint' ? x.toString() : x)));
  return { report: r.report, q, db: r.db };
};

const NASTY = [
  "-- コメント; with semicolon", "/* block ; comment */", "# not a comment in generic",
  "CREATE TABLE a (id integer, s text); INSERT INTO a VALUES (1, 'it''s; ok'), (2, \"d;q\");",
  "CREATE TABLE `b` (x int);", "INSERT INTO `b` VALUES (1),(2);",
  "CREATE FUNCTION f() RETURNS int AS $$ BEGIN RETURN 1; END; $$ LANGUAGE plpgsql;",
  "CREATE FUNCTION g() RETURNS int AS $body$ SELECT ';' $body$;",
  "CREATE TRIGGER tr AFTER INSERT ON a BEGIN INSERT INTO b VALUES (1); UPDATE a SET s = 'x'; END;",
  "SELECT 1;",
  "COPY a (id, s) FROM stdin;", "3\tline\\twith tab", "4\t\\N", "\\.",
  "INSERT INTO a VALUES (5, 'x');",
].join('\n');

describe('SQL を文に分ける', () => {
  it('塊の切れ目がどこでも同じ結果になる（1 文字ずつ送っても、一度に送っても）', () => {
    for (const opts of [{ mysql: false }, { mysql: true }]) {
      const whole = splitAll(NASTY, opts, NASTY.length);
      for (const step of [1, 2, 3, 7, 13, 50, 200]) expect(splitAll(NASTY, opts, step)).toEqual(whole);
    }
  });
  it('引用符・コメント・$$・トリガー・COPY の中の ; では分けない', () => {
    const ev = splitAll(NASTY, { mysql: false }, 1000);
    const stmts = ev.filter((e) => e.t === 'stmt').map((e) => e.sql);
    expect(stmts[0]).toBe("# not a comment in generic\nCREATE TABLE a (id integer, s text)"); // MySQL 以外では # はコメントではない
    expect(stmts[1]).toBe("INSERT INTO a VALUES (1, 'it''s; ok'), (2, \"d;q\")");
    expect(stmts.find((s) => s.startsWith('CREATE FUNCTION f'))).toContain('END; $$ LANGUAGE plpgsql');
    expect(stmts.find((s) => s.startsWith('CREATE FUNCTION g'))).toContain("SELECT ';'");
    expect(stmts.find((s) => s.startsWith('CREATE TRIGGER'))!.endsWith('END')).toBe(true);
    expect(ev.find((e) => e.t === 'rows').lines).toEqual(['3\tline\\twith tab', '4\t\\N']);
    expect(stmts.at(-1)).toBe("INSERT INTO a VALUES (5, 'x')");
  });
  it('MySQL：\\ エスケープを標準の書き方に直し、/*!…*/ は中身を残し、0x… は X\'…\' に', () => {
    const ev = splitAll("/*!40101 SET NAMES utf8 */;\nINSERT INTO t VALUES ('a\\'b', 'c\\\\d', 'e\\nf', 'g\\0h', _binary 'z', 0xCAFE);\n", { mysql: true }, 1000);
    expect(ev).toEqual([{ t: 'stmt', sql: 'SET NAMES utf8' }, { t: 'stmt', sql: "INSERT INTO t VALUES ('a''b', 'c\\d', 'e\nf', 'gh', 'z', X'CAFE')" }]);
  });
  it('DELIMITER で区切りを変えられる', () => {
    const ev = splitAll("DELIMITER ;;\nCREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END;;\nDELIMITER ;\nSELECT 3;\n", { mysql: true }, 5);
    expect(ev.map((e) => e.sql)).toEqual(['CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END', 'SELECT 3']);
  });
  it('スキーマ名の除去と、CREATE TABLE の読み替え（列名と大まかな型だけ）', () => {
    expect(D.stripSchema('INSERT INTO public.t VALUES (1)')).toBe('INSERT INTO t VALUES (1)');
    expect(D.stripSchema('CREATE TABLE IF NOT EXISTS "public"."t" (a int)')).toBe('CREATE TABLE IF NOT EXISTS "t" (a int)');
    expect(D.stripSchema('INSERT INTO t VALUES (1)')).toBe('INSERT INTO t VALUES (1)');
    const fb = D.fallbackCreate("CREATE TABLE `t` (`id` int(11) NOT NULL AUTO_INCREMENT, `n` varchar(5) COMMENT 'a,b', `p` decimal(10,2), tags text[], PRIMARY KEY (`id`), KEY `i` (`n`)) ENGINE=InnoDB", 'mysql');
    expect(fb).toEqual({ name: 't', sql: 'CREATE TABLE IF NOT EXISTS "t" ("id" INTEGER, "n" TEXT, "p" NUMERIC, "tags" TEXT, PRIMARY KEY ("id"))' });
    // MySQL 以外では fulltext・key は列名として読む
    expect(D.fallbackCreate('CREATE TABLE public.film (film_id integer NOT NULL, fulltext tsvector NOT NULL, key text)', 'postgres').sql).toBe('CREATE TABLE IF NOT EXISTS "film" ("film_id" INTEGER, "fulltext" TEXT, "key" TEXT)');
  });
});

describe('ダンプを SQLite に取り込む', () => {
  it('SQLite のダンプ：そのまま取り込める（トランザクション・トリガー・索引）', async () => {
    const { report, q } = await run(`PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, big INTEGER);
INSERT INTO users VALUES (1,'田中',9007199254740993);
INSERT INTO users VALUES (2,'it''s',9007199254740992);
CREATE TABLE log (msg TEXT);
CREATE TRIGGER t1 AFTER INSERT ON users BEGIN INSERT INTO log VALUES ('added'); END;
CREATE INDEX idx ON users(name);
INSERT INTO users VALUES (3,'x',3);
COMMIT;`);
    expect(report.dialect).toBe('sqlite');
    expect(report.problems).toEqual([]);
    expect(q('SELECT id, name, big FROM users ORDER BY id')).toEqual([['1', '田中', '9007199254740993'], ['2', "it's", '9007199254740992'], ['3', 'x', '3']]);
    expect(q('SELECT COUNT(*) FROM log')).toEqual([['1']]); // トリガーも動く（INSERT 3 件のうちトリガー作成後は 1 件）
  });

  it('MySQL のダンプ：型・制約は読み取れる範囲で、データは正しく。読めない文は理由つきで数える', async () => {
    const { report, q } = await run(`-- MySQL dump 10.13  Distrib 8.0.33, for Linux (x86_64)
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
DROP TABLE IF EXISTS \`items\`;
CREATE TABLE \`items\` (
  \`id\` int(11) unsigned NOT NULL AUTO_INCREMENT,
  \`name\` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'name, with comma',
  \`price\` decimal(10,2) NOT NULL DEFAULT '0.00',
  \`kind\` enum('a','b') DEFAULT 'a',
  PRIMARY KEY (\`id\`),
  KEY \`idx_name\` (\`name\`)
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4;
LOCK TABLES \`items\` WRITE;
/*!40000 ALTER TABLE \`items\` DISABLE KEYS */;
INSERT INTO \`items\` VALUES (1,'O\\'Brien',9.50,'a'),(2,'改行\\nあり\\\\',10.00,'b'),(3,NULL,100.00,'a');
INSERT IGNORE INTO \`items\` VALUES (3,'dup',1,'a');
/*!40000 ALTER TABLE \`items\` ENABLE KEYS */;
UNLOCK TABLES;
/*!50001 CREATE ALGORITHM=UNDEFINED DEFINER=\`root\`@\`localhost\` SQL SECURITY DEFINER VIEW \`v\` AS select 1 */;
DELIMITER ;;
CREATE DEFINER=\`root\`@\`localhost\` PROCEDURE \`p\`() BEGIN SELECT 1; END ;;
DELIMITER ;
CREATE VIEW \`v2\` AS select \`id\` from \`items\` where \`price\` > 5;
`);
    expect(report.dialect).toBe('mysql');
    expect(report.fallbackCount).toBe(1);
    expect(report.fallback).toEqual(['items']);
    expect(q('SELECT id, name, price FROM items ORDER BY id')).toEqual([['1', "O'Brien", 9.5], ['2', '改行\nあり\\', '10'], ['3', null, '100']]);
    // 型の親和性が残るので、数値は数値として並ぶ（文字列なら 10 が 9.5 より前になる）
    expect(q('SELECT id FROM items ORDER BY price')).toEqual([['1'], ['2'], ['3']]);
    expect(q("SELECT name FROM sqlite_master WHERE type='view'")).toEqual([['v'], ['v2']]); // /*!50001 … */ の中のビューも読む
    const codes = report.problems.map((p: any) => p.code);
    expect(codes).toContain('routine');
    expect(report.ignored.session).toBeGreaterThan(0);
    expect(report.problems.every((p: any) => p.count >= 1 && typeof p.message === 'string')).toBe(true);
  });

  it('PostgreSQL のダンプ：SET・拡張・所有者は無視、public. を外し、COPY を取り込む。関数・制約は理由つき', async () => {
    const { report, q } = await run(`--
-- PostgreSQL database dump
--
SET statement_timeout = 0;
SET search_path = public, pg_catalog;
CREATE EXTENSION IF NOT EXISTS plpgsql WITH SCHEMA pg_catalog;
CREATE TABLE public.film (
    film_id integer DEFAULT nextval('public.film_film_id_seq'::regclass) NOT NULL,
    title character varying(255) NOT NULL,
    rating text[],
    length smallint,
    cost numeric(5,2) DEFAULT 9.99 NOT NULL,
    last_update timestamp without time zone DEFAULT now() NOT NULL
);
ALTER TABLE public.film OWNER TO postgres;
CREATE FUNCTION public.f() RETURNS integer LANGUAGE plpgsql AS $$ BEGIN RETURN 1; END; $$;
COPY public.film (film_id, title, rating, length, cost, last_update) FROM stdin;
1\tACADEMY\\tDINOSAUR\t{PG,R}\t86\t20.99\t2006-02-15 05:03:42
2\t\\N\t\\N\t\\N\t9.99\t2006-02-15 05:03:42
10\tTen\t\\N\t100\t1.5\t2006-02-15 05:03:42
\\.
SELECT pg_catalog.setval('public.film_film_id_seq', 10, true);
ALTER TABLE ONLY public.film ADD CONSTRAINT film_pkey PRIMARY KEY (film_id);
CREATE INDEX idx_title ON public.film USING btree (title);
`);
    expect(report.dialect).toBe('postgres');
    expect(report.fallbackCount).toBe(1);
    expect(q('SELECT film_id, title, length FROM film ORDER BY film_id')).toEqual([['1', 'ACADEMY\tDINOSAUR', '86'], ['2', null, null], ['10', 'Ten', '100']]);
    expect(q('SELECT film_id FROM film ORDER BY film_id')).toEqual([['1'], ['2'], ['10']]); // 数値順（1, 2, 10）
    const by = Object.fromEntries(report.problems.map((p: any) => [p.code, p]));
    expect(by.routine.level).toBe('warn');
    expect(by.constraint.level).toBe('info');
    expect(report.problems.filter((p: any) => p.code === 'constraint').reduce((a: number, p: any) => a + p.count, 0)).toBe(2);
    expect(report.ignored.admin).toBeGreaterThanOrEqual(3);
  });

  it('INSERT が失敗しても続きを読み、同じ理由はまとめて数える', async () => {
    const { report, q } = await run("CREATE TABLE t (a, b);\nINSERT INTO t VALUES (1,2);\nINSERT INTO t VALUES (1,2,3);\nINSERT INTO t VALUES (4,5,6);\nINSERT INTO nothere VALUES (1);\nINSERT INTO t VALUES (7,8);");
    expect(q('SELECT a FROM t ORDER BY a')).toEqual([['1'], ['7']]);
    const msgs = report.problems.map((p: any) => [p.code, p.count, p.message]);
    expect(msgs).toContainEqual(['insert', 2, expect.stringMatching(/3 values for 2 columns|has 2 columns but 3 values/)]);
    expect(msgs).toContainEqual(['insert', 1, 'no such table: nothere']);
  });

  it('大きなダンプ（約 17 MB・複数の読み込み塊）でも全行を取り込む。BOM つき', async () => {
    const lines = ['\ufeffCREATE TABLE big (id INTEGER, v TEXT);'];
    for (let i = 0; i < 120000; i++) lines.push(`INSERT INTO big VALUES (${i},'${'x'.repeat(100)}-${i}');`);
    const { report, q } = await run(lines.join('\n'));
    expect(q('SELECT COUNT(*), MAX(id) FROM big')).toEqual([['120000', '119999']]);
    expect(report.bytes).toBeGreaterThan(16_000_000);
    expect(report.problems).toEqual([]);
  }, 60000);

  it('容量の上限に達したら、そこで止めてその旨を返す', async () => {
    const SQL = await initSqlJs();
    const lines = ['CREATE TABLE big (v TEXT);'];
    for (let i = 0; i < 3000; i++) lines.push(`INSERT INTO big VALUES ('${'y'.repeat(2000)}');`);
    const r = await D.importFile(SQL, new File([lines.join('\n')], 'x.sql'), { maxPages: 200 });
    expect(r.report.stopped).toBe('size');
    expect(r.report.rows).toBeLessThan(3000);
  }, 60000);
});
