/** SQLite のテーブル閲覧で、並べ替え・絞り込み・検索を SQL（WHERE / ORDER BY）として組み立てます。ページ分けしていても全体が対象になります。 */
import { parseFilter, parseNum, type ViewState } from './gridView';

export const qid = (n: string) => '"' + n.replace(/"/g, '""') + '"';
const qstr = (s: string) => "'" + s.replace(/'/g, "''") + "'";
const likeEsc = (s: string) => s.replace(/[\\%_]/g, '\\$&');
const likeAny = (col: string, text: string) => `CAST(${qid(col)} AS TEXT) LIKE ${qstr('%' + likeEsc(text) + '%')} ESCAPE '\\'`;

/** 列ごとの絞り込みを WHERE の 1 条件にします（空なら null）。書き方は gridView.parseFilter と同じ */
export function filterSql(col: string, text: string): string | null {
  const f = parseFilter(text); if (!f) return null;
  if (f.op === '') return likeAny(col, f.arg);
  const c = qid(col);
  if (parseNum(f.arg) != null) { // 数値は数値として比べる（整数は 64 ビットのまま）
    const lit = f.arg.trim();
    return f.op === '=' ? `${c} = ${lit}` : f.op === '!=' ? `${c} IS NOT ${lit}` : `${c} ${f.op} ${lit}`;
  }
  const t = `lower(CAST(${c} AS TEXT))`, a = `lower(${qstr(f.arg)})`;
  return f.op === '=' ? `${t} = ${a}` : f.op === '!=' ? `${t} IS NOT ${a}` : `${t} ${f.op} ${a}`;
}

export function whereSql(cols: string[], v: ViewState): string {
  const parts: string[] = [];
  v.filters.forEach((f, i) => { if (cols[i] != null) { const s = filterSql(cols[i], f); if (s) parts.push('(' + s + ')'); } });
  const q = v.query.trim();
  if (q && cols.length) parts.push('(' + cols.map((c) => likeAny(c, q)).join(' OR ') + ')');
  return parts.length ? ' WHERE ' + parts.join(' AND ') : '';
}

/** 空欄・NULL は向きに関わらず最後。同じ値の行がページをまたいで重複・欠落しないよう、rowid があれば最後の決め手にする */
export function orderSql(cols: string[], v: ViewState, hasRowid: boolean): string {
  const s = v.sort; const parts: string[] = [];
  if (s && cols[s.col] != null) { const c = qid(cols[s.col]); parts.push(`(${c} IS NULL OR ${c} = '')`, `${c} ${s.dir === 'desc' ? 'DESC' : 'ASC'}`); }
  if (hasRowid) parts.push('rowid');
  return parts.length ? ' ORDER BY ' + parts.join(', ') : '';
}

export const tableQuery = (table: string, cols: string[], v: ViewState, hasRowid: boolean, limit: number, offset: number) =>
  `SELECT * FROM ${qid(table)}${whereSql(cols, v)}${orderSql(cols, v, hasRowid)} LIMIT ${limit} OFFSET ${offset}`;
export const countQuery = (table: string, cols: string[], v: ViewState) => `SELECT COUNT(*) FROM ${qid(table)}${whereSql(cols, v)}`;
