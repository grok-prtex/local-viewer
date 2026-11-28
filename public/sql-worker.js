/* SQLite をブラウザ内（WASM）で開きます。書き込みはしません。開いたデータベースは Worker の中に持ち続け、問い合わせのたびにコピーしません。 */
importScripts('/vendor/sqljs/sql-wasm.js');
let SQL = null;
async function init() {
  if (!SQL) SQL = await initSqlJs({ locateFile: (f) => '/vendor/sqljs/' + f });
  return SQL;
}
function isReadonly(q) {
  const s = q.trim().replace(/--.*$/mg, '').replace(/\/\*[\s\S]*?\*\//g, '');
  if (!/^(select|with|pragma|explain)\b/i.test(s)) return false;
  return !/\b(insert|update|delete|drop|alter|create|attach|detach|replace|vacuum|reindex|into)\b/i.test(s.replace(/'[^']*'/g, ''));
}
// 結果の最大行数（それ以上は打ち切って truncated を返す）
const MAX_ROWS = 100000;
/**
 * 文ごとに実行し、列名と値を返します。結果が 0 行でも列名は返します（db.exec は 0 行だと結果を返さないため）。
 * INTEGER は BigInt のまま取り出すので、2^53 を超える整数（9007199254740993 など）も丸めずに表示できます。
 */
function run(db, sql) {
  const result = [];
  let truncated = false;
  for (const stmt of db.iterateStatements(sql)) {
    const columns = stmt.getColumnNames();
    const values = [];
    while (stmt.step()) {
      if (values.length >= MAX_ROWS) { truncated = true; break; }
      values.push(stmt.get(null, { useBigInt: true }));
    }
    if (columns.length) result.push({ columns, values });
  }
  return { result, truncated };
}
let db = null;
/**
 * メッセージ：{ id, op: 'open', buffer } で開く（.sql は { id, op: 'import', file }）。{ id, op: 'query', sql, user } で問い合わせます（user: 利用者が書いた SQL は読み取り専用だけ許可）。
 * 返事は { id, ok, ... }。
 */
self.onmessage = async (e) => {
  const d = e.data, id = d.id;
  const reply = (m, transfer) => self.postMessage(Object.assign({ id }, m), transfer || []);
  try {
    if (d.warm) { await init(); return; }
    const S = await init();
    if (d.op === 'close') { if (db) db.close(); db = null; reply({ ok: true }); return; }
    if (d.op === 'open' || d.op === 'import') {
      if (db) db.close();
      let report = null;
      if (d.op === 'import') {
        // .sql（SQL ダンプ）：文に分けて 1 文ずつ取り込み、読めなかった文は理由つきで数える
        importScripts('/sql-dump.js');
        const r = await self.SqlDump.importFile(S, d.file, { progress: (p) => self.postMessage({ id, progress: p }) });
        db = r.db; report = r.report;
      } else db = new S.Database(new Uint8Array(d.buffer));
      const tables = db.exec("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name");
      const list = (tables[0]?.values || []).map(([name, type]) => ({ name, type }));
      const schemas = {}, counts = {}, rowid = {};
      for (const t of list) {
        try { schemas[t.name] = (db.exec('PRAGMA table_info(' + JSON.stringify(t.name) + ')')[0]?.values) || []; } catch { schemas[t.name] = []; }
        // 各テーブルの行数と、rowid があるか（並べ替えで同じ値の行の順を安定させるため）
        try { counts[t.name] = db.exec('SELECT COUNT(*) FROM ' + JSON.stringify(t.name))[0].values[0][0]; } catch { counts[t.name] = null; }
        try { db.exec('SELECT rowid FROM ' + JSON.stringify(t.name) + ' LIMIT 0'); rowid[t.name] = t.type === 'table'; } catch { rowid[t.name] = false; }
      }
      reply({ ok: true, tables: list, schemas, counts, rowid, report });
      return;
    }
    if (d.op === 'query') {
      if (!db) throw new Error('not opened');
      if (d.user && !isReadonly(d.sql)) { reply({ ok: false, error: 'readonly' }); return; }
      const r = run(db, d.sql);
      reply({ ok: true, result: r.result, truncated: r.truncated });
      return;
    }
    throw new Error('unknown op');
  } catch (err) { reply({ ok: false, error: String(err) }); }
};
