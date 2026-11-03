/// <reference lib="webworker" />
/**
 * IFC を web-ifc（WebAssembly）で読み、要素ごとに世界座標へ変換した三角形と、空間構造・属性を返すワーカー。
 * 通信はしません（WASM は同じサイトの /vendor/web-ifc/ から読みます）。
 */
import * as W from 'web-ifc';
import { buildTree, formatValue, decodeIfcString } from './model';

const api = new W.IfcAPI();
let ready: Promise<void> | null = null;
let model = -1;
const typeNames = new Map<number, string>();
let classOf = new Map<number, { system: string; code: string; name: string }[]>();
let units: Record<string, string> = {};

function init() {
  if (!ready) {
    api.SetWasmPath('/vendor/web-ifc/', true);
    ready = api.Init().then(() => api.SetLogLevel(W.LogLevel.LOG_LEVEL_OFF));
  }
  return ready;
}

/** 伸びる型付き配列（要素数が分からないまま追記します） */
class Grow<T extends Float32Array | Uint32Array | Uint8Array | Int16Array | Int32Array> {
  n = 0;
  constructor(public a: T, private make: (n: number) => T) {}
  reserve(k: number) {
    if (this.n + k <= this.a.length) return;
    let cap = this.a.length * 2; while (cap < this.n + k) cap *= 2;
    const b = this.make(cap); b.set(this.a.subarray(0, this.n) as never); this.a = b;
  }
  view(): T { return this.a.slice(0, this.n) as T; }
}

interface Batch { pos: Grow<Float32Array>; nrm: Grow<Int16Array>; col: Grow<Uint8Array>; idx: Grow<Uint32Array>; table: Grow<Int32Array>; }
const newBatch = (): Batch => ({
  pos: new Grow(new Float32Array(1 << 16), (n) => new Float32Array(n)),
  nrm: new Grow(new Int16Array(1 << 16), (n) => new Int16Array(n)),
  col: new Grow(new Uint8Array(1 << 16), (n) => new Uint8Array(n)),
  idx: new Grow(new Uint32Array(1 << 16), (n) => new Uint32Array(n)),
  table: new Grow(new Int32Array(1 << 10), (n) => new Int32Array(n)),
});

/** IFC の色は sRGB。three.js は頂点色を線形で扱うため変換して 8bit に詰めます（要素ごとに単色なので段差は出ません） */
const lin8 = (v: number) => { const x = Math.min(1, Math.max(0, v)); return Math.round((x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4) * 255); };
const post = (m: unknown, tr: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, tr);

function str(v: unknown): string { return v == null ? '' : formatValue(v); }

function readUnits() {
  units = {};
  try {
    const ids = api.GetLineIDsWithType(model, W.IFCSIUNIT);
    for (let i = 0; i < ids.size(); i++) {
      const u = api.GetLine(model, ids.get(i));
      const kind = str(u.UnitType); const p = str(u.Prefix); const n = str(u.Name);
      const pre = p === 'MILLI' ? 'm' : p === 'CENTI' ? 'c' : p === 'KILO' ? 'k' : '';
      const base = n === 'METRE' ? 'm' : n === 'SQUARE_METRE' ? 'm²' : n === 'CUBIC_METRE' ? 'm³' : n === 'GRAM' ? 'g' : '';
      if (kind && base && !units[kind]) units[kind] = pre + base;
    }
  } catch { /* 単位がなくても表示はできます */ }
}

function readClassifications() {
  classOf = new Map();
  try {
    const ids = api.GetLineIDsWithType(model, W.IFCRELASSOCIATESCLASSIFICATION);
    for (let i = 0; i < ids.size(); i++) {
      const r = api.GetLine(model, ids.get(i));
      const ref = r.RelatingClassification?.value ? api.GetLine(model, r.RelatingClassification.value) : null;
      if (!ref) continue;
      let system = '';
      const src = ref.ReferencedSource?.value; if (src) { try { system = str(api.GetLine(model, src).Name); } catch { /* */ } }
      const c = { system: system || str(ref.Source), code: str(ref.Identification ?? ref.ItemReference), name: str(ref.Name) };
      for (const o of r.RelatedObjects ?? []) { const id = o.value; const a = classOf.get(id); if (a) a.push(c); else classOf.set(id, [c]); }
    }
  } catch { /* */ }
}

