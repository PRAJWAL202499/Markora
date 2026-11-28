import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    maxWorkers: 2,
    projects: [
      { extends: true, test: { name: 'api-contracts', environment: 'node', include: ['tests/unit/**/*.test.ts'] } },
      { extends: true, test: { name: 'web', environment: 'jsdom', include: ['apps/web/src/**/*.test.tsx'], setupFiles: ['tests/web/setup.ts'] } }
    ]
  }
});
