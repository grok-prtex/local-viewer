/** 表のセル選択の計算（画面に依存しない部分）。選択範囲・キー移動・TSV コピーを扱います。 */

/** anchor＝選択の起点（アクティブセル）、focus＝範囲の反対側の端。mode は行番号・列見出し・全選択で選んだときの種別 */
export interface Sel { ar: number; ac: number; fr: number; fc: number; mode: 'cell' | 'row' | 'col' | 'all'; }
export interface Range { r0: number; r1: number; c0: number; c1: number; }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const cellSel = (r: number, c: number): Sel => ({ ar: r, ac: c, fr: r, fc: c, mode: 'cell' });
export const rowSel = (r: number): Sel => ({ ar: r, ac: 0, fr: r, fc: 0, mode: 'row' });
export const colSel = (c: number): Sel => ({ ar: 0, ac: c, fr: 0, fc: c, mode: 'col' });
export const allSel = (nr: number, nc: number): Sel => ({ ar: 0, ac: 0, fr: Math.max(0, nr - 1), fc: Math.max(0, nc - 1), mode: 'all' });

/** 起点はそのままに、反対側の端を動かします（Shift+クリック・ドラッグ・Shift+矢印） */
export function extendTo(s: Sel, r: number, c: number): Sel {
  if (s.mode === 'row') return { ...s, fr: r };
  if (s.mode === 'col') return { ...s, fc: c };
  return { ...s, fr: r, fc: c, mode: s.mode === 'all' ? 'cell' : s.mode };
}

/** 選択範囲（行・列の両端を含む）。行選択は全列、列選択は全行にします */
export function rangeOf(s: Sel, nr: number, nc: number): Range {
  const rows = { r0: Math.min(s.ar, s.fr), r1: Math.max(s.ar, s.fr) };
  const cols = { c0: Math.min(s.ac, s.fc), c1: Math.max(s.ac, s.fc) };
  if (s.mode === 'row') return { ...rows, c0: 0, c1: nc - 1 };
  if (s.mode === 'col') return { r0: 0, r1: nr - 1, ...cols };
  return { ...rows, ...cols };
}

export interface MoveOpts { shift: boolean; ctrl: boolean; page: number; }

/** キーによる移動。動かないキーは null を返します。Shift で範囲を広げ、Ctrl で端まで飛びます */
export function moveSel(s: Sel, key: string, o: MoveOpts, nr: number, nc: number): Sel | null {
  if (nr <= 0 || nc <= 0) return null;
  // 起点（Shift なし）または反対側の端（Shift あり）を動かす
  let r = o.shift ? s.fr : s.ar, c = o.shift ? s.fc : s.ac;
  // 行・列選択のあと Shift なしで動くときは、そのセルを起点にする
  switch (key) {
    case 'ArrowUp': r = o.ctrl ? 0 : r - 1; break;
    case 'ArrowDown': r = o.ctrl ? nr - 1 : r + 1; break;
    case 'ArrowLeft': c = o.ctrl ? 0 : c - 1; break;
    case 'ArrowRight': c = o.ctrl ? nc - 1 : c + 1; break;
    case 'PageUp': r -= o.page; break;
    case 'PageDown': r += o.page; break;
    case 'Home': c = 0; if (o.ctrl) r = 0; break;
    case 'End': c = nc - 1; if (o.ctrl) r = nr - 1; break;
    default: return null;
  }
  r = clamp(r, 0, nr - 1); c = clamp(c, 0, nc - 1);
  if (o.shift) return extendTo(s.mode === 'cell' ? s : { ...s, mode: 'cell' }, r, c);
  return cellSel(r, c);
}

/** Excel と同じく、タブ・改行・二重引用符を含む値は二重引用符で囲む（" は "" に） */
export function tsvField(v: string): string {
  return /[\t\r\n"]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}

/** 選択範囲をタブ区切りテキストにします（Excel に貼り付けられます）。NULL は空欄 */
export function toTsv(rg: Range, cell: (r: number, c: number) => string | null): string {
  const lines: string[] = [];
  for (let r = rg.r0; r <= rg.r1; r++) {
    const f: string[] = [];
    for (let c = rg.c0; c <= rg.c1; c++) f.push(tsvField(cell(r, c) ?? ''));
    lines.push(f.join('\t'));
  }
  return lines.join('\n');
}
