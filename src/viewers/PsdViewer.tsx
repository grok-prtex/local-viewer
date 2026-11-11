import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ErrorBox } from '../ui';
import { Progress } from '../progress';
import { attachZoomGestures } from '../gesture';
import { t } from '../i18n';
import {
  PSD_MAX_BYTES, PSD_MAX_PIXELS, PSD_SAFE_CANVAS_PIXELS, psdHeader, psdVersion,
  countLayers, initialVisibility, visibilityChanged, ancestorHidden,
  visualOrder, previewBudgetFor, downscaleRgba, type LayerNode, type LayerKind,
} from '../adobe';

type Pixel = { width: number; height: number; data: Uint8ClampedArray };
type View = { s: number; x: number; y: number };

const KIND_ICON: Record<LayerKind, string> = { group: '', text: 'T', adjustment: '◐', smart: '◇', raster: '' };
function kindLabel(k: LayerKind): string {
  if (k === 'group') return t('グループ');
  if (k === 'text') return t('テキスト');
  if (k === 'adjustment') return t('調整レイヤー');
  if (k === 'smart') return t('スマートオブジェクト');
  return '';
}

function pixelsToUrl(p: Pixel, logicalW: number, logicalH: number): Promise<{ url: string; w: number; h: number }> {
  let w = p.width, h = p.height, data = p.data;
  if (w * h > PSD_SAFE_CANVAS_PIXELS) {
    const s = Math.sqrt(PSD_SAFE_CANVAS_PIXELS / (w * h));
    const dw = Math.max(1, Math.floor(w * s));
    const dh = Math.max(1, Math.floor(h * s));
    data = downscaleRgba(data, w, h, dw, dh);
    w = dw;
    h = dh;
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.putImageData(new ImageData(data, w, h), 0, 0);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res({ url: URL.createObjectURL(b), w: logicalW, h: logicalH }) : rej(new Error('toBlob'))), 'image/png'));
}

function currentPreviewBudget() {
  return previewBudgetFor({
    minSide: Math.min(window.innerWidth, window.innerHeight, screen.width, screen.height),
    coarsePointer: window.matchMedia?.('(pointer: coarse)')?.matches ?? false,
    deviceMemoryGb: (() => {
      const v = Reflect.get(navigator, 'deviceMemory');
      return typeof v === 'number' && v > 0 ? v : undefined;
    })(),
  });
}

function errMessage(code: string): string {
  if (code === 'no-composite') return t('この Photoshop ファイルには統合画像が保存されていないため表示できません。Photoshop で「互換性を優先」をオンにして保存し直すと表示できます。');
  if (code === 'too-large') return t('このファイルは大きすぎるため表示できません（上限 500 MB・約 2 億 6 千万ピクセル）。');
  if (code === 'cancelled') return t('読み込みをキャンセルしました。');
  return t('この画像を表示できませんでした。ファイルが壊れているか、まだ対応していない書き方の可能性があります。');
}

