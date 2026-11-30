import test from "node:test";
import assert from "node:assert/strict";

import {
  closeStore,
  deleteBookingNoteWithClient,
  editBookingNoteWithClient,
  resolveBookingNoteIdWithClient,
} from "../src/storage/postgresBookingStore.js";

function createClient(initialNotes) {
  let notes = structuredClone(initialNotes);
  const queries = [];
  return {
    queries,
    get notes() { return notes; },
    async query(sql, values = []) {
      queries.push({ sql, values });
      if (sql.startsWith("SELECT * FROM bookings")) {
        return { rows: [{ booking_id: "booking-1", cleaning_checklist: { meta: { notes } } }] };
      }
      if (sql.startsWith("UPDATE bookings SET cleaning_checklist")) {
        notes = JSON.parse(values[1]).meta.notes;
        return { rows: [{ booking_id: "booking-1", cleaning_checklist: JSON.parse(values[1]) }] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
}

test("PostgreSQL resolver locks the row, persists legacy ids, and edits the bound id", async () => {
  const client = createClient([
    { type: "allgemein", text: "Erste" },
    { type: "schaden", text: "Zweite" },
  ]);

  const targetId = await resolveBookingNoteIdWithClient(client, "booking-1", 2);
  assert.match(client.queries[0].sql, /FOR UPDATE/);
  assert.ok(client.notes.every((note) => note.id));

  client.notes.shift();
  await editBookingNoteWithClient(client, "booking-1", targetId, { text: "Gebunden" });
  assert.deepEqual(client.notes.map((note) => note.text), ["Gebunden"]);

  await deleteBookingNoteWithClient(client, "booking-1", targetId);
  await assert.rejects(
    deleteBookingNoteWithClient(client, "booking-1", targetId),
    (err) => err?.code === "BOOKING_NOTE_NOT_FOUND"
  );
  assert.deepEqual(client.notes, []);
});

test.after(async () => {
  await closeStore();
});
