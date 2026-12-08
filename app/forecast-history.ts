import type { Plan } from "./page";

const dayMs = 86_400_000;
const dayNumber = (iso: string) => Date.parse(iso + "T12:00:00Z") / dayMs;
const cents = (value: number) => Math.round(value * 100);

function lastDay(month: string) {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m, 0, 12)).toISOString().slice(0, 10);
}

type History = Plan["snapshots"];

// Each month has a single vote. Only use an actual month-end check-in and an
// earlier prediction made with a comparable number of days left (±7 days).
export function forecastHistory(history: History, month: string, asOf: string, projected: number) {
  const horizon = dayNumber(lastDay(month)) - dayNumber(asOf);
  const errors = [];
  const used = new Set<string>();
  for (const actual of history.filter(s => typeof s.date === "string").sort((a,b) => b.date.localeCompare(a.date))) {
    const target = actual.date.slice(0,7);
    if (used.has(target) || actual.date >= asOf || target >= month || actual.netBalance === undefined || actual.date !== lastDay(target)) continue;
    const predictions = history.filter(s => s.date < actual.date && s.forecastEstimates?.[target] !== undefined)
      .map(s => ({s, gap: Math.abs(dayNumber(actual.date) - dayNumber(s.date) - horizon)}))
      .filter(p => p.gap <= 7).sort((a,b) => a.gap - b.gap || a.s.date.localeCompare(b.s.date));
    const prior = predictions[0]?.s;
    if (!prior) continue;
    used.add(target);
    errors.push({ target, date: prior.date, forecast: prior.forecastEstimates![target],
      actual: actual.netBalance, error: cents(actual.netBalance) - cents(prior.forecastEstimates![target]) });
    if (errors.length === 12) break;
  }
  const sorted = errors.map(e => e.error).sort((a,b) => a-b);
  const n = sorted.length;
  const band = n < 3 ? undefined : {
    estimate: (cents(projected) + Math.round((sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)]) / 2)) / 100,
    low: (cents(projected) + sorted[Math.floor((n-1)*.2)]) / 100,
    high: (cents(projected) + sorted[Math.ceil((n-1)*.8)]) / 100
  };
  return { count:n, latest:errors[0], band };
}
