// 対応している形式の数（src/detect.ts で ready: true の形式）と、形式ごとの入口ページで「ほかに開ける形式」の数を数えます
import { readFileSync } from 'node:fs';
export const FORMATS = readFileSync(new URL('../src/detect.ts', import.meta.url), 'utf8').split('\n')
  .filter((line) => line.includes('ready: true') && line.includes('label:'))
  .map((line) => ({ label: (line.match(/label: '([^']+)'/) ?? [])[1], exts: [...((line.match(/exts: \[([^\]]*)\]/) ?? [])[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1]) }))
  .filter((f) => f.label);
export const FORMAT_COUNT = FORMATS.length;
/** その入口ページが受け持つ形式を除いた、ほかに開ける形式の数 */
export function otherFormatCount(exts) {
  const own = new Set(exts.map((x) => x.toLowerCase()));
  return FORMATS.filter((f) => !f.exts.some((x) => own.has(x))).length;
}
export function alsoText(name, exts) {
  return name + ' のほか、PDF・STEP・DXF など ' + otherFormatCount(exts) + ' 種類の形式もこのまま開けます。';
}
