import { useEffect, useRef, useState } from 'react';
import { extOf } from '../detect';
import { imageSub, jpegCandidates, type ImageSub } from '../media';
import { ErrorBox } from '../ui';
import { Progress } from '../progress';
import { attachZoomGestures } from '../gesture';
import { t } from '../i18n';
import type { FileNav } from '../nav';

interface Page { url: string; w: number; h: number; label?: string; }

async function imageDataToUrl(d: { width: number; height: number; data: Uint8ClampedArray | Uint8Array }): Promise<Page> {
  const c = document.createElement('canvas'); c.width = d.width; c.height = d.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(d.data.buffer, d.data.byteOffset, d.width * d.height * 4), d.width, d.height), 0, 0);
  const blob: Blob = await new Promise((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('toBlob'))), 'image/png'));
  return { url: URL.createObjectURL(blob), w: d.width, h: d.height };
}
function probeNative(blob: Blob): Promise<Page> {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob); const im = new Image();
    im.onload = () => res({ url, w: im.naturalWidth, h: im.naturalHeight });
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('native')); };
    im.src = url;
  });
}
const heicJob: { cancel?: () => void } = {};
function heic(buf: ArrayBuffer): Promise<Page[]> {
  return new Promise((res, rej) => {
    const w = new Worker('/heic-worker.js?v=' + __COMMIT__);
    heicJob.cancel = () => { w.terminate(); rej(new Error('cancelled')); };
    w.onmessage = async (e) => { w.terminate(); if (!e.data.ok) return rej(new Error(e.data.error)); res(await Promise.all(e.data.images.map(imageDataToUrl))); };
    w.onerror = (e) => { w.terminate(); rej(new Error(e.message)); };
    w.postMessage(buf, [buf]);
  });
}

async function decode(file: File, sub: ImageSub): Promise<{ pages: Page[]; note?: string }> {
  const svgType = sub === 'svg' ? 'image/svg+xml' : file.type;
  // ブラウザ自身が表示できる形式は、まずそのまま試します（Safari の HEIC / TIFF / JXL など）
  if (sub === 'native' || sub === 'svg' || sub === 'heic' || sub === 'tiff' || sub === 'jxl') {
    try { return { pages: [await probeNative(new Blob([file], { type: svgType }))] }; } catch { if (sub === 'native' || sub === 'svg') throw new Error('native'); }
  }
  const buf = await file.arrayBuffer();
  switch (sub) {
    case 'heic': { const p = await heic(buf); return { pages: p.map((x, i) => ({ ...x, label: p.length > 1 ? t('画像 {0}', i + 1) : undefined })) }; }
    case 'jxl': { const { default: dec } = await import('@jsquash/jxl/decode'); return { pages: [await imageDataToUrl(await dec(buf))] }; }
    case 'tiff': {
      const UTIF = (await import('utif')).default;
      const ifds = UTIF.decode(buf).filter((i: Record<string, unknown>) => i.t256 && i.t257);
      const pages: Page[] = [];
      for (const [i, ifd] of ifds.slice(0, 50).entries()) {
        UTIF.decodeImage(buf, ifd);
        pages.push({ ...(await imageDataToUrl({ width: ifd.width, height: ifd.height, data: UTIF.toRGBA8(ifd) })), label: t('ページ {0}', i + 1) });
      }
      if (!pages.length) throw new Error('tiff');
      return { pages };
    }
    case 'tga': {
      const { TGALoader } = await import('three/examples/jsm/loaders/TGALoader.js');
      const t = new TGALoader().parse(buf) as unknown as { data: Uint8Array; width: number; height: number; flipY: boolean };
      const rows = new Uint8Array(t.data.length), rl = t.width * 4;
      for (let y = 0; y < t.height; y++) rows.set(t.data.subarray(y * rl, (y + 1) * rl), (t.flipY ? t.height - 1 - y : y) * rl);
      return { pages: [await imageDataToUrl({ width: t.width, height: t.height, data: rows })] };
    }
    case 'raw': {
      const b = new Uint8Array(buf); let best: Page | null = null;
      for (const off of jpegCandidates(b)) {
        try {
          const p = await probeNative(new Blob([b.subarray(off)], { type: 'image/jpeg' }));
          if (!best || p.w * p.h > best.w * best.h) { if (best) URL.revokeObjectURL(best.url); best = p; } else URL.revokeObjectURL(p.url);
        } catch { /* 次の候補へ */ }
      }
      if (!best) throw new Error('raw');
      return { pages: [best], note: t('カメラ RAW に埋め込まれたプレビュー画像を表示しています（現像処理はしていません）。') };
    }
  }
  throw new Error('unsupported');
}

