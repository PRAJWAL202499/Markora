import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const oauthScope = 'files.content.write';
const tokenEndpoint = 'https://api.dropboxapi.com/oauth2/token';
const dropboxTimeout = 5000;

export class DropboxError extends Error {}

export function dropboxConfig(env, webOrigin) {
  const { DROPBOX_APP_KEY: appKey, DROPBOX_APP_SECRET: appSecret, DROPBOX_REDIRECT_URI: redirectUri,
    DROPBOX_SETTINGS_URL: settingsUrl, DROPBOX_TOKEN_KEY: tokenKey } = env;
  const values = [appKey, appSecret, redirectUri, settingsUrl, tokenKey];
  if (!values.some(Boolean)) return undefined;
  if (values.some((value) => !value)) throw new Error('Configure all five DROPBOX_* settings together.');

  function target(value, label) {
    const url = URL.canParse(value) ? new URL(value) : null;
    if (!url || url.username || url.password || url.search || url.hash
        || (url.protocol !== 'https:' && !(env.NODE_ENV !== 'production'
          && url.protocol === 'http:' && url.hostname === 'localhost'))) {
      throw new Error(label + ' must be an HTTPS URL or HTTP localhost in development.');
    }
    return url;
  }
  if (target(redirectUri, 'DROPBOX_REDIRECT_URI').pathname !== '/api/v1/dropbox/callback') {
    throw new Error('DROPBOX_REDIRECT_URI must use /api/v1/dropbox/callback.');
  }
  if (target(settingsUrl, 'DROPBOX_SETTINGS_URL').origin !== webOrigin) {
    throw new Error('DROPBOX_SETTINGS_URL must use WEB_ORIGIN.');
  }
  const key = Buffer.from(tokenKey, 'base64url');
  if (key.length !== 32 || key.toString('base64url') !== tokenKey) {
    throw new Error('DROPBOX_TOKEN_KEY must encode 32 bytes as unpadded Base64url.');
  }
  return { appKey, appSecret, redirectUri, settingsUrl, key };
}

export function createDropboxClient(config, send = fetch) {
  if (!config) return undefined;
  const { appKey, appSecret, redirectUri, settingsUrl, key } = config;

  async function tokenRequest(params) {
    const response = await send(tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...params, client_id: appKey, client_secret: appSecret }),
      redirect: 'error',
      signal: AbortSignal.timeout(dropboxTimeout),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new DropboxError(response.status === 400 || response.status === 401
        ? 'Dropbox authorization failed. Reconnect the account.'
        : 'Dropbox is temporarily unavailable. Try again later.');
    }
    return response.json();
  }

  function encrypt(org, token) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(org));
    const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  }

  function decrypt(org, encrypted) {
    const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12));
    decipher.setAAD(Buffer.from(org));
    decipher.setAuthTag(encrypted.subarray(12, 28));
    return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString('utf8');
  }

  return {
    settingsUrl,
    authorizationUrl(state) {
      const target = new URL('https://www.dropbox.com/oauth2/authorize');
      target.search = new URLSearchParams({ client_id: appKey, response_type: 'code', redirect_uri: redirectUri,
        token_access_type: 'offline', scope: oauthScope, state });
      return target.href;
    },
    async connect(org, code) {
      const { account_id: accountId, refresh_token: refreshToken } = await tokenRequest({
        grant_type: 'authorization_code', code, redirect_uri: redirectUri,
      });
      if (typeof accountId !== 'string' || !accountId || typeof refreshToken !== 'string' || !refreshToken) {
        throw new Error('Dropbox did not return offline authorization.');
      }
      return { accountId, encrypted: encrypt(org, refreshToken) };
    },
    async accessToken(org, encrypted) {
      let refresh;
      try {
        refresh = decrypt(org, encrypted);
      } catch {
        throw new DropboxError('Stored Dropbox authorization could not be read. Reconnect the account.');
      }
      const { access_token: accessToken } = await tokenRequest({
        grant_type: 'refresh_token', refresh_token: refresh,
      });
      if (typeof accessToken !== 'string' || !accessToken) throw new Error('Dropbox did not return an access token.');
      return accessToken;
    },
    async upload(accessToken, path, body) {
      const signal = AbortSignal.timeout(12_000);
      const headers = { Authorization: 'Bearer ' + accessToken };
      const segments = path.split('/').slice(1, -1);
      let folder = '';
      for (const segment of segments) {
        folder += '/' + segment;
        const response = await send('https://api.dropboxapi.com/2/files/create_folder_v2', {
          method: 'POST', redirect: 'error', signal,
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: folder, autorename: false }),
        });
        if (response.status === 409) {
          const result = await response.json().catch(() => null);
          const reason = result?.error?.path;
          if (reason?.['.tag'] === 'conflict' && reason.conflict?.['.tag'] === 'folder') continue;
          throw new DropboxError('Dropbox archive folder conflicts with an existing file.');
        }
        await response.body?.cancel();
        if (!response.ok) throw new DropboxError('Dropbox could not create the archive folder.');
      }
      const response = await send('https://content.dropboxapi.com/2/files/upload', {
        method: 'POST', redirect: 'error', signal,
        headers: {
          ...headers, 'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': JSON.stringify({ path, mode: 'overwrite', autorename: false }),
        },
        body: Buffer.from(body, 'utf8'),
      });
      await response.body?.cancel();
      if (!response.ok) throw new DropboxError('Dropbox could not write the report. Retry the export.');
    },
  };
}
