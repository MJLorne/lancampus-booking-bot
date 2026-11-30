import test from "node:test";
import assert from "node:assert/strict";

import {
  buildTaskControls,
  defaultCleaningChecklist,
  normalizeCleaningChecklist,
  renderCleaningOverviewText,
} from "../src/services/cleaningService.js";
import {
  appendBookingNote,
  deleteBookingNote,
  editBookingNote,
} from "../src/services/bookingNotesService.js";

test("renders one LanCampus overview for assignee, notes, and cleaning", () => {
  const cleaning = defaultCleaningChecklist();
  cleaning.meta.notes = [
    {
      id: "note-1",
      type: "sonderwunsch",
      text: "Bitte den Beamer vorbereiten",
      created_by_name: "Lukas",
      created_at: "2026-11-27T20:00:00.000Z",
    },
  ];
  const booking = {
    assignee: { user_id: "123456789012345678", display_name: "Max" },
    cleaning_checklist: cleaning,
  };

  const text = renderCleaningOverviewText(cleaning, booking);

  assert.match(text, /LanCampus – Organisation/);
  assert.match(text, /Betreuer & Reinigung:\*\* <@123456789012345678>/);
  assert.match(text, /Sonderwunsch:\*\* Bitte den Beamer vorbereiten/);
  assert.match(text, /von Lukas/);
  assert.match(text, /Reinigung/);
});

test("keeps the cleaning status visible and shows stable note numbers when old notes are hidden", () => {
  const cleaning = defaultCleaningChecklist();
  cleaning.meta.notes = Array.from({ length: 12 }, (_, index) => ({
    id: `note-${index}`,
    type: "allgemein",
    text: `Notiz ${index + 1} ${"x".repeat(500)}`,
    created_by_name: "Team",
  }));

  const text = renderCleaningOverviewText(cleaning, {});

  assert.ok(text.length <= 2000);
  assert.match(text, /7 ältere Notizen ausgeblendet/);
  assert.match(text, /• \*\*Nr\. 8 · Notiz:\*\*/);
  assert.match(text, /• \*\*Nr\. 12 · Notiz:\*\*/);
  assert.doesNotMatch(text, /Nr\. 7 · Notiz/);
  assert.match(text, /🧹 \*\*Reinigung:\*\*/);
  assert.match(text, /Gaming/);
});


test("renders old bookings without note metadata", () => {
  const oldCleaning = {
    version: 1,
    meta: { completed: false },
    areas: {
      gaming: { label: "Gaming", icon: "🖥️", completed: false, tasks: {} },
    },
  };

  const text = renderCleaningOverviewText(oldCleaning, {
    assignee: { display_name: "Alter Betreuer" },
  });

  assert.match(text, /Betreuer & Reinigung:\*\* Alter Betreuer/);
  assert.match(text, /Keine Notizen hinterlegt/);
  assert.match(text, /⬜ 🖥️ Gaming/);
});

test("hydrates a legacy empty checklist before adding a note", () => {
  const cleaning = appendBookingNote(
    { booking_id: "legacy", cleaning_checklist: {} },
    { type: "allgemein", text: "Altbestand", created_by_name: "Team" },
    { now: () => new Date("2026-11-27T20:00:00.000Z"), id: () => "note-1" }
  );

  assert.equal(Object.keys(cleaning.areas).length, 8);
  assert.equal(cleaning.meta.completed, false);
  assert.equal(cleaning.meta.notes[0].text, "Altbestand");
  assert.ok(Object.keys(cleaning.areas.gaming.tasks).length > 0);
});

