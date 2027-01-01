import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { deepestNode, nodeContains } from './modelTreeSel';
import type { TreeNode } from './ModelTree';

const node = (name: string, obj: THREE.Object3D, children: TreeNode[] = []): TreeNode => ({ name, obj, children });

describe('部品ツリーと 3D 選択の対応', () => {
  it('普通: クリックしたメッシュに対応する節を返す', () => {
    const root = new THREE.Group(); const a = new THREE.Mesh(); const b = new THREE.Mesh(); root.add(a, b);
    const t = node('root', root, [node('a', a), node('b', b)]);
    expect(deepestNode(t, b)?.name).toBe('b');
  });
  it('例外: 節の操作対象が表示切替用の代理グループ（場面に無い）でも、子孫の節から見つける', () => {
    const asm = new THREE.Group(); const m1 = new THREE.Mesh(); const m2 = new THREE.Mesh(); asm.add(m1, m2);
    const proxy = new THREE.Group(); // PRC のツリーで使う、場面に入れない代理
    const sub = node('sub', proxy, [node('m1', m1), node('m2', m2)]);
    const t = node('root', asm, [sub]);
    expect(deepestNode(t, m2)?.name).toBe('m2');
    expect(nodeContains(sub, m1)).toBe(true);
  });
  it('メッシュが節のグループの中にあるときは、そのグループの節を返す', () => {
    const root = new THREE.Group(); const part = new THREE.Group(); const m = new THREE.Mesh(); part.add(m); root.add(part);
    const t = node('root', root, [node('part', part)]);
    expect(deepestNode(t, m)?.name).toBe('part');
  });
  it('ツリーに無いものは null', () => {
    const root = new THREE.Group(); const other = new THREE.Mesh();
    expect(deepestNode(node('root', root), other)).toBeNull();
  });
});
