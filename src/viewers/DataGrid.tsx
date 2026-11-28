import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { t } from '../i18n';
import { useColResize } from './colResize';
import FilterMenu, { FunnelIcon } from './FilterMenu';
import { allSel, cellSel, colSel, extendTo, moveSel, rangeOf, rowSel, toTsv, type Sel } from './gridSelect';
import {
  buildOrder, collectValues, emptyView, findCells, isActiveFilter, isPlainView, otherFiltersOk,
  VALUE_LIST_LIMIT, type ValueList, type ViewState,
} from './gridView';

/**
 * 表形式のデータ（CSV・TSV・SQLite・Parquet・Access）を共通で表示する部品。
 * - 表示する行だけを描く（固定の行の高さ。数万行・数十万行でも軽い）
 * - 見出し行と行番号の列はスクロールしても固定
 * - セル選択：クリック／ドラッグ／Shift+クリック／行番号・列見出し／矢印キー／Ctrl+A、Ctrl（⌘）+C で TSV コピー
 * - 選択中のセルの全文は表の下に省略なしで表示（表の中は長い値を「…」で省略）
 */
export interface GridSource {
  nrows: number;
  ncols: number;
  /** セルの文字列。null は NULL（空欄とは区別して薄く表示し、コピーでは空欄） */
  cell(r: number, c: number): string | null;
}

const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const ROW_H = COARSE ? 36 : 28;
/** 描く範囲の前後に足す行数 */
const OVER = 10;
/** 固定の行の高さで作るスクロール領域の高さ上限（ブラウザの上限は約 1,700 万 px〜）に収まる最大行数 */
const MAX_ROWS = 400_000;
/** 表の中に描く 1 セルの最大文字数（それより長い値は文字数を絞って「…」で終える） */
const CELL_MAX = 1000;
/** 全文表示の最大文字数（コピーは常に全文） */
const FULL_MAX = 100_000;

interface Props {
  source: GridSource;
  colHead: (c: number) => ReactNode;
  /** 見出しの文字列（全文表示の見出し・初期の列幅・読み上げ用） */
  colName: (c: number) => string;
  /** 列幅を決めるときに見出しへ足す文字数の目安（Parquet の型名など） */
  colHint?: (c: number) => number;
  rowLabel?: (r: number) => string;
  /** 変わると列幅をやり直す（別のテーブルを開いたときなど） */
  resetKey: unknown;
  testId: string;
  /** 1 行目（項目名）を見出しの下に固定する（CSV・TSV 用）。行番号・選択は 1 行目も含めたまま */
  freezeFirstRow?: boolean;
  /** 0 行のときに、列名の下へ出す文言 */
  emptyText?: string;
  loading?: boolean;
  className?: string;
  /** true：並べ替え・絞り込み・検索をデータ側（SQL など）で行う。表示順・行はこの source のまま使い、変更は onViewChange で知らせる */
  serverSide?: boolean;
  onViewChange?: (v: ViewState) => void;
  /** 絞り込み後の行数などの案内（serverSide のとき親が渡す） */
  rowInfo?: string;
  /** 並べ替え・絞り込み・検索の対象が表示中のデータだけのときの断り書き */
  scopeNote?: string;
  /** 検索欄の横に出す操作（1 行目の固定の切替など） */
  extra?: ReactNode;
  /** 値一覧をデータ側（SQL など）で取る。無ければ表示中の表から集める */
  valueList?: (col: number, search: string, limit: number) => Promise<ValueList>;
}

/** セル内の改行は、空白と区別できるよう薄い「↵」の記号にして表示する（全文表示は改行のまま） */
const withBreaks = (s: string): ReactNode => {
  if (!/[\r\n]/.test(s)) return s;
  const parts = s.split(/\r\n|\r|\n/);
  return parts.map((x, i) => (i < parts.length - 1 ? <span key={i}>{x}<span className="nl" aria-hidden="true">↵</span></span> : x));
};
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const strLen = (x: string) => { let k = 0; for (const ch of x.slice(0, 80)) k += ch.charCodeAt(0) > 0x2e80 ? 1.9 : 1; return k; };