function relPairs(type: number, parentKey: string, childKey: string): [number, number[]][] {
  const out: [number, number[]][] = [];
  const ids = api.GetLineIDsWithType(model, type);
  for (let i = 0; i < ids.size(); i++) {
    const r = api.GetLine(model, ids.get(i));
    const p = r[parentKey]?.value; const cs = (r[childKey] ?? []).map((c: { value: number }) => c.value);
    if (p) out.push([p, cs]);
  }
  return out;
}

async function open(buf: ArrayBuffer) {
  await init();
  post({ type: 'progress', stage: '解析中' });
  const data = new Uint8Array(buf);
  model = api.OpenModel(data, { COORDINATE_TO_ORIGIN: true });
  if (model < 0) throw new Error('open-failed');
  const schema = api.GetModelSchema(model);
  for (const t of api.GetAllTypesOfModel(model)) typeNames.set(t.typeID, t.typeName);
  const geomTypes = api.GetAllTypesOfModel(model).filter((t) => (api.IsIfcElement(t.typeID) || t.typeID === W.IFCSPACE) && t.typeID !== W.IFCOPENINGELEMENT);
  let total = 0; for (const t of geomTypes) total += api.GetLineIDsWithType(model, t.typeID).size();
  const opaque = newBatch(); const trans = newBatch();
  const meshType = new Map<number, number>();
  let done = 0; let skipped = 0; let lastPost = 0;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const seen = new Set<number>();
  const onMesh = (m: W.FlatMesh) => {
    const id = m.expressID; if (seen.has(id)) return; seen.add(id);
    const n = m.geometries.size();
    const parts: { b: Batch; v0: number; i0: number }[] = [];
    const start = (b: Batch) => { let p = parts.find((x) => x.b === b); if (!p) { p = { b, v0: b.pos.n / 3, i0: b.idx.n }; parts.push(p); } return p; };
    for (let gi = 0; gi < n; gi++) {
      const pg = m.geometries.get(gi);
      const geo = api.GetGeometry(model, pg.geometryExpressID);
      const vd = api.GetVertexArray(geo.GetVertexData(), geo.GetVertexDataSize());
      const id3 = api.GetIndexArray(geo.GetIndexData(), geo.GetIndexDataSize());
      const c = pg.color; const b = c.w < 0.99 ? trans : opaque;
      const p = start(b);
      const T = pg.flatTransformation;
      const nv = vd.length / 6; const base = b.pos.n / 3 - p.v0;
      b.pos.reserve(nv * 3); b.nrm.reserve(nv * 3); b.col.reserve(nv * 4); b.idx.reserve(id3.length);
      const P = b.pos.a, N = b.nrm.a, C = b.col.a, I = b.idx.a;
      const r = lin8(c.x), g = lin8(c.y), bl = lin8(c.z), al = Math.round(Math.max(0.12, c.w) * 255);
      for (let v = 0; v < nv; v++) {
        const x = vd[v * 6], y = vd[v * 6 + 1], z = vd[v * 6 + 2];
        const nx = vd[v * 6 + 3], ny = vd[v * 6 + 4], nz = vd[v * 6 + 5];
        const wx = T[0] * x + T[4] * y + T[8] * z + T[12];
        const wy = T[1] * x + T[5] * y + T[9] * z + T[13];
        const wz = T[2] * x + T[6] * y + T[10] * z + T[14];
        let ox = T[0] * nx + T[4] * ny + T[8] * nz, oy = T[1] * nx + T[5] * ny + T[9] * nz, oz = T[2] * nx + T[6] * ny + T[10] * nz;
        const l = Math.hypot(ox, oy, oz) || 1; ox /= l; oy /= l; oz /= l;
        const k = b.pos.n; P[k] = wx; P[k + 1] = wy; P[k + 2] = wz; b.pos.n += 3;
        N[k] = ox * 32767; N[k + 1] = oy * 32767; N[k + 2] = oz * 32767; b.nrm.n += 3;
        const q = b.col.n; C[q] = r; C[q + 1] = g; C[q + 2] = bl; C[q + 3] = al; b.col.n += 4;
        if (wx < min[0]) min[0] = wx; if (wy < min[1]) min[1] = wy; if (wz < min[2]) min[2] = wz;
        if (wx > max[0]) max[0] = wx; if (wy > max[1]) max[1] = wy; if (wz > max[2]) max[2] = wz;
      }
      for (let i = 0; i < id3.length; i++) I[b.idx.n + i] = id3[i] + base;
      b.idx.n += id3.length;
      geo.delete();
    }
    for (const p of parts) {
      const vc = p.b.pos.n / 3 - p.v0, ic = p.b.idx.n - p.i0;
      if (!ic) continue;
      p.b.table.reserve(5); const t = p.b.table.a, k = p.b.table.n;
      t[k] = id; t[k + 1] = p.v0; t[k + 2] = vc; t[k + 3] = p.i0; t[k + 4] = ic; p.b.table.n += 5;
      meshType.set(id, api.GetLineType(model, id));
    }
    done++;
    const now = performance.now();
    if (now - lastPost > 200) { lastPost = now; post({ type: 'progress', stage: '形状変換中', pct: (done / Math.max(total, 1)) * 100 }); }
  };
  // web-ifc 0.0.78 のブラウザ用 WASM は StreamMeshes の引数が 3 つで、JS 側が 4 つ渡すと必ず失敗するため、合う方で呼びます
  let direct = false;
  const streamIds = (ids: number[]) => {
    if (direct) return (api as unknown as { wasmModule: { StreamMeshes: (m: number, i: number[], cb: (m: W.FlatMesh) => void) => void } }).wasmModule.StreamMeshes(model, ids, onMesh);
    try { api.StreamMeshes(model, ids, onMesh); }
    catch (e) { if (/expected 3/.test(String((e as Error)?.message))) { direct = true; streamIds(ids); } else throw e; }
  };
  for (const t of geomTypes) {
    try { api.StreamAllMeshesWithTypes(model, [t.typeID], onMesh); }
    catch {
      // 一部の要素で形状計算が失敗すると、その種類がまとめて止まります。要素を半分ずつに分けて、描ける要素だけ取り出します
      const ids = api.GetLineIDsWithType(model, t.typeID); const rest: number[] = [];
      for (let i = 0; i < ids.size(); i++) { const x = ids.get(i); if (!seen.has(x)) rest.push(x); }
      const rec = (a: number[]) => {
        const left = a.filter((x) => !seen.has(x)); if (!left.length) return;
        try { streamIds(left); }
        catch { if (left.length === 1) { skipped++; seen.add(left[0]); return; } const h = left.length >> 1; rec(left.slice(0, h)); rec(left.slice(h)); }
      };
      rec(rest);
    }
  }
  post({ type: 'progress', stage: '描画中' });
  // 空間構造（プロジェクト → 敷地 → 建物 → 階 → 要素）
  const projIds = api.GetLineIDsWithType(model, W.IFCPROJECT);
  const root = projIds.size() ? projIds.get(0) : 0;
  const info = (id: number) => {
    try { const l = api.GetLine(model, id); return { type: typeNames.get(l.type) ?? String(l.type), name: decodeIfcString(str(l.Name) || str(l.LongName)) }; }
    catch { return { type: '?', name: '' }; }
  };
  const tree = buildTree(root, relPairs(W.IFCRELAGGREGATES, 'RelatingObject', 'RelatedObjects'), relPairs(W.IFCRELCONTAINEDINSPATIALSTRUCTURE, 'RelatingStructure', 'RelatedElements'), info, meshType.keys());
  for (const o of tree.orphans) tree.nodes[o] = { id: o, ...info(o), children: [], elements: [] };
  readUnits(); readClassifications();
  const out = (b: Batch) => ({ pos: b.pos.view(), nrm: b.nrm.view(), col: b.col.view(), idx: b.idx.view(), table: b.table.view() });
  const o = out(opaque), tr = out(trans);
  const header = (() => { try { const h = api.GetHeaderLine(model, W.FILE_NAME); return { app: str(h?.arguments?.[5]), org: str(h?.arguments?.[4]?.[0]) }; } catch { return { app: '', org: '' }; } })();
  post({
    type: 'done', schema, skipped, elements: meshType.size, tree, box: [min, max], header, units,
    opaque: o, trans: tr,
  }, [o.pos.buffer, o.nrm.buffer, o.col.buffer, o.idx.buffer, o.table.buffer, tr.pos.buffer, tr.nrm.buffer, tr.col.buffer, tr.idx.buffer, tr.table.buffer]);
}

