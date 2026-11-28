import { useEffect, useMemo, useRef, useState } from 'react';
import MDBReader from 'mdb-reader';
import { ErrorBox } from '../ui';
import { Progress, readWithProgress, type ProgressState } from '../progress';
import { t, getLang } from '../i18n';
import DataGrid, { type GridSource } from './DataGrid';


function cell(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? '' : v.toLocaleString(getLang() === 'ja' ? 'ja-JP' : 'en-US');
  if (typeof ArrayBuffer !== 'undefined' && v instanceof ArrayBuffer) return t('バイナリ（{0} バイト）', v.byteLength);
  if (v instanceof Uint8Array) return t('バイナリ（{0} バイト）', v.length);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'object') { try { return JSON.stringify(v); } catch { return String(v); } }
  return String(v);
}

export default function AccessViewer({ file }: { file: File }) {
  const readerRef = useRef<MDBReader | null>(null);
  const [err, setErr] = useState('');
  const [prog, setProg] = useState<ProgressState>({ stage: '読み込み中', pct: 0, stages: ['読み込み中', '解析中'] });
  const [tables, setTables] = useState<string[]>([]);
  const [cur, setCur] = useState('');
  const [cols, setCols] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [sys, setSys] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});

  useEffect(() => {
    let alive = true;
    readerRef.current = null;
    (async () => {
      const buf = await readWithProgress(file, (pct) => alive && setProg({ stage: '読み込み中', pct, stages: ['読み込み中', '解析中'] }));
      if (alive) setProg({ stage: '解析中', stages: ['読み込み中', '解析中'] });
      const reader = new MDBReader(Buffer.from(buf));
      if (!alive) return;
      readerRef.current = reader;
      const names = reader.getTableNames({ normalTables: true, systemTables: false, linkedTables: true });
      setTables(names);
      setCur(names[0] || '');
    })().catch(() => alive && setErr(t('Access データベースを開けませんでした。パスワード付きや未対応の形式の可能性があります。')));
    return () => { alive = false; readerRef.current = null; };
  }, [file]);

  useEffect(() => {
    const reader = readerRef.current;
    if (!reader || !cur) return;
    try {
      const t = reader.getTable(cur);
      const data = t.getData() as Record<string, unknown>[];
      setCols(t.getColumnNames());
      setRows(data);
      setCounts((c) => ({ ...c, [cur]: data.length }));
      setErr('');
    } catch {
      setErr(t('テーブル「{0}」を読めませんでした。', cur));
      setRows([]); setCols([]);
    }
  }, [cur, tables]);

  const source = useMemo<GridSource>(() => ({ nrows: rows.length, ncols: cols.length, cell: (r, c) => cell(rows[r][cols[c]]) }), [rows, cols]);
  if (err && !tables.length) return <ErrorBox>{err}</ErrorBox>;
  if (!tables.length) return <Progress p={prog} />;

  return (
    <div className="sql">
      {err && <ErrorBox>{err}</ErrorBox>}
      <div className="sql-layout">
        <aside className="sql-side">
          <div className="label mono">{t('テーブル')} · {tables.length}</div>
          <ul data-testid="access-tables">
            {tables.map((n) => (
              <li key={n}>
                <button className={cur === n ? 'on' : ''} onClick={() => setCur(n)} title={n}>
                  <span className="tname">{n}</span>
                  <span className="mono">{counts[n] != null ? t('{0} 行', counts[n]) : ''}</span>
                </button>
              </li>
            ))}
          </ul>
          <label className="hint" style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <input type="checkbox" checked={sys} onChange={(e) => {
              const on = e.target.checked; setSys(on);
              const reader = readerRef.current; if (!reader) return;
              const names = reader.getTableNames({ normalTables: true, systemTables: on, linkedTables: true });
              setTables(names);
              if (!names.includes(cur)) setCur(names[0] || '');
            }} />
            {t('システム表も表示')}
          </label>
        </aside>
        <div>
          <DataGrid source={source} colHead={(c) => cols[c]} colName={(c) => cols[c]} resetKey={`${cur}|${cols.join('\u0001')}`} testId="access-grid" className="dbgrid" emptyText={t('0 件です')} />
        </div>
      </div>
      <p className="hint">{t('クエリ・フォーム・レポート・マクロは表示しません。')}</p>
    </div>
  );
}
