import assert from "node:assert/strict";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const { readFinance, prepareChanges, applyChanges } = await tsImport("../app/chatgpt/finance.ts", import.meta.url);
const { annualIncomeInBudgetMonth } = await tsImport("../app/recurring-costs.ts", import.meta.url);
const day = text => new Date(text + "T12:00:00Z");
const plan = { name: "Beispiel", expenses: [{id:"electricity", name:"Strom", amount: 50, category:"Wohnen", bookingDay:25}],
  accounts:[{id:"bank", name:"Giro", balance: 1600, type:"bank"}, {id:"card", name:"Karte", balance: 100, type:"credit", bookingDay:27}],
  incomes:[{id:"salary", name:"Gehalt", annual:false, amount:2000, bookingDay:1}],
  annualCosts:[], goals:[], savings:[], snapshots:[], commitments:[] };
const invoice = {type:"invoice", name:"Verbrauch 2025", amount:84, dueDate:"2026-12-15"};
const rate = {type:"rate", name:"Strom", amount:65, effectiveDate:"2027-01-15"};
const now = day("2026-11-18");

test("monthly averages, scenarios and negative values round only the final EUR result", () => {
  const fractional = {...plan,expenses:[{id:"fee",name:"Gebühr",amount:0.06,category:"Gebühren",frequency:"annual",month:1}]};
  const month = readFinance(fractional,"month",{},now);
  assert.equal(month.averageMonthlyFixedCosts,0.01);
  assert.equal(month.monthlyAvailable,2000);
  const scenario = readFinance(fractional,"scenario",{monthlyDelta:2000},now);
  assert.equal(scenario.simulatedMonthlyAvailable,-0.01);
  const negative = readFinance({...fractional,incomes:[]},"month",{},now);
  assert.equal(negative.monthlyAvailable,-0.01);
});

test("one-off bill and future rate remain independent; dates and exact EUR match app forecasts", () => {
  const {actions, preview} = prepareChanges(plan,[invoice,rate],now);
  assert.equal(preview.length,2);
  assert.match(preview[1], /50,00.*65,00/);
  assert.equal(plan.expenses.length,1);
  const changed = applyChanges(plan, actions, now);
  const nov = readFinance(changed,"due",{},now);
  assert.equal(nov.averageMonthlyFixedCosts,50);
  assert.equal(nov.datedMonthEndBalance,1450);
  assert.equal(nov.upcoming.find(row=>row.type==="transfer").netEffect,0);
  const december = readFinance(changed,"due",{},day("2026-12-10"));
  assert.equal(december.datedMonthEndBalance,1366);
  const onDate = readFinance(changed,"due",{},day(invoice.dueDate));
  assert.equal(onDate.uncertain.find(row=>row.name===invoice.name).date,invoice.dueDate);
  const january = readFinance(changed,"due",{},day("2027-01-10"));
  assert.equal(january.upcoming.find(row=>row.name==="Strom").amount,-65);
  assert.equal(january.uncertain.find(row=>row.name===invoice.name).date,invoice.dueDate);
  assert.equal(readFinance(changed,"month",{},day("2027-01-20")).averageMonthlyFixedCosts,65);
  changed.expenses[1].paid = true;
  const nextDecember = readFinance(changed,"due",{},day("2027-12-01"));
  assert.ok(![...nextDecember.upcoming,...nextDecember.uncertain].some(row=>row.name===invoice.name));
});

test("rejects duplicate invoices, invalid dates and amounts, ambiguous matches and out-of-scope fields", () => {
  assert.throws(()=>prepareChanges(plan,[invoice,invoice],now),/identische Rechnung/);
  const next = applyChanges(plan,[invoice],now);
  assert.throws(()=>prepareChanges(next,[invoice],now),/identische Rechnung/);
  for (const invalid of [{...invoice,dueDate:"2026-02-30"},{...rate,amount:1.555},{...rate,amount:Infinity},
    {...rate,effectiveDate:"2025-12-15"},{...invoice,recipient:"private@example.test"},{...invoice,amount:-10}]) {
    assert.throws(()=>prepareChanges(plan,[invalid],now));
  }
  const ambiguous = {...plan,expenses:[...plan.expenses,{...plan.expenses[0],id:"other",name:"STROM"}]};
  assert.throws(()=>prepareChanges(ambiguous,[rate],now),/mehrdeutig/);
});

