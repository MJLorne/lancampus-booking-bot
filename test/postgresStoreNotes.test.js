import test from "node:test";
import assert from "node:assert/strict";

import * as store from "../src/storage/postgresBookingStore.js";

test("PostgreSQL store exposes atomic note edit and delete methods", () => {
  assert.equal(typeof store.editBookingNote, "function");
  assert.equal(typeof store.deleteBookingNote, "function");
});

test.after(async () => {
  await store.closeStore();
});
