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

// 並べ替え・絞り込み・検索のテスト用：1,200 行（ページ 500 行のため 3 ページ）の SQLite と、小さな CSV
const db2 = new SQL.Database();
db2.run('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT, qty INTEGER, big INTEGER, price REAL);');
db2.run('BEGIN');
for (let i = 1; i <= 1200; i++) {
  const name = i === 777 ? null : i % 100 === 0 ? `M6%ボルト${i}` : `部品-${String(i).padStart(4, '0')}`;
  db2.run('INSERT INTO items VALUES (?, ?, ?, ?, ?)', [i, name, (i * 37) % 1000, null, ((i * 13) % 500) / 4]);
  db2.run(`UPDATE items SET big = ${9007199254740900n + BigInt((i * 7) % 300)} WHERE id = ${i}`); // 2^53 をまたぐ整数
}
db2.run('COMMIT');
writeFileSync(out + 'sortable.sqlite', Buffer.from(db2.export()));
db2.close();
writeFileSync(out + 'sortable.csv', ['id,品名,数量,大きい数,備考', '1,ボルト,10,9007199254740993,新品', '2,ナット,2,9007199254740992,', '3,ワッシャ,100,9007199254740994,ボルト用', '4,バネ,1,9007199254740991,新品', '5,スペーサ,,9007199254740995,', '6,ピン,25,-9007199254740993,Bolt'].join('\n'));
