import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { detectFormat, FORMATS } from './detect';
const fx = (n: string) => new Uint8Array(readFileSync(new URL('../tests/fixtures/' + n, import.meta.url)));
const enc = (s: string) => new TextEncoder().encode(s);

describe('BIM の判定', () => {
  it('IFC（拡張子・中身）', () => {
    expect(detectFormat('sample-ifc4.ifc', fx('bim/sample-ifc4.ifc'))).toBe('ifc');
    expect(detectFormat('model.txt', fx('bim/sample-ifc4.ifc'))).toBe('ifc');
    expect(detectFormat('sample-ifc4.ifczip', fx('bim/sample-ifc4.ifczip'))).toBe('ifc');
    expect(detectFormat('A.IFC', enc("ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC2X3'));"))).toBe('ifc');
  });
  it('STEP（CAD）は IFC と取り違えない', () => {
    expect(detectFormat('sample.step', fx('sample.step'))).toBe('step');
  });
  it('Revit / Archicad の独自形式は案内を出す形式として判定', () => {
    for (const e of ['rvt', 'rfa', 'rte', 'rft', 'pln', 'pla', 'gsm', 'tpl']) expect(detectFormat('x.' + e, fx('bim/sample.rvt'))).toBe('bimnative');
  });
  it('形式一覧に IFC がある', () => {
    expect(FORMATS.some((f) => f.kind === 'ifc' && f.exts.includes('ifczip'))).toBe(true);
  });
});
