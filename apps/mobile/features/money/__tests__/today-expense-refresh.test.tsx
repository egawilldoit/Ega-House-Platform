import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create } from 'react-test-renderer';

import { useTodayQuickActions } from '@/features/today/quick-actions';
import { moneyKey } from '../query';

jest.mock('@/lib/api/checkins', () => ({
  fetchMobileDailyCheckin: async () => null,
}));

jest.mock('@/lib/api/ega', () => ({
  getMobileEgaApiClient: () => ({ expenses: { create: async () => ({ replayed: false }) } }),
  unwrapApiResult: (value: unknown) => value,
}));

test('saving from Today invalidates the fresh Money balance and recent activity', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const stateKey = [...moneyKey, 'state'];
  const recentKey = [...moneyKey, 'recent', '2026-11-11'];
  await client.fetchQuery({ queryKey: stateKey, queryFn: async () => 5000 });
  await client.fetchQuery({ queryKey: recentKey, queryFn: async () => [] });
  let save!: ReturnType<typeof useTodayQuickActions>['expenseMutation']['mutateAsync'];

  function TodayActionsProbe() {
    save = useTodayQuickActions('2026-11-11', 'Africa/Casablanca').expenseMutation.mutateAsync;
    return null;
  }

  let screen!: ReturnType<typeof create>;
  await act(async () => {
    screen = create(<QueryClientProvider client={client}><TodayActionsProbe /></QueryClientProvider>);
  });
  expect(client.getQueryState(stateKey)?.isInvalidated).toBe(false);
  expect(client.getQueryState(recentKey)?.isInvalidated).toBe(false);
  await act(async () => { await save({ amountMinor: 1250, category: 'coffee' }); });
  expect(client.getQueryState(stateKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(recentKey)?.isInvalidated).toBe(true);
  expect(await client.fetchQuery({ queryKey: stateKey, queryFn: async () => 3750 })).toBe(3750);
  expect(await client.fetchQuery({ queryKey: recentKey, queryFn: async () => [1250] })).toEqual([1250]);
  await act(async () => { screen.unmount(); });
  client.clear();
});
