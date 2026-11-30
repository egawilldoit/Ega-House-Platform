import type { MoneyWorkbook } from "@ega/application";
import { formatMinorToMad } from "@/lib/money/money-amount";

const unavailable = "Unavailable";
const amount = (minor: number | null | undefined) =>
  minor == null ? unavailable : formatMinorToMad(minor);

export function MoneyWorkbookPanel({ workbook }: { workbook: MoneyWorkbook | null }) {
  const forecastLabel = workbook?.forecast?.early ? " (early estimate)" : "";
  const savings = workbook?.savings;
  const liveDaily = workbook?.liveDaily;
  const maxDailyMinor = Math.max(1, ...(workbook?.dailySeries.flatMap((day) => [day.spendMinor ?? 0, day.limitMinor ?? 0]) ?? []));
  const metrics = [
    ["Average flexible spend per day", amount(workbook?.sevenDay?.flexibleMinor)],
    ["Flexible spend benchmark", unavailable],
    ["Average coffee spend per day", amount(workbook?.sevenDay?.coffeeMinor)],
    ["Coffee forecast thresholds", unavailable],
    ["Period coffee forecast" + forecastLabel, amount(workbook?.forecast?.coffeeMinor)],
    ["Period wants forecast" + forecastLabel, amount(workbook?.forecast?.wantsMinor)],
    ["Flexible allocation progress", unavailable],
    ["Flexible spend", amount(workbook?.flexible?.totalMinor)],
    ["Needs", amount(workbook?.flexible?.needMinor)],
    ["Wants", amount(workbook?.flexible?.wantMinor)],
    ["Unclassified", amount(workbook?.flexible?.unclassifiedMinor)],
    ["Savings target funded", savings ? `${Math.round(savings.fundedMinor * 100 / savings.targetMinor)}%` : unavailable],
    ["Bills paid", unavailable],
    ["Next-period pressure", unavailable],
  ];
  return (
    <section className="mt-6" aria-labelledby="money-workbook-heading">
      <h2 id="money-workbook-heading" className="text-lg font-semibold">Spending trends and progress</h2>
      {workbook ? (
        <p className="mt-1 text-sm text-[color:var(--ega-text-secondary)]">
          Through {workbook.cutoff}{workbook.partialDay ? " (partial day)" : ""}
          {workbook.sevenDay ? `. Averages cover ${workbook.sevenDay.days} calendar days.` : "."}
        </p>
      ) : null}
      {liveDaily ? (
        <dl className="mt-3 grid gap-3 sm:grid-cols-3" aria-label="Daily spending after posted movements">
          <div>
            <dt>Recalculated daily target</dt>
            <dd data-testid="money-live-daily-target" data-minor={liveDaily.targetMinor}>
              {amount(liveDaily.targetMinor)}
            </dd>
          </div>
          <div>
            <dt>Daily spending</dt>
            <dd data-testid="money-live-daily-spent" data-minor={liveDaily.spentMinor}>
              {amount(liveDaily.spentMinor)}
            </dd>
          </div>
          <div>
            <dt>{liveDaily.remainingMinor < 0 ? "Over recalculated target" : "Left at recalculated target"}</dt>
            <dd data-testid="money-live-daily-remaining" data-minor={liveDaily.remainingMinor}>
              {amount(Math.abs(liveDaily.remainingMinor))}
            </dd>
          </div>
        </dl>
      ) : null}
      {workbook?.flexible?.wantsWarning ? (
        <p className="mt-2 font-medium">Wants exceed 30% of flexible spend.</p>
      ) : null}
      <dl className="mt-3 grid gap-3 sm:grid-cols-2">
        {metrics.map(([label, value]) => (
          <div key={label} className="rounded border border-ega-border p-3">
            <dt className="text-sm">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {workbook?.dailySeries.length ? (
        <details className="mt-4">
          <summary className="min-h-11 cursor-pointer py-2 font-medium">Daily spend and retained limits</summary>
          <table className="w-full text-left text-sm">
            <thead><tr><th scope="col">Day</th><th scope="col">Spend</th><th scope="col">Limit</th></tr></thead>
            <tbody>
              {workbook.dailySeries.map((day) => (
                <tr key={day.date}>
                  <th scope="row" className="py-1 font-normal">{day.date}</th>
                  {[day.spendMinor, day.limitMinor].map((minor, index) => (
                    <td key={index} className="py-1 pr-2">
                      <span>{amount(minor)}</span>
                      {minor !== null ? (
                        <span aria-hidden="true" className="block h-1 w-full bg-ega-border">
                          <span
                            className={index === 0 ? "block h-full bg-current" : "block h-full bg-current opacity-50"}
                            style={{ width: `${Math.max(0, minor) * 100 / maxDailyMinor}%` }}
                          />
                        </span>
                      ) : null}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
    </section>
  );
}
