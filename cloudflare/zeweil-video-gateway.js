const MAX_URL_LENGTH = 2048;
const MAX_REDIRECTS = 3;

const PROVIDER_HOSTS = {
  youtube: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
  vimeo: ['vimeo.com', 'player.vimeo.com'],
  dailymotion: ['dailymotion.com', 'dai.ly'],
  twitch: ['twitch.tv'],
  facebook: ['facebook.com', 'fb.watch'],
  tiktok: ['tiktok.com'],
  instagram: ['instagram.com'],
  x: ['x.com', 'twitter.com'],
  reddit: ['reddit.com', 'redd.it'],
  bilibili: ['bilibili.com', 'b23.tv'],
  rumble: ['rumble.com'],
  streamable: ['streamable.com'],
  kick: ['kick.com'],
};

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,OPTIONS',
      'access-control-allow-headers': 'content-type,range,accept',
      ...extra,
    },
  });
}

function parsePublicUrl(raw) {
  const value = String(raw || '').trim();
  if (!value || value.length > MAX_URL_LENGTH) return null;
  let url;
  try { url = new URL(value); } catch (_) { return null; }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  if (url.username || url.password) return null;
  return url;
}

function hostMatches(host, allowed) {
  return host === allowed || host.endsWith(`.${allowed}`);
}

function providerFor(url) {
  const host = url.hostname.toLowerCase();
  for (const [provider, hosts] of Object.entries(PROVIDER_HOSTS)) {
    if (hosts.some(item => hostMatches(host, item))) return provider;
  }
  return 'generic';
}

function resolveSource(url) {
  const provider = providerFor(url);
  const path = `${url.pathname}${url.search}`.toLowerCase();
  if (/\.(mp4|webm|ogg|ogv|mov|m4v)(?:$|\?)/i.test(path)) return { provider: 'direct', mode: 'native', url: url.toString() };
  if (/\.m3u8(?:$|\?)/i.test(path)) return { provider: 'hls', mode: 'hls', url: url.toString() };
  if (provider === 'youtube') return { provider, mode: 'sdk', url: url.toString(), capabilities: { play: true, pause: true, seek: true, position: true } };
  if (provider === 'vimeo' || provider === 'dailymotion') return { provider, mode: 'sdk', url: url.toString(), capabilities: { play: true, pause: true, seek: true, position: true } };
  if (provider !== 'generic') return { provider, mode: 'embed', url: url.toString(), capabilities: { play: false, pause: false, seek: false, position: false } };
  return { provider: 'generic', mode: 'embed', url: url.toString(), capabilities: { play: false, pause: false, seek: false, position: false } };
}

function isAllowedProxyHost(url, env) {
  const configured = String(env.PROXY_ALLOWED_HOSTS || '')
    .split(',')
    .map(item => item.trim().toLowerCase())
    .filter(Boolean);
  return configured.some(item => hostMatches(url.hostname.toLowerCase(), item));
}

function safeResponseHeaders(source) {
  const headers = new Headers();
  for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified', 'cache-control']) {
    const value = source.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set('access-control-allow-origin', '*');
  headers.set('access-control-expose-headers', 'content-length,content-range,accept-ranges,etag,last-modified');
  return headers;
}

async function proxyMedia(request, env) {
  const incoming = parsePublicUrl(new URL(request.url).searchParams.get('url'));
  if (!incoming || !isAllowedProxyHost(incoming, env)) return json({ error: 'proxy host is not allowed' }, 403);
  let target = incoming;
  let response;
  for (let i = 0; i <= MAX_REDIRECTS; i += 1) {
    response = await fetch(new Request(target.toString(), { method: 'GET', headers: { range: request.headers.get('range') || '' }, redirect: 'manual' }));
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const location = response.headers.get('location');
    const next = parsePublicUrl(location ? new URL(location, target).toString() : '');
    if (!next || !isAllowedProxyHost(next, env)) return json({ error: 'redirect host is not allowed' }, 403);
    target = next;
  }
  if (!response) return json({ error: 'upstream unavailable' }, 502);
  const headers = safeResponseHeaders(response);
  headers.set('access-control-allow-methods', 'GET,OPTIONS');
  return new Response(response.body, { status: response.status, headers });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return json({ ok: true });
    const url = new URL(request.url);
    if (url.pathname === '/health') return json({ ok: true, service: 'zeweil-video-gateway', proxy: 'restricted' });
    if (url.pathname === '/resolve' && request.method === 'GET') {
      const target = parsePublicUrl(url.searchParams.get('url'));
      if (!target) return json({ error: 'invalid public http(s) URL' }, 400);
      return json({ ok: true, source: resolveSource(target) });
    }
    if (url.pathname === '/proxy' && request.method === 'GET') return proxyMedia(request, env);
    return json({ error: 'not found' }, 404);
  },
};
