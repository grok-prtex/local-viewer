// 表ビューアのテスト用ファイル（2^53 を超える整数の SQLite、長い値の CSV）を作ります。出力は tests/fixtures/table/
import initSqlJs from 'sql.js';
import { writeFileSync, mkdirSync } from 'node:fs';
const out = new URL('../tests/fixtures/table/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const SQL = await initSqlJs();
const db = new SQL.Database();
db.run(`CREATE TABLE ints (label TEXT, v INTEGER, r REAL, note TEXT);
INSERT INTO ints VALUES
 ('2^53-1（安全な最大）', 9007199254740991, 1.5, NULL),
 ('2^53', 9007199254740992, 2.5, ''),
 ('2^53+1', 9007199254740993, 3.5, 'JavaScript の number では …992 に丸まる値'),
 ('2^53+2', 9007199254740994, 4.5, NULL),
 ('int64 最大', 9223372036854775807, 5.5, NULL),
 ('int64 最小', -9223372036854775808, 6.5, NULL),
 ('-(2^53)-1', -9007199254740993, 7.5, NULL),
 ('小さい値', 42, 0.1, 'x');
CREATE TABLE empty_t (id INTEGER, name TEXT);`);
writeFileSync(out + 'bigint.sqlite', Buffer.from(db.export()));
db.close();
const long = '長い値のテスト：' + 'あいうえお0123456789 '.repeat(40) + '（末尾）';
const csv = ['id,名称,説明,備考', `1,ボルトM6,"${long}",`, '2,ナット,"1行目\n2行目\n""引用符""と,カンマ",ok', '3,ワッシャ,短い,'].join('\n');
writeFileSync(out + 'long-values.csv', csv);
