import type { CreateMovementRequest } from '@ega/contracts/money';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { todayQueryKeys } from '@/features/today/query';
import { getMobileEgaApiClient, unwrapApiResult } from '@/lib/api/ega';

export const moneyKey = ['money'] as const;

export function useMoneyState() {
  return useQuery({
    queryKey: [...moneyKey, 'state'],
    queryFn: async () => unwrapApiResult(await getMobileEgaApiClient().money.state({ projection: 'cockpit' })),
  });
}

export function useRecentMoneyMovements(cutoff: string | undefined) {
  return useQuery({
    queryKey: [...moneyKey, 'recent', cutoff],
    enabled: cutoff !== undefined,
    queryFn: async () => unwrapApiResult(await getMobileEgaApiClient().money.listMovements({ cutoff, limit: 5 })),
  });
}

export function useRecordMoneyExpense() {
  const queryClient = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: (request: CreateMovementRequest) => getMobileEgaApiClient().money.createMovement(request),
    onSuccess: (result) => {
      if (!result.ok) return;
      void queryClient.invalidateQueries({ queryKey: moneyKey });
      void queryClient.invalidateQueries({ queryKey: todayQueryKeys.all });
    },
  });
}
