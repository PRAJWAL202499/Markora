import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { API_BASE_PATH } from '@markora/contracts';

const workspace = fileURLToPath(new URL('../../', import.meta.url));

export default defineConfig(({ mode }) => {
  const browserEnv = loadEnv(mode, workspace, 'VITE_');
  // Vite synthesizes VITE_USER_NODE_ENV when a dotenv file sets NODE_ENV.
  // It is an internal mode flag; the explicit envPrefix below never publishes it.
  if (Object.keys(browserEnv).some(key => !['VITE_API_BASE_URL', 'VITE_USER_NODE_ENV'].includes(key))) {
    throw new Error('Only VITE_API_BASE_URL may be exposed to the browser');
  }
  if (browserEnv.VITE_API_BASE_URL && browserEnv.VITE_API_BASE_URL !== API_BASE_PATH) {
    throw new Error('VITE_API_BASE_URL must use the same-origin /api/v1 path');
  }
  const target = loadEnv(mode, workspace, 'API_PROXY_TARGET').API_PROXY_TARGET || 'http://127.0.0.1:3000';
  const targetUrl = new URL(target);
  if (!['http:', 'https:'].includes(targetUrl.protocol) || targetUrl.username || targetUrl.password || targetUrl.search || targetUrl.hash) {
    throw new Error('Invalid API_PROXY_TARGET');
  }
  return {
    envDir: workspace,
    envPrefix: 'VITE_API_BASE_URL',
    plugins: [react()],
    server: { port: 5173, strictPort: true, proxy: { '/api': { target, changeOrigin: false } } },
    preview: { port: 4173, strictPort: true },
    build: { outDir: 'dist', sourcemap: false, target: 'es2022' }
  };
});
