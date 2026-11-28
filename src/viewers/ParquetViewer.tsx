import { useEffect, useMemo, useState } from 'react';
import type { AsyncBuffer, FileMetaData } from 'hyparquet';
import { ErrorBox } from '../ui';
import { Progress, type ProgressState } from '../progress';
import { t } from '../i18n';
import DataGrid, { type GridSource } from './DataGrid';
import { cellText, colType, type PqCol } from '../parquet';

const PAGE = 500;
const ST = ['読み込み中', '解析中'] as const;

interface Meta { rows: number; cols: PqCol[]; groups: number; createdBy?: string; md: FileMetaData; file: AsyncBuffer; }

export default function ParquetViewer({ file }: { file: File }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [err, setErr] = useState('');
  const [prog] = useState<ProgressState>({ stage: '解析中', detail: t('目次を読んでいます'), stages: ST });

  useEffect(() => {
    let alive = true; setMeta(null); setRows(null); setPage(0); setErr('');
    (async () => {
      const { parquetMetadataAsync, parquetSchema, cachedAsyncBuffer } = await import('hyparquet');
      const pf = cachedAsyncBuffer({ byteLength: file.size, slice: (s: number, e?: number) => file.slice(s, e).arrayBuffer() });
      const md = await parquetMetadataAsync(pf);
      const sc = parquetSchema(md);
      const cols: PqCol[] = sc.children.map((c) => ({ name: c.element.name, type: colType(c) }));
      if (alive) setMeta({ rows: Number(md.num_rows), cols, groups: md.row_groups.length, createdBy: md.created_by, md, file: pf });
    })().catch((e) => { console.warn('parquet failed', e); if (alive) setErr(t('Parquet ファイルを読み込めませんでした。ファイルが壊れているか、対応していない形式の可能性があります。')); });
    return () => { alive = false; };
  }, [file]);

  useEffect(() => {
    if (!meta) return; let alive = true; setRows(null);
    (async () => {
      const [{ parquetReadObjects }, { compressors }] = await Promise.all([import('hyparquet'), import('hyparquet-compressors')]);
      const start = page * PAGE; const end = Math.min(meta.rows, start + PAGE);
      const r = await parquetReadObjects({ file: meta.file, metadata: meta.md, compressors, rowStart: start, rowEnd: end });
      if (alive) setRows(r as Record<string, unknown>[]);
    })().catch((e) => { console.warn('parquet rows failed', e); if (alive) setErr(t('Parquet のデータを読み込めませんでした。ファイルが壊れているか、対応していない圧縮形式の可能性があります。')); });
    return () => { alive = false; };
  }, [meta, page]);

  const source = useMemo<GridSource | null>(() => meta && ({
    nrows: rows?.length ?? 0, ncols: meta.cols.length,
    cell: (r, c) => { const v = rows?.[r]?.[meta.cols[c].name]; return v == null ? null : cellText(v); },
  }), [meta, rows]);
  if (err) return <ErrorBox>{err}</ErrorBox>;
  if (!meta) return <Progress p={prog} />;
  const pages = Math.max(1, Math.ceil(meta.rows / PAGE));
  const start = page * PAGE;
  const pager = (
    <div className="pq-pager">
      <button onClick={() => setPage(0)} disabled={page === 0} aria-label={t('最初のページ')}>«</button>
      <button onClick={() => setPage(page - 1)} disabled={page === 0} data-testid="pq-prev">{t('前へ')}</button>
      <span className="mono" data-testid="pq-range">{meta.rows ? `${(start + 1).toLocaleString()}–${Math.min(meta.rows, start + PAGE).toLocaleString()}` : '0'} / {meta.rows.toLocaleString()}</span>
      <button onClick={() => setPage(page + 1)} disabled={page >= pages - 1} data-testid="pq-next">{t('次へ')}</button>
      <button onClick={() => setPage(pages - 1)} disabled={page >= pages - 1} aria-label={t('最後のページ')}>»</button>
    </div>
  );
  return (
    <div data-testid="parquet-view">
      <p className="meta mono" data-testid="pq-meta">{t('{0} 行 · {1} 列 · 行グループ {2}', meta.rows.toLocaleString(), meta.cols.length, meta.groups)}{meta.createdBy ? ' · ' + meta.createdBy : ''}</p>
      {pages > 1 && pager}
      <DataGrid source={source!} loading={!rows} resetKey={meta} testId="sheet" className="pq"
        colHead={(c) => <><span className="pq-name">{meta.cols[c].name}</span><span className="pq-type mono">{meta.cols[c].type}</span></>}
        colName={(c) => meta.cols[c].name} colHint={(c) => meta.cols[c].type.length * 0.8}
        scopeNote={t('並べ替え・絞り込み・検索は、表示中のこのページ（{0} 行）の中だけが対象です。', Math.min(PAGE, meta.rows - start).toLocaleString())}
        rowLabel={(r) => (start + r + 1).toLocaleString()} emptyText={t('0 件です')} />
      {pages > 1 && pager}
      <p className="hint">{t('Parquet は値のみの表示です。列名の下に型を表示しています。')}</p>
    </div>
  );
}
