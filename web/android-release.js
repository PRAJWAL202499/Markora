const assetPath = /^\/([\w-]+)\/([\w.-]+)\/releases\/(?:latest\/download|download\/([^/]+))\/([^/]+\.apk)$/i;

function parseAssetUrl(value) {
  try {
    const url = new URL(value?.trim());
    if (url.origin !== 'https://github.com' || url.username || url.password || url.search || url.hash) return null;
    const match = url.pathname.match(assetPath);
    if (!match) return null;
    const [, owner, repo, tag, filename] = match;
    return {
      repository: `${owner}/${repo}`.toLowerCase(),
      tag: tag ? decodeURIComponent(tag) : null,
      filename: decodeURIComponent(filename),
      url: url.href,
    };
  } catch {
    return null;
  }
}

export async function resolveAndroidRelease(configuredUrl, request = fetch) {
  const target = parseAssetUrl(configuredUrl);
  if (!target) return null;

  const endpoint = target.tag ? `tags/${encodeURIComponent(target.tag)}` : 'latest';
  try {
    const response = await request(`https://api.github.com/repos/${target.repository}/releases/${endpoint}`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const release = await response.json();
    const version = release.tag_name;
    if (!version || release.draft || (target.tag && target.tag !== version)) return null;

    const asset = release.assets?.find(item => item.name === target.filename && item.state === 'uploaded' && item.size > 0);
    const download = parseAssetUrl(asset?.browser_download_url);
    if (!download || download.repository !== target.repository || download.tag !== version || download.filename !== target.filename) return null;
    return { url: download.url, version };
  } catch {
    return null;
  }
}