export default function PsdViewer({ file }: { file: File }) {
  const [err, setErr] = useState('');
  const [stage, setStage] = useState<'読み込み中' | '解析中' | 'レイヤーを読み込んでいます…'>('読み込み中');
  const [tree, setTree] = useState<LayerNode[] | null>(null);
  const [vis, setVis] = useState<Record<string, boolean>>({});
  const [orig, setOrig] = useState<{ url: string; w: number; h: number } | null>(null);
  const [shown, setShown] = useState<{ url: string; w: number; h: number } | null>(null);
  const [note, setNote] = useState('');
  const [toggleOff, setToggleOff] = useState(false);
  const [loadingLayers, setLoadingLayers] = useState(false);
  const [bg, setBg] = useState<'light' | 'dark' | 'jade'>('light');
  const [view, setView] = useState<View | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const [focusId, setFocusId] = useState<string | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const worker = useRef<Worker | null>(null);
  const pending = useRef<Map<string, { res: (v: unknown) => void; rej: (e: Error) => void }>>(new Map());
  const origUrl = useRef<string | null>(null);
  const shownUrl = useRef<string | null>(null);
  const layersReady = useRef(false);
  const cancelled = useRef(false);

  const send = useCallback((data: unknown, transfer?: Transferable[]) => {
    const w = worker.current; if (!w) return Promise.reject(new Error('no-worker'));
    return new Promise<unknown>((res, rej) => {
      const type = (data as { type: string }).type;
      pending.current.set(type === 'open' ? 'opened' : type === 'load-layers' ? 'layers-ready' : type === 'composite' ? 'composited' : type, { res, rej });
      if (transfer) w.postMessage(data, transfer); else w.postMessage(data);
    });
  }, []);

  useEffect(() => {
    cancelled.current = false;
    const w = new Worker(new URL('./psdWorker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    w.onmessage = (e: MessageEvent<{ type: string; ok?: boolean; error?: string } & Record<string, unknown>>) => {
      const m = e.data;
      if (m.type === 'error' || m.ok === false) {
        const key = m.type === 'opened' ? 'opened' : [...pending.current.keys()][0];
        pending.current.get(key ?? '')?.rej(new Error(m.error || 'error'));
        pending.current.delete(key ?? '');
        return;
      }
      const p = pending.current.get(m.type);
      if (p) { pending.current.delete(m.type); p.res(m); }
    };
    w.onerror = (e) => {
      for (const p of pending.current.values()) p.rej(new Error(e.message || 'worker'));
      pending.current.clear();
    };

    (async () => {
      if (file.size > PSD_MAX_BYTES) throw new Error('too-large');
      const head = new Uint8Array(await file.slice(0, 26).arrayBuffer());
      if (psdVersion(head) == null) throw new Error('corrupt');
      const hdr = psdHeader(head);
      if (hdr && hdr.width * hdr.height > PSD_MAX_PIXELS) throw new Error('too-large');
      if (cancelled.current) throw new Error('cancelled');
      setStage('解析中');
      const buf = await file.arrayBuffer();
      if (cancelled.current) throw new Error('cancelled');
      const opened = await send({ type: 'open', buf, budget: currentPreviewBudget() }, [buf]) as {
        tree: LayerNode[]; image: Pixel; colorConverted: boolean; toggleDisabled: boolean; width: number; height: number;
      };
      const page = await pixelsToUrl(opened.image, opened.width, opened.height);
      if (cancelled.current) { URL.revokeObjectURL(page.url); throw new Error('cancelled'); }
      origUrl.current = page.url;
      shownUrl.current = page.url;
      setOrig(page);
      setShown(page);
      setTree(opened.tree);
      setVis(initialVisibility(opened.tree));
      setToggleOff(opened.toggleDisabled);
      setFocusId(opened.tree.length ? visualOrder(opened.tree)[0].id : null);
      if (opened.colorConverted) setNote(t('CMYK／16 ビット以上の画像を、画面表示用に 8 ビット RGB へ変換して表示しています（カラープロファイルは適用していないため、色が Photoshop と少し異なる場合があります）。'));
    })().catch((e) => {
      if (!cancelled.current) setErr(errMessage(String(e?.message ?? e)));
    });

    return () => {
      cancelled.current = true;
      w.terminate();
      worker.current = null;
      for (const p of pending.current.values()) p.rej(new Error('cancelled'));
      pending.current.clear();
      if (origUrl.current) URL.revokeObjectURL(origUrl.current);
      if (shownUrl.current && shownUrl.current !== origUrl.current) URL.revokeObjectURL(shownUrl.current);
    };
  }, [file, send]);

  const dirty = !!(tree && visibilityChanged(tree, vis));
  const n = tree ? countLayers(tree) : 0;
  const ids = useMemo(() => (tree ? visualOrder(tree).map((l) => l.id) : []), [tree]);
  // 表示は前面が上
  const displayTree = useMemo(() => (tree ? [...tree].reverse() : []), [tree]);

  const lastFit = useRef<View | null>(null);
  const fit = () => {
    const el = host.current; if (!el || !shown) return;
    const s = Math.min(el.clientWidth / shown.w, el.clientHeight / shown.h, 1);
    const v = { s, x: (el.clientWidth - shown.w * s) / 2, y: (el.clientHeight - shown.h * s) / 2 };
    lastFit.current = v;
    setView(v);
  };
  useEffect(() => { if (shown && !view) fit(); }); // eslint-disable-line react-hooks/exhaustive-deps
  const zoomAt = (f: number, cx?: number, cy?: number) => setView((v) => {
    if (!v || !host.current) return v;
    const px = cx ?? host.current.clientWidth / 2, py = cy ?? host.current.clientHeight / 2;
    const s = Math.min(40, Math.max(0.02, v.s * f)), k = s / v.s;
    return { s, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
  });
  const ready = !!shown;
  useEffect(() => {
    const el = host.current; if (!el) return;
    return attachZoomGestures(el, {
      plainWheelZooms: true,
      zoom: (f, x, y) => zoomAt(f, x, y),
      pan: (dx, dy) => setView((v) => v && { ...v, x: v.x + dx, y: v.y + dy }),
      onPinchStart: () => { drag.current = null; },
    });
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = host.current; if (!el) return;
    const ro = new ResizeObserver(() => {
      setView((v) => {
        if (!v || !shown) return v;
        const wasFit = lastFit.current && Math.abs(v.s - lastFit.current.s) < 0.001 && Math.abs(v.x - lastFit.current.x) < 1 && Math.abs(v.y - lastFit.current.y) < 1;
        if (!wasFit && lastFit.current) return v;
        const s = Math.min(el.clientWidth / shown.w, el.clientHeight / shown.h, 1);
        const next = { s, x: (el.clientWidth - shown.w * s) / 2, y: (el.clientHeight - shown.h * s) / 2 };
        lastFit.current = next;
        return next;
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready, shown]); // eslint-disable-line react-hooks/exhaustive-deps

  const showPixels = async (p: Pixel, keepOrig = false) => {
    const logicalW = orig?.w ?? p.width;
    const logicalH = orig?.h ?? p.height;
    const page = await pixelsToUrl(p, logicalW, logicalH);
    if (shownUrl.current && shownUrl.current !== origUrl.current) URL.revokeObjectURL(shownUrl.current);
    if (!keepOrig) shownUrl.current = page.url;
    setShown(page);
  };

  const applyVis = async (next: Record<string, boolean>) => {
    if (!tree || toggleOff) { setVis(next); return; }
    setVis(next);
    if (!visibilityChanged(tree, next)) {
      if (orig) {
        if (shownUrl.current && shownUrl.current !== origUrl.current) URL.revokeObjectURL(shownUrl.current);
        shownUrl.current = orig.url;
        setShown(orig);
      }
      return;
    }
    try {
      if (!layersReady.current) {
        setLoadingLayers(true);
        setStage('レイヤーを読み込んでいます…');
        await send({ type: 'load-layers', budget: currentPreviewBudget() });
        layersReady.current = true;
        setLoadingLayers(false);
      }
      const r = await send({ type: 'composite', vis: next }) as { image: Pixel };
      await showPixels(r.image);
    } catch (e) {
      setLoadingLayers(false);
      if (String((e as Error).message) !== 'cancelled') setErr(errMessage(String((e as Error).message)));
    }
  };

  const reset = () => { if (tree) applyVis(initialVisibility(tree)); };

  const onKey = (e: React.KeyboardEvent, node: LayerNode) => {
    const list = ids;
    const i = list.indexOf(node.id);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = list[e.key === 'ArrowDown' ? Math.min(list.length - 1, i + 1) : Math.max(0, i - 1)];
      if (n) setFocusId(n);
    }
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!toggleOff) applyVis({ ...vis, [node.id]: vis[node.id] === false });
    }
  };

  if (err) return <ErrorBox>{err}</ErrorBox>;
  if (!shown || !tree) {
    return <Progress p={{ stage: stage === 'レイヤーを読み込んでいます…' ? '解析中' : stage, stages: ['読み込み中', '解析中'], detail: undefined }} onCancel={() => { cancelled.current = true; worker.current?.terminate(); setErr(errMessage('cancelled')); }} />;
  }

  return (
    <div className="psd-view">
      <div className="psd-stage">
        <div className="toolbar">
          <button onClick={fit}>{t('全体表示')}</button>
          <button onClick={() => { const el = host.current!; setView({ s: 1, x: (el.clientWidth - shown.w) / 2, y: (el.clientHeight - shown.h) / 2 }); }}>{t('等倍')}</button>
          <button onClick={() => zoomAt(1 / 1.25)}>{t('縮小')}</button>
          <button onClick={() => zoomAt(1.25)}>{t('拡大')}</button>
          <button onClick={() => setBg((b) => b === 'light' ? 'dark' : b === 'dark' ? 'jade' : 'light')} data-testid="bg">{t('背景')} {bg === 'light' ? t('ライト') : bg === 'dark' ? t('ダーク') : t('ジェード')}</button>
          <span className="mono dims" data-testid="img-dims">{shown.w} × {shown.h} px · {Math.round((view?.s ?? 1) * 100)}%</span>
        </div>
        <div ref={host} className={'img-host bg-' + bg} data-testid="img-host"
          onPointerDown={(e) => { if (e.pointerType === 'touch' && !e.isPrimary) { drag.current = null; return; } drag.current = { x: e.clientX, y: e.clientY }; (e.target as HTMLElement).setPointerCapture?.(e.pointerId); }}
          onPointerMove={(e) => { const d = drag.current; if (!d || !e.isPrimary) return; setView((v) => v && { ...v, x: v.x + e.clientX - d.x, y: v.y + e.clientY - d.y }); drag.current = { x: e.clientX, y: e.clientY }; }}
          onPointerUp={() => { drag.current = null; }}
          onDoubleClick={fit}>
          {view && <img src={shown.url} alt={file.name} draggable={false} data-testid="img" style={{ width: shown.w * view.s, height: shown.h * view.s, transform: `translate(${view.x}px, ${view.y}px)` }} />}
          {dirty && (
            <div className="approx-badge" data-testid="psd-approx" tabIndex={0}>
              <span className="approx-label">{t('近似表示')}</span>
              <span className="approx-help">{t('レイヤーの表示を切り替えた画像は、このビューアで重ね直した近似表示です。レイヤー効果・調整レイヤー・マスクなどは反映されません。元の見た目は「元に戻す」で表示できます。')}</span>
            </div>
          )}
        </div>
        {loadingLayers && <p className="hint" role="status">{t('レイヤーを読み込んでいます…')}</p>}
        <p className="hint">{note ? note + ' ' : ''}{t('ホイール・ピンチで拡大縮小、ドラッグ（2 本指）で移動、ダブルクリックで全体表示します。')}</p>
      </div>
      <aside className={'tree psd-layers' + (panelOpen ? '' : ' collapsed')} data-testid="psd-layers">
        <div className="psd-layers-head">
          <button type="button" className="psd-layers-toggle" aria-expanded={panelOpen} onClick={() => setPanelOpen(!panelOpen)} data-testid="psd-layers-toggle">
            {t('レイヤー（{0}）', n)}
          </button>
          <button type="button" className="ghost" data-testid="psd-reset" disabled={!dirty || loadingLayers} onClick={reset}>{t('元に戻す')}</button>
        </div>
        {panelOpen && (
          <>
            {toggleOff && <p className="hint note">{t('レイヤーの画像データが大きすぎるため、レイヤーごとの表示はできません（統合画像は表示しています）。')}</p>}
            <ul role="tree" aria-label={t('レイヤー（{0}）', n)}>
              {displayTree.map((node) => (
                <LayerItem key={node.id} n={node} vis={vis} toggleOff={toggleOff} focusId={focusId} setFocusId={setFocusId} onToggle={(id, on) => applyVis({ ...vis, [id]: on })} onKey={onKey} />
              ))}
            </ul>
          </>
        )}
      </aside>
    </div>
  );
}

function LayerItem({ n, vis, toggleOff, focusId, setFocusId, onToggle, onKey, depth = 0 }: {
  n: LayerNode; vis: Record<string, boolean>; toggleOff: boolean; focusId: string | null;
  setFocusId: (id: string) => void; onToggle: (id: string, on: boolean) => void;
  onKey: (e: React.KeyboardEvent, n: LayerNode) => void; depth?: number;
}) {
  const isGroup = n.children.length > 0;
  const [open, setOpen] = useState(() => countDeep(n) <= 50 || depth < 1);
  const checked = vis[n.id] !== false;
  const dimmed = ancestorHidden(n.id, vis);
  const icon = KIND_ICON[n.kind];
  const label = kindLabel(n.kind);
  const displayKids = isGroup ? [...n.children].reverse() : [];
  return (
    <li role="none">
      <div
        className={'tree-row' + (dimmed ? ' dimmed' : '')}
        role="treeitem"
        aria-expanded={isGroup ? open : undefined}
        aria-checked={checked}
        aria-selected={focusId === n.id}
        tabIndex={focusId === n.id ? 0 : -1}
        data-testid={'psd-layer-' + n.id}
        onKeyDown={(e) => {
          if (isGroup && e.key === 'ArrowRight') { e.preventDefault(); setOpen(true); }
          else if (isGroup && e.key === 'ArrowLeft') { e.preventDefault(); setOpen(false); }
          else onKey(e, n);
        }}
        onFocus={() => setFocusId(n.id)}
        ref={(el) => { if (el && focusId === n.id) el.focus(); }}
      >
        {isGroup
          ? <button type="button" className="twisty" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? t('閉じる') : t('開く')}>{open ? '▾' : '▸'}</button>
          : <span className="twisty" />}
        <label>
          <input type="checkbox" checked={checked} disabled={toggleOff} onChange={() => onToggle(n.id, !checked)} />
          {icon ? <span className="layer-kind" title={label} aria-label={label}>{icon}</span> : null}
          <span className="layer-name" title={n.name || t('（名前なし）')}>{n.name || t('（名前なし）')}</span>
        </label>
      </div>
      {open && displayKids.length > 0 && (
        <ul role="group">
          {displayKids.map((c) => (
            <LayerItem key={c.id} n={c} vis={vis} toggleOff={toggleOff} focusId={focusId} setFocusId={setFocusId} onToggle={onToggle} onKey={onKey} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

function countDeep(n: LayerNode): number {
  return 1 + n.children.reduce((a, c) => a + countDeep(c), 0);
}
