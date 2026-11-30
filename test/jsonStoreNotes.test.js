import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const dataDir = path.join(process.cwd(), ".test-data-booking-notes");
process.env.DATA_DIR = dataDir;
const store = await import("../src/storage/jsonBookingStore.js");

async function resetStore() {
  await fs.rm(dataDir, { recursive: true, force: true });
  await store.saveBookings([{
    booking_id: "booking-1",
    channel_id: "channel-1",
    cleaning_checklist: {},
  }]);
}

test("JSON store keeps concurrent note appends", async () => {
  await resetStore();

  await Promise.all([
    store.addBookingNote("booking-1", { type: "allgemein", text: "Erste", created_by_name: "A" }),
    store.addBookingNote("booking-1", { type: "sonderwunsch", text: "Zweite", created_by_name: "B" }),
  ]);

  const booking = await store.getBooking("booking-1");
  assert.deepEqual(
    booking.cleaning_checklist.meta.notes.map((note) => note.text).sort(),
    ["Erste", "Zweite"]
  );
});

test("JSON store serializes a cleaning mutation with a note append", async () => {
  await resetStore();

  const cleaningUpdate = store.mutateCleaningChecklist("booking-1", async (cleaning) => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    cleaning.areas.gaming.tasks.plaetze.done = true;
    return cleaning;
  });
  const noteUpdate = store.addBookingNote("booking-1", {
    type: "schaden",
    text: "Kabel defekt",
    created_by_name: "Team",
  });

  await Promise.all([cleaningUpdate, noteUpdate]);
  const booking = await store.getBooking("booking-1");
  assert.equal(booking.cleaning_checklist.areas.gaming.tasks.plaetze.done, true);
  assert.equal(booking.cleaning_checklist.meta.notes[0].text, "Kabel defekt");
});

test("JSON store atomically edits a numbered note without losing concurrent checklist changes", async () => {
  await resetStore();
  await store.addBookingNote("booking-1", {
    type: "allgemein",
    text: "Alt",
    created_by: "creator-1",
    created_by_name: "Ersteller",
  });

  const cleaningUpdate = store.mutateCleaningChecklist("booking-1", async (cleaning) => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    cleaning.areas.gaming.tasks.plaetze.done = true;
    return cleaning;
  });
  const noteId = await store.resolveBookingNoteId("booking-1", 1);
  const noteUpdate = store.editBookingNote("booking-1", noteId, {
    type: "schaden",
    text: "Neu",
    updated_by: "editor-1",
    updated_by_name: "Bearbeiter",
  });

  await Promise.all([cleaningUpdate, noteUpdate]);
  const booking = await store.getBooking("booking-1");
  assert.equal(booking.cleaning_checklist.areas.gaming.tasks.plaetze.done, true);
  assert.equal(booking.cleaning_checklist.meta.notes[0].text, "Neu");
  assert.equal(booking.cleaning_checklist.meta.notes[0].type, "schaden");
  assert.equal(booking.cleaning_checklist.meta.notes[0].created_by, "creator-1");
  assert.equal(booking.cleaning_checklist.meta.notes[0].updated_by, "editor-1");
});

test("JSON store deletes only the selected note by its displayed number", async () => {
  await resetStore();
  await store.addBookingNote("booking-1", { type: "allgemein", text: "Erste" });
  await store.addBookingNote("booking-1", { type: "schaden", text: "Zweite" });
  await store.addBookingNote("booking-1", { type: "fundsache", text: "Dritte" });

  const noteId = await store.resolveBookingNoteId("booking-1", 2);
  await store.deleteBookingNote("booking-1", noteId);

  const booking = await store.getBooking("booking-1");
  assert.deepEqual(
    booking.cleaning_checklist.meta.notes.map((note) => note.text),
    ["Erste", "Dritte"]
  );
});

