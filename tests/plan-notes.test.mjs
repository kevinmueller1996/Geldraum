import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { tsImport } from "tsx/esm/api";
import { backupPlan } from "../app/plan-validation.ts";

const { DueNotes, NotesList } = await tsImport("../app/plan-notes.tsx", import.meta.url);
const first = {id: "jan", date: "2027-01-01", text: "Aktien verkaufen", done: false};
const second = {id: "pay", date: "2027-01-28", text: "Gehaltserhöhung", done: false};
const plan = {name: "Test", incomes: [], expenses: [], accounts: [], commitments: [], annualCosts: [], goals: [], snapshots: []};
const due = (notes, today) => renderToStaticMarkup(createElement(DueNotes, {notes, today, open() {}}));

test("a due note first appears on its date, stays overdue and disappears when completed", () => {
  assert.equal(due(undefined, first.date), "");
  assert.equal(due([second, first], "2026-12-31"), "");
  assert.match(due([second, first], first.date), /Aktien verkaufen/);
  assert.doesNotMatch(due([second, first], first.date), /Gehaltserhöhung/);
  assert.match(due([second, first], second.date), /Aktien verkaufen.*Gehaltserhöhung/);
  assert.equal(due([{...first, done: true}], second.date), "");
});

test("the read-only notes list includes future and completed notes in date order", () => {
  const html = renderToStaticMarkup(createElement(NotesList, {plan: {...plan, notes: [second, {...first, done: true}]}, today: "2026-01-01", readOnly: true}));
  assert.match(html, /01\.01\.2027.*Aktien verkaufen.*Erledigt.*28\.01\.2027.*Gehaltserhöhung/);
  assert.doesNotMatch(html, /<button/);
});

test("older plans and complete notes restore, invalid dates, duplicates and empty notes fail validation", () => {
  assert.ok(backupPlan(plan));
  assert.deepEqual(backupPlan({...plan, notes: [first]}).notes, [first]);
  for (const notes of [[first, first], [{...first, date: "2027-02-29"}], [{...first, text: " "}], [{...first, done: 1}]]) {
    assert.equal(backupPlan({...plan, notes}), null);
  }
});

test("undated notes appear below dated notes only in the list and survive backup", () => {
  const undated = {id:"later", text:"Vertrag prüfen", done:false};
  const mixed = {...plan, notes:[undated, first]};
  assert.deepEqual(backupPlan(mixed).notes, mixed.notes);
  assert.equal(due([undated], "2099-12-31"), "");
  assert.doesNotMatch(due(mixed.notes, first.date), /Vertrag prüfen/);
  const list = notes => renderToStaticMarkup(createElement(NotesList, {plan:{...plan,notes}, today:first.date, readOnly:true}));
  assert.match(list(mixed.notes), /Aktien verkaufen.*Ohne Datum.*Vertrag prüfen/);
  assert.doesNotMatch(list([first]), /Ohne Datum/);
  assert.doesNotMatch(list([undated]), /<time/);
});
