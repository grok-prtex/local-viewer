/** SQLite のテーブル閲覧で、並べ替え・絞り込み・検索を SQL（WHERE / ORDER BY）として組み立てます。ページ分けしていても全体が対象になります。 */
import { isBlank, parseNum, searchMatchesBlank, validPred, type ColFilter, type Pred, type ViewState } from './gridView';

export const qid = (n: string) => '"' + n.replace(/"/g, '""') + '"';
const qstr = (s: string) => "'" + s.replace(/'/g, "''") + "'";
const likeEsc = (s: string) => s.replace(/[\\%_]/g, '\\$&');
const likeAny = (col: string, text: string) => `CAST(${qid(col)} AS TEXT) LIKE ${qstr('%' + likeEsc(text) + '%')} ESCAPE '\\'`;
const likePre = (col: string, text: string) => `CAST(${qid(col)} AS TEXT) LIKE ${qstr(likeEsc(text) + '%')} ESCAPE '\\'`;
const likeSuf = (col: string, text: string) => `CAST(${qid(col)} AS TEXT) LIKE ${qstr('%' + likeEsc(text))} ESCAPE '\\'`;
const asText = (col: string) => `lower(CAST(${qid(col)} AS TEXT))`;

/** 数値は数値リテラルのまま（2^53 超の整数を正確に残す）。文字は引用する */
export function sqlLit(s: string): string {
  return parseNum(s) != null ? s.trim() : qstr(s);
}

const blankSql = (col: string) => `(${qid(col)} IS NULL OR ${qid(col)} = '')`;
const notBlankSql = (col: string) => `(${qid(col)} IS NOT NULL AND ${qid(col)} != '')`;

function listSql(col: string, list: Array<string | null>, not: boolean): string {
  const hasBlank = list.some((v) => isBlank(v));
  const vals = list.filter((v) => !isBlank(v)) as string[];
  if (!not) {
    const parts: string[] = [];
    if (vals.length) parts.push(`${qid(col)} IN (${vals.map(sqlLit).join(', ')})`);
    if (hasBlank) parts.push(blankSql(col));
    return parts.length ? `(${parts.join(' OR ')})` : '0';
  }
  // NOT IN は NULL を落とすので、除外しない空白は別に残す
  if (vals.length && hasBlank) return `(${notBlankSql(col)} AND ${qid(col)} NOT IN (${vals.map(sqlLit).join(', ')}))`;
  if (vals.length) return `(${blankSql(col)} OR ${qid(col)} NOT IN (${vals.map(sqlLit).join(', ')}))`;
  if (hasBlank) return notBlankSql(col);
  return '1';
}

export function predSql(col: string, p: Pred): string | null {
  const v = validPred(p); if (!v) return null;
  const c = qid(col);
  if (v.op === 'contains') return likeAny(col, v.a);
  if (v.op === 'notcontains') return `(NOT ${likeAny(col, v.a)} OR ${c} IS NULL)`;
  if (v.op === 'starts') return likePre(col, v.a);
  if (v.op === 'ends') return likeSuf(col, v.a);
  if (v.op === 'between') {
    if (parseNum(v.a) != null && parseNum(v.b ?? '') != null) return `(${c} >= ${sqlLit(v.a)} AND ${c} <= ${sqlLit(v.b!)})`;
    return `(${asText(col)} >= lower(${qstr(v.a)}) AND ${asText(col)} <= lower(${qstr(v.b ?? '')}))`;
  }
  const op = { eq: '=', neq: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=' }[v.op];
  if (parseNum(v.a) != null) {
    if (v.op === 'eq') return `${c} = ${sqlLit(v.a)}`;
    if (v.op === 'neq') return `${c} IS NOT ${sqlLit(v.a)}`;
    return `${c} ${op} ${sqlLit(v.a)}`;
  }
  if (v.op === 'eq') {
    if (isBlank(v.a)) return blankSql(col);
    return `${asText(col)} = lower(${qstr(v.a)})`;
  }
  if (v.op === 'neq') {
    if (isBlank(v.a)) return notBlankSql(col);
    return `${asText(col)} IS NOT lower(${qstr(v.a)})`;
  }
  return `${asText(col)} ${op} lower(${qstr(v.a)})`;
}

/** 列ごとの絞り込みを WHERE の 1 条件にします（空なら null） */
export function colFilterSql(col: string, f: ColFilter | undefined): string | null {
  if (!f) return null;
  const parts: string[] = [];
  if (f.values) parts.push(listSql(col, f.values, false));
  if (f.exclude) parts.push(listSql(col, f.exclude, true));
  if (f.pred) { const s = predSql(col, f.pred); if (s) parts.push('(' + s + ')'); }
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0] : '(' + parts.join(' AND ') + ')';
}

export function whereSql(cols: string[], v: ViewState, skipCol?: number): string {
  const parts: string[] = [];
  v.filters.forEach((f, i) => { if (i === skipCol || cols[i] == null) return; const s = colFilterSql(cols[i], f); if (s) parts.push('(' + s + ')'); });
  const q = v.query.trim();
  if (q && cols.length && skipCol == null) parts.push('(' + cols.map((c) => likeAny(c, q)).join(' OR ') + ')');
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

/**
 * 値一覧用。他列の絞り込みは効かせ、今開いている列の絞り込みは外す。
 * 件数は表全体。limit+ で打ち切り判定できるようにする。
 */
export function distinctQuery(table: string, cols: string[], v: ViewState, col: number, limit: number, search = ''): string {
  const name = cols[col];
  const c = qid(name);
  const parts: string[] = [];
  const where = whereSql(cols, { ...v, query: '' }, col);
  if (where) parts.push(where.slice(' WHERE '.length));
  const q = search.trim();
  if (q) {
    const like = likeAny(name, q);
    parts.push(searchMatchesBlank(q) ? `(${like} OR ${c} IS NULL OR ${c} = '')` : like);
  }
  const w = parts.length ? ' WHERE ' + parts.join(' AND ') : '';
  return `SELECT ${c}, COUNT(*) FROM ${qid(table)}${w} GROUP BY ${c} ORDER BY (${c} IS NULL OR ${c} = '') DESC, ${c} LIMIT ${limit}`;
}