interface Row { k: string; v: string; }
interface Section { title: string; kind: 'attr' | 'pset' | 'qto' | 'type' | 'class' | 'material'; rows: Row[]; }

const QTY_UNIT: Record<string, string> = { IFCQUANTITYLENGTH: 'LENGTHUNIT', IFCQUANTITYAREA: 'AREAUNIT', IFCQUANTITYVOLUME: 'VOLUMEUNIT', IFCQUANTITYWEIGHT: 'MASSUNIT' };

function psetRows(ps: { HasProperties?: unknown[]; Quantities?: unknown[] }): Row[] {
  const rows: Row[] = [];
  for (const p of (ps.HasProperties ?? []) as Record<string, unknown>[]) {
    if (!p) continue;
    const name = str(p.Name);
    let v = '';
    if ('NominalValue' in p) v = str(p.NominalValue);
    else if ('EnumerationValues' in p) v = str(p.EnumerationValues);
    else if ('ListValues' in p) v = str(p.ListValues);
    else if ('LowerBoundValue' in p || 'UpperBoundValue' in p) v = `${str(p.LowerBoundValue)} – ${str(p.UpperBoundValue)}`;
    else if ('HasProperties' in p) v = psetRows(p as never).map((r) => `${r.k}=${r.v}`).join('; ');
    const unit = p.Unit && typeof p.Unit === 'object' && 'value' in (p.Unit as object) ? '' : '';
    rows.push({ k: name, v: v + unit });
  }
  for (const q of (ps.Quantities ?? []) as Record<string, unknown>[]) {
    if (!q) continue;
    const val = q.LengthValue ?? q.AreaValue ?? q.VolumeValue ?? q.CountValue ?? q.WeightValue ?? q.TimeValue;
    const tn = typeNames.get(q.type as number)?.toUpperCase() ?? '';
    const u = QTY_UNIT[tn] ? units[QTY_UNIT[tn]] ?? '' : '';
    rows.push({ k: str(q.Name), v: str(val) + (u ? ' ' + u : '') });
  }
  return rows;
}

