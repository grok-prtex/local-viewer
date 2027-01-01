import { useContext, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type * as THREE from 'three';
import { t, useLang } from '../i18n';
import { ModelSelContext, deepestNode, nodeContains } from './modelTreeSel';

export interface TreeNode { name: string; obj: THREE.Object3D; children: TreeNode[]; }

function count(n: TreeNode): number { return n.children.length ? n.children.reduce((a, c) => a + count(c), 0) : 1; }

/** スマホ幅（3D の横並びが縦積みになる 860px 以下）。ここだけで下から出るシートにします */
const MOBILE_Q = '(max-width: 860px)';
function useMobile(): boolean {
  const [m, setM] = useState(() => typeof matchMedia === 'function' && matchMedia(MOBILE_Q).matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(MOBILE_Q);
    const f = () => setM(mq.matches);
    mq.addEventListener('change', f); f();
    return () => mq.removeEventListener('change', f);
  }, []);
  return m;
}

/** 行を、いちばん近いスクロール枠の中だけで見える位置へ動かします（ページは動かしません） */
function scrollWithin(row: HTMLElement) {
  let box: HTMLElement | null = row.parentElement;
  while (box && box !== document.body) {
    const oy = getComputedStyle(box).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && box.scrollHeight > box.clientHeight) break;
    box = box.parentElement;
  }
  if (!box || box === document.body || box === document.documentElement) { row.scrollIntoView({ block: 'nearest', inline: 'nearest' }); return; }
  const r = row.getBoundingClientRect(), b = box.getBoundingClientRect();
  if (r.top < b.top) box.scrollTop -= b.top - r.top;
  else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
}

function Item({ n, depth, sel, sheetOpen, mobile }: { n: TreeNode; depth: number; sel: TreeNode | null; sheetOpen: boolean; mobile: boolean }) {
  const [open, setOpen] = useState(depth < 1);
  const [vis, setVis] = useState(n.obj.visible);
  const row = useRef<HTMLDivElement>(null);
  const isSel = sel === n;
  // 選んだ部品が折りたたまれた中にあるときは、親を開きます
  const holdsSel = !!sel && !isSel && nodeContains(n, sel.obj);
  useEffect(() => { if (holdsSel) setOpen(true); }, [holdsSel, sel]);
  // 選んだ部品をツリーの見える位置へ（親が開いた次の描画で行ができます）。スマホでシートが閉じているときは動かしません
  useEffect(() => {
    if (!isSel || !row.current) return;
    if (mobile && !sheetOpen) return;
    scrollWithin(row.current);
  }, [isSel, sel, mobile, sheetOpen]);
  return (
    <li>
      <div ref={row} className={'tree-row' + (isSel ? ' sel' : '')} aria-current={isSel ? 'true' : undefined} data-selected={isSel ? 'true' : undefined}>
        {n.children.length ? <button className="twisty" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? t('閉じる') : t('開く')}>{open ? '▾' : '▸'}</button> : <span className="twisty" />}
        <label>
          <input type="checkbox" checked={vis} onChange={() => { n.obj.visible = !vis; setVis(!vis); }} />
          <span className="tree-name" title={n.name}>{n.name}</span>
        </label>
      </div>
      {open && n.children.length > 0 && <ul>{n.children.slice(0, 500).map((c, i) => <Item key={i} n={c} depth={depth + 1} sel={sel} sheetOpen={sheetOpen} mobile={mobile} />)}</ul>}
    </li>
  );
}

type SheetState = 'closed' | 'half' | 'full';