export default function ImageViewer({ file, nav, onNavigate, loadError }: { file: File; nav?: FileNav; onNavigate?: (index: number) => void; loadError?: boolean }) {
  const [res, setRes] = useState<{ pages: Page[]; note?: string } | null>(null);
  const [err, setErr] = useState('');
  const [stage, setStage] = useState<'読み込み中' | '解析中'>('読み込み中');
  const [page, setPage] = useState(0);
  const [bg, setBg] = useState<'light' | 'dark' | 'jade'>('light');
  const [view, setView] = useState<{ s: number; x: number; y: number } | null>(null);
  // 既定は普通の表示（画面に収めるだけ）。拡大・移動は「拡大モード」に入ってから
  const [zoomMode, setZoomMode] = useState(false);
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  // 触れている指（ポインター）。2 本以上になった操作はスワイプ移動にしません
  const touches = useRef(new Set<number>());
  const multi = useRef(false);
  const host = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const sub = imageSub(extOf(file.name), new Uint8Array(0));

  useEffect(() => {
    let alive = true; let made: Page[] = [];
    (async () => {
      if (loadError) throw new Error('load');
      const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
      const s = imageSub(extOf(file.name), head) ?? sub ?? 'native';
      if (alive) setStage('解析中');
      const r = await decode(file, s); made = r.pages;
      if (alive) { setRes(r); setPage(0); setView(null); } else r.pages.forEach((p) => URL.revokeObjectURL(p.url));
    })().catch((e) => { if (String(e?.message) === 'cancelled') { if (alive) setErr(t('読み込みをキャンセルしました。')); return; } console.warn('image failed', e); if (alive) setErr(t('この画像を表示できませんでした。ファイルが壊れているか、まだ対応していない書き方の可能性があります。')); });
    return () => { alive = false; heicJob.cancel?.(); heicJob.cancel = undefined; made.forEach((p) => URL.revokeObjectURL(p.url)); };
  }, [file]); // eslint-disable-line react-hooks/exhaustive-deps

  const cur = res?.pages[page];
  const fit = () => {
    const el = host.current; if (!el || !cur) return;
    const s = Math.min(el.clientWidth / cur.w, el.clientHeight / cur.h, 1);
    setView({ s, x: (el.clientWidth - cur.w * s) / 2, y: (el.clientHeight - cur.h * s) / 2 });
  };
  useEffect(() => { if (cur && !view) fit(); }); // eslint-disable-line react-hooks/exhaustive-deps
  const zoomAt = (f: number, cx?: number, cy?: number) => setView((v) => {
    if (!v || !host.current) return v;
    const px = cx ?? host.current.clientWidth / 2, py = cy ?? host.current.clientHeight / 2;
    const s = Math.min(40, Math.max(0.02, v.s * f)), k = s / v.s;
    return { s, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
  });

  const ready = !!(res && cur);
  useEffect(() => {
    const el = host.current; if (!el || !zoomMode) return;
    return attachZoomGestures(el, {
      plainWheelZooms: true,
      zoom: (f, x, y) => zoomAt(f, x, y),
      pan: (dx, dy) => setView((v) => v && { ...v, x: v.x + dx, y: v.y + dy }),
      onPinchStart: () => { drag.current = null; },
    });
  }, [ready, zoomMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (d: number) => { if (nav && onNavigate) onNavigate(nav.index + d); };
  const canPrev = !!nav && nav.index > 0;
  const canNext = !!nav && nav.index < nav.names.length - 1;
  const hasNav = !!nav && nav.names.length > 1;
  useEffect(() => {
    if ((zoomMode && !err) || !nav) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' && canPrev) go(-1);
      if (e.key === 'ArrowRight' && canNext) go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (err) return (
    <div data-testid="img-error">
      {hasNav && (
        <div className="toolbar">
          <button onClick={() => go(-1)} disabled={!canPrev} data-testid="img-prev" aria-label={t('前のファイル')}>← {t('前へ')}</button>
          <span className="mono" data-testid="img-pos">{nav!.index + 1} / {nav!.names.length}</span>
          <button onClick={() => go(1)} disabled={!canNext} data-testid="img-next" aria-label={t('次のファイル')}>{t('次へ')} →</button>
        </div>
      )}
      <ErrorBox>{err}</ErrorBox>
      {hasNav && <p className="hint">{t('前後のファイルへは、ボタンか矢印キーで移動できます。')}</p>}
    </div>
  );
  if (!res || !cur) return <Progress p={{ stage, stages: ['読み込み中', '解析中'], detail: sub === 'heic' ? t('HEIC を WebAssembly で展開しています') : undefined }} onCancel={sub === 'heic' ? () => { heicJob.cancel?.(); } : undefined} />;
  return (
    <div>
      <div className="toolbar">
        {nav && nav.names.length > 1 && (<>
          <button onClick={() => go(-1)} disabled={!canPrev} data-testid="img-prev" aria-label={t('前のファイル')}>← {t('前へ')}</button>
          <span className="mono" data-testid="img-pos">{nav.index + 1} / {nav.names.length}</span>
          <button onClick={() => go(1)} disabled={!canNext} data-testid="img-next" aria-label={t('次のファイル')}>{t('次へ')} →</button>
        </>)}
        {zoomMode ? (<>
          <button onClick={() => { setZoomMode(false); setView(null); }} data-testid="img-zoom-off">{t('通常表示')}</button>
          <button onClick={fit}>{t('全体表示')}</button>
          <button onClick={() => { const el = host.current!; setView({ s: 1, x: (el.clientWidth - cur.w) / 2, y: (el.clientHeight - cur.h) / 2 }); }}>{t('等倍')}</button>
          <button onClick={() => zoomAt(1 / 1.25)}>{t('縮小')}</button>
          <button onClick={() => zoomAt(1.25)}>{t('拡大')}</button>
        </>) : (
          <button onClick={() => { setZoomMode(true); setView(null); }} data-testid="img-zoom-on">{t('拡大モード')}</button>
        )}
        <button onClick={() => setBg((b) => b === 'light' ? 'dark' : b === 'dark' ? 'jade' : 'light')} data-testid="bg">{t('背景')} {bg === 'light' ? t('ライト') : bg === 'dark' ? t('ダーク') : t('ジェード')}</button>
        {res.pages.length > 1 && (
          <select value={page} onChange={(e) => { setPage(Number(e.target.value)); setView(null); }} aria-label={t('ページ')}>
            {res.pages.map((p, i) => <option key={i} value={i}>{p.label ?? i + 1}</option>)}
          </select>
        )}
        <span className="mono dims" data-testid="img-dims">{cur.w} × {cur.h} px{zoomMode ? ` · ${Math.round((view?.s ?? 1) * 100)}%` : ''}</span>
      </div>
      <div ref={host} className={'img-host bg-' + bg + (zoomMode ? '' : ' img-fit')} data-testid="img-host"
        onPointerDown={(e) => {
          if (!zoomMode) {
            touches.current.add(e.pointerId);
            if (touches.current.size > 1 || !e.isPrimary) { multi.current = true; swipe.current = null; return; }
            multi.current = false;
            swipe.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
            return;
          }
          if (e.pointerType === 'touch' && !e.isPrimary) { drag.current = null; return; }
          drag.current = { x: e.clientX, y: e.clientY }; (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => { if (!zoomMode) return; const d = drag.current; if (!d || !e.isPrimary) return; setView((v) => v && { ...v, x: v.x + e.clientX - d.x, y: v.y + e.clientY - d.y }); drag.current = { x: e.clientX, y: e.clientY }; }}
        onPointerUp={(e) => {
          if (!zoomMode) {
            touches.current.delete(e.pointerId);
            const st = swipe.current; swipe.current = null;
            const wasMulti = multi.current;
            if (!touches.current.size) multi.current = false;
            if (st && st.id === e.pointerId && !wasMulti && nav) {
              const dx = e.clientX - st.x, dy = e.clientY - st.y;
              if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
            }
            return;
          }
          drag.current = null;
        }}
        onPointerCancel={(e) => { touches.current.delete(e.pointerId); if (!touches.current.size) multi.current = false; drag.current = null; swipe.current = null; }}
        onDoubleClick={zoomMode ? fit : undefined}>
        {zoomMode
          ? (view && <img src={cur.url} alt={file.name} draggable={false} data-testid="img" style={{ width: cur.w * view.s, height: cur.h * view.s, transform: `translate(${view.x}px, ${view.y}px)` }} />)
          : <img src={cur.url} alt={file.name} draggable={false} data-testid="img" className="img-plain" />}
      </div>
      <p className="hint">{res.note ? res.note + ' ' : ''}{zoomMode
        ? t('ホイール・ピンチで拡大縮小、ドラッグ（2 本指）で移動、ダブルクリックで全体表示します。')
        : nav && nav.names.length > 1
          ? t('スワイプ・矢印キー・ボタンで前後のファイルへ移動します。拡大は「拡大モード」から。')
          : t('拡大・移動は「拡大モード」から。')}</p>
    </div>
  );
}
