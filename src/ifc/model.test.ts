import { describe, it, expect } from 'vitest';
import { buildTree, collectMeshIds, groupByType, decodeIfcString, formatValue, prettyType, formatDistance } from './model';

describe('IFC model helpers', () => {
  it('decodes IFC string escapes (Japanese \\X2\\, latin-1 \\X\\, \\S\\)', () => {
    expect(decodeIfcString('RC\\X2\\5E81820E30B530F330D730EB30E230C730EB\\X0\\_A')).toBe('RC庁舎サンプルモデル_A');
    expect(decodeIfcString('Caf\\X\\E9')).toBe('Café');
    expect(decodeIfcString('\\S\\i')).toBe('é');
    expect(decodeIfcString('\\X4\\0001F600\\X0\\')).toBe('😀');
    expect(decodeIfcString('plain')).toBe('plain');
  });
  it('formats values', () => {
    expect(formatValue({ type: 2, value: 'T' })).toBe('TRUE');
    expect(formatValue({ value: 0.30000000000000004 })).toBe('0.3');
    expect(formatValue(12)).toBe('12');
    expect(formatValue({ value: '\\X2\\58C1\\X0\\' })).toBe('壁');
    expect(formatValue(null)).toBe('');
  });
  it('pretty prints type names', () => {
    expect(prettyType('IFCWALL')).toBe('IfcWall');
    expect(prettyType('IFCWALLSTANDARDCASE', new Map([['IFCWALLSTANDARDCASE', 'IfcWallStandardCase']]))).toBe('IfcWallStandardCase');
  });
  it('builds a spatial tree with elements and orphans', () => {
    const info = (id: number) => ({ type: id < 10 ? 'IfcBuildingStorey' : 'IfcWall', name: 'n' + id });
    const t = buildTree(1, [[1, [2]], [2, [3, 4]], [20, [21, 22]]], [[3, [10, 11, 20]], [4, [12]]], info, [10, 11, 12, 21, 22, 99]);
    expect(t.nodes[1].children).toEqual([2]);
    expect(t.nodes[3].elements).toEqual([10, 11, 20]);
    expect(t.nodes[20].children).toEqual([21, 22]);
    expect(t.orphans).toEqual([99]);
    const has = (id: number) => [10, 11, 12, 21, 22].includes(id);
    expect(collectMeshIds(t, 3, has).sort()).toEqual([10, 11, 21, 22]);
    expect(collectMeshIds(t, 1, has).length).toBe(5);
  });
  it('does not loop on cyclic relations', () => {
    const t = buildTree(1, [[1, [2]], [2, [1]]], [], () => ({ type: 'X', name: '' }), []);
    expect(Object.keys(t.nodes).length).toBe(2);
  });
  it('groups by type, largest first', () => {
    expect(groupByType([1, 2, 3], (i) => (i === 1 ? 'A' : 'B'))).toEqual([{ type: 'B', ids: [2, 3] }, { type: 'A', ids: [1] }]);
  });
  it('formats distances', () => {
    expect(formatDistance(1.2346)).toBe('1,235 mm（1.235 m）');
    expect(formatDistance(0.0123)).toBe('12.3 mm（0.012 m）');
  });
});
