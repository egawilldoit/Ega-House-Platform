import type { CreateMovementRequest, MoneyCockpitMetricDto } from '@ega/contracts/money';
import { parseAmountMinor } from '@ega/domain/expenses';
import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { mobileTheme } from '@/components/mobile/theme';
import { AppScreen, Button, Card, FeedbackBanner, FormField } from '@/components/mobile/ui';
import { useMoneyState, useRecentMoneyMovements, useRecordMoneyExpense } from './query';

type Classification = NonNullable<CreateMovementRequest['needVsWant']>;
const categories = [
  ['Groceries', 'groceries'],
  ['Eating out', 'eating_out'],
  ['Coffee', 'coffee'],
  ['Transport', 'transport'],
  ['Other', 'other'],
] as const;

function formatMad(minor: number) {
  return `${(minor / 100).toFixed(2)} MAD`;
}

function metricLabel(metric: MoneyCockpitMetricDto | undefined) {
  return metric?.available ? formatMad(metric.amountMinor) : 'Unavailable';
}

export function MoneyScreen() {
  const stateQuery = useMoneyState();
  const state = stateQuery.data;
  const cutoff = state?.dateResolution.projectionCutoffDate;
  const recent = useRecentMoneyMovements(cutoff);
  const expense = useRecordMoneyExpense();
  const pending = useRef<CreateMovementRequest | null>(null);
  const inFlight = useRef(false);
  const [locked, setLocked] = useState(false);
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<(typeof categories)[number][1]>('other');
  const [classification, setClassification] = useState<Classification | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);

  async function saveExpense() {
    if (!state || inFlight.current) return;
    if (!pending.current) {
      const text = amount.trim();
      const amountMinor = parseAmountMinor(Math.round(Number(text.replace(',', '.')) * 100));
      if (!/^\d{1,9}(?:[.,]\d{1,2})?$/.test(text) || !amountMinor.ok || !classification) {
        setError('Enter a positive amount and choose Need or Want.');
        return;
      }
      pending.current = {
        kind: 'expense',
        bookingDate: state.localToday,
        amountMinor: amountMinor.value,
        category,
        needVsWant: classification,
        idempotencyKey: randomUUID(),
      };
    }
    const request = pending.current;
    inFlight.current = true;
    setLocked(true);
    setError(null);
    setReceipt(null);
    try {
      const result = await expense.mutateAsync(request);
      if (!result.ok) {
        if (result.error.code === 'VALIDATION') {
          pending.current = null;
          setLocked(false);
        }
        setError(result.error.message);
        return;
      }
      const saved = result.data;
      pending.current = null;
      setLocked(false);
      setAmount('');
      setClassification(null);
      setReceipt(`Saved ${formatMad(saved.movement.amountMinor)} for ${saved.movement.bookingDate}.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Expense could not be confirmed.');
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <AppScreen testID="money-screen">
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {stateQuery.isPending ? <Text style={styles.text}>Loading Money…</Text> : null}
        {stateQuery.isError ? (
          <View style={styles.content}>
            <FeedbackBanner tone="danger" message="Money could not be refreshed." />
            <Button title="Refresh Money" onPress={() => void stateQuery.refetch()} />
          </View>
        ) : null}
        {state ? (
          <>
            <Card contentStyle={styles.content}>
              <Text style={styles.heading}>Recorded balance</Text>
              <Text testID="money-balance" style={styles.balance}>
                {state.cash.available ? formatMad(state.cash.recordedCashMinor) : 'Unavailable'}
              </Text>
              <Text style={styles.detail}>Through {cutoff}</Text>
              <Text style={styles.text}>Available to spend</Text>
              <Text testID="money-available" style={styles.heading}>{metricLabel(state.projection?.availableSpend)}</Text>
              <Text style={styles.text}>{state.projection?.historicalDailyReference ? 'Historical daily reference' : 'Daily allowance'}</Text>
              <Text testID="money-allowance" style={styles.heading}>{metricLabel(state.projection?.dailyAllowance)}</Text>
              <Text style={styles.detail}>Remaining for {cutoff} · {metricLabel(state.projection?.dailyRemaining)}</Text>
            </Card>

            <Card contentStyle={styles.content}>
              <Text accessibilityRole="header" style={styles.heading}>Quick expense</Text>
              <FormField label="Amount (MAD)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" editable={!locked} />
              <Text style={styles.text}>Category</Text>
              <View style={styles.options}>
                {categories.map(([label, value]) => (
                  <Button key={value} title={label} size="sm" variant={category === value ? 'primary' : 'secondary'}
                    disabled={locked} onPress={() => setCategory(value)} />
                ))}
              </View>
              <Text style={styles.text}>Need or want</Text>
              <View style={styles.options}>
                <Button title="Need" variant={classification === 'need' ? 'primary' : 'secondary'}
                  disabled={locked} onPress={() => setClassification('need')} />
                <Button title="Want" variant={classification === 'want' ? 'primary' : 'secondary'}
                  disabled={locked} onPress={() => setClassification('want')} />
              </View>
              <Text style={styles.detail}>Booking date · {pending.current?.bookingDate ?? state.localToday}</Text>
              <Button title={locked && error ? 'Retry expense' : 'Save expense'} onPress={() => void saveExpense()} loading={expense.isPending} />
              {error ? <FeedbackBanner tone="danger" message={locked ? `${error} Retry to confirm this expense.` : error} /> : null}
              {receipt ? <FeedbackBanner tone="success" message={receipt} /> : null}
            </Card>

            <Card contentStyle={styles.content}>
              <Text accessibilityRole="header" style={styles.heading}>Recent activity</Text>
              {recent.isPending ? <Text style={styles.detail}>Loading activity…</Text> : null}
              {recent.isError ? <Button title="Retry activity" onPress={() => void recent.refetch()} /> : null}
              {recent.data?.movements.length === 0 ? <Text style={styles.detail}>No movements through {cutoff}.</Text> : null}
              {recent.data?.movements.map((row) => (
                <View key={row.id} style={styles.activity}>
                  <View style={styles.activityLabel}>
                    <Text style={styles.text}>{row.merchant ?? (row.category ?? row.kind).replaceAll('_', ' ')}</Text>
                    <Text style={styles.detail}>{row.bookingDate}{row.needVsWant ? ` · ${row.needVsWant}` : ''}</Text>
                  </View>
                  <Text style={styles.text}>{formatMad(row.direction === 'out' ? -row.amountMinor : row.amountMinor)}</Text>
                </View>
              ))}
            </Card>
          </>
        ) : null}
      </ScrollView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { gap: 12, paddingBottom: 12 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  heading: { color: mobileTheme.colors.text, fontSize: 18, fontWeight: '600' },
  balance: { color: mobileTheme.colors.text, fontSize: 32, fontWeight: '700', fontVariant: ['tabular-nums'] },
  text: { color: mobileTheme.colors.text, fontSize: 15 },
  detail: { color: mobileTheme.colors.textSubtle, fontSize: 13 },
  activity: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  activityLabel: { flex: 1 },
});
