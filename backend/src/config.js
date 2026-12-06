export function readConfig(env = process.env) {
  const portValue = env.PORT ?? '3000';
  if (!/^\d+$/.test(portValue) || Number(portValue) < 1 || Number(portValue) > 65535) {
    throw new Error('PORT must be an integer from 1 to 65535.');
  }

  const webOrigin = env.WEB_ORIGIN ?? 'http://localhost:5173';
  try {
    const url = new URL(webOrigin);
    if (webOrigin !== url.origin || !['http:', 'https:'].includes(url.protocol)) throw new Error();
    if (env.NODE_ENV === 'production' && url.protocol !== 'https:') throw new Error();
  } catch {
    throw new Error('WEB_ORIGIN must be a single HTTP(S) origin, using HTTPS in production.');
  }

  const hops = env.TRUST_PROXY_HOPS ?? '0';
  if (!/^\d$/.test(hops)) throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 9.');

  return { port: Number(portValue), webOrigin, trustProxyHops: Number(hops) };
}
