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
  resolveBookingNoteId,
} from "../src/services/bookingNotesService.js";

const NOTE_ID_1 = "00000000-0000-4000-8000-000000000101";
const NOTE_ID_2 = "00000000-0000-4000-8000-000000000102";
const NOTE_ID_3 = "00000000-0000-4000-8000-000000000103";

test("renders one LanCampus overview for assignee, notes, and cleaning", () => {
  const cleaning = defaultCleaningChecklist();
  cleaning.meta.notes = [
    {
      id: NOTE_ID_1,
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
    number: 101 + index,
    type: "allgemein",
    text: `Notiz ${index + 1} ${"x".repeat(500)}`,
    created_by_name: "Team",
  }));

  const text = renderCleaningOverviewText(cleaning, {});

  assert.ok(text.length <= 2000);
  assert.match(text, /7 ältere Notizen ausgeblendet/);
  assert.match(text, /• \*\*Nr\. 108 · Notiz:\*\*/);
  assert.match(text, /• \*\*Nr\. 112 · Notiz:\*\*/);
  assert.doesNotMatch(text, /Nr\. 107 · Notiz/);
  assert.match(text, /🧹 \*\*Reinigung:\*\*/);
  assert.match(text, /Gaming/);
});


test("never invents an actionable positional number for an unmigrated note", () => {
  const cleaning = defaultCleaningChecklist();
  cleaning.meta.notes = [{ type: "allgemein", text: "Legacy" }];

  const text = renderCleaningOverviewText(cleaning, {});

  assert.match(text, /Nr\. \? · Notiz/);
  assert.doesNotMatch(text, /Nr\. 1 · Notiz/);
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
    { now: () => new Date("2026-11-27T20:00:00.000Z"), id: () => NOTE_ID_1 }
  );

  assert.equal(Object.keys(cleaning.areas).length, 8);
  assert.equal(cleaning.meta.completed, false);
  assert.equal(cleaning.meta.notes[0].text, "Altbestand");
  assert.ok(Object.keys(cleaning.areas.gaming.tasks).length > 0);
});

