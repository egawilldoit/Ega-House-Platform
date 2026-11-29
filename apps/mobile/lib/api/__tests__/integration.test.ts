/**
 * Integration tests for the mobile API seam.
 *
 * Only `global.fetch` is stubbed. Everything between the rendered query hook
 * and the network boundary is real: TanStack Query, `useTodayWorkspaceQuery`,
 * `fetchMobileToday`, the @ega/api-client transport, and the session-token
 * binding in `lib/api/ega.ts` + `lib/api/client.ts`.
 *
 * This suite is what justifies the INTEGRATION TESTED evidence label in
 * scripts/mobile/verify.mjs; unit suites mock at the module boundary instead.
 */
import * as React from 'react';
import { act, create } from 'react-test-renderer';
import { QueryClient, QueryClientProvider, notifyManager } from '@tanstack/react-query';

import type { MobileTodayResponse } from '@ega/contracts/mobile';
import { useTodayWorkspaceQuery } from '@/features/today/query';
import { configureMobileApiClient } from '@/lib/api/client';

const TODAY_PAYLOAD: MobileTodayResponse = {
  ok: true,
  date: '2026-08-21',
  timezone: 'UTC',
  timeContextId: 'time-context-int',
  dayWindow: {
    startUtcIso: '2026-08-21T00:00:00.000Z',
    endUtcIso: '2026-08-22T00:00:00.000Z',
  },
  plannedToday: [],
  sections: {
    planned: [],
    inProgress: [],
    blocked: [],
    completed: [],
  },
  suggestions: {
    pinned: [],
    inProgress: [],
  },
  focus: {
    startHere: null,
    queue: [],
  },
  schedule: {
    blocks: [],
    flexible: [],
  },
  summary: {
    plannedCount: 0,
    inProgressCount: 0,
    blockedCount: 0,
    completedCount: 0,
    selectedCount: 0,
    clearableCompletedCount: 0,
    overdueCount: 0,
    dueTodayCount: 0,
    totalEstimateMinutes: 0,
    trackedTodaySeconds: 0,
    trackedTodayLabel: '0m',
  },
  activeTimer: null,
  signals: {
    health: null,
    friction: null,
    inbox: null,
    weeklyObjective: null,
  },
  work: null,
};

type TodayQueryResult = ReturnType<typeof useTodayWorkspaceQuery>;

function configureIntegrationSession() {
  configureMobileApiClient({
    getSession: async () => ({
      session: {
        accessToken: 'integration-access-token',
        refreshToken: 'integration-refresh-token',
        expiresAt: Date.now() + 60_000,
      },
      user: { id: 'user-int', email: 'integration@example.com' },
    }),
    setSession: async () => {},
    clearSession: async () => {},
    onUnauthorized: () => {},
  });
}

const activeQueryClients: QueryClient[] = [];

function renderTodayWorkspaceQuery(refreshBudget = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  activeQueryClients.push(queryClient);

  let latestResult: TodayQueryResult | null = null;

  const Probe = () => {
    latestResult = useTodayWorkspaceQuery(refreshBudget);
    return null;
  };

  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(Probe),
      ),
    );
  });

  return {
    getLatestResult: (): TodayQueryResult | null => latestResult,
    unmount: async () => {
      await act(async () => {
        renderer.unmount();
      });
      queryClient.clear();
    },
  };
}

