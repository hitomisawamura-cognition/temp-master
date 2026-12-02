import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('does not send protected requests to a remote HTTP backend', async () => {
  vi.stubEnv('VITE_API_URL', 'http://192.168.1.9:8080');
  const fetchMock = vi.spyOn(globalThis, 'fetch');
  const { api } = await import('./client');

  await expect(api.refresh('test-key')).rejects.toThrow('HTTPS is required');
  await expect(api.downloadBackup('test-key')).rejects.toThrow('HTTPS is required');
  expect(fetchMock).not.toHaveBeenCalled();
});
