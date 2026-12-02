// @vitest-environment node
import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import viteConfig from '../../vite.config';

afterEach(() => vi.unstubAllEnvs());

it.each([
  ['http://192.168.1.9:8000', undefined],
  ['http://localhost:8000', 'test-key'],
  ['http://127.0.0.1:8000', 'test-key'],
  ['http://[::1]:8000', 'test-key'],
  ['https://api.example.com', 'test-key'],
])('forwards requests safely to %s', (target, expectedKey) => {
  vi.stubEnv('VITE_DEV_PROXY_TARGET', target);
  const { server } = viteConfig({ command: 'serve', mode: 'test' });

  for (const route of ['/api', '/healthz']) {
    const options = server?.proxy?.[route];
    expect(options).toMatchObject({ target });
    if (!options || typeof options === 'string' || !options.bypass) throw new Error('Missing proxy hook');
    const request = new IncomingMessage(new Socket());
    request.headers = { 'x-api-key': 'test-key', accept: 'application/json', expect: '100-continue' };

    expect(options.bypass(request, undefined, options)).toBeUndefined();
    expect(request.headers['x-api-key']).toBe(expectedKey);
    expect(request.headers.accept).toBe('application/json');
  }
});
