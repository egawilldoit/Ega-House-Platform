import type { ReactNode } from 'react';
import { act, create } from 'react-test-renderer';

import { Button, FeedbackBanner, FormField } from '@/components/mobile/ui';
import { MoneyScreen } from '../MoneyScreen';

const mockSave = jest.fn();
const mockRefetch = jest.fn();
let mockToday = '2026-11-11';

jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => 'native-expense-key'),
}));

jest.mock('@/components/mobile/ui', () => ({
  AppScreen: ({ children }: { children: ReactNode }) => children,
  Card: ({ children }: { children: ReactNode }) => children,
  Button: () => null,
  FeedbackBanner: () => null,
  FormField: () => null,
}));

jest.mock('../query', () => ({
  useMoneyState: () => ({
    refetch: mockRefetch,
    data: {
      localToday: mockToday,
      dateResolution: { projectionCutoffDate: mockToday },
      cash: { available: true, recordedCashMinor: 23_000 },
    },
  }),
  useRecentMoneyMovements: () => ({ data: { movements: [] } }),
  useRecordMoneyExpense: () => ({ mutateAsync: mockSave }),
}));

test('the first expense refreshes the booking date and a lost receipt retries that same date', async () => {
  mockToday = '2026-11-10';
  mockRefetch.mockResolvedValueOnce({ data: { localToday: '2026-11-11' } });
  mockSave.mockRejectedValueOnce(new Error('Response lost')).mockResolvedValueOnce({
    ok: true,
    data: { replayed: true, movement: { amountMinor: 1250, bookingDate: '2026-11-11' } },
  });

  let screen!: ReturnType<typeof create>;
  await act(async () => { screen = create(<MoneyScreen />); });
  const press = async (title: string) => {
    const button = screen.root.findAllByType(Button).find((node) => node.props.title === title);
    expect(button).toBeDefined();
    await act(async () => { button!.props.onPress(); });
  };

  await act(async () => { screen.root.findByType(FormField).props.onChangeText('12.50'); });
  await press('Need');
  await press('Save expense');

  mockToday = '2026-11-12';
  await act(async () => { screen.update(<MoneyScreen />); });
  expect(screen.root.findByType(FormField).props.editable).toBe(false);
  await press('Retry expense');

  const request = {
    kind: 'expense',
    idempotencyKey: 'native-expense-key',
    bookingDate: '2026-11-11',
    amountMinor: 1250,
    category: 'other',
    needVsWant: 'need',
  };
  expect(mockRefetch.mock.calls).toEqual([[{ throwOnError: true }]]);
  expect(mockSave.mock.calls).toEqual([[request], [request]]);
  expect(screen.root.findByType(FeedbackBanner).props.message).toBe('Saved 12.50 MAD for 2026-11-11.');
  await act(async () => { screen.unmount(); });
});