export default function ModelTree({ root }: { root: TreeNode }) {
  useLang();
  const picked = useContext(ModelSelContext);
  const sel = useMemo(() => (picked ? deepestNode(root, picked) : null), [root, picked]);
  const mobile = useMobile();
  const [sheet, setSheet] = useState<SheetState>('closed');
  const sheetRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ y: number; from: SheetState; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const open = sheet !== 'closed';

  // スマホでは、下のバーに隠れないよう本文の下に余白を足します
  useEffect(() => {
    if (!mobile) return;
    document.body.classList.add('has-tree-bar');
    return () => document.body.classList.remove('has-tree-bar');
  }, [mobile]);
  useEffect(() => { if (!mobile) setSheet('closed'); }, [mobile]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setSheet('closed'); barRef.current?.focus(); } };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open]);

  const tree = <ul><Item n={root} depth={0} sel={sel} sheetOpen={open} mobile={mobile} /></ul>;

  if (!mobile) {
    return (
      <aside className="tree" data-testid="model-tree">
        <div className="label mono">{t('部品')} · {count(root)}</div>
        {tree}
      </aside>
    );
  }

  const onDown = (from: SheetState) => (e: ReactPointerEvent) => {
    drag.current = { y: e.clientY, from, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current; if (!d) return;
    const dy = e.clientY - d.y;
    if (Math.abs(dy) > 8) d.moved = true;
    if (d.from !== 'closed' && sheetRef.current && dy > 0 && d.from === 'half') sheetRef.current.style.transform = 'translateY(' + dy + 'px)';
  };
  const onUp = (e: ReactPointerEvent) => {
    const d = drag.current; if (!d) return;
    drag.current = null;
    if (sheetRef.current) sheetRef.current.style.transform = '';
    if (!d.moved) return;
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 0);
    const dy = e.clientY - d.y;
    if (d.from === 'closed') { if (dy < -30) setSheet('half'); return; }
    if (dy < -40) { setSheet('full'); return; }
    if (dy > 40) { setSheet(d.from === 'full' ? 'half' : 'closed'); }
  };
  const clickUnlessDragged = (f: () => void) => () => { if (suppressClick.current) { suppressClick.current = false; return; } f(); };
  const n = count(root);
  const selName = sel ? sel.name : '';

  return (
    <>
      <aside className="tree tree-anchor" data-testid="model-tree" hidden={!open}>
        {open && createPortal(
          <>
            <div className="tree-scrim" data-testid="tree-scrim" onClick={() => setSheet('closed')} />
            <div ref={sheetRef} className={'tree tree-sheet ' + sheet} role="dialog" aria-modal="false" aria-label={t('部品') + ' · ' + n} data-testid="tree-sheet" data-state={sheet}>
              <div className="tree-sheet-grip" onPointerDown={onDown(sheet)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; if (sheetRef.current) sheetRef.current.style.transform = ''; }}>
                <button className="tree-grab" aria-label={sheet === 'full' ? t('部品ツリーを低くする') : t('部品ツリーを高くする')} onClick={clickUnlessDragged(() => setSheet(sheet === 'full' ? 'half' : 'full'))} data-testid="tree-grab"><span aria-hidden /></button>
                <div className="tree-sheet-hd">
                  <div className="label mono">{t('部品')} · {n}{selName && <span className="tree-pill">{t('選択中：')}{selName}</span>}</div>
                  <button className="tree-sheet-close" onClick={() => { setSheet('closed'); barRef.current?.focus(); }} data-testid="tree-sheet-close">{t('閉じる')}</button>
                </div>
              </div>
              <div className="tree-sheet-body" data-tree-scroll>{tree}</div>
            </div>
          </>, document.body)}
      </aside>
      {createPortal(
        <button ref={barRef} className={'tree-bar' + (open ? ' behind' : '')} aria-expanded={open} aria-label={t('部品ツリーを開く')} onClick={clickUnlessDragged(() => setSheet('half'))}
          onPointerDown={onDown('closed')} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; }} data-testid="tree-bar" hidden={open}>
          <span className="tree-bar-count mono">{t('部品')} · {n}</span>
          {selName && <span className="tree-pill" data-testid="tree-bar-sel">{t('選択中：')}{selName}</span>}
          <span className="tree-bar-up" aria-hidden>▲</span>
        </button>, document.body)}
    </>
  );
}
