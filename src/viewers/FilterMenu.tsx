import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import {
  commitValueFilter, isActiveFilter, validPred,
  type ColFilter, type Pred, type PredOp, type SortDir, type ValueCount, type ValueList,
} from './gridView';

export interface FilterMenuProps {
  col: number;
  colName: string;
  button: HTMLElement;
  current: ColFilter;
  sort: SortDir | null;
  load: (search: string) => Promise<ValueList>;
  onSort: (dir: SortDir | null) => void;
  onApply: (f: ColFilter) => void;
  onClose: () => void;
}

const NUM_OPS: PredOp[] = ['eq', 'gt', 'gte', 'lt', 'lte', 'between'];
const TEXT_OPS: PredOp[] = ['contains', 'notcontains', 'starts', 'ends', 'eq'];
function opLabel(op: PredOp): string {
  switch (op) {
    case 'eq': return t('等しい');
    case 'gt': return t('より大きい');
    case 'gte': return t('以上');
    case 'lt': return t('より小さい');
    case 'lte': return t('以下');
    case 'between': return t('範囲');
    case 'contains': return t('含む');
    case 'notcontains': return t('含まない');
    case 'starts': return t('で始まる');
    case 'ends': return t('で終わる');
    default: return op;
  }
}
const keyOf = (v: string | null) => (v == null ? '' : v);
const ITEM_H = 32;
const LIST_H = 256;

export function FunnelIcon() {
  return (
    <svg className="af-ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path fill="currentColor" d="M2.2 2.5h11.6c.5 0 .8.5.6.9L10 8.2V13c0 .3-.2.5-.4.6l-2.5 1.1c-.4.2-.8-.1-.8-.6V8.2L1.6 3.4c-.2-.4.1-.9.6-.9z" />
    </svg>
  );
}

