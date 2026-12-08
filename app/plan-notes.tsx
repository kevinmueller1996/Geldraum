"use client";

import { useState, type FormEvent } from "react";
import type { Plan } from "./page";
import { validCalendarDay } from "./plan-validation";

export type PlanNote = { id: string; date?: string; text: string; done: boolean };
function chronological(rows: PlanNote[]) {
  return [...rows].sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || a.text.localeCompare(b.text, "de"));
}
function NoteLine({ note }: { note: PlanNote }) {
  if (!note.date) return <span>{note.text}</span>;
  const [year, month, day] = note.date.split("-");
  return <><time dateTime={note.date}>{day}.{month}.{year}</time><span>{note.text}</span></>;
}

export function DueNotes({ notes, today, open }: { notes?: PlanNote[]; today: string; open: () => void }) {
  const due = chronological((notes ?? []).filter(note => !note.done && note.date && note.date <= today));
  if (!due.length) return null;
  return <section className="detail-card plan-notes"><h2>Fällige Notizen</h2><ul>{due.map(note =>
    <li key={note.id}><button type="button" className="note-line" onClick={open}><NoteLine note={note}/></button></li>
  )}</ul></section>;
}

export function NotesList({ plan, today, readOnly, save }: {
  plan: Plan; today: string; readOnly: boolean; save: (plan: Plan, base: Plan) => Promise<boolean>;
}) {
  const [editor, setEditor] = useState<{base: Plan; note: PlanNote} | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rows = chronological(plan.notes ?? []);
  const dated = rows.filter(note => note.date);
  const undated = rows.filter(note => !note.date);
  async function commit(event: FormEvent) {
    event.preventDefault();
    if (!editor || busy || readOnly) return;
    const note = {...editor.note, text: editor.note.text.trim()};
    if (!deleting && (!note.text || (note.date !== undefined && !validCalendarDay(note.date)))) return;
    const original = editor.base.notes ?? [];
    const next = original.filter(row => row.id !== note.id);
    if (!deleting) next.push(note);
    setBusy(true);
    try {
      if (await save({...editor.base, notes: next}, editor.base)) { setEditor(null); setError(""); }
      else setError("Die Notiz konnte nicht gespeichert werden.");
    } finally { setBusy(false); }
  }
  function edit(note: PlanNote) { setDeleting(false); setError(""); setEditor({base: plan, note}); }
  function noteList(items: PlanNote[]) {
    return <ul>{items.map(note => <li key={note.id} className={note.done ? "completed-note" : undefined}>
      {readOnly ? <div className="note-line"><NoteLine note={note}/>{note.done && <small>Erledigt</small>}</div>
        : <button type="button" className="note-line" disabled={!!editor} onClick={() => edit(note)}><NoteLine note={note}/>{note.done && <small>Erledigt</small>}</button>}
    </li>)}</ul>;
  }
  return <section className="detail-card plan-notes">
    <div className="section-title compact"><h2>Notizen</h2>{!readOnly && !editor &&
      <button type="button" className="edit-chip" disabled={rows.length >= 500} onClick={() => edit({id: crypto.randomUUID(), date: today, text: "", done: false})}>Notiz hinzufügen</button>}</div>
    {!rows.length && !editor && <p>Noch keine Notizen.</p>}
    {editor && !readOnly && <form onSubmit={commit}><fieldset disabled={busy}>
      {!deleting && <><label className="note-done"><input type="checkbox" checked={editor.note.date !== undefined} onChange={e => {
        const note = {...editor.note};
        if (e.target.checked) note.date = today;
        else delete note.date;
        setEditor({...editor, note});
      }}/> Mit Datum</label>
      {editor.note.date !== undefined && <label>Datum<input type="date" required value={editor.note.date} onChange={e => setEditor({...editor, note: {...editor.note, date: e.target.value}})}/></label>}
      <label>Notiz<input autoFocus required maxLength={500} value={editor.note.text} onChange={e => setEditor({...editor, note: {...editor.note, text: e.target.value}})}/></label>
      <label className="note-done"><input type="checkbox" checked={editor.note.done} onChange={e => setEditor({...editor, note: {...editor.note, done: e.target.checked}})}/> Erledigt</label></>}
      {deleting && <p>Notiz „{editor.note.text}“ löschen?</p>}
      <div><button className="edit-chip" type="submit" disabled={!deleting && !editor.note.text.trim()}>{deleting ? "Löschen bestätigen" : "Speichern"}</button> <button className="text-action" type="button" onClick={() => { setEditor(null); setError(""); }}>Abbrechen</button></div>
      {!deleting && editor.base.notes?.some(row => row.id === editor.note.id) && <button type="button" className="text-action" onClick={() => setDeleting(true)}>Notiz löschen</button>}
      {error && <p role="alert">{error}</p>}
    </fieldset></form>}
    {dated.length > 0 && noteList(dated)}
    {undated.length > 0 && <section className="undated-notes"><h3>Ohne Datum</h3>{noteList(undated)}</section>}
  </section>;
}
