/** IFC ビューアの純粋なデータ処理（ワーカーと画面の両方から使い、単体テストします） */

/** 空間構造のノード。kind: 'spatial'（敷地・建物・階など）／'element'（壁・設備など形状を持つもの） */
export interface IfcNode { id: number; type: string; name: string; children: number[]; elements: number[]; }
export interface IfcTree { root: number; nodes: Record<number, IfcNode>; orphans: number[]; }

/**
 * IfcRelAggregates（全体と部分）と IfcRelContainedInSpatialStructure（階に属する要素）から木を作ります。
 * aggregates: [親, 子...] の組、contained: [空間, 要素...] の組。
 * meshIds: 形状を持つ要素。木に現れない要素は orphans に入れます。
 */
export function buildTree(
  root: number,
  aggregates: [number, number[]][],
  contained: [number, number[]][],
  info: (id: number) => { type: string; name: string },
  meshIds: Iterable<number>,
): IfcTree {
  const kids = new Map<number, number[]>();
  const els = new Map<number, number[]>();
  for (const [p, cs] of aggregates) kids.set(p, [...(kids.get(p) ?? []), ...cs]);
  for (const [p, cs] of contained) els.set(p, [...(els.get(p) ?? []), ...cs]);
  const nodes: Record<number, IfcNode> = {};
  const seen = new Set<number>();
  const visit = (id: number) => {
    if (seen.has(id)) return; seen.add(id);
    const i = info(id);
    const n: IfcNode = { id, type: i.type, name: i.name, children: [], elements: [] };
    nodes[id] = n;
    for (const c of kids.get(id) ?? []) { if (!seen.has(c)) { n.children.push(c); visit(c); } }
    for (const e of els.get(id) ?? []) { if (!seen.has(e)) { n.elements.push(e); visit(e); } }
  };
  visit(root);
  const orphans: number[] = [];
  for (const m of meshIds) if (!seen.has(m)) orphans.push(m);
  return { root, nodes, orphans };
}

/** ノードの下にある、形状を持つ要素の ID をすべて集めます（自分自身を含む） */
export function collectMeshIds(tree: IfcTree, id: number, has: (id: number) => boolean, out: number[] = []): number[] {
  const stack = [id]; const seen = new Set<number>();
  while (stack.length) {
    const x = stack.pop()!; if (seen.has(x)) continue; seen.add(x);
    if (has(x)) out.push(x);
    const n = tree.nodes[x]; if (!n) continue;
    for (const c of n.children) stack.push(c);
    for (const e of n.elements) stack.push(e);
  }
  return out;
}

/** 要素を IFC クラスごとにまとめ、件数の多い順に並べます */
export function groupByType(ids: number[], typeOf: (id: number) => string): { type: string; ids: number[] }[] {
  const m = new Map<string, number[]>();
  for (const id of ids) { const t = typeOf(id); const a = m.get(t); if (a) a.push(id); else m.set(t, [id]); }
  return [...m].map(([type, ids]) => ({ type, ids })).sort((a, b) => b.ids.length - a.ids.length || a.type.localeCompare(b.type));
}

/**
 * IFC（ISO 10303-21）の文字列エスケープを解きます。web-ifc が解いた後の値にも残る場合があるため、
 * \X2\…\X0\（UTF-16 の16進）・\X4\…\X0\（UTF-32）・\X\hh（ISO 8859-1）・\S\c（上位ビット）・''（引用符）を扱います。
 */
export function decodeIfcString(s: string): string {
  if (!s || s.indexOf('\\') < 0) return s;
  return s
    .replace(/\\X2\\([0-9A-Fa-f]*?)\\X0\\/g, (_, h: string) => {
      let o = ''; for (let i = 0; i + 4 <= h.length; i += 4) o += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return o;
    })
    .replace(/\\X4\\([0-9A-Fa-f]*?)\\X0\\/g, (_, h: string) => {
      let o = ''; for (let i = 0; i + 8 <= h.length; i += 8) o += String.fromCodePoint(parseInt(h.slice(i, i + 8), 16)); return o;
    })
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S\\(.)/g, (_, c: string) => String.fromCharCode(c.charCodeAt(0) + 128))
    .replace(/\\\\/g, '\\');
}

/** IFC の値（{ type, value } や .T. など）を表示用の文字列にします */
export function formatValue(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'object' && v !== null && 'value' in v) return formatValue((v as { value: unknown }).value);
  if (Array.isArray(v)) return v.map(formatValue).join(', ');
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(+v.toPrecision(10));
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  const s = String(v);
  if (s === 'T') return 'TRUE';
  if (s === 'F') return 'FALSE';
  if (s === 'U') return 'UNKNOWN';
  return decodeIfcString(s);
}

/** IFC クラス名（IFCWALLSTANDARDCASE など大文字）を読みやすい表記に。対応表にあればそれを使います */
export function prettyType(raw: string, known?: Map<string, string>): string {
  const k = known?.get(raw.toUpperCase()); if (k) return k;
  if (/^IFC/.test(raw) && raw === raw.toUpperCase()) return 'Ifc' + raw.slice(3, 4) + raw.slice(4).toLowerCase();
  return raw;
}

/** 2 点間の距離をメートル単位の数値から「1,234 mm（1.234 m）」の形にします */
export function formatDistance(m: number): string {
  const mm = m * 1000;
  const mmStr = mm >= 100 ? Math.round(mm).toLocaleString('en-US') : mm.toFixed(1);
  return `${mmStr} mm（${m.toFixed(3)} m）`;
}
