import { useEffect, useMemo, useRef, useState, useCallback, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import * as THREE from 'three';
import { FreeControls } from './freeControls';
import { ErrorBox } from '../ui';
import { Progress, readWithProgress, type ProgressState } from '../progress';
import { t, resolvedTheme } from '../i18n';
import { collectMeshIds, groupByType, formatDistance, type IfcTree } from '../ifc/model';

/** スマホ（タッチ操作の端末）でこれより大きい IFC は、メモリ不足で落ちやすいため確認してから開きます */
export const MOBILE_LIMIT = 80 * 1024 * 1024;
/** これより大きい IFC はブラウザの WebAssembly（最大 4 GB）に収まらないため開きません */
const HARD_LIMIT = 1536 * 1024 * 1024;

interface BatchData { pos: Float32Array; nrm: Int16Array; col: Uint8Array; idx: Uint32Array; table: Int32Array; }
interface Done { schema: string; skipped: number; elements: number; tree: IfcTree; box: [number[], number[]]; header: { app: string; org: string }; units: Record<string, string>; opaque: BatchData; trans: BatchData; }
interface Section { title: string; kind: string; rows: { k: string; v: string }[]; }

/** 水平回転は鉛直軸（Y）まわり、上下は画面の右方向まわりに回し、建物が横倒しにならないようにします */
class TurntableControls extends FreeControls {
  rotate(dx: number, dy: number) {
    const h = this.el.clientHeight || 1;
    const off = this.camera.position.clone().sub(this.target);
    const sph = new THREE.Spherical().setFromVector3(off);
    sph.theta -= (dx / h) * this.rotateSpeed;
    sph.phi = Math.min(Math.PI - 0.01, Math.max(0.01, sph.phi - (dy / h) * this.rotateSpeed));
    off.setFromSpherical(sph);
    this.camera.position.copy(this.target).add(off);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.target);
  }
  update() { this.camera.up.set(0, 1, 0); this.camera.lookAt(this.target); }
}

async function ifcBytes(file: File, onPct: (p: number) => void, job: { cancelled: boolean }): Promise<ArrayBuffer> {
  const buf = await readWithProgress(file, onPct, job);
  const h = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  if (h[0] === 0x50 && h[1] === 0x4b) {
    // .ifczip：中の .ifc を取り出します
    const { default: JSZip } = await import('jszip');
    const z = await JSZip.loadAsync(buf);
    const entry = Object.values(z.files).filter((f) => !f.dir && /\.ifc$/i.test(f.name)).sort((a, b) => a.name.localeCompare(b.name))[0];
    if (!entry) throw new Error('no-ifc-in-zip');
    return entry.async('arraybuffer');
  }
  return buf;
}