test("check-in records signed credit balance, preserves other balances and existing same-day note; no accidental cross-date change", () => {
  const withNote = {...plan,snapshots:[{id:"original",date:"2026-11-19",balances:{card:100,bank:1600},netBalance:1500,note:"Schon geprüft"}]};
  const changed = applyChanges(withNote,[{type:"checkin",name:"Karte",balance:-130}],new Date("2026-11-18T23:10:00Z"));
  assert.equal(changed.accounts[1].balance,130);
  assert.equal(changed.snapshots.length,1);
  assert.deepEqual(changed.snapshots[0],{id:"original",date:"2026-11-19",balances:{bank:1600,card:130},confirmedCardIds:["card"],netBalance:1470,forecastEstimates:{"2026-11":1420},note:"Schon geprüft"});
  assert.equal(changed.accounts[0].balance,1600);
  assert.throws(()=>applyChanges(plan,[{type:"checkin",name:"Karte",balance:130}],now));
});
test("monthly simulation does not mutate the plan or include private free text", () => {
  const clone = structuredClone(plan);
  assert.deepEqual(readFinance(plan,"scenario",{monthlyDelta:150},now),{date:"2026-11-18",currency:"EUR",monthlyAvailable:1950,additionalMonthlyExpense:150,simulatedMonthlyAvailable:1800});
  assert.deepEqual(plan,clone);
  assert.ok(!JSON.stringify(readFinance(plan,"month",{},now)).includes("Giro"));
});

test("early month close projects all next-month dates until a new check-in", () => {
  const closed = {
    ...plan,
    closedMonthOn: "2026-12-28",
    expenses: [{...plan.expenses[0], bookingDay: 1}],
    flexibleCosts: [{id: "flex", name: "Alltag", amount: 310}],
    snapshots: [{id: "close", date: "2026-12-28", balances: {bank: 1600, card: 100}, note: ""}],
  };
  const afterClose = readFinance(closed, "due", {}, day("2026-12-28"));
  assert.equal(afterClose.lastCheckIn, "2026-12-28");
  assert.equal(afterClose.forecastMonth, "2027-01");
  assert.equal(afterClose.remainingFlexibleBudget, 310);
  assert.equal(afterClose.projectedMonthEndBalance, 3140);
  assert.deepEqual(afterClose.upcoming.map(row => row.date), ["2027-01-01", "2027-01-01", "2027-01-27"]);

  const afterNewYear = readFinance(closed, "due", {}, day("2027-01-02"));
  assert.equal(afterNewYear.projectedMonthEndBalance, afterClose.projectedMonthEndBalance);
  const withNewCheckIn = {
    ...closed,
    snapshots: [...closed.snapshots, {id: "new", date: "2027-01-02", balances: {bank: 1600, card: 100}, note: ""}],
  };
  const updated = readFinance(withNewCheckIn, "due", {}, day("2027-01-02"));
  assert.equal(updated.forecastMonth, undefined);
  assert.equal(updated.projectedMonthEndBalance, 1200);
  assert.deepEqual(updated.upcoming.map(row => row.date), ["2027-01-27"]);

  const reopened = readFinance({...closed, closedMonthOn: undefined}, "due", {}, day("2026-12-28"));
  assert.equal(reopened.forecastMonth, undefined);
  assert.equal(reopened.remainingFlexibleBudget, 40);
  assert.deepEqual(reopened.upcoming, []);
});

