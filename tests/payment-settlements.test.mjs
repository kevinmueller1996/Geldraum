import assert from "node:assert/strict";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
const { monthEndForecast, paymentSettlement } = await tsImport("../app/recurring-costs.ts", import.meta.url);
const { isPlan } = await tsImport("../app/plan-validation.ts", import.meta.url);
const day = new Date(2026, 11, 4, 12);
const plan = {
  name:"Test", incomes:[{id:"a", name:"Daniela", amount:400, annual:false, bookingDay:15}],
  expenses:[{id:"a", name:"Rate", amount:50, bookingDay:15, category:"Wohnen"}],
  commitments:[], goals:[], savings:[], annualCosts:[], accounts:[], snapshots:[]
};
test("an early receipt changes only that income occurrence and can be reopened", () => {
  const before = monthEndForecast(500, day, plan);
  const mark = paymentSettlement(before.scheduled[0], "2026-12", "2026-12-03");
  const saved = {...plan, paymentSettlements:[mark]};
  const after = monthEndForecast(500, day, saved);
  assert.equal(after.projectedBalance, 450);
  assert.deepEqual(after.scheduled.map(x => x.id), ["expenses:a"]);
  assert.equal(saved.incomes[0].amount,400);
  assert.equal(monthEndForecast(500, new Date(2027,0,4), saved).projectedBalance,850);
  assert.equal(monthEndForecast(500, day, {...saved, paymentSettlements:[]}).projectedBalance,850);
  assert.equal(isPlan(saved), true);
  assert.equal(isPlan({...saved,paymentSettlements:[mark,mark]}), false);
  assert.equal(isPlan({...saved,paymentSettlements:[{...mark,date:"2026-02-31"}]}), false);
});
test("overdue one-offs are keyed by due month, open ranges and earmarked receipts update", () => {
  const p = {...plan, incomes:[{...plan.incomes[0], fundsNextMonth:true}], expenses:[
    {id:"old",name:"Rechnung",category:"Sonstige",amount:40,frequency:"once",dueDate:"2026-11-29"}
  ],commitments:[{id:"rate",name:"Kredit",payment:20,bookingDay:15}]};
  const predictions = monthEndForecast(500, day, p);
  const marks = [...predictions.uncertain,...predictions.nextMonthIncome,...predictions.scheduled]
    .map(row => paymentSettlement(row,"2026-12","2026-12-03"));
  assert.equal(marks[0].id,"2026-11:expenses:old");
  const result = monthEndForecast(500,day,{...p,paymentSettlements:marks});
  assert.equal(result.low,500);
  assert.equal(result.high,500);
  assert.equal(result.nextMonthIncome.length,0);
  assert.equal(result.rowsFromToday.length,0);
  assert.equal(monthEndForecast(500,new Date(2027,0,1),{...p,paymentSettlements:marks},true).uncertain.length,0);
});
test("two devices confirming distinct occurrences on a legacy plan preserve both", async () => {
  const { mergeDraft } = await tsImport("../app/browser-plan.ts", import.meta.url);
  const rows = monthEndForecast(500, day, plan).scheduled;
  const [income, expense] = rows.map(row => paymentSettlement(row, "2026-12", "2026-12-04"));
  const local = {...plan, paymentSettlements:[income]};
  const remote = {...plan, paymentSettlements:[expense]};
  const merged = mergeDraft(plan,local,remote);
  assert.deepEqual(new Set(merged.paymentSettlements.map(p => p.id)),new Set([income.id,expense.id]));
  assert.equal(monthEndForecast(500,day,merged).projectedBalance,500);
});

