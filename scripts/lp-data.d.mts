export interface LpPage { slug: string; name: string; exts: string[]; group: string; trouble?: [string, string][]; articles?: [string, string][]; [k: string]: unknown }
export const PAGES: LpPage[];
