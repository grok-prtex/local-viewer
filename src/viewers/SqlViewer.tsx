import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ErrorBox } from '../ui';
import { Progress, readWithProgress, type ProgressState } from '../progress';
import { t } from '../i18n';
import DataGrid, { type GridSource } from './DataGrid';
import { emptyView, isNumericColumn, isPlainView, mergeValueCounts, type ValueList, type ViewState } from './gridView';
import { countQuery, distinctQuery, tableQuery } from './sqlQuery';

interface TInfo { name: string; type: string; }
const PAGE = 500;

/** 開いたまま持ち続ける Worker への問い合わせ（id で返事を結びつける） */
function makeRpc(w: Worker) {
  let seq = 0; const waiting = new Map<number, { ok: (v: any) => void; ng: (e: Error) => void; prog?: (p: any) => void }>();
  w.onmessage = (e: MessageEvent) => {
    const p = waiting.get(e.data.id); if (!p) return;
    if (e.data.progress) { p.prog?.(e.data.progress); return; }
    waiting.delete(e.data.id); e.data.ok ? p.ok(e.data) : p.ng(new Error(e.data.error));
  };
  w.onerror = (e) => { for (const p of waiting.values()) p.ng(new Error(e.message || 'worker')); waiting.clear(); };
  return (data: object, transfer?: Transferable[], prog?: (p: any) => void): Promise<any> => new Promise((ok, ng) => { const id = ++seq; waiting.set(id, { ok, ng, prog }); w.postMessage({ id, ...data }, transfer as any); });
}
/** .sql の取り込み結果（public/sql-dump.js が返す） */
export interface DumpReport {
  dialect: 'sqlite' | 'mysql' | 'postgres' | 'generic'; encoding: string; bytes: number; statements: number; executed: number; rows: number;
  ignored: { session: number; admin: number; select: number }; fallback: string[]; fallbackCount: number; stopped: string;
  problems: { code: string; level: 'info' | 'warn'; count: number; message: string; sample: string }[];
}
type Rows = { cols: string[]; values: any[][]; truncated?: boolean };