export default function FilterMenu({ col, colName, button, current, sort, load, onSort, onApply, onClose }: FilterMenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const allRef = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxH: number } | null>(null);
  const [list, setList] = useState<ValueList | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [qUse, setQUse] = useState('');
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const seeded = useRef(false);
  const [custom, setCustom] = useState(!!validPred(current.pred));
  const [op, setOp] = useState<PredOp>(current.pred?.op ?? 'contains');
  const [arg, setArg] = useState(current.pred?.a ?? '');
  const [arg2, setArg2] = useState(current.pred?.b ?? '');
  const [top, setTop] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => { const id = setTimeout(() => setQUse(q), 180); return () => clearTimeout(id); }, [q]);
  useEffect(() => {
    let alive = true;
    setLoading(true); setErr('');
    loadRef.current(qUse).then((r) => {
      if (!alive) return;
      setList(r);
      if (!seeded.current) {
        seeded.current = true;
        const next = new Set<string>();
        if (current.values) current.values.forEach((v) => next.add(keyOf(v)));
        else {
          for (const it of r.items) {
            if (current.exclude && current.exclude.some((x) => keyOf(x) === keyOf(it.value))) continue;
            next.add(keyOf(it.value));
          }
        }
        setChecked(next);
        if (!current.pred) setOp(r.numeric ? 'gte' : 'contains');
      }
    }).catch((e) => { if (alive) setErr(String(e?.message || e)); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [qUse, current]);

  const place = () => {
    const el = menu.current; if (!el) return;
    const b = button.getBoundingClientRect();
    const mw = el.offsetWidth || 300;
    const mh = el.offsetHeight || 400;
    const pad = 8;
    let left = b.right - mw;
    if (left < pad) left = pad;
    if (left + mw > window.innerWidth - pad) left = Math.max(pad, window.innerWidth - mw - pad);
    const below = window.innerHeight - b.bottom - pad;
    const above = b.top - pad;
    const openDown = below >= 280 || below >= above;
    const maxH = Math.max(240, Math.min(520, openDown ? below : above));
    const top = openDown ? b.bottom + 4 : Math.max(pad, b.top - Math.min(mh, maxH) - 4);
    setPos({ top, left, maxH });
  };
  const didFocus = useRef(false);
  useLayoutEffect(() => {
    place();
    if (!didFocus.current) { didFocus.current = true; searchRef.current?.focus(); }
  }, [list, custom]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const inUi = (n: EventTarget | null) => !!(n && (menu.current?.contains(n as Node) || button.contains(n as Node)));
    const onDown = (e: PointerEvent) => { if (!inUi(e.target)) onClose(); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
      if (e.key === 'Enter' && !e.isComposing && inUi(e.target)) {
        const act = (e.target as HTMLElement).closest('button, select');
        if (act && (act as HTMLElement).dataset.act === 'now') return;
        e.preventDefault();
        apply();
      }
    };
    const onScroll = (e: Event) => {
      if (menu.current?.contains(e.target as Node)) return;
      const b = button.getBoundingClientRect();
      if (b.bottom < 0 || b.top > window.innerHeight || b.right < 0 || b.left > window.innerWidth) onClose();
      else place();
    };
    const onResize = () => place();
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  });

  const items = useMemo(() => list?.items ?? [], [list]);
  const visibleKeys = useMemo(() => items.map((it) => keyOf(it.value)), [items]);
  const visChecked = visibleKeys.filter((k) => checked.has(k)).length;
  const allOn = items.length > 0 && visChecked === items.length;
  const someOn = visChecked > 0 && !allOn;
  useEffect(() => { if (allRef.current) allRef.current.indeterminate = someOn; }, [someOn, allOn]);

  const toggleAll = () => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (allOn) visibleKeys.forEach((k) => next.delete(k));
      else visibleKeys.forEach((k) => next.add(k));
      return next;
    });
  };
  const toggle = (k: string) => {
    setChecked((prev) => { const next = new Set(prev); if (next.has(k)) next.delete(k); else next.add(k); return next; });
  };

  const apply = () => {
    const pred: Pred | undefined = custom ? { op, a: arg, b: op === 'between' ? arg2 : undefined } : current.pred;
    onApply(commitValueFilter({
      visible: items.map((it) => it.value),
      checked: items.filter((it) => checked.has(keyOf(it.value))).map((it) => it.value),
      capped: !!list?.capped,
      searched: !!qUse.trim(),
      pred,
    }));
  };
  const clear = () => onApply({});

  const ops = (list?.numeric ? NUM_OPS : TEXT_OPS);
  const opsShown = ops.includes(op) ? ops : [...ops, op];
  const first = Math.max(0, Math.floor(top / ITEM_H) - 4);
  const last = Math.min(items.length, first + Math.ceil(LIST_H / ITEM_H) + 8);
  const labelOf = (it: ValueCount) => (it.value == null ? t('(空白セル)') : it.value);

  const style = pos ? { top: pos.top, left: pos.left, maxHeight: pos.maxH } : { top: 0, left: -9999, visibility: 'hidden' as const };
  return createPortal(
    <div ref={menu} className="af-menu" style={style} role="dialog" aria-label={t('{0} のフィルター', colName)} data-testid="af-menu" data-col={col}>
      <button type="button" className="af-cmd" data-act="now" data-testid="af-sort-asc" onClick={() => onSort('asc')}>
        <span className="af-mark">▲</span>{t('昇順で並べ替え')}
      </button>
      <button type="button" className="af-cmd" data-act="now" data-testid="af-sort-desc" onClick={() => onSort('desc')}>
        <span className="af-mark">▼</span>{t('降順で並べ替え')}
      </button>
      {sort && (
        <button type="button" className="af-cmd" data-act="now" data-testid="af-sort-clear" onClick={() => onSort(null)}>{t('並べ替えを解除')}</button>
      )}
      <div className="af-sep" />
      <button type="button" className="af-cmd" data-act="now" data-testid="af-clear" disabled={!isActiveFilter(current)} onClick={clear}>{t('フィルターをクリア')}</button>
      <button type="button" className="af-cmd" data-testid="af-custom" aria-expanded={custom} onClick={() => setCustom((x) => !x)}>
        {list?.numeric ? t('数値フィルター') : t('テキストフィルター')}
        <span className="af-caret">{custom ? '▴' : '▾'}</span>
      </button>
      {custom && (
        <div className="af-custom">
          <label className="af-field">
            <span className="visually-hidden">{t('条件')}</span>
            <select data-testid="af-op" value={op} onChange={(e) => setOp(e.target.value as PredOp)} aria-label={t('条件')}>
              {opsShown.map((o) => <option key={o} value={o}>{opLabel(o)}</option>)}
            </select>
          </label>
          <input data-testid="af-arg" value={arg} onChange={(e) => setArg(e.target.value)} aria-label={t('値')} placeholder={t('値')} />
          {op === 'between' && (
            <>
              <span className="af-tilde">〜</span>
              <input data-testid="af-arg2" value={arg2} onChange={(e) => setArg2(e.target.value)} aria-label={t('上限')} placeholder={t('上限')} />
            </>
          )}
        </div>
      )}
      <div className="af-sep" />
      <input ref={searchRef} type="search" className="af-search" value={q} data-testid="af-search"
        placeholder={t('一覧を検索')} aria-label={t('一覧を検索')} onChange={(e) => setQ(e.target.value)} />
      {list?.capped && <p className="af-note" data-testid="af-capped">{t('値が多すぎるため先頭 {0} 種だけを示しています。検索して探してください。', list.items.length.toLocaleString())}</p>}
      {err && <p className="af-note err">{err}</p>}
      <div className="af-list" role="listbox" aria-multiselectable="true" aria-label={t('値の一覧')} data-testid="af-list">
        {loading && !list ? <div className="af-empty">{t('読み込み中')}</div> : (
          <>
            <label className="af-item all" style={{ height: ITEM_H }}>
              <input ref={allRef} type="checkbox" checked={allOn} data-testid="af-all" onChange={toggleAll} />
              <span className="af-val">{t('(すべて選択)')}</span>
            </label>
            <div className="af-virt" style={{ height: LIST_H }} onScroll={(e) => setTop(e.currentTarget.scrollTop)} data-testid="af-virt">
              <div style={{ height: Math.max(items.length * ITEM_H, items.length ? 0 : ITEM_H), position: 'relative' }}>
                {items.slice(first, last).map((it, i) => {
                  const k = keyOf(it.value);
                  const idx = first + i;
                  return (
                    <label key={k || '(blank)'} className={'af-item' + (it.value == null ? ' blank' : '')}
                      style={{ position: 'absolute', top: idx * ITEM_H, left: 0, right: 0, height: ITEM_H }}
                      data-val={it.value ?? ''} data-blank={it.value == null ? '1' : undefined} title={labelOf(it)}>
                      <input type="checkbox" checked={checked.has(k)} data-testid={`af-val-${idx}`} onChange={() => toggle(k)} />
                      <span className="af-val">{labelOf(it)}</span>
                      <span className="af-n">{it.count.toLocaleString()}</span>
                    </label>
                  );
                })}
                {!loading && items.length === 0 && <div className="af-empty">{t('該当する値がありません')}</div>}
              </div>
            </div>
          </>
        )}
      </div>
      <div className="af-actions">
        <button type="button" className="af-ok" data-testid="af-ok" onClick={apply}>OK</button>
        <button type="button" data-testid="af-cancel" onClick={onClose}>{t('キャンセル')}</button>
      </div>
    </div>,
    document.body,
  );
}