export default function IfcViewer({ file }: { file: File }) {
  const [coarse] = useState(() => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  const [confirmed, setConfirmed] = useState(!(coarse && file.size > MOBILE_LIMIT));
  const [prog, setProg] = useState<ProgressState>({ stage: '読み込み中', pct: 0 });
  const [data, setData] = useState<Done | null>(null);
  const [err, setErr] = useState('');
  const [ms, setMs] = useState(0);
  const worker = useRef<Worker | null>(null);
  const job = useRef({ cancelled: false });

  useEffect(() => {
    if (!confirmed) return;
    if (file.size > HARD_LIMIT) { setErr('memory'); return; }
    let alive = true; const j = { cancelled: false }; job.current = j;
    const t0 = performance.now();
    const w = new Worker(new URL('../ifc/worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    w.postMessage({ type: 'warm' });
    w.onerror = (e) => { if (alive) setErr(e.message || 'failed'); };
    w.onmessage = (e) => {
      const d = e.data; if (!alive) return;
      if (d.type === 'progress') setProg({ stage: d.stage, pct: d.pct });
      else if (d.type === 'done') { setMs(performance.now() - t0); setData(d); }
      else if (d.type === 'error' && d.req === 'open') setErr(d.error);
    };
    (async () => {
      try {
        const buf = await ifcBytes(file, (pct) => alive && setProg({ stage: '読み込み中', pct }), j);
        if (!alive) return;
        w.postMessage({ type: 'open', buffer: buf }, [buf]);
      } catch (e) { if (alive && (e as Error).message !== 'cancelled') setErr((e as Error).message === 'no-ifc-in-zip' ? 'no-ifc-in-zip' : e instanceof RangeError ? 'memory' : 'failed'); }
    })();
    return () => { alive = false; j.cancelled = true; w.terminate(); worker.current = null; };
  }, [file, confirmed]);

  if (!confirmed) return (
    <div className="ifc-warn" role="alert" data-testid="ifc-size-warning">
      <p>{t('このファイルは {0} MB あります。スマートフォンやタブレットでは、メモリが足りずに途中で止まったり、ブラウザが再読み込みされたりすることがあります。パソコンで開くことをおすすめします。', Math.round(file.size / 1048576))}</p>
      <button onClick={() => setConfirmed(true)} data-testid="ifc-open-anyway">{t('それでも開く')}</button>
    </div>
  );
  if (err) return <ErrorBox>{err === 'cancelled' ? t('読み込みをキャンセルしました。') : err === 'memory' ? t('メモリが足りないため、この IFC を開けませんでした。ほかのタブやアプリを閉じてから再度お試しいただくか、パソコンで開いてください。大きなモデルは、階や分野ごとに分けて書き出すと開けることがあります。') : err === 'no-ifc-in-zip' ? t('この IFCZIP の中に .ifc ファイルが見つかりませんでした。') : t('IFC を読み込めませんでした。ファイルが壊れているか、対応していない書き方の可能性があります。')}</ErrorBox>;
  if (!data) return <Progress p={{ ...prog, stages: ['読み込み中', '解析中', '形状変換中', '描画中'] }} onCancel={() => { job.current.cancelled = true; worker.current?.terminate(); setErr('cancelled'); }} />;
  return <IfcScene d={data} worker={worker.current!} ms={ms} />;
}

const SPATIAL = /^Ifc(Project|Site|Building|BuildingStorey|Space|Facility|FacilityPart|Bridge|BridgePart|Road|RoadPart|Railway|RailwayPart|MarineFacility|Tunnel|TunnelPart|SpatialZone|ExternalSpatialElement)$/;

function IfcScene({ d, worker, ms }: { d: Done; worker: Worker; ms: number }) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{ fit: () => void; apply: (vis: (id: number) => boolean) => void; select: (id: number | null) => void; setSection: (axis: number, f: number, flip: boolean, on: boolean) => void; setMeasure: (on: boolean) => void; setBg: (m: 'light' | 'dark') => void } | null>(null);
  const tree = d.tree;
  const meshIds = useMemo(() => { const s = new Set<number>(); for (const b of [d.opaque, d.trans]) for (let i = 0; i < b.table.length; i += 5) s.add(b.table[i]); return s; }, [d]);
  const typeOf = useCallback((id: number) => tree.nodes[id]?.type ?? '?', [tree]);
  const spaces = useMemo(() => [...meshIds].filter((id) => /^Ifc(Space|SpatialZone)$/.test(typeOf(id))), [meshIds, typeOf]);
  const [hidden, setHidden] = useState<Set<number>>(() => new Set(spaces));
  const [isolate, setIsolate] = useState<Set<number> | null>(null);
  const [storey, setStorey] = useState<number>(0);
  const [sel, setSel] = useState<number | null>(null);
  const [props, setProps] = useState<Section[] | null>(null);
  const [section, setSection] = useState({ on: false, axis: 1, f: 0.5, flip: false });
  const [measure, setMeasure] = useState(false);
  const [dist, setDist] = useState<number | null>(null);
  const [bg, setBg] = useState<'light' | 'dark'>(() => (resolvedTheme() === 'dark' ? 'dark' : 'light'));
  const [menu, setMenu] = useState(false);

  const storeys = useMemo(() => Object.values(tree.nodes).filter((n) => n.type === 'IfcBuildingStorey' || n.type === 'IfcFacilityPart' || n.type === 'IfcBridgePart' || n.type === 'IfcRoadPart' || n.type === 'IfcRailwayPart'), [tree]);
  const storeyIds = useMemo(() => (storey ? new Set(collectMeshIds(tree, storey, (x) => meshIds.has(x))) : null), [storey, tree, meshIds]);

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, logarithmicDepthBuffer: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.localClippingEnabled = true;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 1e6);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x6f747b, 1.3));
    const dir = new THREE.DirectionalLight(0xffffff, 1.9); camera.add(dir); dir.position.set(1, 1.5, 1); scene.add(camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
    const mk = (transparent: boolean) => new THREE.MeshStandardMaterial({ vertexColors: true, transparent, depthWrite: !transparent, metalness: 0, roughness: 0.75, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const batches: { mesh: THREE.BatchedMesh; ids: number[]; byId: Map<number, number>; b: typeof d.opaque }[] = [];
    for (const [b, transparent] of [[d.opaque, false], [d.trans, true]] as const) {
      const n = b.table.length / 5; if (!n) continue;
      const mesh = new THREE.BatchedMesh(n, b.pos.length / 3, b.idx.length, mk(transparent));
      mesh.perObjectFrustumCulled = false; mesh.sortObjects = transparent;
      const ids: number[] = []; const byId = new Map<number, number>();
      for (let i = 0; i < n; i++) {
        const [id, v0, vc, i0, ic] = b.table.subarray(i * 5, i * 5 + 5);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(b.pos.subarray(v0 * 3, (v0 + vc) * 3), 3));
        g.setAttribute('normal', new THREE.BufferAttribute(b.nrm.subarray(v0 * 3, (v0 + vc) * 3), 3, true));
        g.setAttribute('color', new THREE.BufferAttribute(b.col.subarray(v0 * 4, (v0 + vc) * 4), 4, true));
        g.setIndex(new THREE.BufferAttribute(b.idx.subarray(i0, i0 + ic), 1));
        const gid = mesh.addGeometry(g); const inst = mesh.addInstance(gid);
        ids[inst] = id; byId.set(id, inst);
      }
      mesh.material.clippingPlanes = [];
      if (transparent) mesh.renderOrder = 1;
      scene.add(mesh); batches.push({ mesh, ids, byId, b });
    }
    const min = new THREE.Vector3(...d.box[0]), max = new THREE.Vector3(...d.box[1]);
    const full = new THREE.Box3(min, max);
    let controls = new TurntableControls(camera, renderer.domElement);
    /** 表示中の要素の範囲。測量点などの遠く離れた小さな要素で全体表示が豆粒にならないよう、極端に外れた要素は除きます */
    const visBox = () => {
      const boxes: THREE.Box3[] = [];
      for (const { mesh, ids } of batches) for (let i = 0; i < ids.length; i++) if (mesh.getVisibleAt(i)) { const bb = new THREE.Box3(); mesh.getBoundingBoxAt(mesh.getGeometryIdAt(i), bb); if (!bb.isEmpty()) boxes.push(bb); }
      const b = new THREE.Box3();
      if (boxes.length >= 8) {
        const cs = boxes.map((x) => x.getCenter(new THREE.Vector3()));
        const lo = new THREE.Vector3(), hi2 = new THREE.Vector3();
        for (let a = 0; a < 3; a++) {
          const v = cs.map((c) => c.getComponent(a)).sort((x, y) => x - y);
          const q1 = v[Math.floor(v.length * 0.05)], q9 = v[Math.ceil(v.length * 0.95) - 1], r = Math.max(q9 - q1, 1);
          lo.setComponent(a, q1 - r); hi2.setComponent(a, q9 + r);
        }
        const keep = new THREE.Box3(lo, hi2);
        boxes.forEach((x, i) => { if (keep.containsPoint(cs[i])) b.union(x); });
      } else boxes.forEach((x) => b.union(x));
      return b.isEmpty() ? full.clone() : b;
    };
    const fit = () => {
      const b = visBox(); const c = b.getCenter(new THREE.Vector3()); const r = Math.max(b.getSize(new THREE.Vector3()).length() / 2, 0.1);
      const dd = r / Math.sin((camera.fov * Math.PI) / 360);
      camera.position.copy(c).add(new THREE.Vector3(1, 0.75, 1.2).normalize().multiplyScalar(dd * 1.02));
      camera.near = Math.max(dd / 2000, 0.01); camera.far = dd * 50; camera.updateProjectionMatrix();
      controls.target.copy(c); controls.update();
    };
    const white = new THREE.Color(1, 1, 1);
    /** 選んだ要素は、どの色の要素でもはっきり分かるよう、同じ形状を半透明の緑で重ねて示します */
    const hlMat = new THREE.MeshBasicMaterial({ color: 0x0e9e6b, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    let hl: THREE.Mesh[] = [];
    let selected: number | null = null;
    const select = (id: number | null) => {
      for (const m of hl) { scene.remove(m); m.geometry.dispose(); }
      hl = [];
      if (id != null) for (const { byId, b } of batches) {
        const i = byId.get(id); if (i == null) continue;
        const [, v0, vc, i0, ic] = b.table.subarray(i * 5, i * 5 + 5);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(b.pos.subarray(v0 * 3, (v0 + vc) * 3), 3));
        g.setIndex(new THREE.BufferAttribute(b.idx.subarray(i0, i0 + ic), 1));
        const m = new THREE.Mesh(g, hlMat); m.renderOrder = 2; scene.add(m); hl.push(m);
      }
      selected = id;
    };
    for (const { mesh, ids } of batches) for (let i = 0; i < ids.length; i++) mesh.setColorAt(i, white);
    const apply = (vis: (id: number) => boolean) => { for (const m of hl) m.visible = selected != null && vis(selected); for (const { mesh, ids } of batches) for (let i = 0; i < ids.length; i++) mesh.setVisibleAt(i, vis(ids[i])); };
    let clipOn = false;
    const setSec = (axis: number, f: number, flip: boolean, on: boolean) => {
      clipOn = on;
      const nrm = new THREE.Vector3(); nrm.setComponent(axis, flip ? 1 : -1);
      const at = min.getComponent(axis) + (max.getComponent(axis) - min.getComponent(axis)) * f;
      plane.normal.copy(nrm); plane.constant = flip ? -at : at;
      for (const mt of [...batches.map((x) => x.mesh.material as THREE.Material), hlMat]) { mt.clippingPlanes = on ? [plane] : []; mt.needsUpdate = true; }
    };
    // 2 点間の計測
    let measuring = false; const pts: THREE.Vector3[] = [];
    const mGroup = new THREE.Group(); scene.add(mGroup);
    const mLine = new THREE.LineBasicMaterial({ color: 0xff7a00, depthTest: false });
    const dot = (p: THREE.Vector3) => { const s = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff7a00, depthTest: false })); s.position.copy(p); s.renderOrder = 10; s.userData.dot = true; mGroup.add(s); };
    const clearM = () => { mGroup.children.slice().forEach((o) => { mGroup.remove(o); (o as THREE.Mesh).geometry?.dispose(); }); pts.length = 0; setDist(null); };
    const setMeas = (on: boolean) => { measuring = on; clearM(); };
    const BGS = { light: 0xf4f5f3, dark: 0x1e2124 } as const;
    const setBgC = (m: 'light' | 'dark') => { scene.background = new THREE.Color(BGS[m]); };
    setBgC(bg);
    const ray = new THREE.Raycaster();
    const hit = (e: PointerEvent | MouseEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      const hs: THREE.Intersection[] = [];
      for (const { mesh } of batches) mesh.raycast(ray, hs);
      hs.sort((a, b) => a.distance - b.distance);
      return hs.find((h) => !clipOn || plane.distanceToPoint(h.point) >= 0) ?? null;
    };
    const idOfHit = (h: THREE.Intersection) => { const b = batches.find((x) => x.mesh === h.object); return b && h.batchId != null ? b.ids[h.batchId] : null; };
    let down = { x: 0, y: 0 };
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const onUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 || e.button !== 0) return;
      const h = hit(e);
      if (measuring) {
        if (!h) return;
        if (pts.length >= 2) clearM();
        pts.push(h.point.clone()); dot(h.point);
        if (pts.length === 2) {
          const g = new THREE.BufferGeometry().setFromPoints(pts); const l = new THREE.Line(g, mLine); l.renderOrder = 10; mGroup.add(l);
          setDist(pts[0].distanceTo(pts[1]));
        }
        return;
      }
      const id = h ? idOfHit(h) : null;
      setSel(id);
    };
    const onDbl = (e: MouseEvent) => { const h = hit(e); if (h) { controls.target.copy(h.point); controls.update(); } };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('dblclick', onDbl);
    api.current = { fit, apply, select, setSection: setSec, setMeasure: setMeas, setBg: setBgC };
    const resize = () => { const w = el.clientWidth, h = el.clientHeight; renderer.setSize(w, h); camera.aspect = w / Math.max(h, 1); camera.updateProjectionMatrix(); };
    const ro = new ResizeObserver(resize); ro.observe(el); resize();
    fit();
    let raf = 0; let frames = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      // 計測点は画面上で同じ大きさに見えるよう、カメラからの距離に合わせます
      for (const o of mGroup.children) if (o.userData.dot) o.scale.setScalar(camera.position.distanceTo(o.position) * 0.006);
      renderer.render(scene, camera);
      if (++frames === 2) el.dataset.rendered = 'true';
    };
    loop();
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); controls = null as never;
      renderer.domElement.removeEventListener('pointerdown', onDown); renderer.domElement.removeEventListener('pointerup', onUp); renderer.domElement.removeEventListener('dblclick', onDbl);
      for (const { mesh } of batches) { mesh.dispose(); (mesh.material as THREE.Material).dispose(); }
      select(null); hlMat.dispose(); clearM(); mLine.dispose(); renderer.dispose(); el.removeChild(renderer.domElement);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d]);

  // 表示・非表示（ツリーのチェック、選んだ要素だけ表示、階の切り替え）
  useEffect(() => {
    api.current?.apply((id) => !hidden.has(id) && (!isolate || isolate.has(id)) && (!storeyIds || storeyIds.has(id)));
  }, [hidden, isolate, storeyIds]);
  useEffect(() => {
    api.current?.select(sel); setProps(null);
    if (sel == null) return;
    const on = (e: MessageEvent) => { if (e.data.type === 'props' && e.data.id === sel) setProps(e.data.sections); else if (e.data.type === 'error' && e.data.id === sel) setProps([]); };
    worker.addEventListener('message', on); worker.postMessage({ type: 'props', id: sel });
    return () => worker.removeEventListener('message', on);
  }, [sel, worker]);
  useEffect(() => { api.current?.setSection(section.axis, section.f, section.flip, section.on); }, [section]);
  useEffect(() => { api.current?.setMeasure(measure); }, [measure]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMeasure(false); setSel(null); } };
    document.addEventListener('keydown', esc); return () => document.removeEventListener('keydown', esc);
  }, []);

  const toggle = (ids: number[], show: boolean) => setHidden((h) => { const n = new Set(h); for (const id of ids) { if (show) n.delete(id); else n.add(id); } return n; });
  const showAll = () => { setHidden(new Set(spaces)); setIsolate(null); setStorey(0); };
  const name = (id: number) => tree.nodes[id]?.name || '';
  const selName = sel != null ? `${name(sel) || t('（名前なし）')}（${typeOf(sel)}）` : '';
  const isolateSel = () => { if (sel == null) return; setIsolate(new Set([sel])); setTimeout(() => api.current?.fit(), 0); };
  const clearIsolate = () => { setIsolate(null); setTimeout(() => api.current?.fit(), 0); };

  return (
    <div className="three-wrap ifc" data-testid="ifc-viewer" data-elements={d.elements} data-schema={d.schema} data-ms={Math.round(ms)}>
      <div className="toolbar tb3d">
        <button onClick={() => api.current?.fit()} data-testid="ifc-fit">{t('全体表示')}</button>
        {sel != null && !isolate && <button onClick={isolateSel} data-testid="ifc-isolate">{t('これだけ表示')}</button>}
        {isolate && <button onClick={clearIsolate} data-testid="ifc-unisolate">{t('ほかの要素も表示に戻す')}</button>}
        <label className="ifc-storey">
          <span>{t('階')}</span>
          <select value={storey} onChange={(e) => { setStorey(+e.target.value); setTimeout(() => api.current?.fit(), 0); }} data-testid="ifc-storey">
            <option value={0}>{t('すべての階')}</option>
            {storeys.map((s) => <option key={s.id} value={s.id}>{s.name || s.type}</option>)}
          </select>
        </label>
        <button aria-pressed={section.on} onClick={() => setSection({ ...section, on: !section.on })} data-testid="ifc-section">{t('断面')}</button>
        <button aria-pressed={measure} onClick={() => setMeasure(!measure)} data-testid="ifc-measure">{t('2点間の距離')}</button>
        <button className="tb-more" aria-expanded={menu} onClick={() => setMenu(!menu)} aria-label={t('表示の設定')} title={t('表示の設定')}><span aria-hidden>…</span><span className="tb-more-label">{t('表示の設定')}</span></button>
        <div className={'tb-extra' + (menu ? ' open' : '')}>
          <button onClick={showAll} data-testid="ifc-show-all">{t('すべて表示')}</button>
          <button aria-pressed={!spaces.some((s) => hidden.has(s)) && spaces.length > 0} disabled={!spaces.length} onClick={() => toggle(spaces, spaces.some((s) => hidden.has(s)))} data-testid="ifc-spaces">{t('空間（IfcSpace）')}</button>
          <button onClick={() => { const n = bg === 'light' ? 'dark' : 'light'; setBg(n); api.current?.setBg(n); }}>{t('背景')} {bg === 'light' ? t('ライト') : t('ダーク')}</button>
        </div>
        <span className="mono dims" data-testid="ifc-summary">{d.schema} · {t('{0} 要素', d.elements.toLocaleString())}{d.skipped ? ' · ' + t('形状を計算できなかった要素 {0}', d.skipped) : ''}</span>
      </div>
      {section.on && (
        <div className="toolbar ifc-section-bar" data-testid="ifc-section-bar">
          <span>{t('断面の向き')}</span>
          {[[0, 'X'], [1, t('高さ')], [2, 'Z']].map(([a, l]) => <button key={a} aria-pressed={section.axis === a} onClick={() => setSection({ ...section, axis: a as number })}>{l}</button>)}
          <input type="range" min={0} max={1} step={0.005} value={section.f} onChange={(e) => setSection({ ...section, f: +e.target.value })} aria-label={t('断面の位置')} data-testid="ifc-section-range" />
          <button aria-pressed={section.flip} onClick={() => setSection({ ...section, flip: !section.flip })}>{t('反転')}</button>
        </div>
      )}
      <div className="three-layout ifc-layout">
        <div className="three-stage">
          <div className="three-host" ref={host} data-testid="three-host" />
          {isolate && (
            <div className="ifc-isolate-bar" role="status">
              <span>{t('選んだ要素だけを表示しています')}</span>
              <button onClick={clearIsolate}>{t('ほかの要素も表示に戻す')}</button>
            </div>
          )}
        </div>
        <aside className="ifc-side">
          {sel != null && (
            <div className="ifc-props" data-testid="ifc-props">
              <div className="ifc-props-head">
                <b>{selName}</b>
                <div className="ifc-props-actions">
                  <button onClick={() => { toggle([sel], false); setSel(null); }} data-testid="ifc-hide">{t('非表示')}</button>
                  {!isolate && <button onClick={isolateSel}>{t('これだけ表示')}</button>}
                  {isolate && <button onClick={clearIsolate}>{t('ほかの要素も表示に戻す')}</button>}
                  <button className="ghost" onClick={() => setSel(null)}>{t('選択解除')}</button>
                </div>
              </div>
              {!props ? <p className="hint">{t('属性を読み込んでいます')}</p> : props.map((s, i) => (
                <details key={i} open={i < 3} className={'ifc-pset k-' + s.kind}>
                  <summary>{s.title === '基本情報' ? t('基本情報') : s.title === 'マテリアル' ? t('マテリアル') : s.title === '分類' ? t('分類') : s.title}<span className="mono"> {s.rows.length}</span></summary>
                  <table><tbody>{s.rows.map((r, j) => <tr key={j}><th>{r.k}</th><td>{r.v}</td></tr>)}</tbody></table>
                </details>
              ))}
            </div>
          )}
          <IfcTreeView tree={tree} has={(x) => meshIds.has(x)} typeOf={typeOf} hidden={hidden} toggle={toggle} onPick={setSel} sel={sel} />
        </aside>
      </div>
      {d.elements === 0 && <p className="picked" role="status" data-testid="ifc-empty">{t('この IFC には形状のある要素が含まれていません（プロジェクトや敷地などの情報だけのファイルです）。構造の一覧で中身を確認できます。')}</p>}
      {measure && <p className="picked" data-testid="ifc-distance">{dist == null ? t('面上の 2 点をクリック（タップ）すると、その間の直線距離を表示します。') : <>{t('距離：')}<b>{formatDistance(dist)}</b></>}</p>}
      <p className="hint">{t('クリック（タップ）で要素を選ぶと属性を表示します。キーボードでは、右の構造一覧で名前を選ぶと 3D でも同じ要素が選ばれます。ドラッグで回転、右ドラッグ（2本指）で移動、ホイール（ピンチ）で拡大縮小、ダブルクリックでその点を回転中心にします。')}{d.header.app ? ' · ' + t('作成：{0}', d.header.app) : ''}</p>
    </div>
  );
}