async function waitForPredicate(
  predicate: () => boolean,
  timeoutMs = 5_000,
): Promise<void> {
  const startedAt = Date.now();
    while (!predicate()) {
      if (Date.now() - startedAt > timeoutMs) {
        throw new Error('Timed out waiting for query to settle');
      }
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    // The predicate can resolve while a follow-up query notification is still
    // queued on the notify manager's macrotask timer. Drain two event-loop
    // turns inside act so those state updates land inside act instead of
    // warning after the test body has finished awaiting.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
}

describe('today workspace query over the mobile API seam', () => {
  const originalFetch = global.fetch;
  const originalBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;

  beforeAll(() => {
    // Flush query notifications synchronously inside the current act window.
    // The default macrotask scheduler can land a follow-up notification after
    // the last awaited act closes, which React reports as an update outside
    // act(...). Restored in afterAll so other suites keep the default.
    notifyManager.setScheduler((callback) => callback());
  });

  afterAll(() => {
    notifyManager.setScheduler((callback) => setTimeout(callback, 0));
  });

  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'https://api.integration.test';
    configureIntegrationSession();
  });

  afterEach(async () => {
    global.fetch = originalFetch;
    if (originalBaseUrl === undefined) {
      delete process.env.EXPO_PUBLIC_API_BASE_URL;
    } else {
      process.env.EXPO_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
    while (activeQueryClients.length > 0) {
      activeQueryClients.pop()?.clear();
    }
    jest.restoreAllMocks();
  });

  it('resolves hook data through the canonical /api/today path with bearer auth', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockImplementation(async () =>
        ({
          ok: true,
          status: 200,
          json: async () => TODAY_PAYLOAD,
          text: async () => JSON.stringify(TODAY_PAYLOAD),
        }) as unknown as Response,
      );

    const { getLatestResult, unmount } = renderTodayWorkspaceQuery();

    try {
      await waitForPredicate(() => getLatestResult()?.data != null);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [endpoint, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(endpoint).toBe('https://api.integration.test/api/today');
      expect(init.method).toBe('GET');
      const requestHeaders = init.headers as Record<string, string>;
      expect(requestHeaders.Authorization ?? new Headers(requestHeaders).get('Authorization')).toBe(
        'Bearer integration-access-token',
      );
      expect(getLatestResult()?.data?.date).toBe('2026-08-21');
      expect(getLatestResult()?.isSuccess).toBe(true);
    } finally {
      unmount();
    }
  });

  it('refreshes the server budget for an open Today view after 30 seconds', async () => {
    jest.useFakeTimers();
    const budget = { trackedSeconds: 0, taskSeconds: {}, remainingSeconds: 60, overtimeSeconds: 0, earlyReleasedMinutes: 0 };
    let payload: MobileTodayResponse = { ...TODAY_PAYLOAD, budgets: {
      byBlock: { block: budget }, plannedMinutes: 1, remainingSeconds: 60,
      coreCompleted: 0, coreTotal: 1, attributedSeconds: 0, unallocatedSeconds: 0,
    } };
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify(payload), { status: 200 }),
    );
    const { getLatestResult, unmount } = renderTodayWorkspaceQuery(true);
    try {
      await act(async () => { await jest.advanceTimersByTimeAsync(0); });
      expect(getLatestResult()?.data?.budgets?.byBlock.block.remainingSeconds).toBe(60);
      payload = { ...payload, budgets: { ...payload.budgets!, byBlock: {
        block: { ...budget, trackedSeconds: 30, remainingSeconds: 30 },
      } } };
      await act(async () => { await jest.advanceTimersByTimeAsync(29_999); });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await act(async () => { await jest.advanceTimersByTimeAsync(1); });
      expect(getLatestResult()?.data?.budgets?.byBlock.block.remainingSeconds).toBe(30);
    } finally {
      await unmount();
      jest.useRealTimers();
    }
  });

  it('surfaces server errors as hook failures with the server message', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockImplementation(async () =>
        ({
          ok: false,
          status: 500,
          json: async () => ({ error: { code: 'INTERNAL', message: 'Today workspace unavailable.' } }),
          text: async () =>
            JSON.stringify({ error: { code: 'INTERNAL', message: 'Today workspace unavailable.' } }),
        }) as unknown as Response,
      );

    const { getLatestResult, unmount } = renderTodayWorkspaceQuery();

    try {
      await waitForPredicate(() => getLatestResult()?.isError === true);

      expect(String(getLatestResult()?.error)).toContain(
        'Today workspace unavailable.',
      );
    } finally {
      unmount();
    }
  });
});