async function props(id: number): Promise<Section[]> {
  const l = api.GetLine(model, id);
  const sec: Section[] = [];
  const attr: Row[] = [{ k: 'Class', v: typeNames.get(l.type) ?? '' }];
  for (const k of ['GlobalId', 'Name', 'Description', 'ObjectType', 'Tag', 'PredefinedType', 'LongName', 'Elevation']) if (l[k] != null && str(l[k]) !== '') attr.push({ k, v: str(l[k]) });
  attr.push({ k: 'ExpressID', v: String(id) });
  sec.push({ title: '基本情報', kind: 'attr', rows: attr });
  try {
    const types = await api.properties.getTypeProperties(model, id, true);
    for (const ty of types) {
      sec.push({ title: `${typeNames.get(ty.type) ?? 'Type'}: ${str(ty.Name)}`, kind: 'type', rows: [{ k: 'Name', v: str(ty.Name) }, ...(ty.PredefinedType ? [{ k: 'PredefinedType', v: str(ty.PredefinedType) }] : []), ...(ty.GlobalId ? [{ k: 'GlobalId', v: str(ty.GlobalId) }] : [])] });
      for (const ps of ty.HasPropertySets ?? []) if (ps && (ps.HasProperties || ps.Quantities)) sec.push({ title: `${str(ps.Name)}（${str(ty.Name)}）`, kind: ps.Quantities ? 'qto' : 'pset', rows: psetRows(ps) });
    }
  } catch { /* 型がない要素もあります */ }
  try {
    const sets = await api.properties.getPropertySets(model, id, true);
    for (const ps of sets) if (ps) sec.push({ title: str(ps.Name) || (ps.Quantities ? 'Quantities' : 'Properties'), kind: ps.Quantities ? 'qto' : 'pset', rows: psetRows(ps) });
  } catch { /* */ }
  try {
    // web-ifc は includeTypeMaterials=true のときタイプ側だけを返すため、要素自身とタイプの両方を取ります
    const mats = [...await api.properties.getMaterialsProperties(model, id, true, false), ...await api.properties.getMaterialsProperties(model, id, true, true)];
    const rows: Row[] = [];
    const walk = (m: Record<string, unknown> | null, depth = 0) => {
      if (!m || depth > 4) return;
      if ('LayerThickness' in m) {
        const mat = m.Material as Record<string, unknown> | null;
        rows.push({ k: typeNames.get(m.type as number) ?? 'MaterialLayer', v: (str(m.Name) || str(mat?.Name) || '—') + ' / ' + str(m.LayerThickness) });
        return;
      }
      if (m.Name != null && !('ForLayerSet' in m) && !('MaterialLayers' in m)) rows.push({ k: typeNames.get(m.type as number) ?? 'Material', v: str(m.Name) + ('LayerThickness' in m ? ` / ${str(m.LayerThickness)}` : '') });
      for (const k of ['Materials', 'MaterialLayers', 'MaterialConstituents', 'MaterialProfiles']) for (const x of (m[k] as Record<string, unknown>[] | undefined) ?? []) walk(x, depth + 1);
      for (const k of ['Material', 'ForLayerSet', 'ForProfileSet']) if (m[k] && typeof m[k] === 'object') walk(m[k] as Record<string, unknown>, depth + 1);
    };
    for (const m of mats) walk(m);
    if (rows.length) sec.push({ title: 'マテリアル', kind: 'material', rows });
  } catch { /* */ }
  const cl = classOf.get(id);
  if (cl?.length) sec.push({ title: '分類', kind: 'class', rows: cl.map((c) => ({ k: c.system || 'Classification', v: [c.code, c.name].filter(Boolean).join(' ') })) });
  return sec;
}

self.onmessage = async (e: MessageEvent) => {
  const d = e.data;
  try {
    if (d.type === 'warm') { await init(); return; }
    if (d.type === 'open') { await open(d.buffer); return; }
    if (d.type === 'props') { post({ type: 'props', id: d.id, sections: await props(d.id) }); return; }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const memory = err instanceof RangeError || /memory|alloc|out of bounds|OOM/i.test(msg) || (typeof WebAssembly !== 'undefined' && err instanceof WebAssembly.RuntimeError && /unreachable|memory/i.test(msg));
    post({ type: 'error', id: d.id, error: memory ? 'memory' : msg || 'failed', req: d.type });
  }
};