test("JSON store keeps stale overview numbers bound after an earlier note is deleted", async () => {
  await resetStore();
  await store.addBookingNote("booking-1", { type: "allgemein", text: "Erste" });
  await store.addBookingNote("booking-1", { type: "schaden", text: "Zweite" });
  await store.addBookingNote("booking-1", { type: "fundsache", text: "Dritte" });

  const firstId = await store.resolveBookingNoteId("booking-1", 1);
  await store.deleteBookingNote("booking-1", firstId);

  const staleSecondId = await store.resolveBookingNoteId("booking-1", 2);
  await store.editBookingNote("booking-1", staleSecondId, { text: "Zweite bearbeitet" });

  const booking = await store.getBooking("booking-1");
  assert.deepEqual(
    booking.cleaning_checklist.meta.notes.map(({ number, text }) => ({ number, text })),
    [
      { number: 2, text: "Zweite bearbeitet" },
      { number: 3, text: "Dritte" },
    ]
  );
  await assert.rejects(
    store.resolveBookingNoteId("booking-1", 1),
    (err) => err?.code === "BOOKING_NOTE_NOT_FOUND"
  );
});

test("JSON store atomically repairs duplicate and malformed legacy note identities", async () => {
  await resetStore();
  const duplicate = "00000000-0000-4000-8000-000000000201";
  await store.mutateCleaningChecklist("booking-1", (cleaning) => {
    cleaning.meta.notes = [
      { id: duplicate, number: 7, text: "Erste" },
      { id: duplicate, number: 7, text: "Zweite" },
      { id: "kaputt", number: null, text: "Dritte" },
    ];
    cleaning.meta.next_note_number = 1;
    return cleaning;
  });

  const targetId = await store.resolveBookingNoteId("booking-1", 8);
  const booking = await store.getBooking("booking-1");
  const notes = booking.cleaning_checklist.meta.notes;
  assert.equal(targetId, notes[1].id);
  assert.deepEqual(notes.map((note) => note.number), [7, 8, 9]);
  assert.equal(booking.cleaning_checklist.meta.next_note_number, 10);
  assert.equal(new Set(notes.map((note) => note.id)).size, 3);
  assert.ok(notes.every((note) => /^[0-9a-f-]{36}$/i.test(note.id)));
});

test("JSON store binds a displayed number to a stable id before concurrent shifts", async () => {
  await resetStore();
  await store.mutateCleaningChecklist("booking-1", (cleaning) => {
    cleaning.meta.notes = [
      { type: "allgemein", text: "Erste" },
      { type: "schaden", text: "Zweite" },
      { type: "fundsache", text: "Dritte" },
    ];
    return cleaning;
  });

  const targetId = await store.resolveBookingNoteId("booking-1", 2);
  const firstId = await store.resolveBookingNoteId("booking-1", 1);
  const withIds = await store.getBooking("booking-1");
  assert.ok(withIds.cleaning_checklist.meta.notes.every((note) => note.id));

  await store.deleteBookingNote("booking-1", firstId);
  await store.editBookingNote("booking-1", targetId, { text: "Zweite bearbeitet" });

  const shifted = await store.getBooking("booking-1");
  assert.equal(shifted.cleaning_checklist.meta.notes[0].id, targetId);
  assert.deepEqual(shifted.cleaning_checklist.meta.notes.map((note) => note.text), [
    "Zweite bearbeitet",
    "Dritte",
  ]);

  await store.deleteBookingNote("booking-1", targetId);
  await assert.rejects(
    store.deleteBookingNote("booking-1", targetId),
    (err) => err?.code === "BOOKING_NOTE_NOT_FOUND"
  );
  const afterConflict = await store.getBooking("booking-1");
  assert.deepEqual(afterConflict.cleaning_checklist.meta.notes.map((note) => note.text), ["Dritte"]);
});

test("JSON store rejects an originally duplicated requested id without persisting repairs", async () => {
  await resetStore();
  const duplicate = "00000000-0000-4000-8000-000000000202";
  const original = [{
    booking_id: "booking-1",
    channel_id: "channel-1",
    cleaning_checklist: {
      meta: {
        notes: [
          { id: duplicate, number: 1, text: "A" },
          { id: duplicate, number: 2, text: "B" },
        ],
      },
    },
  }];
  await store.saveBookings(original);

  await assert.rejects(
    store.editBookingNote("booking-1", duplicate, { text: "Nicht ändern" }),
    (err) => err?.code === "BOOKING_NOTE_ID_CONFLICT"
  );
  assert.deepEqual(await store.loadBookings(), original);

  await assert.rejects(
    store.deleteBookingNote("booking-1", duplicate),
    (err) => err?.code === "BOOKING_NOTE_ID_CONFLICT"
  );
  assert.deepEqual(await store.loadBookings(), original);
});

test.after(async () => {
  await fs.rm(dataDir, { recursive: true, force: true });
});