test("a bonus in the starting balance is excluded only from the marked forecast month", () => {
  const bonus = {id: "bonus", name: "Weihnachtsgeld", annual: true, month: 11, bookingDay: 26, amount: 4000};
  const base = {...plan, incomes: [bonus], expenses: [], closedMonthOn: "2026-11-27"};
  const marked = {...base, incomes: [{...bonus, creditedMonths: {"2026-12": true}}]};
  const before = readFinance(base, "due", {}, day("2026-11-28"));
  const after = readFinance(marked, "due", {}, day("2026-11-28"));
  assert.equal(before.projectedMonthEndBalance ?? before.datedMonthEndBalance, 5500);
  assert.equal(after.datedMonthEndBalance, 1500);
  assert.equal(after.balance, 1500);
  assert.equal(after.upcoming.some(row => row.name === bonus.name), false);
  const nextYear = readFinance(marked, "due", {}, day("2027-12-01"));
  assert.equal(nextYear.upcoming.some(row => row.name === bonus.name), true);
  const withoutDate = {...marked, incomes: [{...marked.incomes[0], bookingDay: undefined}]};
  assert.equal(readFinance(withoutDate, "due", {}, day("2026-11-28")).uncertain.some(row => row.name === bonus.name), false);
  assert.throws(() => readFinance({...base, incomes: [{...bonus, creditedMonths: {"2026-13": true}}]}, "month", {}, now), /Finanzplan/);
});

test("an annual advance already received belongs to its budget month exactly once", () => {
  const bonus = {id: "bonus", name: "Weihnachtsgeld", annual: true, bookingDay: 28, amount: 4000, month: 11, fundsNextMonth: true};
  const received = {...bonus, creditedMonths: {"2026-12": true}};
  assert.equal(annualIncomeInBudgetMonth(bonus, day("2026-12-15")), false);
  assert.equal(annualIncomeInBudgetMonth(bonus, day("2027-01-15")), true);
  assert.equal(annualIncomeInBudgetMonth(received, day("2026-12-15")), true);
  assert.equal(annualIncomeInBudgetMonth(received, day("2027-01-15")), false);
  assert.equal(annualIncomeInBudgetMonth(received, day("2027-12-15")), false);
  assert.equal(annualIncomeInBudgetMonth(received, day("2028-01-15")), true);
  assert.equal(annualIncomeInBudgetMonth({...bonus, amount: -100}, day("2026-12-15")), true);

  const example = {...plan, closedMonthOn: "2026-11-28", incomes: [
    {...plan.incomes[0], bookingDay: 28, fundsNextMonth: true}, received,
  ]};
  const december = readFinance(example, "month", {}, day("2026-11-28"));
  assert.deepEqual(december.monthBudget, {month: "2026-12", income: 6000, fixedCosts: 50, flexibleCosts: 0, available: 5950});
  assert.equal(december.datedMonthEndBalance, 1450);
  assert.equal(readFinance(example, "month", {}, day("2027-01-01")).monthBudget.income, 2000);
});

test("a December salary reserved for January does not inflate the December forecast", () => {
  const december = {...plan, closedMonthOn: "2026-11-28", incomes: [
    {id: "salary", name: "Gehalt", amount: 4200, bookingDay: 28, annual: false, fundsNextMonth: true},
    {id: "benefit", name: "Kindergeld", amount: 500, bookingDay: 15, annual: false},
  ], expenses: [{...plan.expenses[0], name: "Miete", amount: 1200, bookingDay: 1}]};
  const forecast = readFinance(december, "due", {}, day("2026-11-28"));
  assert.equal(forecast.datedMonthEndBalance, 800);
  assert.equal(forecast.regularMonthlyIncome, 4700);
  assert.deepEqual(forecast.incomeForFollowingMonth, [{name: "Gehalt", amount: 4200, date: "2026-12-28"}]);
  assert.equal(forecast.upcoming.some(row => row.name === "Gehalt"), false);
});
