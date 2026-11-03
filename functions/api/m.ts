/**
 * 匿名の利用統計を GA4 Measurement Protocol へ転送します（Cloudflare Pages Functions）。
 * ブラウザは同じサイトの /api/m にだけ送り、ここで許可リストに合う値だけを残してから Google に送ります。
 * - 送らないもの: ファイル名・ファイルの中身・IP アドレス・URL のクエリ
 * - ?debug=1 は GA4 の検証用エンドポイント（/debug/mp/collect）に送り、検証結果を返します（集計には入りません）
 * 秘密の値（GA4_API_SECRET）は Cloudflare のシークレットに置き、コードやリポジトリには入れません。
 */
interface Env { GA4_API_SECRET?: string; GA4_MEASUREMENT_ID?: string }
interface Ctx { request: Request; env: Env; waitUntil(p: Promise<unknown>): void }

const MEASUREMENT_ID = 'G-XVSS8Z5RLP';
const ORIGINS = new Set(['https://view.a-ef.com']);
const EXT = /^[a-z0-9]{1,8}$/;
const KIND = /^[a-z0-9]{1,16}$/;
const PATH = /^\/[a-z0-9\-_/.]{0,80}$/i;
const HOSTNAME = /^[a-z0-9.-]{1,100}$/i;
const SIZE = ['0', 'lt100k', '100k-1m', '1-10m', '10-100m', '100m-1g', 'ge1g'];
const LOAD = ['lt0.5s', '0.5-1s', '1-3s', '3-10s', '10-30s', 'ge30s'];
const RESULT = ['ok', 'fail', 'empty', 'timeout', 'closed'];
const VIA = ['picker', 'drop', 'picker_multi', 'drop_multi', 'child', 'restore'];
const FEATURE = ['clear', 'back', 'theme_auto', 'theme_light', 'theme_dark', 'lang_ja', 'lang_en'];

type Check = (v: unknown) => boolean;
const re = (r: RegExp): Check => (v) => typeof v === 'string' && r.test(v);
const oneOf = (a: string[]): Check => (v) => typeof v === 'string' && a.includes(v);
const int = (max: number): Check => (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;
const COMMON: Record<string, Check> = { session_id: int(4_102_444_800), engagement_time_msec: int(600_000) };
const EVENTS: Record<string, Record<string, Check>> = {
  page_view: { page_path: re(PATH), page_referrer: re(HOSTNAME) },
  file_open: { file_ext: re(EXT), file_kind: re(KIND), size_bucket: oneOf(SIZE), load_bucket: oneOf(LOAD), result: oneOf(RESULT), open_via: oneOf(VIA) },
  feature_use: { feature: oneOf(FEATURE) },
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

export const onRequest = async ({ request, env, waitUntil }: Ctx): Promise<Response> => {
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  // 同じサイトからの送信だけ受け付けます
  const sameSite = origin === url.origin || (origin !== null && ORIGINS.has(origin));
  if (!sameSite) return json({ error: 'origin' }, 403);
  const secret = env.GA4_API_SECRET;
  if (!secret) return json({ error: 'not configured' }, 503);
  const text = await request.text();
  if (text.length > 4096) return json({ error: 'too large' }, 413);
  let input: { cid?: unknown; lang?: unknown; mobile?: unknown; events?: unknown };
  try { input = JSON.parse(text); } catch { return json({ error: 'json' }, 400); }
  if (typeof input.cid !== 'string' || !/^\d{1,10}\.\d{1,10}$/.test(input.cid)) return json({ error: 'cid' }, 400);
  if (!Array.isArray(input.events) || input.events.length < 1 || input.events.length > 5) return json({ error: 'events' }, 400);

  const events = [];
  for (const e of input.events as { name?: unknown; params?: Record<string, unknown> }[]) {
    const spec = typeof e?.name === 'string' ? EVENTS[e.name] : undefined;
    if (!spec) continue;
    const params: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(e.params ?? {})) {
      const ok = spec[k] ?? COMMON[k];
      if (ok && ok(v)) params[k] = v as string | number;
    }
    if (e.name === 'page_view' && params.page_path) params.page_location = 'https://view.a-ef.com' + params.page_path;
    if (params.page_referrer) params.page_referrer = `https://${params.page_referrer}/`;
    events.push({ name: e.name as string, params });
  }
  if (!events.length) return json({ error: 'no events' }, 400);

  const cf = (request as Request & { cf?: { country?: string } }).cf;
  const payload: Record<string, unknown> = { client_id: input.cid, non_personalized_ads: true, events };
  // 地域は国だけ（IP アドレスは送りません）
  if (cf?.country && /^[A-Z]{2}$/.test(cf.country)) payload.user_location = { country_id: cf.country };
  const lang = typeof input.lang === 'string' && /^[a-zA-Z-]{2,5}$/.test(input.lang) ? input.lang : undefined;
  payload.device = { category: input.mobile === 1 ? 'mobile' : 'desktop', ...(lang ? { language: lang } : {}) };

  const id = env.GA4_MEASUREMENT_ID ?? MEASUREMENT_ID;
  const debug = url.searchParams.get('debug') === '1';
  const ga = `https://www.google-analytics.com/${debug ? 'debug/mp' : 'mp'}/collect?measurement_id=${encodeURIComponent(id)}&api_secret=${encodeURIComponent(secret)}`;
  const send = fetch(ga, { method: 'POST', body: JSON.stringify(payload), headers: { 'content-type': 'application/json' } });
  if (debug) {
    const r = await send;
    return json({ status: r.status, sent: payload, validation: await r.json().catch(() => null) });
  }
  waitUntil(send.catch(() => undefined));
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
};