test("edits a stable-id note while preserving creation and unrelated checklist data", () => {
  const booking = {
    booking_id: "legacy",
    cleaning_checklist: {
      version: 7,
      meta: {
        completed: false,
        custom: "keep-me",
        notes: [
          {
            id: NOTE_ID_1,
            number: 77,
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

  const cleaning = editBookingNote(booking, NOTE_ID_1, {
    text: "  Neuer Text  ",
    updated_by: "editor-1",
    updated_by_name: "Bearbeiter",
  }, { now: () => new Date("2026-11-30T12:00:00.000Z") });

  const note = cleaning.meta.notes[0];
  assert.equal(note.text, "Neuer Text");
  assert.equal(note.number, 77);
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

test("deletes exactly the selected stable note id", () => {
  const booking = {
    cleaning_checklist: {
      meta: {
        notes: [
          { id: NOTE_ID_1, type: "allgemein", text: "Erste" },
          { id: NOTE_ID_2, type: "schaden", text: "Zweite" },
          { id: NOTE_ID_3, type: "fundsache", text: "Dritte" },
        ],
      },
      custom_root: "keep-me",
    },
  };

  const cleaning = deleteBookingNote(booking, NOTE_ID_2);

  assert.deepEqual(cleaning.meta.notes, [
    { id: NOTE_ID_1, number: 1, type: "allgemein", text: "Erste" },
    { id: NOTE_ID_3, number: 3, type: "fundsache", text: "Dritte" },
  ]);
  assert.equal(cleaning.custom_root, "keep-me");
});

test("resolves note numbers and validates stable-id mutations strictly", () => {
  const booking = {
    cleaning_checklist: {
      meta: { notes: [{ id: NOTE_ID_1, type: "allgemein", text: "Alt" }] },
    },
  };

  assert.throws(() => resolveBookingNoteId(booking, 0), /positive ganze Zahl/);
  assert.throws(() => resolveBookingNoteId(booking, 1.5), /positive ganze Zahl/);
  assert.throws(() => resolveBookingNoteId(booking, 2), /Notiz Nr\. 2 wurde nicht gefunden/);
  assert.throws(() => editBookingNote(booking, NOTE_ID_1, { text: "   " }), /darf nicht leer sein/);
  assert.throws(() => editBookingNote(booking, NOTE_ID_1, { text: "Neu", type: "falsch" }), /Ungültiger Notiztyp/);
  assert.throws(() => deleteBookingNote(booking, "missing"), /existiert nicht mehr/);

  const cleaning = editBookingNote(booking, NOTE_ID_1, {
    text: `  ${"x".repeat(600)}  `,
    type: "fundsache",
  });
  assert.equal(cleaning.meta.notes[0].text.length, 500);
  assert.equal(cleaning.meta.notes[0].type, "fundsache");
});

test("migrates legacy note numbers once and never reuses gaps", () => {
  const ids = [
    "00000000-0000-4000-8000-000000000001",
    "00000000-0000-4000-8000-000000000002",
    "00000000-0000-4000-8000-000000000003",
    "00000000-0000-4000-8000-000000000004",
  ];
  const booking = {
    cleaning_checklist: {
      meta: {
        next_note_number: 2,
        notes: [
          { id: ids[0], number: 2, text: "Erste" },
          { id: ids[1], number: 2, text: "Doppelt" },
          { id: ids[2], number: -7, text: "Ungültig" },
        ],
      },
    },
  };

  const resolved = resolveBookingNoteId(booking, 3, { id: () => ids[3] });
  assert.equal(resolved.noteId, ids[1]);
  assert.deepEqual(resolved.cleaning.meta.notes.map((note) => note.number), [2, 3, 4]);
  assert.equal(resolved.cleaning.meta.next_note_number, 5);

  const afterDelete = deleteBookingNote(
    { cleaning_checklist: resolved.cleaning },
    ids[0]
  );
  const afterAppend = appendBookingNote(
    { cleaning_checklist: afterDelete },
    { text: "Neu" },
    { id: () => "00000000-0000-4000-8000-000000000005" }
  );
  assert.deepEqual(afterAppend.meta.notes.map((note) => note.number), [3, 4, 5]);
  assert.equal(afterAppend.meta.next_note_number, 6);
});

test("repairs missing malformed and duplicate note ids during resolution", () => {
  const duplicate = "00000000-0000-4000-8000-000000000010";
  const replacements = [
    "00000000-0000-4000-8000-000000000011",
    "00000000-0000-4000-8000-000000000012",
    "00000000-0000-4000-8000-000000000013",
  ];
  let replacementIndex = 0;
  const booking = {
    cleaning_checklist: {
      meta: {
        notes: [
          { id: duplicate, number: 1, text: "Erste" },
          { id: duplicate, number: 2, text: "Doppelt" },
          { id: "not-a-uuid", number: 3, text: "Kaputt" },
          { number: 4, text: "Fehlt" },
        ],
      },
    },
  };

  const migrated = resolveBookingNoteId(booking, 4, {
    id: () => replacements[replacementIndex++],
  });
  assert.equal(migrated.noteId, replacements[2]);
  assert.deepEqual(migrated.cleaning.meta.notes.map((note) => note.id), [duplicate, ...replacements]);
  assert.equal(new Set(migrated.cleaning.meta.notes.map((note) => note.id)).size, 4);
});

test("stable-id mutations fail closed on an originally duplicated requested id", () => {
  const duplicate = "00000000-0000-4000-8000-000000000010";
  const booking = {
    cleaning_checklist: {
      meta: {
        notes: [
          { id: duplicate, number: 1, text: "A" },
          { id: duplicate, number: 2, text: "B" },
        ],
      },
    },
  };
  const original = structuredClone(booking);

  assert.throws(
    () => editBookingNote(booking, duplicate, { text: "Nicht ändern" }),
    (err) => err?.code === "BOOKING_NOTE_ID_CONFLICT"
  );
  assert.throws(
    () => deleteBookingNote(booking, duplicate),
    (err) => err?.code === "BOOKING_NOTE_ID_CONFLICT"
  );
  assert.deepEqual(booking, original);
});

test("stable-id mutations still repair duplicate ids that do not match the target", () => {
  const duplicate = "00000000-0000-4000-8000-000000000010";
  const booking = {
    cleaning_checklist: {
      meta: {
        notes: [
          { id: NOTE_ID_1, number: 1, text: "Ziel" },
          { id: duplicate, number: 2, text: "Legacy A" },
          { id: duplicate, number: 3, text: "Legacy B" },
        ],
      },
    },
  };

  const edited = editBookingNote(booking, NOTE_ID_1, { text: "Bearbeitet" });
  assert.equal(edited.meta.notes[0].text, "Bearbeitet");
  assert.equal(new Set(edited.meta.notes.map((note) => note.id)).size, 3);

  const deleted = deleteBookingNote(booking, NOTE_ID_1);
  assert.deepEqual(deleted.meta.notes.map((note) => note.text), ["Legacy A", "Legacy B"]);
  assert.equal(new Set(deleted.meta.notes.map((note) => note.id)).size, 2);
});

test("keeps the newest 50 notes without reusing dropped numbers", () => {
  let cleaning = {};
  for (let index = 1; index <= 51; index += 1) {
    const suffix = index.toString(16).padStart(12, "0");
    cleaning = appendBookingNote(
      { cleaning_checklist: cleaning },
      { text: `Notiz ${index}` },
      { id: () => `00000000-0000-4000-8000-${suffix}` }
    );
  }

  assert.equal(cleaning.meta.notes.length, 50);
  assert.equal(cleaning.meta.notes[0].number, 2);
  assert.equal(cleaning.meta.notes.at(-1).number, 51);
  assert.equal(cleaning.meta.next_note_number, 52);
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
