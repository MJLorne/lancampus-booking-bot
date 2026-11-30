import test from "node:test";
import assert from "node:assert/strict";

import {
  closeStore,
  deleteBookingNoteWithClient,
  editBookingNoteWithClient,
  resolveBookingNoteIdWithClient,
  withTransaction,
} from "../src/storage/postgresBookingStore.js";

function createClient(initialNotes, meta = {}) {
  let cleaning = { meta: { ...structuredClone(meta), notes: structuredClone(initialNotes) } };
  const queries = [];
  return {
    queries,
    get notes() { return cleaning.meta.notes; },
    get cleaning() { return cleaning; },
    async query(sql, values = []) {
      queries.push({ sql, values });
      if (sql.startsWith("SELECT * FROM bookings")) {
        return { rows: [{ booking_id: "booking-1", cleaning_checklist: cleaning }] };
      }
      if (sql.startsWith("UPDATE bookings SET cleaning_checklist")) {
        cleaning = JSON.parse(values[1]);
        return { rows: [{ booking_id: "booking-1", cleaning_checklist: cleaning }] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
}

function createTransactionalClient(initialNotes, meta = {}) {
  const client = createClient(initialNotes, meta);
  const baseQuery = client.query.bind(client);
  client.events = [];
  client.query = async (sql, values = []) => {
    client.events.push(sql);
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [] };
    return baseQuery(sql, values);
  };
  client.release = (error) => client.events.push(error ? ["release", error] : "release");
  return client;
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

test("PostgreSQL migration repairs duplicate identities and stale numbers under row lock", async () => {
  const duplicate = "00000000-0000-4000-8000-000000000301";
  const client = createClient([
    { id: duplicate, number: 7, text: "Erste" },
    { id: duplicate, number: 7, text: "Zweite" },
    { id: "kaputt", number: 0, text: "Dritte" },
  ], { next_note_number: 1 });

  const targetId = await resolveBookingNoteIdWithClient(client, "booking-1", 8);
  assert.match(client.queries[0].sql, /FOR UPDATE/);
  assert.equal(targetId, client.notes[1].id);
  assert.deepEqual(client.notes.map((note) => note.number), [7, 8, 9]);
  assert.equal(client.cleaning.meta.next_note_number, 10);
  assert.equal(new Set(client.notes.map((note) => note.id)).size, 3);

  const firstId = client.notes[0].id;
  await deleteBookingNoteWithClient(client, "booking-1", firstId);
  assert.equal(await resolveBookingNoteIdWithClient(client, "booking-1", 8), targetId);
  await assert.rejects(
    resolveBookingNoteIdWithClient(client, "booking-1", 7),
    (err) => err?.code === "BOOKING_NOTE_NOT_FOUND"
  );
});

test("PostgreSQL mutations roll back without updating an originally ambiguous requested id", async (t) => {
  const duplicate = "00000000-0000-4000-8000-000000000302";
  for (const [name, mutate] of [
    ["edit", (client) => editBookingNoteWithClient(client, "booking-1", duplicate, { text: "Nicht ändern" })],
    ["delete", (client) => deleteBookingNoteWithClient(client, "booking-1", duplicate)],
  ]) {
    await t.test(name, async () => {
      const original = [
        { id: duplicate, number: 1, text: "A" },
        { id: duplicate, number: 2, text: "B" },
      ];
      const client = createTransactionalClient(original);

      await assert.rejects(
        withTransaction(() => mutate(client), { connect: async () => client }),
        (err) => err?.code === "BOOKING_NOTE_ID_CONFLICT"
      );

      assert.deepEqual(client.notes, original);
      assert.deepEqual(client.events.filter((event) => typeof event === "string" && /^(BEGIN|COMMIT|ROLLBACK)$/.test(event)), [
        "BEGIN",
        "ROLLBACK",
      ]);
      assert.equal(client.queries.some(({ sql }) => sql.startsWith("UPDATE bookings SET cleaning_checklist")), false);
    });
  }
});

test("PostgreSQL transaction commits and releases a healthy client normally", async () => {
  const events = [];
  const client = {
    query: async (sql) => events.push(sql),
    release: (error) => events.push(error ? ["release", error] : "release"),
  };

  const result = await withTransaction(async () => {
    events.push("operation");
    return "ok";
  }, { connect: async () => client });

  assert.equal(result, "ok");
  assert.deepEqual(events, ["BEGIN", "operation", "COMMIT", "release"]);
});

test("PostgreSQL transaction rolls back and normally releases after an operation failure", async () => {
  const events = [];
  const operationError = new Error("operation failed");
  const client = {
    query: async (sql) => events.push(sql),
    release: (error) => events.push(error ? ["release", error] : "release"),
  };

  await assert.rejects(
    withTransaction(async () => {
      events.push("operation");
      throw operationError;
    }, { connect: async () => client }),
    operationError
  );
  assert.deepEqual(events, ["BEGIN", "operation", "ROLLBACK", "release"]);
});

test("PostgreSQL transaction destroys a client when rollback fails", async () => {
  const events = [];
  const operationError = new Error("operation failed");
  const rollbackError = new Error("rollback failed");
  const client = {
    async query(sql) {
      events.push(sql);
      if (sql === "ROLLBACK") throw rollbackError;
    },
    release(error) {
      events.push(["release", error]);
    },
  };

  await assert.rejects(
    withTransaction(async () => {
      events.push("operation");
      throw operationError;
    }, { connect: async () => client }),
    operationError
  );
  assert.deepEqual(events, [
    "BEGIN",
    "operation",
    "ROLLBACK",
    ["release", rollbackError],
  ]);
});

test.after(async () => {
  await closeStore();
});
