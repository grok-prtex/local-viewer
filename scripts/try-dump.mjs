// 手元のダンプを取り込んで結果を表示する確認用スクリプト：node scripts/try-dump.mjs file.sql
import vm from 'node:vm'; import fs from 'node:fs'; import initSqlJs from 'sql.js';
const sb = { self: {}, TextDecoder, console }; vm.runInNewContext(fs.readFileSync(new URL('../public/sql-dump.js', import.meta.url), 'utf8'), sb);
const SQL = await initSqlJs();
for (const f of process.argv.slice(2)) {
  const t0 = Date.now();
  const buf = fs.readFileSync(f); const file = new File([buf], f);
  const r = await sb.self.SqlDump.importFile(SQL, file, {});
  const tabs = r.db.exec("SELECT name,type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%'")[0]?.values ?? [];
  const counts = tabs.map(([n, ty]) => { try { return `${n}:${r.db.exec('SELECT COUNT(*) FROM "' + n + '"')[0].values[0][0]}${ty === 'view' ? '(v)' : ''}`; } catch (e) { return n + ':ERR'; } });
  console.log('==', f, (buf.length / 1e6).toFixed(1) + 'MB', Date.now() - t0 + 'ms');
  const { problems, ...rest } = r.report; console.log(JSON.stringify(rest));
  for (const p of problems) console.log(' -', p.code, p.level, 'x' + p.count, p.message.slice(0, 110), '|', p.sample.replace(/\s+/g, ' ').slice(0, 90));
  console.log(' tables:', counts.join(' '));
}
