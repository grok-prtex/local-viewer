import { createContext } from 'react';
import type * as THREE from 'three';

export interface TreeLike { obj: THREE.Object3D; children: TreeLike[] }

/** 3D ビューで選んだ部品（未選択は null）。ThreeView が配り、部品ツリーが受け取ります */
export const ModelSelContext = createContext<THREE.Object3D | null>(null);

/** o が anc 自身か、その子孫か */
function isIn(o: THREE.Object3D, anc: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === anc) return true;
  return false;
}

/** 節 n（とその子孫の節）が対象 o を含むか。表示切替用の代理グループ（場面に無い）は子孫の節で判定します */
export function nodeContains(n: TreeLike, o: THREE.Object3D): boolean {
  return isIn(o, n.obj) || n.children.some((c) => nodeContains(c, o));
}

/** 対象 o を含む、いちばん深い節 */
export function deepestNode<T extends TreeLike>(n: T, o: THREE.Object3D): T | null {
  if (!nodeContains(n, o)) return null;
  for (const c of n.children) { const d = deepestNode(c as T, o); if (d) return d; }
  return n;
}