test("assigned card expenses use that card’s check-in date, including the booking day", async () => {
  const { averageMonthlyCosts } = await tsImport("../app/recurring-costs.ts", import.meta.url);
  const { applyChanges } = await tsImport("../app/chatgpt/finance.ts", import.meta.url);
  const expense = {id:"music", name:"Musik", category:"Abos", bookingDay:28, amount:20, cardAccountId:"amex"};
  const example = {...plan, incomes:[], expenses:[expense,{...expense, id:"video", amount:30, bookingDay:30}], accounts:[
    {id:"bank", name:"Giro", type:"bank", balance:1000},
    {id:"amex", name:"Amex", type:"credit", balance:200, bookingDay:7}]};
  const base = {...example,snapshots:[{id:"old", date:"2026-12-27", balances:{amex:200},note:""}]};
  const due = (p, day) => monthEndForecast(800, new Date(day+"T12:00:00"), p);
  assert.equal(due(base, "2026-12-29").projectedBalance,750);
  const partial = applyChanges(base,[{type:"checkin",name:"Giro",balance:1000}],new Date("2026-12-29T12:00:00Z"));
  assert.equal(due(partial, "2026-12-29").projectedBalance,750);
  const updated = applyChanges(partial,[{type:"checkin",name:"Amex",balance:-220}],new Date("2026-12-29T13:00:00Z"));
  const after = monthEndForecast(780, new Date(2026,11,29), updated);
  assert.equal(after.projectedBalance,750);
  assert.deepEqual(after.scheduled.map(x=>x.itemId),["video"]);
  assert.equal(after.rowsFromToday.filter(x=>x.kind==="transfer").length,1);
  assert.equal(averageMonthlyCosts(updated.expenses, [], "2026-12-29"),50);
  const onDay = {...base,snapshots:[{id:"on",date:"2026-12-28",balances:{amex:220},note:""}]};
  assert.equal(due(onDay, "2026-12-27").scheduled.length,2);
  assert.equal(due(onDay, "2026-12-28").scheduled.length,1);
  assert.deepEqual(due(onDay, "2027-01-03").scheduled.map(x=>x.dueDate),["2026-12-30","2027-01-28","2027-01-30"]);
  assert.equal(due({...onDay, expenses:[{...expense, frequency:"annual", month:1, bookingDay:31}]}, "2027-02-28").scheduled[0].dueDate, "2027-02-28");
  const one = {...onDay, expenses:[{...expense, frequency:"once",dueDate:"2026-12-28"}]};
  assert.equal(due(one, "2026-12-28").scheduled.length,0);
  assert.equal(due({...base, expenses:[{...expense, bookingDay:0}]}, "2026-12-29").uncertain.length,1);
  assert.equal(isPlan(updated),true);
});

test("four-week card subscriptions respect the anchor, two debits per month and confirmed balances", async () => {
  const { fourWeekDates, averageMonthlyCosts } = await tsImport("../app/recurring-costs.ts", import.meta.url);
  const { monthBudgetCosts } = await tsImport("../app/month-budget.ts", import.meta.url);
  const expenses = [{id:"mobile", name:"Mobilfunk", category:"Kommunikation", amount:20, fourWeekStart:"2026-11-09", cardAccountId:"amex",cardFromMonth:"2026-11"}];
  assert.deepEqual(fourWeekDates("2026-11-09", "2026-10-01", "2027-01-31"), ["2026-11-09","2026-12-07","2027-01-04"]);
  assert.deepEqual(fourWeekDates("2026-11-20", "2026-12-01", "2027-01-31"), ["2026-12-18","2027-01-15"]);
  const march = new Date(2027,2,1);
  assert.equal(averageMonthlyCosts(expenses, [], "2027-03-01"), 260/12);
  assert.equal(monthBudgetCosts(expenses, [], march).total, 40);
  const casePlan = {...plan, incomes:[], expenses, accounts:[{id:"amex",name:"Amex",type:"credit",balance:100}],
    snapshots:[{id:"check",date:"2027-02-28",balances:{amex:100},note:""}]};
  const forecast = monthEndForecast(500,march,casePlan);
  assert.deepEqual(forecast.scheduled.map(row=>row.dueDate),["2027-03-01","2027-03-29"]);
  const mark = paymentSettlement(forecast.scheduled[0],"2027-03","2027-03-01");
  assert.deepEqual(monthEndForecast(500,march,{...casePlan,paymentSettlements:[mark]}).scheduled.map(row=>row.day),[29]);
  casePlan.snapshots[0].date = "2027-03-01";
  assert.deepEqual(monthEndForecast(500,march,casePlan).scheduled.map(row=>row.day),[29]);
});
