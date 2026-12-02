import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { ThemeProvider } from './theme/ThemeProvider';

vi.mock('react-chartjs-2', () => ({ Line: () => <canvas data-testid="history-chart" /> }));

const now = Date.now();
const meters = [
  {
    device_id: 'A1',
    device_name: 'Bedroom Meter',
    device_type: 'Meter',
    current_temperature: 24.5,
    current_humidity: 55,
    battery: 90,
    last_updated: new Date(now - 60_000).toISOString(),
  },
  {
    device_id: 'B2',
    device_name: 'Garage',
    device_type: 'MeterPlus',
    current_temperature: null,
    current_humidity: null,
    battery: null,
    last_updated: null,
  },
];
const status = { configured: true, meters_count: 2, is_rate_limited: true, backoff_remaining: 42, last_api_call: null, collection_interval: 120 };

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' }, ...init });
}

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe('App', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    vi.spyOn(window, 'prompt').mockReturnValue('test-key');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders meters, stale section, status bar and rate limit warning', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/meters')) return jsonResponse({ meters, last_updated: null });
      if (url.endsWith('/api/status')) return jsonResponse(status);
      if (url.includes('/api/meters/A1/history?time_scale=day')) return jsonResponse({ device_id: 'A1', time_scale: 'day', history: [] });
      return jsonResponse({ detail: 'Not Found' }, { status: 404 });
    });

    renderApp();

    expect(screen.getByText('Loading temperature data...')).toBeInTheDocument();
    expect(await screen.findByText('第1蒸留塔 (T-101)')).toBeInTheDocument();
    expect(screen.getByTestId('connection-status')).toHaveTextContent('Connected');
    expect(screen.getByTestId('status-bar')).toHaveTextContent('Monitoring 2 meters');
    expect(screen.getByTestId('rate-limit-warning')).toHaveTextContent('Retry in 42 seconds');

    const stale = screen.getByTestId('stale-meters');
    expect(within(stale).getByText('Garage')).toBeInTheDocument();
    expect(within(stale).getByText('値がありません（データ未受信）')).toBeInTheDocument();

    expect(await screen.findByTestId('history-chart')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('/api/meters/B2/history'), expect.anything());
  });

  it('shows an error and Disconnected when the API fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({ detail: 'boom' }, { status: 500 }));

    renderApp();

    await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('Failed to fetch meters: boom'));
    expect(screen.getByTestId('connection-status')).toHaveTextContent('Disconnected');
  });

  it('clears a refresh error once meters and status reload successfully', async () => {
    let metersCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/meters/refresh') && init?.method === 'POST') {
        return jsonResponse({ detail: 'Internal Server Error' }, { status: 500 });
      }
      if (url.endsWith('/api/meters')) {
        metersCalls += 1;
        return jsonResponse({ meters, last_updated: null });
      }
      if (url.endsWith('/api/status')) return jsonResponse(status);
      if (url.includes('/history')) return jsonResponse({ device_id: 'A1', time_scale: 'day', history: [] });
      return jsonResponse({ detail: 'Not Found' }, { status: 404 });
    });

    renderApp();
    await screen.findByText('第1蒸留塔 (T-101)');
    fireEvent.click(screen.getByRole('button', { name: /Refresh Data/ }));

    await waitFor(() => expect(metersCalls).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(screen.queryByTestId('error')).not.toBeInTheDocument());
    expect(screen.getByTestId('connection-status')).toHaveTextContent('Connected');
  });

  it('keeps showing a refresh error while data has not reloaded since the failure', async () => {
    let failData = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/meters/refresh') && init?.method === 'POST') {
        failData = true;
        return jsonResponse({ detail: 'Internal Server Error' }, { status: 500 });
      }
      if (failData) return jsonResponse({ detail: 'down' }, { status: 503 });
      if (url.endsWith('/api/meters')) return jsonResponse({ meters, last_updated: null });
      if (url.endsWith('/api/status')) return jsonResponse(status);
      if (url.includes('/history')) return jsonResponse({ device_id: 'A1', time_scale: 'day', history: [] });
      return jsonResponse({ detail: 'Not Found' }, { status: 404 });
    });

    renderApp();
    await screen.findByText('第1蒸留塔 (T-101)');
    fireEvent.click(screen.getByRole('button', { name: /Refresh Data/ }));

    await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('Failed to fetch meters: down'));
    expect(screen.getByTestId('connection-status')).toHaveTextContent('Disconnected');
  });

  it('sends the key on refresh and keeps a 401 visible after public data reloads', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/meters/refresh') && init?.method === 'POST') {
        return jsonResponse({ detail: 'Invalid or missing API key' }, { status: 401 });
      }
      if (url.endsWith('/api/meters')) return jsonResponse({ meters: [], last_updated: null });
      return jsonResponse(status);
    });
    renderApp();
    await screen.findByTestId('status-bar');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Data' }));

    await screen.findByText('Failed to refresh: Invalid or missing API key');
    const refresh = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/api/meters/refresh'));
    expect(new Headers(refresh?.[1]?.headers).get('X-API-Key')).toBe('test-key');
    expect(refresh?.[1]?.redirect).toBe('error');
    expect(screen.getByTestId('connection-status')).toHaveTextContent('Connected');
  });

  it.each([false, true])('shows HTTPS errors without sending protected requests (public API down: %s)', async (publicApiDown) => {
    vi.spyOn(document, 'baseURI', 'get').mockReturnValue('http://192.168.1.9:8080/');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (publicApiDown) return jsonResponse({ detail: 'down' }, { status: 503 });
      if (String(input).endsWith('/api/meters')) return jsonResponse({ meters: [], last_updated: null });
      return jsonResponse(status);
    });

    renderApp();
    if (publicApiDown) await screen.findByText('Failed to fetch meters: down');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Data' }));
    await screen.findByText('Failed to refresh: HTTPS is required to send the API key to a remote backend.');
    fireEvent.click(screen.getByRole('button', { name: 'Download Backup' }));
    await screen.findByText('Failed to download backup: HTTPS is required to send the API key to a remote backend.');

    for (const [input, init] of fetchMock.mock.calls) {
      expect(String(input)).not.toMatch(/\/api\/(meters\/refresh|backup)$/);
      expect(new Headers(init?.headers).has('X-API-Key')).toBe(false);
    }
  });

  it('downloads the authenticated SQLite response as a blob', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:test-backup');
    const revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/backup')) {
        return new Response('SQLite format 3', {
          headers: { 'Content-Disposition': 'attachment; filename="switchbot_backup_20260101_010101.db"' },
        });
      }
      if (url.endsWith('/api/meters')) return jsonResponse({ meters: [], last_updated: null });
      return jsonResponse(status);
    });
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Download Backup' }));

    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    const download = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/api/backup'));
    expect(new Headers(download?.[1]?.headers).get('X-API-Key')).toBe('test-key');
    expect(download?.[1]?.redirect).toBe('error');
    expect(createObjectURL.mock.calls[0][0].size).toBe(15);
    expect(click.mock.contexts[0]).toMatchObject({
      href: 'blob:test-backup',
      download: 'switchbot_backup_20260101_010101.db',
    });
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-backup'), { timeout: 2000 });
  });
});