/** 空間構造（敷地 → 建物 → 階）と、その中の要素を IFC クラスごとに件数付きで表示します */
function IfcTreeView({ tree, has, typeOf, hidden, toggle, onPick, sel }: { tree: IfcTree; has: (id: number) => boolean; typeOf: (id: number) => string; hidden: Set<number>; toggle: (ids: number[], show: boolean) => void; onPick: (id: number) => void; sel: number | null }) {
  const total = useMemo(() => collectMeshIds(tree, tree.root, has).length + tree.orphans.length, [tree, has]);
  const onTreeKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-ifc-id]')];
    if (!items.length) return;
    e.preventDefault();
    const cur = items.findIndex((el) => el === document.activeElement);
    const from = cur >= 0 ? cur : Math.max(0, items.findIndex((el) => el.dataset.ifcId === String(sel)));
    const next = e.key === 'ArrowDown' ? Math.min(items.length - 1, from + 1) : Math.max(0, from - 1);
    const id = Number(items[next].dataset.ifcId);
    items[next].focus();
    items[next].scrollIntoView({ block: 'nearest' });
    if (Number.isFinite(id)) onPick(id);
  };
  return (
    <div className="tree ifc-tree" data-testid="model-tree" tabIndex={0} onKeyDown={onTreeKey}>
      <div className="label mono">{t('構造')} · {t('{0} 要素', total.toLocaleString())}</div>
      <ul>
        {tree.nodes[tree.root] && <SpatialItem id={tree.root} depth={0} {...{ tree, has, typeOf, hidden, toggle, onPick, sel }} />}
        {tree.orphans.length > 0 && <TypeGroups ids={tree.orphans} label={t('空間構造に属さない要素')} {...{ tree, typeOf, hidden, toggle, onPick, sel }} />}
      </ul>
    </div>
  );
}

