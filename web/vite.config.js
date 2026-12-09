import { defineConfig, loadEnv } from 'vite';
import { resolveAndroidRelease } from './android-release.js';

export default defineConfig(async ({ mode, isPreview }) => {
  const { VITE_ANDROID_DOWNLOAD_URL } = loadEnv(mode, process.cwd(), 'VITE_ANDROID_DOWNLOAD_URL');
  const release = isPreview ? null : await resolveAndroidRelease(VITE_ANDROID_DOWNLOAD_URL);
  return { define: { __MARKORA_ANDROID_RELEASE__: JSON.stringify(release) } };
});
