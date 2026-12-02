import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { API_BASE_URL, ApiError, api, errorMessage } from '@/api/client';
import type { TimeScale } from '@/api/types';
import { Controls } from '@/components/Controls';
import { Header } from '@/components/Header';
import { MeterGrid } from '@/components/MeterGrid';
import { StatusBar } from '@/components/StatusBar';
import { Alert } from '@/components/ui/alert';
import { useMeters, useRefreshMeters, useStatus } from '@/hooks/useDashboardData';
import { useDisplayNames } from '@/hooks/useDisplayNames';

function promptForApiKey() {
  return window.prompt(`Enter the API key for ${API_BASE_URL || window.location.origin}:`);
}

export default function App() {
  const [timeScale, setTimeScale] = useState<TimeScale>('day');
  const meters = useMeters();
  const status = useStatus();
  const refresh = useRefreshMeters();
  const backup = useMutation({ mutationFn: api.downloadBackup });
  const resolveName = useDisplayNames();

  const fetchError = meters.isError
    ? `Failed to fetch meters: ${errorMessage(meters.error)}`
    : status.isError
      ? `Failed to fetch status: ${errorMessage(status.error)}`
      : null;
  const hasData = meters.isSuccess && status.isSuccess;
  const connected = hasData && !fetchError;
  const loading = (meters.isPending || status.isPending) && !fetchError;
  const lastRefresh = hasData ? new Date(Math.max(meters.dataUpdatedAt, status.dataUpdatedAt)) : null;
  const refreshBlocked = refresh.isError && (!(refresh.error instanceof ApiError) || refresh.error.status === 401);
  const refreshFailedSinceLastLoad =
    refresh.isError && (!hasData || Math.min(meters.dataUpdatedAt, status.dataUpdatedAt) < refresh.submittedAt);
  const refreshError = refreshBlocked || refreshFailedSinceLastLoad
    ? `Failed to refresh: ${errorMessage(refresh.error)}`
    : null;
  const backupError = backup.isError ? `Failed to download backup: ${errorMessage(backup.error)}` : null;
  const error = fetchError ?? refreshError;

  return (
    <div className="min-h-screen bg-background text-foreground transition-colors">
      <Header connected={connected} />
      <main className="space-y-4 px-4 pb-6 pt-[72px]">
        <Controls
          timeScale={timeScale}
          onTimeScaleChange={setTimeScale}
          onRefresh={() => {
            const apiKey = promptForApiKey();
            if (apiKey) refresh.mutate(apiKey);
          }}
          refreshing={refresh.isPending}
          onBackup={() => {
            const apiKey = promptForApiKey();
            if (apiKey) backup.mutate(apiKey);
          }}
          downloadingBackup={backup.isPending}
        />

        <StatusBar status={status.data} lastRefresh={lastRefresh} />

        {loading && <p className="py-10 text-center text-muted-foreground">Loading temperature data...</p>}

        {error && (
          <Alert variant="danger" data-testid="error">
            <strong>Error.</strong>
            <span>{error}</span>
          </Alert>
        )}
        {fetchError && refreshBlocked && <Alert variant="danger">{refreshError}</Alert>}
        {backupError && <Alert variant="danger">{backupError}</Alert>}

        {meters.data && <MeterGrid meters={meters.data.meters ?? []} timeScale={timeScale} resolveName={resolveName} />}

        <footer className="pt-6 text-center text-xs text-muted-foreground">
          Temp Master Dashboard v2.0 - Built with React + Vite
        </footer>
      </main>
    </div>
  );
}