type TP = { tree: IfcTree; has: (id: number) => boolean; typeOf: (id: number) => string; hidden: Set<number>; toggle: (ids: number[], show: boolean) => void; onPick: (id: number) => void; sel: number | null };

function Check({ ids, hidden, toggle }: { ids: number[]; hidden: Set<number>; toggle: TP['toggle'] }) {
  const shown = ids.filter((i) => !hidden.has(i)).length;
  return <input type="checkbox" checked={shown > 0} ref={(el) => { if (el) el.indeterminate = shown > 0 && shown < ids.length; }} onChange={() => toggle(ids, shown === 0)} disabled={!ids.length} />;
}

function SpatialItem({ id, depth, ...p }: TP & { id: number; depth: number }) {
  const n = p.tree.nodes[id];
  const [open, setOpen] = useState(depth < 3);
  const all = useMemo(() => collectMeshIds(p.tree, id, p.has), [p.tree, id, p.has]);
  const spatialKids = n.children.filter((c) => SPATIAL.test(p.tree.nodes[c]?.type ?? ''));
  const elems = [...n.elements, ...n.children.filter((c) => !spatialKids.includes(c))];
  const own = useMemo(() => elems.flatMap((e) => collectMeshIds(p.tree, e, p.has)), [elems.join(), p.tree, p.has]);
  useEffect(() => { if (p.sel != null && all.includes(p.sel)) setOpen(true); }, [p.sel, all]);
  return (
    <li>
      <div className="tree-row">
        <button className="twisty" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? t('閉じる') : t('開く')}>{open ? '▾' : '▸'}</button>
        <label><Check ids={all} hidden={p.hidden} toggle={p.toggle} /><span>{n.name || n.type} <span className="mono muted meta">{n.type.replace(/^Ifc/, '')} · {all.length}</span></span></label>
      </div>
      {open && <ul>
        {spatialKids.map((c) => <SpatialItem key={c} id={c} depth={depth + 1} {...p} />)}
        {own.length > 0 && <TypeGroupsInner ids={own} {...p} />}
      </ul>}
    </li>
  );
}

