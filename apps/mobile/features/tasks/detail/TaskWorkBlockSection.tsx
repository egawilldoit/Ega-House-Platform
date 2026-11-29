import { Text } from 'react-native';

import { mobileTheme } from '@/components/mobile/theme';
import { Button } from '@/components/mobile/ui/Button';
import { FormSection } from '@/components/mobile/ui/FormSection';
import { useTodayWorkspaceQuery, useWorkBlockAssignmentMutation } from '@/features/today/query';

export function TaskWorkBlockSection({ taskId }: { taskId: string }) {
  const { data } = useTodayWorkspaceQuery();
  const mutation = useWorkBlockAssignmentMutation();
  const schedule = data?.dailySchedule;
  if (!schedule?.blocks.length) return null;

  const assignedId = schedule.assignments.find(({ task }) => task.id === taskId)?.blockId;
  const assigned = schedule.blocks.find(({ id }) => id === assignedId);
  const choices = schedule.blocks.filter((block) =>
    block.id !== assignedId && block.kind !== 'break' && (block.status === 'planned' || block.status === 'active'));

  return (
    <FormSection icon="calendar-outline" title="Today’s work block">
      {assigned ? (
        <>
          <Text style={{ color: mobileTheme.colors.text }}>Today · {assigned.title}</Text>
          <Button title="Remove assignment" variant="secondary" disabled={mutation.isPending}
            onPress={() => mutation.mutate({ taskId, blockId: assigned.id, remove: true })} />
        </>
      ) : null}
      {choices.map((block) => (
        <Button key={block.id} title={`Assign to ${block.title}`} variant="secondary"
          disabled={mutation.isPending} onPress={() => mutation.mutate({ taskId, blockId: block.id })} />
      ))}
      {!assigned && !choices.length ? <Text style={{ color: mobileTheme.colors.textMuted }}>No open work blocks.</Text> : null}
      {mutation.error ? <Text accessibilityRole="alert" style={{ color: mobileTheme.colors.text }}>{mutation.error.message}</Text> : null}
    </FormSection>
  );
}
