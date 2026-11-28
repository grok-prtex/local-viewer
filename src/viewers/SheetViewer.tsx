import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { ErrorBox } from '../ui';
import { Progress, readWithProgress, type ProgressState } from '../progress';
import { decodeCsv, splitTsv } from './csv';
import { t } from '../i18n';
import { colName } from './colResize';
import DataGrid, { type GridSource } from './DataGrid';

/** 表の中身。rows は値の二次元配列、lines は TSV の速い読み方（行の文字列だけを持ち、表示する行だけをタブで分けます） */
interface Table { nrows: number; ncols: number; rows?: string[][]; lines?: string[]; }

/** TSV で引用符がないとき：行の文字列だけを持つ（大きな TSV でもメモリを節約） */
function tsvTable(text: string): Table | null {
  const s = splitTsv(text); if (!s) return null;
  return { nrows: s.lines.length, ncols: s.ncols, lines: s.lines };
}

/** CSV は書式なしの値表示にします（SheetJS で読み、値を文字列にして持ちます） */
function plainTable(wb: XLSX.WorkBook): Table {
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws || !ws['!ref']) return { nrows: 0, ncols: 0, rows: [] };
  const r = XLSX.utils.decode_range(ws['!ref']);
  const rows: string[][] = [];
  for (let y = r.s.r; y <= r.e.r; y++) {
    const cells: string[] = [];
    for (let x = r.s.c; x <= r.e.c; x++) { const c = ws[XLSX.utils.encode_cell({ r: y, c: x })]; cells.push(c ? String(c.w ?? c.v ?? '') : ''); }
    rows.push(cells);
  }
  return { nrows: rows.length, ncols: r.e.c - r.s.c + 1, rows };
}

function sourceOf(tb: Table): GridSource {
  if (tb.rows) { const rows = tb.rows; return { nrows: tb.nrows, ncols: tb.ncols, cell: (r, c) => rows[r]?.[c] ?? '' }; }
  const lines = tb.lines!;
  let cr = -1, parts: string[] = []; // 同じ行のセルを続けて読むので、分けた行を覚えておく
  return { nrows: tb.nrows, ncols: tb.ncols, cell: (r, c) => { if (r !== cr) { cr = r; parts = lines[r].split('\t'); } return parts[c] ?? ''; } };
}

export default function SheetViewer({ file, tsv }: { file: File; csv?: boolean; tsv?: boolean }) {
  const [table, setTable] = useState<Table | null>(null);
  const [err, setErr] = useState('');
  const [freeze, setFreeze] = useState(true);
  const [prog, setProg] = useState<ProgressState>({ stage: '読み込み中', pct: 0, stages: ['読み込み中', '解析中'] });

  useEffect(() => {
    let alive = true;
    (async () => {
      const buf = await readWithProgress(file, (pct) => alive && setProg({ stage: '読み込み中', pct, stages: ['読み込み中', '解析中'] }));
      if (alive) setProg({ stage: '解析中', stages: ['読み込み中', '解析中'] });
      const text = decodeCsv(buf);
      if (tsv && /[\u0000-\u0008\u000e-\u001a]/.test(text.slice(0, 65536))) throw new Error('binary');
      const tb = tsv ? tsvTable(text) ?? plainTable(XLSX.read(text, { type: 'string', raw: true, FS: '\t' }))
        : plainTable(XLSX.read(text, { type: 'string', raw: true }));
      if (alive) setTable(tb);
    })().catch((e) => { if (!alive) return; if (String(e?.message) === 'binary') setErr(t('タブ区切りのテキストとして読み込めませんでした。ファイルが壊れているか、テキストではない可能性があります。')); else setErr(t('表を読み込めませんでした。ファイルが壊れている可能性があります。')); });
    return () => { alive = false; };
  }, [file, tsv]);

  const source = useMemo(() => (table ? sourceOf(table) : null), [table]);
  if (err) return <ErrorBox>{err}</ErrorBox>;
  if (!source) return <Progress p={prog} />;
  return (
    <div>
      <div className="dgrid-opts">
        <label><input type="checkbox" checked={freeze} onChange={(e) => setFreeze(e.target.checked)} data-testid="freeze-first" />{t('1 行目を見出しとして固定')}</label>
      </div>
      <DataGrid source={source} freezeFirstRow={freeze} colHead={colName} colName={colName} resetKey={file} testId="sheet" emptyText={t('データがありません')} />
      <p className="hint">{tsv ? t('TSV は値のみの表示です。') : t('CSV は値のみの表示です。')}</p>
    </div>
  );
}