export default function DataGrid({ source: raw, serverSide, onViewChange, rowInfo, scopeNote, extra, valueList, colHead, colName, colHint, rowLabel, resetKey, testId, emptyText, loading, className, freezeFirstRow }: Props) {
  const nc = raw.ncols;
  const base = freezeFirstRow && raw.nrows > 0 ? 1 : 0; // 固定した 1 行目は thead に置く（並べ替え・絞り込みの対象外）

  // 見え方の指定：入力中の値（draft）と、少し待って確定した値（view）
  const [draft, setDraft] = useState<ViewState>(() => emptyView(nc));
  const [view, setView] = useState<ViewState>(() => emptyView(nc));
  const [openCol, setOpenCol] = useState<number | null>(null);
  const lastSent = useRef<string>(JSON.stringify(emptyView(nc)));
  useEffect(() => { const e = emptyView(nc); setDraft(e); setView(e); setOpenCol(null); lastSent.current = JSON.stringify(e); }, [resetKey, nc]);
  useEffect(() => { const id = setTimeout(() => setView((v) => (JSON.stringify(v) === JSON.stringify(draft) ? v : draft)), 250); return () => clearTimeout(id); }, [draft]);
  useEffect(() => {
    if (!serverSide || !onViewChange) return;
    const j = JSON.stringify(view); if (j === lastSent.current) return;
    lastSent.current = j; onViewChange(view);
  }, [view, serverSide, onViewChange]);
  const commit = (v: ViewState) => { setDraft(v); setView(v); }; // 並べ替え・フィルターの確定はすぐ反映
  const loadValues = useCallback((col: number, search: string) => {
    if (valueList) return valueList(col, search, VALUE_LIST_LIMIT);
    return Promise.resolve(collectValues(raw, col, {
      firstRow: base, skip: (r) => !otherFiltersOk(raw, view, r, col), search, blankLabel: t('(空白セル)'), limit: VALUE_LIST_LIMIT,
    }));
  }, [valueList, raw, view, base]);

  // メモリ上の表は、ここで絞り込み・並べ替えをして「見せる行」の並びを作る
  const ord = useMemo(() => (serverSide ? null : buildOrder(raw, view, base)), [raw, view, serverSide, base]);
  const src = useMemo<GridSource>(() => (ord ? { nrows: base + ord.length, ncols: raw.ncols, cell: (d, c) => raw.cell(d < base ? d : ord[d - base], c) } : raw), [raw, ord, base]);
  const nr = Math.min(src.nrows, MAX_ROWS);
  const mapRow = (d: number) => (ord && d >= base ? ord[d - base] : d);
  const rowLab = rowLabel ?? ((r: number) => (r + 1).toLocaleString());
  const lab = (d: number) => rowLab(mapRow(d));

  // 行番号の欄は、一番大きい行番号（カンマ込み）が折り返さず収まる幅にする
  const rnW = Math.max(48, (raw.nrows ? rowLab(raw.nrows - 1).length : 1) * 8 + 28);
  const nr0 = Math.min(raw.nrows, MAX_ROWS);
  // 見出し・先頭付近と全体の標本の長さから初期の列幅を決める（長い値は 320px で切り、ドラッグで広げられる）
  const init = useMemo(() => {
    // 先頭 100 行に加え、全体から等間隔に 100 行と最後の行も見る（下のほうで桁が増える列でも切れないように）
    const sample = new Set<number>(); for (let r = 0; r < Math.min(nr0, 100); r++) sample.add(r);
    for (let i = 0; i < 100 && nr0 > 100; i++) sample.add(Math.floor((i * nr0) / 100)); if (nr0) sample.add(nr0 - 1);
    const w = Array.from({ length: nc }, (_, c) => {
      let m = Math.max(strLen(colName(c)) + 3, colHint?.(c) ?? 0); // +3：フィルターボタンの分
      for (const r of sample) { const v = raw.cell(r, c); m = Math.max(m, v == null ? 4 : strLen(v)); }
      return clamp(Math.ceil(m * 8.8 + 32), 84, 320);
    });
    return [rnW, ...w];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, nc, resetKey, rnW]);
  const widthKey = useMemo(() => ({}), [resetKey, rnW]); // eslint-disable-line react-hooks/exhaustive-deps
  const rz = useColResize(nc + 1, widthKey, init);

  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [vh, setVh] = useState(600);
  const [sel, setSel] = useState<Sel | null>(null);
  const [note, setNote] = useState('');
  const want = useRef<{ r: number; c: number; jumped: boolean } | null>(null);
  const downType = useRef('');

  // 新しいデータ（別のテーブル・ページ・結果）になったら、選択とスクロール位置を戻す
  useEffect(() => { setSel(null); setNote(''); if (box.current) { box.current.scrollTop = 0; box.current.scrollLeft = 0; } setTop(0); }, [src]);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setVh(el.clientHeight));
    ro.observe(el); setVh(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  // キーでセルへ移動したとき、描かれていなければ先に近くまでスクロールし、見えるところへ寄せる（固定された見出し・行番号に隠れないよう scroll-padding を使う）
  useLayoutEffect(() => {
    const w = want.current, el = box.current; if (!w || !el) return;
    const td = el.querySelector<HTMLElement>(`td[data-r="${w.r}"][data-ci="${w.c + 1}"]`);
    if (td) { td.scrollIntoView({ block: 'nearest', inline: 'nearest' }); want.current = null; }
    else if (!w.jumped) { w.jumped = true; el.scrollTop = Math.max(0, (w.r - (freezeFirstRow ? 1 : 0)) * ROW_H - el.clientHeight / 2); }
  });
  useEffect(() => { if (!note) return; const id = setTimeout(() => setNote(''), 2500); return () => clearTimeout(id); }, [note]);

  const first = Math.max(base, Math.floor(top / ROW_H) + base - OVER);
  const last = Math.min(nr, Math.ceil((top + vh) / ROW_H) + OVER);
  const rg = sel ? rangeOf(sel, nr, nc) : null;
  const active = sel && nr && nc ? { r: clamp(sel.ar, 0, nr - 1), c: clamp(sel.ac, 0, nc - 1) } : null;

  // キーワード検索：一致するセルを強調し、前後へ移動する（serverSide のときは、いま読み込んでいる分が対象）
  const qLower = view.query.trim().toLowerCase();
  const found = useMemo(() => findCells(nr, nc, src.cell, view.query), [src, nr, nc, view.query]);
  const [hitPos, setHitPos] = useState(-1);
  const goHit = useCallback((i: number) => {
    const h = found.hits[i]; if (!h) return;
    setHitPos(i); setSel(cellSel(h[0], h[1])); want.current = { r: h[0], c: h[1], jumped: false };
  }, [found]);
  // 検索語や表が変わったら、最初の一致へ移る（入力欄のフォーカスは動かさない）
  useEffect(() => { if (found.hits.length) goHit(0); else setHitPos(-1); }, [found, goHit]);
  const stepHit = (d: number) => { const n = found.hits.length; if (n) goHit(((hitPos < 0 ? (d > 0 ? -1 : 0) : hitPos) + d + n) % n); };
  const curHit = hitPos >= 0 ? found.hits[hitPos] : undefined;
  const searchRef = useRef<HTMLInputElement>(null);

  const cellAt = useCallback((r: number, c: number) => src.cell(r, c), [src]);
  const copy = useCallback(async () => {
    if (!sel || !nr || !nc) return;
    const g = rangeOf(sel, nr, nc);
    const text = toTsv(g, cellAt);
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } finally { ta.remove(); box.current?.focus({ preventScroll: true }); }
    }
    setNote(t('コピーしました（{0} 行 × {1} 列）', (g.r1 - g.r0 + 1).toLocaleString(), (g.c1 - g.c0 + 1).toLocaleString()));
  }, [sel, nr, nc, cellAt]);

  const headH = () => box.current?.querySelector('thead')?.getBoundingClientRect().height ?? 32;
  const pageRows = () => Math.max(1, Math.floor(((box.current?.clientHeight ?? 400) - headH()) / ROW_H) - 1);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || !nr || !nc) return; // 列幅のつまみなど内側の操作は邪魔しない
    const mod = e.ctrlKey || e.metaKey;
    if (mod && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); setSel(allSel(nr, nc)); return; }
    if (mod && (e.key === 'c' || e.key === 'C')) { if (sel) { e.preventDefault(); void copy(); } return; }
    if (e.key === 'Escape') { setSel(null); return; }
    if (!sel) {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) { e.preventDefault(); setSel(cellSel(0, 0)); want.current = { r: 0, c: 0, jumped: false }; }
      return;
    }
    const n = moveSel(sel, e.key, { shift: e.shiftKey, ctrl: mod, page: pageRows() }, nr, nc);
    if (!n) return;
    e.preventDefault();
    setSel(n); want.current = { r: n.fr, c: n.fc, jumped: false };
  };

  /** 画面上の位置からセルを探す（ドラッグ中、表の外へ出たら端のセルに寄せる） */
  const cellFromPoint = (x: number, y: number) => {
    const el = box.current; if (!el) return null;
    const b = el.getBoundingClientRect();
    const th = el.querySelector('thead th')?.getBoundingClientRect();
    const px = clamp(x, b.left + (th?.width ?? 48) + 2, b.right - 20), py = clamp(y, b.top + headH() + 2, b.bottom - 20);
    // 固定した 1 行目の上にいるときは、その行のセル
    const fz = document.elementFromPoint(px, clamp(y, b.top, b.bottom))?.closest<HTMLElement>('thead td[data-r]');
    const td = fz ?? document.elementFromPoint(px, py)?.closest<HTMLElement>('td[data-r]');
    return td ? { r: Number(td.dataset.r), c: Number(td.dataset.ci) - 1 } : null;
  };

  const startDrag = (e: React.PointerEvent, kind: 'cell' | 'row') => {
    const pt = { x: e.clientX, y: e.clientY };
    let lastKey = '';
    const apply = () => {
      const p = cellFromPoint(pt.x, pt.y); if (!p) return;
      const k = kind === 'row' ? String(p.r) : p.r + ',' + p.c;
      if (k === lastKey) return; lastKey = k;
      setSel((s) => (s ? extendTo(s, p.r, kind === 'row' ? 0 : p.c) : s));
    };
    const move = (ev: PointerEvent) => { pt.x = ev.clientX; pt.y = ev.clientY; apply(); };
    // 表の端でポインターを止めたままでもスクロールし続ける
    const tick = setInterval(() => {
      const el = box.current; if (!el) return;
      const b = el.getBoundingClientRect();
      const dy = pt.y < b.top + headH() ? pt.y - (b.top + headH()) : pt.y > b.bottom ? pt.y - b.bottom : 0;
      const dx = pt.x < b.left + 48 ? pt.x - (b.left + 48) : pt.x > b.right ? pt.x - b.right : 0;
      if (dy || dx) { el.scrollTop += clamp(dy, -40, 40); el.scrollLeft += clamp(dx, -40, 40); lastKey = ''; apply(); }
    }, 40);
    const up = () => { clearInterval(tick); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };

  const pick = (td: HTMLElement, shift: boolean, drag?: React.PointerEvent) => {
    const r = Number(td.dataset.r), ci = Number(td.dataset.ci);
    const rowHead = ci === 0;
    box.current?.focus({ preventScroll: true });
    setSel((s) => {
      if (!shift || !s) return rowHead ? rowSel(r) : cellSel(r, ci - 1);
      if (rowHead) return extendTo(s.mode === 'row' ? s : rowSel(s.ar), r, 0);
      return extendTo(s.mode === 'cell' ? s : { ...s, mode: 'cell' }, r, ci - 1);
    });
    if (drag) startDrag(drag, rowHead ? 'row' : 'cell');
  };
  const onBodyPointerDown = (e: React.PointerEvent<HTMLTableElement>) => {
    downType.current = e.pointerType;
    if (e.pointerType === 'touch' || e.button !== 0) return; // タッチはスクロールと区別するため click で選ぶ
    const td = (e.target as HTMLElement).closest<HTMLElement>('td[data-r]'); if (!td) return;
    pick(td, e.shiftKey, e);
  };
  const onBodyClick = (e: React.MouseEvent<HTMLTableElement>) => {
    if (downType.current !== 'touch') return;
    const td = (e.target as HTMLElement).closest<HTMLElement>('td[data-r]'); if (td) pick(td, false);
  };
  const onHeadClick = (e: React.MouseEvent<HTMLTableSectionElement>) => {
    const th = (e.target as HTMLElement).closest<HTMLElement>('th[data-c]'); if (!th || !nr) return;
    box.current?.focus({ preventScroll: true });
    if (th.dataset.c === 'all') { setSel(allSel(nr, nc)); return; }
    const c = Number(th.dataset.c);
    setSel((s) => (e.shiftKey && s ? extendTo(s.mode === 'col' ? s : colSel(s.ac), 0, c) : colSel(c)));
  };

  const ariaLabel = t('表（セルを選んで Ctrl+C でコピー）');
  const cols = Array.from({ length: nc }, (_, c) => c);
  const inCol = (c: number) => !!rg && c >= rg.c0 && c <= rg.c1;
  const inRow = (r: number) => !!rg && r >= rg.r0 && r <= rg.r1;
  const renderRow = (r: number, frozen?: boolean) => {
    const rowIn = inRow(r);
    return (
      <tr key={r} aria-rowindex={r + 2} className={frozen ? 'frozen' : r % 2 ? 'odd' : undefined}>
        <td className={'rn' + (rowIn && (sel!.mode === 'row' || sel!.mode === 'all') ? ' hl' : '')} data-r={r} data-ci={0} role="rowheader">{lab(r)}</td>
        {cols.map((c) => {
          const v = src.cell(r, c);
          const inSel = rowIn && inCol(c);
          const isAct = !!active && active.r === r && active.c === c;
          const hit = qLower !== '' && v != null && v.toLowerCase().includes(qLower);
          const cls = (v == null ? 'nul' : '') + (inSel ? ' sel' : '') + (isAct ? ' act' : '') + (hit ? (curHit && curHit[0] === r && curHit[1] === c ? ' hit hitc' : ' hit') : '');
          const s = v == null ? 'NULL' : v.length > CELL_MAX ? v.slice(0, CELL_MAX) + '…' : v;
          return <td key={c} data-r={r} data-ci={c + 1} className={cls || undefined} aria-selected={inSel || undefined} title={v != null && (v.length > 24 || /[\r\n]/.test(v)) ? v.slice(0, 400) : undefined}>{v == null ? s : withBreaks(s)}</td>;
        })}
      </tr>
    );
  };
  const rows: ReactNode[] = [];
  for (let r = first; r < last; r++) rows.push(renderRow(r));

  const aText = active ? src.cell(active.r, active.c) : null;
  const multi = !!rg && (rg.r1 > rg.r0 || rg.c1 > rg.c0);
  const style = { '--rh': ROW_H + 'px', '--fh': base ? ROW_H + 'px' : '0px', '--fr': '0px', '--rnw': (rz.widths?.[0] ?? 56) + 'px' } as CSSProperties;
  return (
    <div className="dgrid-wrap" data-testid={testId} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); } }}>
      <div className="dgrid-bar" role="search">
        <input ref={searchRef} type="search" className="q" value={draft.query} placeholder={t('表の中を検索')} aria-label={t('表の中を検索')} data-testid="grid-q"
          onChange={(e) => setDraft({ ...draft, query: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); if (!e.nativeEvent.isComposing) stepHit(e.shiftKey ? -1 : 1); }
            if (e.key === 'Escape') { commit({ ...draft, query: '' }); box.current?.focus({ preventScroll: true }); }
          }} />
        <button type="button" onClick={() => stepHit(-1)} disabled={!found.hits.length} aria-label={t('前の一致')} data-testid="grid-prev">↑</button>
        <button type="button" onClick={() => stepHit(1)} disabled={!found.hits.length} aria-label={t('次の一致')} data-testid="grid-next">↓</button>
        <span className="count" role="status" aria-live="polite" data-testid="grid-hits">
          {qLower ? (found.hits.length ? (serverSide ? t('このページに {0} 件', found.hits.length.toLocaleString()) : t('{0} / {1} 件', (hitPos + 1).toLocaleString(), found.hits.length.toLocaleString() + (found.capped ? '+' : ''))) : t('見つかりません')) : ''}
        </span>
        <button type="button" onClick={() => { commit(emptyView(nc)); }} disabled={isPlainView(draft) && isPlainView(view)} data-testid="grid-reset">{t('並べ替え・絞り込みを解除')}</button>
        {extra}
      </div>
      {(rowInfo || (ord && !serverSide) || scopeNote) && (
        <p className="dgrid-info" data-testid="grid-rowinfo">
          {rowInfo ?? ((ord && view.filters.some(isActiveFilter)) ? t('{1} 件中 {0} 件を表示', (src.nrows - base).toLocaleString(), (raw.nrows - base).toLocaleString()) : '')}
          {scopeNote ? <span className="scope">{(rowInfo || ord ? ' · ' : '') + scopeNote}</span> : null}
        </p>
      )}
      <div className={'dgrid ' + (className ?? '')} ref={box} style={style} tabIndex={0} role="group" aria-label={ariaLabel}
        onKeyDown={onKeyDown}
        onScroll={(e) => setTop(Math.floor(e.currentTarget.scrollTop / ROW_H) * ROW_H)}>
        <table ref={rz.table} style={rz.tableStyle} className="sized" onPointerDown={onBodyPointerDown} onClick={onBodyClick} role="grid" aria-rowcount={nr + 1} aria-colcount={nc + 1} aria-multiselectable="true">
          {rz.colgroup}
          <thead onClick={onHeadClick}>
            <tr aria-rowindex={1}>
              <th className="rn corner" data-c="all" role="columnheader" title={t('すべて選択')} aria-label={t('すべて選択')}>#{rz.handle(0)}</th>
              {cols.map((c) => {
                const so = view.sort && view.sort.col === c ? view.sort.dir : null;
                const filtered = isActiveFilter(view.filters[c]);
                return (
                  <th key={c} data-c={c} role="columnheader" title={colName(c)} aria-sort={so === 'asc' ? 'ascending' : so === 'desc' ? 'descending' : undefined}
                    className={sel && (sel.mode === 'col' || sel.mode === 'all') && inCol(c) ? 'hl' : undefined}>
                    <div className="hw">
                      <div className="ht">{colHead(c)}</div>
                      <button type="button" className={'fltbtn' + (filtered || so ? ' on' : '') + (filtered ? ' filtered' : '')}
                        data-testid={`filter-btn-${c}`} data-sort={so ?? 'none'} data-filtered={filtered ? '1' : '0'}
                        aria-haspopup="dialog" aria-expanded={openCol === c}
                        aria-label={filtered ? t('{0} のフィルター（適用中）', colName(c)) : t('{0} のフィルター', colName(c))}
                        title={filtered ? t('フィルターを適用中') : t('フィルター')}
                        onClick={(e) => { e.stopPropagation(); setOpenCol((x) => (x === c ? null : c)); }}>
                        {filtered ? <FunnelIcon /> : so === 'asc' ? '▲' : so === 'desc' ? '▼' : '▾'}
                      </button>
                    </div>
                    {rz.handle(c + 1)}
                  </th>
                );
              })}
            </tr>
            {base ? renderRow(0, true) : null}
          </thead>
          <tbody>
            {first > base && <tr aria-hidden="true" style={{ height: (first - base) * ROW_H }}><td className="pad" colSpan={nc + 1} /></tr>}
            {rows}
            {last < nr && <tr aria-hidden="true" style={{ height: (nr - last) * ROW_H }}><td className="pad" colSpan={nc + 1} /></tr>}
          </tbody>
        </table>
        {loading && <div className="state"><span className="spinner" />{t('読み込み中')}</div>}
        {!loading && nr === 0 && nc > 0 && <div className="dgrid-empty" data-testid="grid-empty">{emptyText ?? t('0 件です')}</div>}
      </div>
      {src.nrows > nr && <p className="hint">{t('全 {0} 行のうち先頭 {1} 行を表示しています。', src.nrows.toLocaleString(), nr.toLocaleString())}</p>}
      <div className="dgrid-panel" data-testid="grid-panel">
        <div className="dgrid-panel-head">
          <span className="where" aria-live="polite" data-testid="grid-where">
            {active ? t('{0} 行目・{1}', lab(active.r), colName(active.c)) : t('セルを選ぶと、ここに全文を表示します（Ctrl+C でコピー）')}
            {multi && rg ? <span className="range">{' · '}{t('選択中：{0} 行 × {1} 列', (rg.r1 - rg.r0 + 1).toLocaleString(), (rg.c1 - rg.c0 + 1).toLocaleString())}</span> : null}
            {aText != null && aText.length > 60 ? <span className="range">{' · '}{t('{0} 文字', aText.length.toLocaleString())}</span> : null}
          </span>
          <span className="note" role="status" data-testid="grid-note">{note}</span>
          <button type="button" onClick={() => void copy()} disabled={!sel} data-testid="grid-copy">{t('コピー')}</button>
        </div>
        {active && (
          <pre className={'dgrid-full' + (aText == null ? ' nul' : '')} data-testid="grid-full" tabIndex={0} aria-label={t('選択中のセルの全文')}>
            {aText == null ? 'NULL' : aText === '' ? t('（空）') : aText.length > FULL_MAX ? aText.slice(0, FULL_MAX) + '\n' + t('…（以降は省略しています。コピーすると全文です）') : aText}
          </pre>
        )}
      </div>
      {openCol != null && typeof document !== 'undefined' && (() => {
        const btn = document.querySelector<HTMLElement>(`[data-testid="filter-btn-${openCol}"]`);
        if (!btn) return null;
        const c = openCol;
        return (
          <FilterMenu
            col={c} colName={colName(c)} button={btn} current={view.filters[c] ?? {}}
            sort={view.sort && view.sort.col === c ? view.sort.dir : null}
            load={(search) => loadValues(c, search)}
            onSort={(dir) => { commit({ ...draft, sort: dir ? { col: c, dir } : null }); setOpenCol(null); }}
            onApply={(f) => { const filters = view.filters.map((x, i) => (i === c ? f : x)); commit({ ...draft, filters }); setOpenCol(null); }}
            onClose={() => setOpenCol(null)}
          />
        );
      })()}
    </div>
  );
}
