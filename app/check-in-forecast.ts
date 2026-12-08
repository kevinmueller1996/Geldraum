import type { Plan } from "./page";
import { forecastLoans } from "./loan-schedule";
import { localISO, monthEndForecast, monthForecastPeriod, unifiedExpenses } from "./recurring-costs";

// Call after saving today's balances and applying the optional month close.
export function rememberCheckInForecast(plan: Plan, day: string) {
  const snapshot = plan.snapshots.find(s => s.date === day);
  if (!snapshot || snapshot.netBalance === undefined) return;
  const period = monthForecastPeriod(new Date(day + "T12:00:00"), plan.closedMonthOn, day);
  const month = localISO(period.start).slice(0,7);
  if (snapshot.forecastEstimates?.[month] !== undefined) return;
  const forecast = monthEndForecast(snapshot.netBalance, period.start, {...plan,
    expenses: unifiedExpenses(plan.expenses, plan.annualCosts), commitments: forecastLoans(plan.commitments, period.start)
  }, period.includeStartDay, day);
  snapshot.forecastEstimates = {...snapshot.forecastEstimates, [month]: Math.round(forecast.projectedBalance * 100) / 100};
}
