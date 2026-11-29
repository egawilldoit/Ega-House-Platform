import type { DailyScheduleDto } from '@ega/contracts';
import { Alert } from 'react-native';
import { act, create } from 'react-test-renderer';

import { Button } from '@/components/mobile/ui/Button';
import { TodayWorkSchedule } from '../TodayWorkSchedule';

jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));

const mockStop = jest.fn(async () => undefined);
const mockStatus = jest.fn(async () => undefined);
const mockStart = jest.fn();

jest.mock('@/features/timer/query', () => ({
  useTimerWorkspaceQuery: () => ({
    data: { activeSession: { sessionId: 'session', taskId: 'other', taskTitle: 'Running task' } },
  }),
  useStopTimerMutation: () => ({ mutateAsync: mockStop }),
  useWorkBlockTimerMutation: () => ({ mutate: mockStart }),
}));

jest.mock('@/features/today/query', () => ({
  useWorkBlockStatusMutation: () => ({ mutateAsync: mockStatus }),
}));

const schedule: DailyScheduleDto = {
  projected: false,
  blocks: [{
    id: 'block', title: 'Focus', status: 'active', kind: 'core', localDate: '2026-08-10',
    routineBlockId: null, startsAt: '2026-08-10T11:00:00Z', endsAt: '2026-08-10T13:00:00Z',
    budgetMinutes: 120, projectId: null, areaId: null, sortOrder: 0, updatedAt: null,
  }],
  assignments: [{ blockId: 'block', task: { id: 'task', title: 'Write notes', status: 'todo' } }],
};

it('attaches the block when switching and stops the running timer only after confirmation', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let renderer: ReturnType<typeof create> | undefined;
  try {
    act(() => { renderer = create(<TodayWorkSchedule schedule={schedule} />); });
    const buttons = renderer?.root.findAllByType(Button);
    act(() => buttons?.find(({ props }) => props.title === 'Switch timer')?.props.onPress());
    expect(mockStart).toHaveBeenCalledWith({ taskId: 'task', workBlockId: 'block', sessionId: 'session' }, expect.any(Object));

    act(() => buttons?.find(({ props }) => props.title === 'Finish early')?.props.onPress());
    expect(mockStop).not.toHaveBeenCalled();
    expect(mockStatus).not.toHaveBeenCalled();

    await act(async () => {
      alert.mock.calls[0]?.[2]?.find(({ text }) => text === 'Stop timer and continue')?.onPress?.();
    });
    expect(mockStop).toHaveBeenCalledWith('session');
    expect(mockStatus).toHaveBeenCalledWith({ blockId: 'block', action: 'finish_early' });
  } finally {
    act(() => renderer?.unmount());
    alert.mockRestore();
  }
});
