import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import type * as THREE from 'three';
import { t } from '../i18n';
import { ModelSelContext, deepestNode, nodeContains } from './modelTreeSel';

export interface TreeNode { name: string; obj: THREE.Object3D; children: TreeNode[]; }

function count(n: TreeNode): number { return n.children.length ? n.children.reduce((a, c) => a + count(c), 0) : 1; }

function Item({ n, depth, sel }: { n: TreeNode; depth: number; sel: TreeNode | null }) {
  const [open, setOpen] = useState(depth < 1);
  const [vis, setVis] = useState(n.obj.visible);
  const row = useRef<HTMLDivElement>(null);
  const isSel = sel === n;
  // 選んだ部品が折りたたまれた中にあるときは、親を開きます
  const holdsSel = !!sel && !isSel && nodeContains(n, sel.obj);
  useEffect(() => { if (holdsSel) setOpen(true); }, [holdsSel, sel]);
  // 選んだ部品をツリーの見える位置へ（親が開いた次の描画で行ができます）
  useEffect(() => { if (isSel) row.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [isSel, sel]);
  return (
    <li>
      <div ref={row} className={'tree-row' + (isSel ? ' sel' : '')} aria-current={isSel ? 'true' : undefined} data-selected={isSel ? 'true' : undefined}>
        {n.children.length ? <button className="twisty" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? t('閉じる') : t('開く')}>{open ? '▾' : '▸'}</button> : <span className="twisty" />}
        <label>
          <input type="checkbox" checked={vis} onChange={() => { n.obj.visible = !vis; setVis(!vis); }} />
          <span>{n.name}</span>
        </label>
      </div>
      {open && n.children.length > 0 && <ul>{n.children.slice(0, 500).map((c, i) => <Item key={i} n={c} depth={depth + 1} sel={sel} />)}</ul>}
    </li>
  );
}

export default function ModelTree({ root }: { root: TreeNode }) {
  const picked = useContext(ModelSelContext);
  const sel = useMemo(() => (picked ? deepestNode(root, picked) : null), [root, picked]);
  return (
    <aside className="tree" data-testid="model-tree">
      <div className="label mono">{t('部品')} · {count(root)}</div>
      <ul><Item n={root} depth={0} sel={sel} /></ul>
    </aside>
  );
}
