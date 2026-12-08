export const standardExpenseCategories = ["Wohnen", "Versicherungen", "Mobilität", "Kommunikation", "Lebenshaltung", "Abos & Sonstiges", "Sonstige"];

export function expenseCategoryResolver() {
  const known = [...standardExpenseCategories, "Unterhaltung", "Kreditraten"];
  const labels = new Map(known.map(name => [name.toLocaleLowerCase("de"), name]));
  return (raw: string) => {
    const label = raw.normalize("NFC").replace(/[\u00ad\u200b\u2060\ufeff]/gu, "").trim().replace(/\s+/gu, " ") || "Sonstige";
    const key = label.toLocaleLowerCase("de");
    if (key === "versicherung") return "Versicherungen";
    if (key.replaceAll(" ", "") === "unterhaltung") return "Unterhaltung";
    const display = labels.get(key) ?? label;
    labels.set(key, display);
    return display;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Keep the original storage layout so older clients can read the same plan.
export function normalizePlanCategories(plan: unknown) {
  if (!isRecord(plan)) return plan;
  const category = expenseCategoryResolver();
  const result = { ...plan };
  for (const section of ["expenses", "annualCosts", "commitments"]) {
    const entries = plan[section];
    if (!Array.isArray(entries)) continue;
    result[section] = entries.map(entry => isRecord(entry) && typeof entry.category === "string"
      ? { ...entry, category: category(section === "commitments" && !entry.category.trim() ? "Kreditraten" : entry.category) }
      : entry);
  }
  if (isRecord(plan.categoryColors)) {
    const colors = new Map<string, unknown>();
    for (const [label, color] of Object.entries(plan.categoryColors)) {
      const canonical = category(label);
      if (canonical === label || !colors.has(canonical)) colors.set(canonical, color);
    }
    result.categoryColors = Object.fromEntries(colors);
  }
  return result;
}

export const frequencies = { monthly: "Monatlich", quarterly: "Quartalsweise", annual: "Jährlich", once: "Einmalig" } as const;
export type Frequency = keyof typeof frequencies;

export type RateChange = { date: string; amount: number };
// Stored amounts, including scheduled rate changes, are always gross cash amounts.
export type VatBasis = "gross" | "net";
function vatConversion(value: number, rate: number, toGross: boolean) {
  const cents = Math.round(Math.abs(value) * 100 + Number.EPSILON * Math.abs(value) * 100);
  const factor = 10000 + Math.round(rate * 100);
  return Math.sign(value) * Math.round(toGross ? cents * factor / 10000 : cents * 10000 / factor) / 100;
}
export const grossFromNet = (net: number, rate: number) => vatConversion(net, rate, true);
export const netFromGross = (gross: number, rate: number) => vatConversion(gross, rate, false);

type ExpenseSchedule = {
  fourWeekStart?: string; vatBasis?: VatBasis; vatRate?: number;
  amount: number; frequency?: Frequency; month?: number; dueDate?: string; paid?: boolean; rateChanges?: RateChange[];
};
const intervalMonths = { monthly: 1, quarterly: 3, annual: 12 };

export function localISO(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

// Calendar dates are advanced in UTC to keep local clock changes out of a 28-day cycle.
export function fourWeekDates(anchor: string, from: string, through: string): string[] {
  const start = Date.parse(anchor + "T00:00:00Z");
  const lower = Date.parse(from + "T00:00:00Z");
  const upper = Date.parse(through + "T00:00:00Z");
  const period = 28 * 86400000;
  const dates: string[] = [];
  if (![start, lower, upper].every(Number.isFinite) || new Date(start).toISOString().slice(0, 10) !== anchor) return dates;
  const first = start + Math.max(0, Math.ceil((lower - start) / period)) * period;
  for (let time = first; time <= upper; time += period) dates.push(new Date(time).toISOString().slice(0, 10));
  return dates;
}

export function expenseAmount(item: ExpenseSchedule, day?: string) {
  if (!item.rateChanges?.length) return item.amount;
  const date = day ?? localISO(new Date());
  let amount = item.amount, latest = "";
  for (const rate of item.rateChanges) {
    if (rate.date <= date && rate.date > latest) { amount = rate.amount; latest = rate.date; }
  }
  return amount;
}

export function monthlyExpense(item: ExpenseSchedule, day?: string) {
  if (item.frequency === "once") return 0;
  if (item.fourWeekStart) return expenseAmount(item, day) * 13 / 12;
  return expenseAmount(item, day) / intervalMonths[item.frequency ?? "monthly"];
}

export function isExpenseDue(item: ExpenseSchedule, month: number, year = new Date().getFullYear()) {
  if (item.frequency === "once") return !item.paid && item.dueDate?.slice(0, 7) === localISO(new Date(year, month, 1)).slice(0, 7);
  if (item.fourWeekStart) return fourWeekDates(item.fourWeekStart, localISO(new Date(year, month, 1)), localISO(new Date(year, month + 1, 0))).length > 0;
  return (month - (item.month ?? 0)) % intervalMonths[item.frequency ?? "monthly"] === 0;
}

export type Expense = ExpenseSchedule & { cardAccountId?: string; cardFromMonth?: string; id: string; name: string; category: string; bookingDay?: number };
export type FlexibleCost = Pick<Expense, "id" | "name" | "amount" | "vatRate" | "vatBasis">;

export function flexibleMonthlyBudget(items: FlexibleCost[] = [], basis: VatBasis = "gross") {
  return items.reduce((cents, item) => {
    const amount = basis === "net" ? netFromGross(item.amount, item.vatRate ?? 0) : item.amount;
    return cents + Math.round(amount * 100);
  }, 0) / 100;
}

export type AnnualCost = Omit<Expense, "category" | "month"> & { category?: string; month: number };

export function unifiedExpenses(expenses: Expense[], annualCosts: AnnualCost[]): Expense[] {
  const used = new Set(expenses.map(item => item.id));
  const reserved = new Set(annualCosts.map(item => item.id));
  let suffix = 0;
  const legacy = annualCosts.map(item => {
    let id = item.id;
    if (used.has(id)) {
      do { id = `legacy-annual-${++suffix}`; } while (used.has(id) || reserved.has(id));
    }
    used.add(id);
    return { ...item, id, category: typeof item.category === "string" ? item.category : "Sonstige", frequency: "annual" as const };
  });
  const category = expenseCategoryResolver();
  return [...expenses, ...legacy].map(item => ({ ...item, category: category(item.category) }));
}

// Keep large existing plans compatible with the shared storage limits.
export function storagePlan<T extends { expenses: Expense[]; annualCosts: AnnualCost[] }>(plan: T) {
  const overflow = plan.expenses.length - 250;
  if (overflow <= 0 || plan.annualCosts.length) return plan;
  const annualCosts = plan.expenses.filter((item): item is Expense & { month: number } =>
    item.frequency === "annual" && item.month !== undefined).slice(-overflow);
  const ids = new Set(annualCosts.map(item => item.id));
  return { ...plan, annualCosts, expenses: plan.expenses.filter(item => !ids.has(item.id)) };
}

type DueEntry = { dueDate?: string; month?: number; bookingDay?: number; annual?: boolean; frequency?: Frequency };

export function byDueDate(section: "expenses" | "annualCosts" | "incomes") {
  function monthOf(item: DueEntry) {
    const monthly = (section === "expenses" && (item.frequency ?? "monthly") === "monthly")
      || (section === "incomes" && !item.annual);
    return monthly ? -1 : (item.month ?? 12);
  }
  return (a: DueEntry, b: DueEntry) => {
    if (a.frequency === "once" && b.frequency === "once") return (a.dueDate ?? "").localeCompare(b.dueDate ?? "");
    return monthOf(a) - monthOf(b) || (a.bookingDay || 32) - (b.bookingDay || 32);
  };
}

export function byTargetDate(a: { targetDate?: string }, b: { targetDate?: string }) {
  const first = a.targetDate ?? "", second = b.targetDate ?? "";
  if (!first || !second) return Number(!first) - Number(!second);
  return first.localeCompare(second);
}

type ForecastItem = { id: string; name: string; bookingDay?: number };
export type ForecastRow = { window?: ReturnType<typeof bookingWindow>; id: string; itemId: string; section: "income" | "expenses" | "loans"; name: string; amount: number; day: number; monthUnknown: boolean; dueDate?: string };

// A settlement belongs to one scheduled occurrence, independently of its budget month.
export type PaymentSettlement = { cardAccountId?: string; id: string; month: string; name: string; date: string; amount: number; day: number };

export function paymentSettlement(row: ForecastRow, forecastMonth: string, date: string): PaymentSettlement {
  const month = row.dueDate?.slice(0, 7) ?? forecastMonth;
  return { id: month + ":" + row.id, month, name: row.name, date, amount: row.amount, day: row.day };
}

// Compare offsets from the due date so a shorter month or a changed due day
// does not turn a reliable payment into an apparent shift in the calendar.
export function bookingWindow(history: PaymentSettlement[], id: string, month: string, due: number, asOf: string) {
  if (!due) return;
  const dayMs = 86_400_000;
  const dayNumber = (stamp: string) => Date.parse(stamp + "T12:00:00Z") / dayMs;
  const iso = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);
  const samples = history.filter(p => !p.cardAccountId && p.id.slice(8) === id && p.day > 0 && p.month < month && p.date <= asOf)
    .sort((a,b) => b.month.localeCompare(a.month)).slice(0, 12);
  if (samples.length < 3) return;
  const offsets = samples.map(p => dayNumber(p.date) - dayNumber(p.month + "-" + String(p.day).padStart(2, "0")))
    .filter(Number.isFinite).sort((a,b) => a-b);
  if (offsets.length < 3) return;
  const target = dayNumber(month + "-" + String(due).padStart(2, "0"));
  return {from: iso(target + offsets[Math.floor((offsets.length-1)*.25)]),
    to: iso(target + offsets[Math.ceil((offsets.length-1)*.75)]), count: offsets.length};
}

type CardAccount = { id: string; name: string; type: string; balance: number; bookingDay?: number };

export function upcomingCardSettlements(accounts: CardAccount[], today: Date) {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  function nextDate(day: number | undefined) {
    if (!day || !Number.isInteger(day) || day < 1 || day > 31) return null;
    for (const offset of [0, 1]) {
      const month = today.getMonth() + offset;
      const last = new Date(today.getFullYear(), month + 1, 0).getDate();
      const date = new Date(today.getFullYear(), month, Math.min(day, last));
      if (date >= start) return date;
    }
    return null;
  }
  return accounts.filter(account => account.type === "credit" && account.balance > 0)
    .map(account => ({ account, date: nextDate(account.bookingDay) }))
    .sort((a, b) => (a.date?.getTime() ?? Infinity) - (b.date?.getTime() ?? Infinity) || a.account.name.localeCompare(b.account.name, "de"));
}

type LoanPayment = { payment: number; extraPayment?: number; balance?: number; interestRate?: number };

export function monthlyLoanPayment(loan: LoanPayment) {
  const instalment = Math.max(0, loan.payment + (loan.extraPayment ?? 0));
  if (loan.balance === undefined) return instalment;
  const outstanding = Math.max(0, loan.balance) * (1 + Math.max(0, loan.interestRate ?? 0) / 1200);
  return Math.min(instalment, Math.round(outstanding * 100) / 100);
}

// Sum the actual payments as annual cents before dividing. Adding rounded or
// fractional monthly averages makes half-cent results depend on list order.
export function averageMonthlyCosts(expenses: ExpenseSchedule[], loans: LoanPayment[], day: string, basis: VatBasis = "gross") {
  function cents(amount: number) {
    const value = amount * 100, nearest = Math.round(value);
    return Math.abs(value - nearest) <= Math.abs(value) * Number.EPSILON * 4 ? nearest : value;
  }
  let yearly = loans.reduce((sum, loan) => sum + 12 * cents(monthlyLoanPayment(loan)), 0);
  for (const item of expenses) {
    if (item.frequency !== "once") {
      const gross = expenseAmount(item, day);
      const amount = basis === "net" ? netFromGross(gross, item.vatRate ?? 0) : gross;
      yearly += cents(amount) * (item.fourWeekStart ? 13 : 12 / intervalMonths[item.frequency ?? "monthly"]);
    }
  }
  return yearly / 1200;
}

export function monthForecastPeriod(today: Date, closedMonthOn?: string, latestCheckIn?: string) {
  const calendarMonth = localISO(today).slice(0, 7);
  const nextMonth = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  const closed = Boolean(closedMonthOn && closedMonthOn <= localISO(today) && closedMonthOn.slice(0, 7) === calendarMonth);
  if (closed) return { start: nextMonth, includeStartDay: true, closed };
  const previousMonth = localISO(new Date(today.getFullYear(), today.getMonth(), 0)).slice(0, 7);
  if (closedMonthOn?.slice(0, 7) === previousMonth && (!latestCheckIn || latestCheckIn.slice(0, 7) < calendarMonth)) {
    return { start: new Date(today.getFullYear(), today.getMonth(), 1), includeStartDay: true, closed };
  }
  return { start: today, includeStartDay: false, closed };
}

export function annualIncomeInBudgetMonth(income: {
  amount: number;
  month?: number;
  fundsNextMonth?: boolean;
  creditedMonths?: Record<string, true>;
}, budgetDate: Date) {
  const month = budgetDate.getMonth();
  const fundsNextMonth = income.amount > 0 && income.fundsNextMonth;
  if (income.month === month) {
    return !fundsNextMonth || income.creditedMonths?.[localISO(budgetDate).slice(0, 7)] === true;
  }
  if (!fundsNextMonth || income.month !== (month + 11) % 12) return false;

  // An early payment already allocated to its scheduled month must not roll forward again.
  const previousMonth = new Date(budgetDate.getFullYear(), month, 0);
  return income.creditedMonths?.[localISO(previousMonth).slice(0, 7)] !== true;
}

export function monthEndForecast(balance: number, today: Date, plan: {
  paymentSettlements?: PaymentSettlement[];
  accounts?: CardAccount[];
  closedMonthOn?: string;
  snapshots?: { date: string; balances: Record<string, number>; confirmedCardIds?: string[] }[];
  flexibleCosts?: FlexibleCost[];
  incomes: (ForecastItem & { amount: number; annual: boolean; month?: number; fundsNextMonth?: boolean; creditedMonths?: Record<string, true> })[];
  expenses: Expense[];
  commitments: (ForecastItem & LoanPayment)[];
}, includeStartDay = false, asOf = localISO(today)) {
  const month = today.getMonth(), day = today.getDate();
  const lastDay = new Date(today.getFullYear(), month + 1, 0).getDate();
  const monthKey = localISO(today).slice(0, 7);
  const scheduled: ForecastRow[] = [], uncertain: ForecastRow[] = [], nextMonthIncome: ForecastRow[] = [];
  const previousDue: ForecastRow[] = [];
  const byItem = new Map<string, PaymentSettlement[]>();
  for (const payment of plan.paymentSettlements ?? []) {
    const id = payment.id.slice(8);
    const entries = byItem.get(id);
    if (entries) entries.push(payment);
    else byItem.set(id, [payment]);
  }
  function include(section: ForecastRow["section"], item: ForecastItem, amount: number, monthUnknown = false, forFollowingMonth = false) {
    const due = Math.min(item.bookingDay ?? 0, lastDay);
    if (!amount) return;
    const row: ForecastRow = { id: section + ":" + item.id, itemId: item.id, section, name: item.name, amount, day: due, monthUnknown };
    if (due > 0 && due < day) { previousDue.push(row); return; }
    if (!monthUnknown && !("frequency" in item && item.frequency === "once")) {
      row.window = bookingWindow(byItem.get(row.id) ?? [], row.id, monthKey, due, asOf);
    }
    if (forFollowingMonth) nextMonthIncome.push(row);
    else if (due > 0 && (due > day || (includeStartDay && due === day)) && !monthUnknown) scheduled.push(row);
    else uncertain.push(row);
  }
  for (const item of plan.incomes) {
    if (item.amount > 0 && item.creditedMonths?.[monthKey] === true) continue;
    if (!item.annual || item.month === undefined || item.month === month) {
      include("income", item, item.amount, item.annual && item.month === undefined, item.amount > 0 && item.fundsNextMonth === true);
    }
  }
  const cardDates = new Map((plan.accounts ?? []).filter(a => a.type === "credit").map(a => [a.id, ""]));
  for (const snapshot of plan.snapshots ?? []) {
    if (!snapshot.date || snapshot.date > asOf) continue;
    for (const id of snapshot.confirmedCardIds ?? Object.keys(snapshot.balances ?? {})) {
      const current = cardDates.get(id);
      if (current !== undefined && snapshot.date > current && Object.hasOwn(snapshot.balances, id)) {
        cardDates.set(id, snapshot.date);
      }
    }
  }
  for (const item of plan.expenses) {
    const cutoff = item.cardAccountId ? cardDates.get(item.cardAccountId) : undefined;
    if (item.fourWeekStart) {
      const firstMonth = cutoff === undefined ? monthKey : [item.cardFromMonth, cutoff.slice(0, 7)].filter(Boolean).sort().at(-1) || monthKey;
      const end = localISO(new Date(today.getFullYear(), month + 1, 0));
      for (const date of fourWeekDates(item.fourWeekStart, firstMonth + "-01", end)) {
        if (cutoff !== undefined && (date <= cutoff || (plan.closedMonthOn && plan.closedMonthOn <= asOf && date.slice(0, 7) <= plan.closedMonthOn.slice(0, 7)))) continue;
        const amount = expenseAmount(item, date);
        if (!amount) continue;
        const row: ForecastRow = {id: "expenses:" + item.id + "@" + date.slice(-2), itemId: item.id, section: "expenses",
          name: item.name, amount: -amount, day: Number(date.slice(-2)), monthUnknown: false, dueDate: date};
        if (cutoff !== undefined || row.day > day || (row.day === day && includeStartDay)) scheduled.push(row);
        else if (row.day < day) previousDue.push(row);
        else uncertain.push(row);
      }
      continue;
    }
    if (cutoff !== undefined && (item.frequency === "once" || item.bookingDay)) {
      function addCharge(stamp: string) {
        if (stamp <= (cutoff ?? "") || stamp.slice(0, 7) > monthKey) return;
        const amount = expenseAmount(item, stamp);
        if (amount) scheduled.push({ id: "expenses:" + item.id, itemId: item.id, section: "expenses", name: item.name,
          amount: -amount, day: Number(stamp.slice(-2)), monthUnknown: false, dueDate: stamp });
      }
      if (item.frequency === "once") {
        if (!item.paid && item.dueDate) addCharge(item.dueDate);
      } else {
        const balanceMonth = cutoff.slice(0, 7);
        const firstMonth = item.cardFromMonth && item.cardFromMonth > balanceMonth
          ? item.cardFromMonth : balanceMonth || monthKey;
        // A closed calendar month was explicitly reconciled when the user closed it.
        const closed = plan.closedMonthOn && plan.closedMonthOn <= asOf ? plan.closedMonthOn.slice(0, 7) : "";
        for (const cursor = new Date(firstMonth + "-01T12:00:00"); localISO(cursor).slice(0, 7) <= monthKey; cursor.setMonth(cursor.getMonth() + 1)) {
          const key = localISO(cursor).slice(0, 7);
          if (key <= closed || !isExpenseDue(item, cursor.getMonth(), cursor.getFullYear())) continue;
          const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
          addCharge(key + "-" + String(Math.min(item.bookingDay!, last)).padStart(2, "0"));
        }
      }
      continue;
    }
    if (item.frequency === "once") {
      if (!item.dueDate || item.paid || item.amount === 0) continue;
      if (item.dueDate < localISO(today) || (!includeStartDay && item.dueDate === localISO(today))) {
        uncertain.push({ id: "expenses:" + item.id, itemId: item.id, section: "expenses", name: item.name,
          amount: -item.amount, day: Number(item.dueDate.slice(-2)), monthUnknown: false, dueDate: item.dueDate });
      } else if (isExpenseDue(item, month, today.getFullYear())) {
        include("expenses", { ...item, bookingDay: Number(item.dueDate.slice(-2)) }, -item.amount);
      }
    } else if (isExpenseDue(item, month, today.getFullYear())) {
      const due = item.bookingDay ? Math.min(item.bookingDay, lastDay) : day;
      include("expenses", item, -expenseAmount(item, localISO(new Date(today.getFullYear(), month, due))));
    }
  }
  for (const loan of plan.commitments) include("loans", loan, -monthlyLoanPayment(loan));
  const settled = new Set((plan.paymentSettlements ?? []).map(entry => entry.id));
  const pending = (row: ForecastRow) => !settled.has((row.dueDate?.slice(0, 7) ?? monthKey) + ":" + row.id);
  const outstanding = scheduled.filter(pending);
  const dateOf = (row: ForecastRow) => row.dueDate ?? monthKey + "-" + String(row.day).padStart(2, "0");
  outstanding.sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
  const datedBalance = outstanding.reduce((sum, row) => sum + row.amount, balance);
  const monthlyBudget = flexibleMonthlyBudget(plan.flexibleCosts);
  const remainingBudget = Math.round(Math.round(monthlyBudget * 100) * (lastDay - day + 1) / lastDay) / 100;
  const projectedBalance = datedBalance - remainingBudget;
  const open = uncertain.filter(pending);
  const low = open.reduce((sum, row) => sum + Math.min(0, row.amount), projectedBalance);
  const high = open.reduce((sum, row) => sum + Math.max(0, row.amount), projectedBalance);
  const accounts = plan.accounts ?? [];
  const positiveBalance = accounts.reduce((sum, a) => sum + Math.max(0, a.type === "credit" ? -a.balance : a.balance), 0);
  const overdrafts = accounts.reduce((sum, a) => sum + (a.type === "credit" ? 0 : Math.min(0, a.balance)), 0);
  const transfers = upcomingCardSettlements(accounts, today).map(({ account, date }) => ({
    kind: "transfer" as const, account, date, reserved: !date || date.getMonth() !== month
  }));
  const payments = outstanding.map(row => ({
    kind: "payment" as const, row, date: row.dueDate ? new Date(row.dueDate + "T00:00:00") : new Date(today.getFullYear(), month, row.day)
  }));
  const rowsFromToday = [...payments, ...transfers].sort((a, b) =>
    (a.date?.getTime() ?? Infinity) - (b.date?.getTime() ?? Infinity)
  );
  return { positiveBalance, overdrafts, previousDue: previousDue.filter(pending).sort((a,b) => b.day-a.day), nextMonthIncome: nextMonthIncome.filter(pending), hasCardReserve: transfers.some(t => t.reserved), scheduled: outstanding, rowsFromToday, uncertain: open, datedBalance, remainingBudget, projectedBalance, low, high };
}