test("edits a numbered legacy note while preserving creation and unrelated checklist data", () => {
  const booking = {
    booking_id: "legacy",
    cleaning_checklist: {
      version: 7,
      meta: {
        completed: false,
        custom: "keep-me",
        notes: [
          {
            type: "sonderwunsch",
            text: "Alter Text",
            created_by: "creator-1",
            created_by_name: "Ersteller",
            created_at: "2026-11-01T10:00:00.000Z",
            custom_note_field: true,
          },
        ],
      },
      areas: {
        gaming: {
          completed: false,
          tasks: { plaetze: { done: true } },
        },
      },
      custom_root: { preserved: true },
    },
  };

  const cleaning = editBookingNote(booking, 1, {
    text: "  Neuer Text  ",
    updated_by: "editor-1",
    updated_by_name: "Bearbeiter",
  }, { now: () => new Date("2026-11-30T12:00:00.000Z") });

  const note = cleaning.meta.notes[0];
  assert.equal(note.text, "Neuer Text");
  assert.equal(note.type, "sonderwunsch");
  assert.equal(note.created_by, "creator-1");
  assert.equal(note.created_by_name, "Ersteller");
  assert.equal(note.created_at, "2026-11-01T10:00:00.000Z");
  assert.equal(note.custom_note_field, true);
  assert.equal(note.updated_by, "editor-1");
  assert.equal(note.updated_by_name, "Bearbeiter");
  assert.equal(note.updated_at, "2026-11-30T12:00:00.000Z");
  assert.equal(cleaning.meta.custom, "keep-me");
  assert.equal(cleaning.custom_root.preserved, true);
  assert.equal(cleaning.areas.gaming.tasks.plaetze.done, true);
});

test("deletes exactly the selected numbered note and preserves legacy notes without ids", () => {
  const booking = {
    cleaning_checklist: {
      meta: {
        notes: [
          { type: "allgemein", text: "Erste" },
          { id: "note-2", type: "schaden", text: "Zweite" },
          { type: "fundsache", text: "Dritte" },
        ],
      },
      custom_root: "keep-me",
    },
  };

  const cleaning = deleteBookingNote(booking, 2);

  assert.deepEqual(cleaning.meta.notes, [
    { type: "allgemein", text: "Erste" },
    { type: "fundsache", text: "Dritte" },
  ]);
  assert.equal(cleaning.custom_root, "keep-me");
});

test("validates note numbers, edit text, and optional note types strictly", () => {
  const booking = {
    cleaning_checklist: {
      meta: { notes: [{ type: "allgemein", text: "Alt" }] },
    },
  };

  assert.throws(() => editBookingNote(booking, 0, { text: "Neu" }), /positive ganze Zahl/);
  assert.throws(() => editBookingNote(booking, 1.5, { text: "Neu" }), /positive ganze Zahl/);
  assert.throws(() => editBookingNote(booking, 2, { text: "Neu" }), /Notiz Nr\. 2 wurde nicht gefunden/);
  assert.throws(() => editBookingNote(booking, 1, { text: "   " }), /darf nicht leer sein/);
  assert.throws(() => editBookingNote(booking, 1, { text: "Neu", type: "falsch" }), /Ungültiger Notiztyp/);
  assert.throws(() => deleteBookingNote(booking, -1), /positive ganze Zahl/);
  assert.throws(() => deleteBookingNote(booking, 2), /Notiz Nr\. 2 wurde nicht gefunden/);

  const cleaning = editBookingNote(booking, 1, {
    text: `  ${"x".repeat(600)}  `,
    type: "fundsache",
  });
  assert.equal(cleaning.meta.notes[0].text.length, 500);
  assert.equal(cleaning.meta.notes[0].type, "fundsache");
});

test("deeply hydrates partial legacy task objects", () => {
  const cleaning = normalizeCleaningChecklist({
    meta: { completed: false },
    areas: {
      gaming: {
        completed: false,
        tasks: { plaetze: { done: true } },
      },
    },
  });

  assert.equal(cleaning.areas.gaming.tasks.plaetze.done, true);
  assert.equal(cleaning.areas.gaming.tasks.plaetze.label, "Plätze aufräumen und putzen");
  assert.doesNotThrow(() => buildTaskControls("gaming", cleaning.areas.gaming));
});
