import test from "node:test";
import assert from "node:assert/strict";
import { tsImport } from "tsx/esm/api";
const {bookingWindow, monthEndForecast} = await tsImport("../app/recurring-costs.ts",import.meta.url);
const {forecastHistory} = await tsImport("../app/forecast-history.ts",import.meta.url);
const {rememberCheckInForecast} = await tsImport("../app/check-in-forecast.ts",import.meta.url);
const mark = (month, day, date) => ({id:month+":income:a",month,day,date,amount:400,name:"Daniela"});
const marks = [mark("2026-09",30,"2026-09-28"),mark("2026-10",31,"2026-10-29"),mark("2026-11",30,"2026-11-29")];

test("booking offsets follow this occurrence, including short months and the previous year", () => {
  assert.deepEqual(bookingWindow(marks, "income:a", "2027-01", 1, "2026-12-29"),{from:"2026-12-30",to:"2026-12-31",count:3});
  assert.equal(bookingWindow(marks,"expenses:a","2026-12",1,"2026-12-01"),undefined);
  assert.equal(bookingWindow(marks,"income:a","2026-12",1,"2026-11-28"),undefined);
  const plan = {paymentSettlements:marks,expenses:[],commitments:[],incomes:[{id:"a", name:"Daniela", amount:400, bookingDay:15}]};
  const before = monthEndForecast(500,new Date(2026,11,1),plan);
  assert.deepEqual(before.scheduled[0].window,{from:"2026-12-13",to:"2026-12-14",count:3});
  const after = monthEndForecast(900,new Date(2026,11,16),plan);
  assert.equal(after.projectedBalance,900);
  assert.equal(after.previousDue[0].day,15);
});
test("calibration uses one earlier forecast per month, comparable horizon and observed final balance", () => {
  const history=[];
  for(const [month,end,error] of [["09",30,-100],["10",31,-50],["11",30,10]]) {
    const target="2026-"+month;
    history.push({date:target+"-04",forecastEstimates:{[target]:1000}},
      {date:target+"-19",forecastEstimates:{[target]:300}},
      {date:target+"-"+end,netBalance:1000+error,forecastEstimates:{[target]:0}});
  }
  history.push({date:"2026-08-29",netBalance:123});
  const result=forecastHistory(history,"2026-12","2026-12-04",500);
  assert.equal(result.count,3);
  assert.deepEqual(result.band,{low:400,estimate:450,high:510});
  assert.equal(result.latest.date,"2026-11-04");
  assert.equal(forecastHistory(history,"2026-11","2026-11-04",500).band,undefined);
  assert.equal(forecastHistory(history,"2027-01","2026-12-05",500).count,0);
});
test("saved predictions are frozen and separate across an early month close", () => {
  const snapshot={date:"2026-12-28",netBalance:300};
  const plan={expenses:[], annualCosts:[], commitments:[], accounts:[], incomes:[], snapshots:[snapshot]};
  rememberCheckInForecast(plan,snapshot.date);
  snapshot.netBalance=200;
  rememberCheckInForecast(plan,snapshot.date);
  plan.closedMonthOn=snapshot.date;
  rememberCheckInForecast(plan,snapshot.date);
  assert.deepEqual(snapshot.forecastEstimates,{"2026-12":300,"2027-01":200});
});
test("two offline edits to an existing check-in keep both target months", async () => {
  const {mergeDraft} = await tsImport("../app/browser-plan.ts",import.meta.url);
  const old = {id:"s",date:"2026-12-28",balances:{bank:200},netBalance:200,note:""};
  const base = {snapshots:[old]};
  const left = {snapshots:[{...old,forecastEstimates:{"2026-12":200}}]};
  const right = {snapshots:[{...old,forecastEstimates:{"2027-01":150}}]};
  assert.deepEqual(mergeDraft(base,left,right).snapshots[0].forecastEstimates,{"2026-12":200,"2027-01":150});
});
