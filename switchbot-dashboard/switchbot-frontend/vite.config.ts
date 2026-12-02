/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import type { ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const proxyTarget = env.VITE_DEV_PROXY_TARGET || 'http://localhost:8000';
  const { protocol, hostname } = new URL(proxyTarget);
  const stripApiKey = protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  const proxyOptions: ProxyOptions = {
    target: proxyTarget,
    changeOrigin: true,
    bypass(req) {
      if (stripApiKey) delete req.headers['x-api-key'];
    },
  };

  return {
    plugins: [react()],
    resolve: {
      alias: { '@': path.resolve(__dirname, 'src') },
    },
    server: {
      port: 5173,
      // When VITE_API_URL is empty the app calls same-origin `/api/*`;
      // in dev those requests are forwarded to the FastAPI backend.
      proxy: {
        '/api': proxyOptions,
        '/healthz': proxyOptions,
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      css: false,
    },
  };
});
