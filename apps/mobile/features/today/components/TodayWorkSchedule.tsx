import type { DailyScheduleBudgetsDto, DailyScheduleDto, DailyWorkBlockDto } from '@ega/contracts';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { mobileTheme } from '@/components/mobile/theme';
import { Button } from '@/components/mobile/ui/Button';
import { Card } from '@/components/mobile/ui/Card';
import { useStopTimerMutation, useTimerWorkspaceQuery, useWorkBlockTimerMutation } from '@/features/timer/query';
import { useTodayWorkspaceQuery, useWorkBlockStatusMutation } from '@/features/today/query';

function minutes(seconds: number) {
  return `${Math.floor(seconds / 60)}m`;
}

export function TodayWorkSchedule({ schedule, budgets }: {
  schedule: DailyScheduleDto;
  budgets?: DailyScheduleBudgetsDto | null;
}) {
  const timer = useTimerWorkspaceQuery();
  const startTimer = useWorkBlockTimerMutation();
  const stopTimer = useStopTimerMutation();
  const changeStatus = useWorkBlockStatusMutation();
  const [error, setError] = useState<string | null>(null);
  const activeBlock = schedule.blocks.find((block) => block.status === 'active');
  const activeSession = timer.data?.activeSession;
  const isTrackingActiveBlock = Boolean(activeBlock && activeSession?.workBlockId === activeBlock.id);
  useTodayWorkspaceQuery(isTrackingActiveBlock);
  const budget = activeBlock && budgets?.byBlock[activeBlock.id];
  const busy = startTimer.isPending || stopTimer.isPending || changeStatus.isPending;
  const progress = activeBlock && budget && activeBlock.budgetMinutes > 0
    ? Math.min(100, budget.trackedSeconds / (activeBlock.budgetMinutes * 60) * 100)
    : 0;

  async function update(block: DailyWorkBlockDto, action: 'start' | 'finish_early' | 'skip', sessionId?: string) {
    setError(null);
    try {
      if (sessionId) await stopTimer.mutateAsync(sessionId);
      await changeStatus.mutateAsync({ blockId: block.id, action });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update the work block.');
    }
  }

  function end(block: DailyWorkBlockDto, action: 'finish_early' | 'skip') {
    if (!activeSession || activeSession.workBlockId !== block.id) {
      void update(block, action);
      return;
    }
    const sessionId = activeSession.sessionId;
    Alert.alert('A timer is running', `Stop the timer for ${activeSession.taskTitle}?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Keep timer running', onPress: () => void update(block, action) },
      { text: 'Stop timer and continue', onPress: () => void update(block, action, sessionId) },
    ]);
  }

  return (
    <Card contentStyle={styles.content}>
      {activeBlock ? (
        <>
          <Text style={styles.heading}>{activeBlock.title}</Text>
          {budget ? (
            <>
              <Text style={styles.text}>
                {minutes(budget.trackedSeconds)} / {activeBlock.budgetMinutes}m
                {' · '}{budget.overtimeSeconds > 0 ? `${minutes(budget.overtimeSeconds)} overtime` : `${minutes(budget.remainingSeconds)} left`}
              </Text>
              <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(progress) }} style={styles.track}>
                <View style={[styles.fill, { width: `${progress}%` }]} />
              </View>
            </>
          ) : null}
          {schedule.assignments.filter(({ blockId }) => blockId === activeBlock.id).map(({ task }) => (
            <View key={task.id} style={styles.row}>
              <Text style={styles.task}>{task.title}</Text>
              {task.status !== 'done' ? (
                <Button
                  size="sm"
                  title={isTrackingActiveBlock && activeSession?.taskId === task.id ? 'Running' : activeSession ? 'Switch timer' : 'Start timer'}
                  disabled={busy || !timer.data || (isTrackingActiveBlock && activeSession?.taskId === task.id)}
                  onPress={() => {
                    setError(null);
                    startTimer.mutate({ taskId: task.id, workBlockId: activeBlock.id, sessionId: activeSession?.sessionId }, {
                      onError: (cause) => setError(cause.message),
                    });
                  }}
                />
              ) : null}
            </View>
          ))}
        </>
      ) : null}
      <Text style={styles.heading}>Schedule</Text>
      {schedule.blocks.map((block) => (
        <View key={block.id} style={styles.block}>
          <Text style={styles.text}>{block.title} · {block.status}</Text>
          {block.id !== activeBlock?.id ? schedule.assignments.filter(({ blockId }) => blockId === block.id).map(({ task }) => (
            <Text key={task.id} style={styles.text}>{task.title}</Text>
          )) : null}
          <View style={styles.row}>
            {block.status === 'planned' && block.kind !== 'break' ? (
              <Button size="sm" title="Start block" variant="secondary" disabled={busy} onPress={() => void update(block, 'start')} />
            ) : null}
            {block.status === 'active' ? (
              <Button size="sm" title="Finish early" variant="secondary" disabled={busy} onPress={() => end(block, 'finish_early')} />
            ) : null}
            {block.status === 'planned' || block.status === 'active' ? (
              <Button size="sm" title="Skip" variant="secondary" disabled={busy} onPress={() => end(block, 'skip')} />
            ) : null}
          </View>
        </View>
      ))}
      {error ? <Text accessibilityRole="alert" style={styles.text}>{error}</Text> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  content: { gap: 12 },
  heading: { color: mobileTheme.colors.text, fontSize: 18, fontWeight: mobileTheme.font.bold },
  text: { color: mobileTheme.colors.textMuted },
  task: { color: mobileTheme.colors.text, flex: 1 },
  block: { gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  track: { height: 6, borderRadius: 3, backgroundColor: mobileTheme.colors.surfaceMuted, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: mobileTheme.colors.accent },
});
