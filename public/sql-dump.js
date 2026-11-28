/*
 * .sql（SQL ダンプ）を、ブラウザの中で SQLite（sql.js）に読み込むための部品です。外部通信はしません。
 *  - Splitter：文に分けます。引用符・コメント・$$ 引用・MySQL の \ エスケープ・DELIMITER・PostgreSQL の COPY … FROM stdin を扱います。
 *  - Importer：1 文ずつ SQLite で実行し、読めなかった文は理由ごとに数えます。方言（MySQL / PostgreSQL）の変換は最小限の薄い読み替えだけです。
 *      ・CREATE TABLE が SQLite で通らないときは、本文から列名と大まかな型だけを取り出して表を作ります（制約・索引・既定値は捨てます）。
 *      ・COPY の行は、表の列の型に従って SQLite が数値に直します。
 *  - importFile：ファイルを少しずつ読んで（巨大ファイルでも全体を文字列にしません）上の 2 つへ流します。
 * UMD：Worker では importScripts で読み込み、テストでは require で読み込みます。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(); else root.SqlDump = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const isWord = (c) => c !== undefined && c !== '' && (/[A-Za-z0-9_$]/.test(c) || c.charCodeAt(0) > 127);

  /** 先頭の一部から、どの方言のダンプかを推定します（MySQL なら \ 文字をエスケープとして読みます） */
  function sniffDialect(head) {
    const my = /mysqldump|MariaDB dump|ENGINE\s*=|\/\*!\d{5}|LOCK TABLES|AUTO_INCREMENT|DEFAULT CHARSET/i.test(head);
    const pg = /PostgreSQL database dump|COPY\s+[^;]+\s+FROM\s+stdin|pg_catalog|SET\s+search_path|CREATE\s+EXTENSION|::\w+/i.test(head);
    const sq = /PRAGMA\s+foreign_keys|BEGIN\s+TRANSACTION|sqlite_sequence|sqlite_master/i.test(head);
    if (pg) return 'postgres';
    if (my) return 'mysql';
    return sq ? 'sqlite' : 'generic';
  }

  /** MySQL の文字列リテラルの \ エスケープを、標準 SQL（SQLite）で同じ意味になる文字に直します（\' は '' に） */
  function unescapeBs(c) {
    switch (c) {
      case '0': return '';
      case "'": return "''";
      case '"': return '"';
      case 'b': return '\b';
      case 'n': return '\n';
      case 'r': return '\r';
      case 't': return '\t';
      case 'Z': return '\x1a';
      case '\\': return '\\';
      case '%': return '\\%';
      case '_': return '\\_';
      default: return c;
    }
  }

  const MARGIN = 80; // 先読みが必要な記号のため、バッファの終わり近くは次の塊が来るまで待つ

  class Splitter {
    constructor(opts) {
      opts = opts || {};
      this.mysql = !!opts.mysql;
      this.delim = ';';
      this.buf = '';
      this.parts = [];
      this.words = [];
      this.started = false;
      this.state = 'n'; // n 通常 / sq 'str' / dq "str" / bq `id` / lc 行コメント / dl $tag$ 引用
      this.bs = false;
      this.tag = '';
      this.lastWord = '';
      this.sawBegin = false;
      this.prevCh = '';
      this.copy = false;
      this.rows = [];
    }
    _emit(s) {
      if (!s) return;
      this.parts.push(s);
    }
    push(text) { this.buf += text; const ev = []; this._run(false, ev); return ev; }
    end() { const ev = []; this._run(true, ev); this._finishStmt(ev); return ev; }
    _finishStmt(ev) {
      const text = this.parts.join('').trim();
      this.parts = []; this.words = []; this.started = false; this.lastWord = ''; this.sawBegin = false;
      if (!text) return null;
      if (/^copy\s/i.test(text) && /\sfrom\s+stdin\b/i.test(text)) { ev.push({ t: 'copy', sql: text }); this.copy = true; this.copySkip = true; return text; }
      ev.push({ t: 'stmt', sql: text });
      return text;
    }
    _run(final, ev) {
      let buf = this.buf, i = 0, seg = 0;
      const n = buf.length, lim = final ? n : n - MARGIN;
      const flush = (to) => { if (to > seg) this._emit(buf.slice(seg, to)); seg = to; };
      const wait = (at) => { flush(at); this.prevCh = at > 0 ? buf[at - 1] : this.prevCh; this.buf = buf.slice(at); if (this.rows.length) { ev.push({ t: 'rows', lines: this.rows }); this.rows = []; } };
      const prev = (k) => (k > 0 ? buf[k - 1] : this.prevCh);
      while (i < n) {
        if (this.copy) {
          if (this.copySkip) { const nl = buf.indexOf('\n', i); if (nl < 0) { if (!final) { i = n; seg = n; break; } i = n; seg = n; break; } i = nl + 1; seg = i; this.copySkip = false; continue; }
          const nl = buf.indexOf('\n', i);
          if (nl < 0 && !final) { wait(i); return; }
          let line = buf.slice(i, nl < 0 ? n : nl); if (line.endsWith('\r')) line = line.slice(0, -1);
          i = nl < 0 ? n : nl + 1; seg = i;
          if (line === '\\.') { if (this.rows.length) { ev.push({ t: 'rows', lines: this.rows }); this.rows = []; } ev.push({ t: 'copyend' }); this.copy = false; continue; }
          this.rows.push(line);
          continue;
        }
        const st = this.state;
        if (st === 'sq' || st === 'dq') {
          const q = st === 'sq' ? "'" : '"';
          if (this.bs) {
            const re = st === 'sq' ? /['\\]/g : /["\\]/g; re.lastIndex = i;
            const m = re.exec(buf);
            if (!m) { i = n; continue; }
            const j = m.index;
            if (buf[j] === q) { i = j + 1; this.state = 'n'; continue; }
            if (j + 1 >= n && !final) { i = j; if (i >= n) break; wait(i); this.state = st; return; }
            flush(j); this._emit(j + 1 < n ? unescapeBs(buf[j + 1]) : ''); i = j + 2; seg = i;
          } else {
            const j = buf.indexOf(q, i);
            if (j < 0) { i = n; continue; }
            i = j + 1; this.state = 'n';
          }
          continue;
        }
        if (st === 'bq') { const j = buf.indexOf('`', i); if (j < 0) { i = n; continue; } i = j + 1; this.state = 'n'; continue; }
        if (st === 'lc') { const j = buf.indexOf('\n', i); if (j < 0) { i = n; seg = n; continue; } i = j; seg = j; this.state = 'n'; continue; }
        if (st === 'dl') { const j = buf.indexOf(this.tag, i); if (j < 0) { i = Math.max(i, n - this.tag.length + 1); if (final) i = n; else { wait(i); return; } continue; } i = j + this.tag.length; this.state = 'n'; continue; }
        // 通常
        const c = buf[i];
        if (c === ' ' || c === '\n' || c === '\t' || c === '\r') { i++; continue; }
        if (i >= lim) { wait(i); return; }
        if (c === "'") {
          this.started = true;
          const p = prev(i); const pp = i > 1 ? buf[i - 2] : this.prevCh;
          this.bs = this.mysql || ((p === 'E' || p === 'e') && !isWord(pp));
          this.state = 'sq'; i++; continue;
        }
        if (c === '"') { this.started = true; this.bs = this.mysql; this.state = 'dq'; i++; continue; }
        if (c === '`') { this.started = true; this.state = 'bq'; i++; continue; }
        if (c === '-' && buf[i + 1] === '-' && (!this.mysql || /\s/.test(buf[i + 2] || ' '))) { flush(i); this.state = 'lc'; i += 2; seg = i; continue; }
        if (c === '#' && this.mysql) { flush(i); this.state = 'lc'; i++; seg = i; continue; }
        if (c === '/' && buf[i + 1] === '*') {
          flush(i);
          const j = buf.indexOf('*/', i + 2);
          if (j < 0) { if (!final) { wait(i); return; } i = n; seg = n; break; }
          const cm = /^\/\*!\d*/.exec(buf.slice(i, i + 12));
          // MySQL の /*!40101 … */ は「MySQL なら実行する」中身なので、外して中身を残す（mysqldump はビューもこの中に書く）。それ以外のコメントは捨てる
          if (this.mysql && cm) { this._emit(' ' + buf.slice(i + cm[0].length, j) + ' '); this.started = true; } else this._emit(' ');
          i = j + 2; seg = i; continue;
        }
        if (!this.started && c === '\\' && /[A-Za-z]/.test(buf[i + 1] || '')) {
          // psql の \connect・\i など（SQL ではない）
          const nl = buf.indexOf('\n', i);
          if (nl < 0 && !final) { wait(i); return; }
          ev.push({ t: 'meta', text: buf.slice(i, nl < 0 ? n : nl).trim() }); i = nl < 0 ? n : nl + 1; seg = i; continue;
        }
        if (!this.started && (c === 'D' || c === 'd')) {
          const m = /DELIMITER[ \t]+(\S+)[^\n]*(\n|$)/iy; m.lastIndex = i;
          const r = m.exec(buf);
          if (r) { if (!r[2] && !final) { wait(i); return; } this.delim = r[1]; i += r[0].length; seg = i; continue; }
        }
        if (c === '$' && !this.mysql && !isWord(prev(i))) {
          const m = /\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/y; m.lastIndex = i;
          const r = m.exec(buf);
          if (r) { this.started = true; this.tag = r[0]; this.state = 'dl'; i += r[0].length; continue; }
        }
        if (this.mysql && c === '0' && (buf[i + 1] === 'x' || buf[i + 1] === 'X') && !isWord(prev(i))) {
          const m = /0[xX]([0-9a-fA-F]+)(?![\w$])/y; m.lastIndex = i;
          const r = m.exec(buf);
          if (r) {
            if (r.index + r[0].length >= n && !final) { wait(i); return; }
            flush(i); this._emit("X'" + (r[1].length % 2 ? '0' : '') + r[1] + "'"); i += r[0].length; seg = i; this.started = true; continue;
          }
        }
        if (this.mysql && c === '_' && !isWord(prev(i))) {
          const m = /_(?:binary|utf8(?:mb[34])?|latin1|ascii|ucs2|utf16|utf32|cp\d+|big5|sjis|ujis|euckr|gbk)\s*(?=['0xX])/iy; m.lastIndex = i;
          const r = m.exec(buf);
          if (r) { flush(i); i += r[0].length; seg = i; continue; }
        }
        if (buf.startsWith(this.delim, i)) {
          // CREATE TRIGGER … BEGIN … END; は本文の中の ; では終わらない（BEGIN のない PostgreSQL の CREATE TRIGGER は普通に ; で終わる）
          if (this.delim === ';' && this.words[0] === 'create' && (this.words[1] === 'trigger' || this.words[2] === 'trigger') && this.sawBegin && this.lastWord !== 'end') { this.started = true; i++; continue; }
          flush(i); i += this.delim.length; seg = i;
          this._finishStmt(ev);
          continue;
        }
        this.started = true;
        if (/[A-Za-z_]/.test(c) && !isWord(prev(i))) {
          const m = /[A-Za-z_][\w$]*/y; m.lastIndex = i;
          const r = m.exec(buf);
          this.lastWord = r[0].toLowerCase(); if (this.words.length < 3) this.words.push(this.lastWord); if (this.lastWord === 'begin') this.sawBegin = true;
          i += r[0].length; continue;
        }
        i++;
      }
      if (this.state === 'sq' || this.state === 'dq' || this.state === 'bq' || this.state === 'dl') { flush(n); }
      else if (this.state !== 'lc') flush(n);
      this.prevCh = n > 0 ? buf[n - 1] : this.prevCh;
      this.buf = '';
      if (this.rows.length) { ev.push({ t: 'rows', lines: this.rows }); this.rows = []; }
    }
  }

  // ---- 読み替え ----
  const ID = '(?:"[^"]*"|`[^`]*`|\\[[^\\]]*\\]|[\\w$\\u0080-\\uffff]+)';
  const QUAL = new RegExp('^((?:create\\s+(?:(?:global\\s+|local\\s+)?(?:temp(?:orary)?\\s+)|unlogged\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?|insert\\s+(?:or\\s+\\w+\\s+|ignore\\s+)?into\\s+|replace\\s+into\\s+|copy\\s+|drop\\s+table\\s+(?:if\\s+exists\\s+)?))((?:' + ID + '\\s*\\.\\s*)+)(?=' + ID + ')', 'i');
  /** public.t や db.t の「スキーマ名.」を外します（SQLite は 1 つのデータベースだけのため） */
  function stripSchema(sql) {
    return sql.replace(QUAL, '$1').replace(/^(create\s+)unlogged\s+/i, '$1');
  }
  function unquoteId(s) {
    const q = s[0];
    if (q === '"') return s.slice(1, -1);
    if (q === '`') return s.slice(1, -1).replace(/``/g, '`');
    if (q === '[') return s.slice(1, -1);
    return s;
  }
  const qid = (s) => '"' + s.replace(/"/g, '""') + '"';
  function affinity(type) {
    const t = (type || '').toLowerCase();
    if (/^(tiny|small|medium|big)?int|^serial|^bigserial|^smallserial|^year/.test(t) && !/^interval/.test(t)) return 'INTEGER';
    if (/^(real|float|double|decimal|numeric|dec|number|money|fixed|bool)/.test(t)) return 'NUMERIC';
    if (/^(bytea|blob|binary|varbinary|tinyblob|mediumblob|longblob)/.test(t)) return 'BLOB';
    return 'TEXT';
  }
  // KEY / INDEX / FULLTEXT / SPATIAL は MySQL だけの書き方（PostgreSQL では fulltext という列名もありうる）
  const NOT_COLUMN_STD = new Set(['PRIMARY', 'UNIQUE', 'CONSTRAINT', 'FOREIGN', 'CHECK', 'EXCLUDE', 'LIKE', 'PERIOD']);
  const NOT_COLUMN = new Set(['PRIMARY', 'UNIQUE', 'KEY', 'INDEX', 'CONSTRAINT', 'FOREIGN', 'CHECK', 'FULLTEXT', 'SPATIAL', 'EXCLUDE', 'LIKE', 'PERIOD']);
  /** CREATE TABLE 文の本文から列名と大まかな型だけを取り出し、SQLite で通る CREATE TABLE に作り直します（取り出せなければ null） */
  function fallbackCreate(sql, dialect) {
    const m = new RegExp('^create\\s+(?:(?:global\\s+|local\\s+)?(?:temp(?:orary)?\\s+)|unlogged\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?((?:' + ID + '\\s*\\.\\s*)*)(' + ID + ')\\s*\\(', 'i').exec(sql);
    if (!m) return null;
    const parts = []; let depth = 1, cur = '', q = '';
    for (let i = m[0].length; i < sql.length; i++) {
      const c = sql[i];
      if (q) { cur += c; if (c === q) q = ''; continue; }
      if (c === "'" || c === '"' || c === '`') { q = c; cur += c; continue; }
      if (c === '[' ) { q = ']'; cur += c; continue; }
      if (c === '(') depth++;
      if (c === ')') { depth--; if (depth === 0) break; }
      if (c === ',' && depth === 1) { parts.push(cur); cur = ''; continue; }
      cur += c;
    }
    if (cur.trim()) parts.push(cur);
    const cols = [], names = [], pk = [];
    for (const p of parts) {
      const r = new RegExp('^\\s*(' + ID + ')\\s*([\\s\\S]*)$').exec(p);
      if (!r) continue;
      const first = r[1];
      if (!/^["`\[]/.test(first) && (dialect === 'mysql' ? NOT_COLUMN : NOT_COLUMN_STD).has(first.toUpperCase())) {
        // PRIMARY KEY (a, b) は残す（INSERT IGNORE / REPLACE の動きと、重複行を防ぐため）
        const pm = /^\s*(?:constraint\s+\S+\s+)?primary\s+key\s*(?:\w+\s*)?\(([^)]*)\)/i.exec(p);
        if (pm) pm[1].split(',').forEach((x) => { const c = new RegExp('^\\s*(' + ID + ')').exec(x); if (c) pk.push(unquoteId(c[1])); });
        continue;
      }
      const ty = /^[A-Za-z_]+/.exec(r[2] || '');
      const nm = unquoteId(first);
      cols.push(qid(nm) + ' ' + affinity(ty ? ty[0] : '')); names.push(nm);
      if (/\bprimary\s+key\b/i.test(r[2] || '')) pk.push(nm);
    }
    if (!cols.length) return null;
    const pkOk = pk.length && pk.every((c) => names.includes(c));
    const body = cols.join(', ') + (pkOk ? ', PRIMARY KEY (' + pk.map(qid).join(', ') + ')' : '');
    return { name: unquoteId(m[2]), sql: 'CREATE TABLE IF NOT EXISTS ' + qid(unquoteId(m[2])) + ' (' + body + ')' };
  }

  const IGNORE_SESSION = /^(SET|USE|LOCK|UNLOCK|BEGIN|START|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE|FLUSH|SHOW|ANALYZE|VACUUM|PRAGMA|TRUNCATE|DISCARD|RESET|CLUSTER|REINDEX|DELIMITER|CHECKPOINT)\b/;
  const IGNORE_ADMIN = /^(GRANT|REVOKE|COMMENT ON|CREATE (DATABASE|SCHEMA|EXTENSION|ROLE|USER|SEQUENCE|TABLESPACE|PUBLICATION|SUBSCRIPTION)|ALTER (DATABASE|SCHEMA|EXTENSION|ROLE|USER|SEQUENCE|DEFAULT|SYSTEM)|DROP (DATABASE|SCHEMA|EXTENSION|ROLE|USER|SEQUENCE|FUNCTION|PROCEDURE|TYPE|DOMAIN|TRIGGER IF|EVENT)|ALTER \w+ [^ ]+ OWNER TO|ALTER (TABLE|VIEW|INDEX) (ONLY )?[^ ]+ OWNER TO|SELECT PG_CATALOG)/;
  const IGNORE_SELECT = /^(SELECT|WITH|EXPLAIN|TABLE|VALUES)\b/;

  /** 実行しなかった / 読めなかった文の、種類（code）と影響の大きさ（level）。level 'info' は表の中身に影響しないもの */
  function problemOf(sql) {
    const w = sql.slice(0, 160).replace(/\s+/g, ' ').toUpperCase();
    if (/^COPY\b/.test(w)) return { code: 'insert', level: 'warn' };
    if (/^(INSERT|REPLACE)\b/.test(w)) return { code: 'insert', level: 'warn' };
    if (/^CREATE( OR REPLACE)?( TEMP\w*)? TABLE\b/.test(w)) return { code: 'table', level: 'warn' };
    if (/^CREATE (OR REPLACE )?(ALGORITHM|DEFINER|SQL|MATERIALIZED|TEMP\w* |RECURSIVE )?[\w= `@.'%]*VIEW\b/.test(w)) return { code: 'view', level: 'warn' };
    if (/^CREATE( OR REPLACE)?( DEFINER=\S+)? TRIGGER\b/.test(w)) return { code: 'trigger', level: 'warn' };
    if (/^CREATE( OR REPLACE)?( DEFINER=\S+)? (FUNCTION|PROCEDURE|AGGREGATE|TYPE|DOMAIN|EVENT|OPERATOR|CAST|RULE|POLICY|COLLATION|CONVERSION|LANGUAGE|FOREIGN|SERVER|TEXT SEARCH)\b/.test(w)) return { code: 'routine', level: 'warn' };
    if (/^(CREATE( UNIQUE| FULLTEXT| SPATIAL)? INDEX|DROP INDEX|ALTER INDEX|CLUSTER|ALTER (TABLE|VIEW|SEQUENCE) .* (ADD|DROP|ALTER|MODIFY|CHANGE|OWNER|ENABLE|DISABLE|ATTACH|SET|REPLICA|CLUSTER|AUTO_INCREMENT|ENGINE|CONVERT|COMMENT))/.test(w) && !/ADD COLUMN/.test(w)) return { code: 'constraint', level: 'info' };
    if (/^ALTER\b/.test(w)) return { code: 'alter', level: 'warn' };
    if (/^(UPDATE|DELETE)\b/.test(w)) return { code: 'modify', level: 'warn' };
    return { code: 'other', level: 'warn' };
  }

  function unescapeCopy(f) {
    if (f === '\\N') return null;
    if (f.indexOf('\\') < 0) return f;
    return f.replace(/\\(x[0-9A-Fa-f]{1,2}|[0-7]{1,3}|.)/g, (_, k) => {
      switch (k[0]) {
        case 'n': return '\n'; case 't': return '\t'; case 'r': return '\r'; case 'b': return '\b'; case 'f': return '\f'; case 'v': return '\v'; case '\\': return '\\';
      }
      if (k[0] === 'x' && k.length > 1) return String.fromCharCode(parseInt(k.slice(1), 16));
      if (/^[0-7]+$/.test(k)) return String.fromCharCode(parseInt(k, 8));
      return k;
    });
  }

  const MAX_PROBLEMS = 60;
  function createImporter(SQL, opts) {
    opts = opts || {};
    const db = new SQL.Database();
    try { db.run('PRAGMA foreign_keys=OFF'); } catch (e) { /* 無視 */ }
    try { db.run('PRAGMA max_page_count=' + (opts.maxPages || 131072)); } catch (e) { /* 無視 */ }
    db.run('BEGIN');
    const rep = { dialect: opts.dialect || 'generic', statements: 0, executed: 0, rows: 0, ignored: { session: 0, admin: 0, select: 0 }, fallback: [], fallbackCount: 0, problems: [], stopped: '' };
    const byKey = new Map();
    let copy = null; // { stmt, ncols, table }
    const addProblem = (p, message, sample, n) => {
      let key = p.code + '|' + message; let e = byKey.get(key);
      if (!e) {
        if (byKey.size >= MAX_PROBLEMS) { key = p.code + '|…'; e = byKey.get(key); if (!e) { e = { code: p.code, level: p.level, count: 0, message: '', sample: '' }; byKey.set(key, e); rep.problems.push(e); } }
        else { e = { code: p.code, level: p.level, count: 0, message, sample: sample.slice(0, 200) }; byKey.set(key, e); rep.problems.push(e); }
      }
      e.count += n || 1;
    };
    const isFull = (msg) => /database or disk is full|SQLITE_FULL/i.test(msg);
    function runStmt(sql, p) {
      try { db.run(sql); rep.executed++; if (/^(insert|replace)\b/i.test(sql)) rep.rows += db.getRowsModified(); return true; }
      catch (e) {
        const msg = String(e && e.message || e).replace(/^Error: /, '');
        if (isFull(msg)) { rep.stopped = 'size'; return false; }
        addProblem(p || problemOf(sql), msg, sql); return false;
      }
    }
    function handleStmt(sql0) {
      rep.statements++;
      if (/^source\s/i.test(sql0)) { addProblem({ code: 'include', level: 'warn' }, '別のファイルを読み込む命令（source）', sql0); return; }
      const w = sql0.slice(0, 200).replace(/\s+/g, ' ').toUpperCase().trimStart();
      if (IGNORE_SESSION.test(w)) { rep.ignored.session++; return; }
      if (IGNORE_ADMIN.test(w)) { rep.ignored.admin++; return; }
      if (IGNORE_SELECT.test(w)) { rep.ignored.select++; return; }
      if (/^alter\s+table\s+\S+\s+(disable|enable)\s+keys\b/i.test(sql0)) { rep.ignored.session++; return; }
      let sql = stripSchema(sql0);
      // DROP TABLE a, b, c は 1 つずつ
      const dm = /^drop\s+table\s+(if\s+exists\s+)?([\s\S]+)$/i.exec(sql);
      if (dm && dm[2].indexOf(',') >= 0 && !/\(/.test(dm[2])) { for (const nm of dm[2].split(',')) runStmt('DROP TABLE IF EXISTS ' + nm.trim().replace(/^(?:[\w$"`]+\s*\.\s*)(?=\S)/, '')); return; }
      // MySQL のビュー：ALGORITHM / DEFINER / SQL SECURITY を外す。CREATE OR REPLACE VIEW は作り直し
      const vm = /^create\s+(or\s+replace\s+)?(?:algorithm\s*=\s*\w+\s+)?(?:definer\s*=\s*\S+\s+)?(?:sql\s+security\s+\w+\s+)?view\s+(?:if\s+not\s+exists\s+)?((?:[\w$\u0080-\uffff]+|"[^"]*"|`[^`]*`)(?:\s*\.\s*(?:[\w$\u0080-\uffff]+|"[^"]*"|`[^`]*`))?)/i.exec(sql);
      if (vm) {
        const nm = vm[2].replace(/^(?:[\w$"`]+\s*\.\s*)(?=\S)/, '');
        if (vm[1]) try { db.run('DROP VIEW IF EXISTS ' + nm); } catch (e) { /* 無視 */ }
        sql = 'CREATE VIEW ' + nm + sql.slice(vm[0].length);
        if (rep.dialect === 'postgres') sql = sql.replace(/(?:"public"|\bpublic)\s*\.\s*(?=["\w])/gi, '');
      }
      if (/^create\s/i.test(sql) && /^create\s+(?:or\s+replace\s+)?(?:unique\s+)?(?:temp\w*\s+)?table\b/i.test(sql)) {
        sql = sql.replace(/^create\s+or\s+replace\s+/i, 'CREATE ');
        try { db.run(sql); rep.executed++; return; }
        catch (e) {
          const msg = String(e && e.message || e);
          if (isFull(msg)) { rep.stopped = 'size'; return; }
          const fb = fallbackCreate(sql, rep.dialect);
          if (fb) {
            try { db.run(fb.sql); rep.executed++; rep.fallbackCount++; if (rep.fallback.length < 50) rep.fallback.push(fb.name); return; } catch (e2) { addProblem(problemOf(sql), String(e2 && e2.message || e2), sql); return; }
          }
          addProblem(problemOf(sql), msg.replace(/^Error: /, ''), sql); return;
        }
      }
      if (/^insert\s+ignore\s+/i.test(sql)) sql = sql.replace(/^insert\s+ignore\s+/i, 'INSERT OR IGNORE ');
      runStmt(sql);
    }
    function startCopy(sql0) {
      rep.statements++;
      const m = new RegExp('^copy\\s+(?:(?:' + ID + '\\s*\\.\\s*)*)(' + ID + ')\\s*(?:\\(([^)]*)\\))?\\s+from\\s+stdin', 'i').exec(sql0);
      copy = null;
      if (!m) { addProblem({ code: 'insert', level: 'warn' }, 'COPY の書き方を読めません', sql0); return; }
      const table = qid(unquoteId(m[1]));
      let cols;
      if (m[2]) cols = m[2].split(',').map((s) => unquoteId(s.trim()));
      else { try { cols = (db.exec('PRAGMA table_info(' + table + ')')[0] || { values: [] }).values.map((r) => r[1]); } catch (e) { cols = []; } }
      if (!cols.length) { addProblem({ code: 'insert', level: 'warn' }, 'COPY の対象の表が見つかりません：' + unquoteId(m[1]), sql0); return; }
      try {
        const stmt = db.prepare('INSERT INTO ' + table + ' (' + cols.map(qid).join(', ') + ') VALUES (' + cols.map(() => '?').join(', ') + ')');
        copy = { stmt, ncols: cols.length, head: sql0 };
        rep.executed++;
      } catch (e) { addProblem({ code: 'insert', level: 'warn' }, String(e && e.message || e).replace(/^Error: /, ''), sql0); }
    }
    function rows(lines) {
      if (!copy) { addProblem({ code: 'insert', level: 'warn' }, 'COPY の行を入れる表がありません', lines[0], lines.length); return true; }
      for (let i = 0; i < lines.length; i++) {
        const f = lines[i].split('\t');
        if (f.length !== copy.ncols) { addProblem({ code: 'insert', level: 'warn' }, 'COPY の列数が表と合いません（' + f.length + ' 列 / 表は ' + copy.ncols + ' 列）', lines[i]); continue; }
        try { copy.stmt.run(f.map(unescapeCopy)); rep.rows++; }
        catch (e) { const msg = String(e && e.message || e).replace(/^Error: /, ''); if (isFull(msg)) { rep.stopped = 'size'; return false; } addProblem({ code: 'insert', level: 'warn' }, msg, lines[i]); }
      }
      return true;
    }
    function endCopy() { if (copy) { try { copy.stmt.free(); } catch (e) { /* 無視 */ } copy = null; } }
    return {
      db, report: rep,
      /** 戻り値 false：これ以上は読めない（容量の上限） */
      handle(ev) {
        if (rep.stopped) return false;
        if (ev.t === 'stmt') handleStmt(ev.sql);
        else if (ev.t === 'meta') { rep.statements++; if (/^\\(i|ir|include)\b/.test(ev.text)) addProblem({ code: 'include', level: 'warn' }, '別のファイルを読み込む命令（' + ev.text.split(/\s/)[0] + '）', ev.text); else rep.ignored.session++; }
        else if (ev.t === 'copy') startCopy(ev.sql);
        else if (ev.t === 'rows') rows(ev.lines);
        else if (ev.t === 'copyend') endCopy();
        return !rep.stopped;
      },
      finish() {
        endCopy();
        try { db.run('COMMIT'); } catch (e) { try { db.run('ROLLBACK'); } catch (e2) { /* 無視 */ } }
        return rep;
      },
    };
  }

  function pickEncoding(head) {
    if (head.length >= 2 && head[0] === 0xff && head[1] === 0xfe) return 'utf-16le';
    if (head.length >= 2 && head[0] === 0xfe && head[1] === 0xff) return 'utf-16be';
    for (const enc of ['utf-8', 'shift_jis', 'euc-jp']) {
      try { new TextDecoder(enc, { fatal: true }).decode(head, { stream: true }); return enc; } catch (e) { /* 次へ */ }
    }
    return 'windows-1252';
  }

  const SLICE = 8 << 20;
  /** File を少しずつ読んで取り込みます。opts.progress({ pct }) で進み具合を知らせます */
  async function importFile(SQL, file, opts) {
    opts = opts || {};
    const headBuf = new Uint8Array(await file.slice(0, 1 << 20).arrayBuffer());
    const enc = pickEncoding(headBuf);
    const dec = new TextDecoder(enc);
    const sniff = dec.decode(headBuf.subarray(0, 256 << 10), { stream: false });
    const dialect = sniffDialect(sniff);
    const imp = createImporter(SQL, { dialect, maxPages: opts.maxPages });
    const sp = new Splitter({ mysql: dialect === 'mysql' });
    const decoder = new TextDecoder(enc);
    let pos = 0, bomSkipped = false, ok = true;
    const feed = (evs) => { for (const ev of evs) { if (!imp.handle(ev)) { ok = false; break; } } };
    while (pos < file.size && ok) {
      const ab = await file.slice(pos, Math.min(pos + SLICE, file.size)).arrayBuffer();
      pos += ab.byteLength;
      let text = decoder.decode(new Uint8Array(ab), { stream: true });
      if (!bomSkipped) { if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); bomSkipped = true; }
      feed(sp.push(text));
      if (opts.progress) opts.progress({ pct: Math.min(99, Math.floor((pos / file.size) * 100)) });
    }
    if (ok) { feed(sp.push(decoder.decode())); feed(sp.end()); }
    const report = imp.finish();
    report.encoding = enc; report.bytes = file.size; report.readBytes = pos;
    return { db: imp.db, report };
  }

  return { Splitter, sniffDialect, stripSchema, fallbackCreate, createImporter, importFile, problemOf, pickEncoding };
});
