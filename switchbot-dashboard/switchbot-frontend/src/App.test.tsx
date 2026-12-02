import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Line } from 'react-chartjs-2';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { ThemeProvider } from './theme/ThemeProvider';

vi.mock('react-chartjs-2', () => ({ Line: vi.fn(() => <canvas data-testid="history-chart" />) }));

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
    localStorage.clear();
  });
  afterEach(() => vi.restoreAllMocks());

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
    expect(within(stale).getByText('7日以上未更新')).toBeInTheDocument();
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
    let finishReload!: () => void;
    const reload = new Promise<void>((resolve) => { finishReload = resolve; });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/meters/refresh') && init?.method === 'POST') {
        return jsonResponse({ detail: 'Internal Server Error' }, { status: 500 });
      }
      if (url.endsWith('/api/meters')) {
        metersCalls += 1;
        if (metersCalls > 1) await reload;
        return jsonResponse({ meters, last_updated: null });
      }
      if (url.endsWith('/api/status')) return jsonResponse(status);
      if (url.includes('/history')) return jsonResponse({ device_id: 'A1', time_scale: 'day', history: [] });
      return jsonResponse({ detail: 'Not Found' }, { status: 404 });
    });

    renderApp();
    await screen.findByText('第1蒸留塔 (T-101)');
    fireEvent.click(screen.getByRole('button', { name: /Refresh Data/ }));

    expect(await screen.findByTestId('error')).toHaveTextContent('Failed to refresh: Internal Server Error');
    expect(screen.getByTestId('connection-status')).toHaveTextContent('Disconnected');
    expect(screen.getByRole('button', { name: 'Refresh Data' })).toBeEnabled();
    finishReload();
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

  it('switches active meter history from the default day to the selected range', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/meters')) return jsonResponse({ meters, last_updated: null });
      if (url.endsWith('/api/status')) return jsonResponse(status);
      return jsonResponse({ device_id: 'A1', history: [] });
    });

    renderApp();
    const range = screen.getByLabelText('Time Range:');
    expect(range).toHaveValue('day');
    await screen.findByTestId('history-chart');

    fireEvent.change(range, { target: { value: 'week' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/meters/A1/history?time_scale=week'), expect.anything(),
    ));
  });

  it('updates chart grid, axis, dataset and tooltip colors when switching to dark mode', async () => {
    const style = document.createElement('style');
    style.textContent = `
      [data-theme="light"] { --chart-grid: 214 24% 90%; --card: 0 0% 100%; }
      [data-theme="dark"] {
        --chart-grid: 223 22% 22%;
        --border: 223 22% 28%;
        --muted-foreground: 215 20% 68%;
        --card: 222 28% 13%;
        --card-foreground: 210 40% 96%;
        --chart-temperature: 350 90% 66%;
        --chart-humidity: 190 90% 55%;
      }
    `;
    document.head.append(style);
    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith('/api/meters')) return jsonResponse({ meters, last_updated: null });
        if (url.endsWith('/api/status')) return jsonResponse(status);
        return jsonResponse({ device_id: 'A1', time_scale: 'day', history: [] });
      });

      renderApp();
      await screen.findByTestId('history-chart');
      const lightOptions = vi.mocked(Line).mock.lastCall?.[0].options;
      expect(lightOptions?.scales?.x?.grid?.color).toBe('hsl(214 24% 90%)');
      expect(lightOptions?.plugins?.tooltip?.multiKeyBackground).toBe('hsl(0 0% 100%)');

      fireEvent.click(screen.getByRole('radio', { name: /dark/i }));

      expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
      const chart = vi.mocked(Line).mock.lastCall?.[0];
      expect(chart?.options?.scales?.x?.grid?.color).toBe('hsl(223 22% 22%)');
      expect(chart?.options?.scales?.y?.ticks?.color).toBe('hsl(215 20% 68%)');
      expect(chart?.options?.scales?.y?.ticks?.backdropColor).toBe('hsl(222 28% 13% / 0.75)');
      expect(chart?.options?.scales?.y1?.border?.color).toBe('hsl(223 22% 28%)');
      expect(chart?.data.datasets[0]?.backgroundColor).toBe('hsl(350 90% 66% / 0.15)');
      expect(chart?.data.datasets[1]?.pointBackgroundColor).toBe('hsl(190 90% 55%)');
      expect(chart?.options?.plugins?.tooltip).toMatchObject({
        backgroundColor: 'hsl(222 28% 13%)',
        multiKeyBackground: 'hsl(222 28% 13%)',
        footerColor: 'hsl(210 40% 96%)',
      });
    } finally {
      style.remove();
    }
  });
});
