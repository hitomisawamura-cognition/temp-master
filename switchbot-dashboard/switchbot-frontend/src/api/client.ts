import type { HistoryResponse, MetersResponse, RefreshResponse, StatusResponse, TimeScale } from './types';

/**
 * Base URL of the FastAPI backend. Empty means same-origin: FastAPI serves the
 * built `dist/` in production, and the Vite dev server proxies `/api` locally.
 */
export const API_BASE_URL = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function fetchResponse(url: string | URL, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  const response = await fetch(url, {
    ...init,
    headers,
  });
  if (!response.ok) {
    let detail = response.statusText || `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === 'string') detail = body.detail;
    } catch {
      // Non-JSON error body: keep the status text.
    }
    throw new ApiError(response.status, detail);
  }
  return response;
}

async function readJson<T>(response: Promise<Response>): Promise<T> {
  return (await (await response).json()) as T;
}

async function protectedRequest(path: string, apiKey: string, init: RequestInit = {}) {
  const url = new URL(apiUrl(path), document.baseURI);
  if (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error('HTTPS is required to send the API key to a remote backend.');
  }
  const headers = new Headers(init.headers);
  headers.set('X-API-Key', apiKey);
  return fetchResponse(url, { ...init, redirect: 'error', headers });
}

export const api = {
  getMeters: () => readJson<MetersResponse>(fetchResponse(apiUrl('/api/meters'))),
  getStatus: () => readJson<StatusResponse>(fetchResponse(apiUrl('/api/status'))),
  getHistory: (deviceId: string, timeScale: TimeScale) =>
    readJson<HistoryResponse>(fetchResponse(apiUrl(
      `/api/meters/${encodeURIComponent(deviceId)}/history?time_scale=${encodeURIComponent(timeScale)}`,
    ))),
  refresh: (apiKey: string) =>
    readJson<RefreshResponse>(protectedRequest('/api/meters/refresh', apiKey, { method: 'POST' })),
  downloadBackup: async (apiKey: string) => {
    const response = await protectedRequest('/api/backup', apiKey, {
      headers: { Accept: 'application/x-sqlite3' },
    });
    const filename = /filename="(switchbot_backup_\d{8}_\d{6}\.db)"/.exec(
      response.headers.get('Content-Disposition') ?? '',
    )?.[1];
    const objectUrl = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename ?? 'switchbot_backup.db';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  },
};

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