export default function SqlViewer({ file, dump, onReport }: { file: File; dump?: boolean; onReport?: (r: DumpReport | null, tables: number) => void }) {
  const [meta, setMeta] = useState<{ tables: TInfo[]; schemas: Record<string, any[][]>; counts: Record<string, number | null>; rowid: Record<string, boolean> } | null>(null);
  const [cur, setCur] = useState('');
  const [rows, setRows] = useState<Rows | null>(null);
  const [off, setOff] = useState(0);
  const [view, setView] = useState<ViewState>(() => emptyView(0));
  const [matched, setMatched] = useState<number | null>(null); // 絞り込み後の全体の行数（SQL で数える）
  const [sql, setSql] = useState('');
  const [err, setErr] = useState('');
  const [prog, setProg] = useState<ProgressState>({ stage: '読み込み中', pct: 0, stages: ['読み込み中', '解析中'] });
  const job = useRef<{ cancel?: () => void; rpc?: ReturnType<typeof makeRpc> }>({});

  useEffect(() => {
    let alive = true;
    (async () => {
      let m: any;
      if (dump) {
        // .sql：File のまま Worker に渡し、Worker が少しずつ読んで取り込む（全体を一度に文字列にしない）
        setProg({ stage: '解析中', pct: 0, stages: ['解析中'] });
        const w = new Worker('/sql-worker.js?v=' + __COMMIT__);
        job.current.cancel = () => w.terminate();
        const rpc = makeRpc(w); job.current.rpc = rpc;
        m = await rpc({ op: 'import', file }, undefined, (p) => alive && setProg({ stage: '解析中', pct: p.pct, stages: ['解析中'] }));
      } else {
        const buf = await readWithProgress(file, (pct) => alive && setProg({ stage: '読み込み中', pct, stages: ['読み込み中', '解析中'] }))
        if (alive) setProg({ stage: '解析中', stages: ['読み込み中', '解析中'] });
        const w = new Worker('/sql-worker.js?v=' + __COMMIT__);
        job.current.cancel = () => w.terminate();
        const rpc = makeRpc(w); job.current.rpc = rpc;
        m = await rpc({ op: 'open', buffer: buf }, [buf]);
      }
      if (!alive) return;
      setMeta(m);
      if (dump) onReport?.(m.report, m.tables.length);
      if (m.tables[0]) setCur(m.tables[0].name);
    })().catch((e) => alive && setErr(String(e?.message) === 'cancelled' ? t('読み込みをキャンセルしました。') : (dump ? t('SQL ファイルを取り込めませんでした：{0}', e?.message || e) : t('SQLite データベースを開けませんでした。'))));
    return () => { alive = false; job.current.cancel?.(); job.current.rpc = undefined; };
  }, [file, dump]); // eslint-disable-line react-hooks/exhaustive-deps

  const cols = useMemo(() => (cur && meta ? (meta.schemas[cur] || []).map((r) => String(r[1])) : []), [meta, cur]);
  const plain = isPlainView(view);

  // テーブルを見るとき：並べ替え・絞り込み・検索は SQL（WHERE / ORDER BY）で、表全体に対して行う。ページはその結果の一部
  useEffect(() => {
    if (!meta || !cur || !job.current.rpc) return;
    const rpc = job.current.rpc; let alive = true;
    (async () => {
      const r = await rpc({ op: 'query', sql: tableQuery(cur, cols, view, !!meta.rowid[cur], PAGE, off) });
      const block = r.result[0];
      const n = plain ? meta.counts[cur] : Number((await rpc({ op: 'query', sql: countQuery(cur, cols, view) })).result[0]?.values[0][0]);
      if (!alive) return;
      setRows(block ? { cols: block.columns, values: block.values } : { cols: cols, values: [] });
      setMatched(n);
    })().catch((e) => alive && setErr(t('テーブルを読めませんでした：{0}', e.message)));
    return () => { alive = false; };
  }, [meta, cur, cols, view, off, plain]);

  const pickTable = (name: string) => { setCur(name); setOff(0); setSql(''); setErr(''); setRows(null); setMatched(null); setView(emptyView((meta?.schemas[name] || []).length)); };
  const onView = useCallback((v: ViewState) => { setView(v); setOff(0); }, []);
  const valueList = useCallback(async (col: number, search: string, limit: number): Promise<ValueList> => {
    const rpc = job.current.rpc;
    if (!rpc || !cur) return { items: [], capped: false, numeric: false };
    const sql = distinctQuery(cur, cols, view, col, limit + 1, search);
    const block = (await rpc({ op: 'query', sql })).result[0];
    const raw = (block?.values ?? []) as unknown[][];
    const capped = raw.length > limit;
    const items = mergeValueCounts(raw.slice(0, limit).map((row) => {
      const v = row[0];
      const n = row[1];
      const value = v == null || String(v).trim() === '' ? null : String(v);
      const count = typeof n === 'bigint' ? Number(n) : Number(n);
      return { value, count };
    }));
    return { items, capped, numeric: isNumericColumn(items.map((i) => i.value)) };
  }, [cur, cols, view]);

  const runSql = async () => {
    const rpc = job.current.rpc; if (!rpc || !sql.trim()) return;
    try {
      const r = await rpc({ op: 'query', sql: sql.trim(), user: true });
      const block = r.result[0];
      setRows(block ? { cols: block.columns, values: block.values, truncated: !!r.truncated } : { cols: [], values: [] });
      setCur(''); setOff(0); setMatched(null); setErr('');
    } catch (e: any) {
      setErr(e?.message === 'readonly' ? t('書き込みや変更を伴う SQL は実行できません。') : t('SQL を実行できませんでした：{0}', e.message));
    }
  };

  const source = useMemo<GridSource | null>(() => rows && ({
    nrows: rows.values.length, ncols: rows.cols.length,
    cell: (r, c) => { const v = rows.values[r][c]; return v == null ? null : v instanceof Uint8Array ? t('BLOB（{0} バイト）', v.length) : String(v); },
  }), [rows]);
  if (err && !meta) return <ErrorBox>{err}</ErrorBox>;
  if (!meta) return <Progress p={prog} onCancel={() => job.current.cancel?.()} />;
  if (dump && !meta.tables.length) return <p className="hint note" data-testid="dump-empty">{t('このファイルから、表として読み取れるデータは見つかりませんでした。「ソース」で内容を確認できます。')}</p>;
  const total = cur ? matched : null;
  return (
    <div className="sql">
      {err && <ErrorBox>{err}</ErrorBox>}
      <div className="sql-layout">
        <aside className="sql-side">
          <div className="label mono">{t('テーブル')} · {meta.tables.length}</div>
          <ul data-testid="sql-tables">
            {meta.tables.map((t) => (
              <li key={t.name}><button className={cur === t.name ? 'on' : ''} onClick={() => pickTable(t.name)} title={t.name}><span className="tname">{t.name}</span><span className="mono">{t.type}{meta.counts[t.name] != null ? ` · ${meta.counts[t.name]}` : ''}</span></button></li>
            ))}
          </ul>
        </aside>
        <div>
          {cur && meta.schemas[cur] && (
            <details className="sql-schema"><summary>{t('スキーマ（{0}）', cur)}</summary>
              <table><thead><tr><th>{t('列')}</th><th>{t('型')}</th><th>PK</th></tr></thead>
                <tbody>{meta.schemas[cur].map((r) => <tr key={r[0]}><td className="mono">{r[1]}</td><td className="mono">{r[2]}</td><td>{r[5] ? '✓' : ''}</td></tr>)}</tbody>
              </table>
            </details>
          )}
          <div className="sql-query">
            <input value={sql} onChange={(e) => setSql(e.target.value)} placeholder={'SELECT …'} aria-label={t('SQL 文（SELECT …）')} data-testid="sql-input"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) runSql(); }} />
            <button onClick={runSql} data-testid="sql-run">{t('実行')}</button>
          </div>
          {source && rows && (
            <DataGrid source={source} colHead={(c) => rows.cols[c]} colName={(c) => rows.cols[c]} resetKey={`${cur}|${rows.cols.join('\u0001')}`} testId="sql-grid"
              serverSide={!!cur} onViewChange={onView} rowInfo={cur && !plain && matched != null ? t('{1} 件中 {0} 件を表示', matched.toLocaleString(), (meta.counts[cur] ?? matched).toLocaleString()) : undefined}
              valueList={cur ? valueList : undefined} emptyText={rows.cols.length ? t('0 件です') : t('実行結果の表はありません')} className="dbgrid" />
          )}
          {rows?.truncated && <p className="hint">{t('結果が多いため、先頭 {0} 行だけを表示しています。', rows.values.length.toLocaleString())}</p>}
          {cur && total != null && total > PAGE && (
            <div className="toolbar" data-testid="sql-pager">
              <button disabled={off === 0} onClick={() => setOff(Math.max(0, off - PAGE))}>{t('前へ')}</button>
              <span className="mono">{off + 1}–{Math.min(off + PAGE, total)} / {total}</span>
              <button disabled={off + PAGE >= total} onClick={() => setOff(off + PAGE)}>{t('次へ')}</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