function TypeGroups({ ids, label, ...p }: Omit<TP, 'has'> & { ids: number[]; label: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (p.sel != null && ids.includes(p.sel)) setOpen(true); }, [p.sel, ids]);
  return (
    <li>
      <div className="tree-row">
        <button className="twisty" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? '▾' : '▸'}</button>
        <label><Check ids={ids} hidden={p.hidden} toggle={p.toggle} /><span>{label} <span className="mono muted meta">· {ids.length}</span></span></label>
      </div>
      {open && <ul><TypeGroupsInner ids={ids} {...p} /></ul>}
    </li>
  );
}

function TypeGroupsInner({ ids, ...p }: Omit<TP, 'has'> & { ids: number[] }) {
  const groups = useMemo(() => groupByType(ids, p.typeOf), [ids, p.typeOf]);
  return <>{groups.map((g) => <TypeItem key={g.type} type={g.type} ids={g.ids} {...p} />)}</>;
}

function TypeItem({ type, ids, ...p }: Omit<TP, 'has'> & { type: string; ids: number[] }) {
  const [open, setOpen] = useState(false);
  const LIMIT = 500;
  useEffect(() => { if (p.sel != null && ids.includes(p.sel)) setOpen(true); }, [p.sel, ids]);
  useEffect(() => {
    if (!open || p.sel == null || !ids.includes(p.sel)) return;
    document.querySelector<HTMLElement>(`.ifc-tree [data-ifc-id="${p.sel}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, p.sel, ids]);
  return (
    <li>
      <div className="tree-row">
        <button className="twisty" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? '▾' : '▸'}</button>
        <label><Check ids={ids} hidden={p.hidden} toggle={p.toggle} /><span className="mono">{type} <span className="muted meta">· {ids.length}</span></span></label>
      </div>
      {open && <ul>
        {ids.slice(0, LIMIT).map((id) => (
          <li key={id}><div className={'tree-row' + (p.sel === id ? ' sel' : '')}>
            <span className="twisty" />
            <label><input type="checkbox" checked={!p.hidden.has(id)} onChange={() => p.toggle([id], p.hidden.has(id))} /></label>
            <button className="linkish" data-ifc-id={id} tabIndex={p.sel === id ? 0 : -1} aria-current={p.sel === id ? 'true' : undefined} onClick={() => p.onPick(id)}>{p.tree.nodes[id]?.name || t('（名前なし）')}</button>
          </div></li>
        ))}
        {ids.length > LIMIT && <li className="muted">{t('ほか {0} 件（3D 画面でクリックすると選べます）', ids.length - LIMIT)}</li>}
      </ul>}
    </li>
  );
}
