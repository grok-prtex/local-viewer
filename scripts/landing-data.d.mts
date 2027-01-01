export interface LandingPage {
  slug: string; name: string; label: string; exts: string[]; group: string; info?: string;
  title: string; desc: string; h1: string; lead: string; can: string[]; faq: [string, string][];
}
export const LANDING: LandingPage[];
