import test from "node:test";
import assert from "node:assert/strict";

import { handleChatInputCommand } from "../src/discord/commands.js";
import { appendBookingNote } from "../src/services/bookingNotesService.js";

function createNoteInteraction({ type = "sonderwunsch", text = "Beamer vorbereiten" } = {}) {
  const events = [];
  const interaction = {
    commandName: "notiz",
    channel: { id: "channel-1" },
    member: { displayName: "Lukas" },
    user: { id: "user-1", username: "lukas" },
    options: {
      getString(name) {
        if (name === "typ") return type;
        if (name === "text") return text;
        return null;
      },
    },
    isChatInputCommand: () => true,
    deferReply: async () => events.push("defer"),
    editReply: async (payload) => events.push(payload),
  };
  return { interaction, events };
}

function createNoteManagementInteraction(commandName, {
  number = 2,
  text = "Neuer Text",
  type = null,
} = {}) {
  const events = [];
  const interaction = {
    commandName,
    channel: { id: "channel-1" },
    member: { displayName: "Lukas" },
    user: { id: "user-1", username: "lukas" },
    options: {
      getInteger(name) {
        return name === "nummer" ? number : null;
      },
      getString(name) {
        if (name === "text") return text;
        if (name === "typ") return type;
        return null;
      },
    },
    isChatInputCommand: () => true,
    deferReply: async (payload) => events.push({ kind: "defer", payload }),
    editReply: async (payload) => events.push({ kind: "edit", payload }),
  };
  return { interaction, events };
}

test("/notiz stores a structured note without overwriting an old checklist", async () => {
  const oldChecklist = {
    version: 1,
    meta: { completed: false },
    areas: {
      gaming: {
        label: "Gaming",
        completed: false,
        tasks: { plaetze: { label: "Plätze", done: true } },
      },
    },
  };
  const booking = {
    booking_id: "booking-1",
    cleaning_checklist: oldChecklist,
  };
  let savedChecklist;
  let syncedBooking;
  const store = {
    getBookingByChannelId: async () => booking,
    addBookingNote: async (_id, note) => {
      savedChecklist = appendBookingNote(booking, note);
      return { ...booking, cleaning_checklist: savedChecklist };
    },
  };
  const { interaction, events } = createNoteInteraction();

  const handled = await handleChatInputCommand(interaction, {
    store,
    client: {},
    syncBookingChannelFn: async ({ booking: updated }) => {
      syncedBooking = updated;
    },
  });

  assert.equal(handled, true);
  assert.equal(events[0], "defer");
  assert.equal(savedChecklist.areas.gaming.tasks.plaetze.done, true);
  assert.equal(savedChecklist.meta.notes.length, 1);
  assert.deepEqual(
    {
      type: savedChecklist.meta.notes[0].type,
      text: savedChecklist.meta.notes[0].text,
      created_by: savedChecklist.meta.notes[0].created_by,
      created_by_name: savedChecklist.meta.notes[0].created_by_name,
    },
    {
      type: "sonderwunsch",
      text: "Beamer vorbereiten",
      created_by: "user-1",
      created_by_name: "Lukas",
    }
  );
  assert.equal(syncedBooking.booking_id, "booking-1");
  assert.match(events.at(-1).content, /Sonderwunsch gespeichert/);
});

test("/notiz rejects use outside a booking channel", async () => {
  const { interaction, events } = createNoteInteraction();
  const handled = await handleChatInputCommand(interaction, {
    store: { getBookingByChannelId: async () => null },
    client: {},
  });

  assert.equal(handled, true);
  assert.equal(events[0], "defer");
  assert.match(events.at(-1).content, /keine Buchung gefunden/);
});

test("/notiz finalizes the deferred reply when booking lookup fails", async () => {
  const { interaction, events } = createNoteInteraction();
  const handled = await handleChatInputCommand(interaction, {
    store: {
      getBookingByChannelId: async () => {
        throw new Error("database unavailable");
      },
    },
    client: {},
  });

  assert.equal(handled, true);
  assert.equal(events[0], "defer");
  assert.match(events.at(-1).content, /Notiz konnte nicht gespeichert werden/);
  assert.doesNotMatch(events.at(-1).content, /database unavailable/);
});

test("/notiz reports a saved note separately from a failed overview refresh", async () => {
  const booking = { booking_id: "booking-1", cleaning_checklist: {} };
  let addCalls = 0;
  const { interaction, events } = createNoteInteraction();

  const handled = await handleChatInputCommand(interaction, {
    store: {
      getBookingByChannelId: async () => booking,
      addBookingNote: async () => {
        addCalls += 1;
        return { ...booking, cleaning_checklist: appendBookingNote(booking, {
          type: "sonderwunsch",
          text: "Beamer vorbereiten",
          created_by_name: "Lukas",
        }) };
      },
    },
    client: {},
    syncBookingChannelFn: async () => {
      throw new Error("Discord unavailable");
    },
  });

  assert.equal(handled, true);
  assert.equal(addCalls, 1);
  assert.match(events.at(-1).content, /Sonderwunsch wurde gespeichert/);
  assert.match(events.at(-1).content, /Übersicht konnte nicht aktualisiert werden/);
});

test("/notiz-bearbeiten binds the selected number to an id before editing", async () => {
  const booking = { booking_id: "booking-1", cleaning_checklist: {} };
  const updatedBooking = { ...booking, cleaning_checklist: { meta: { notes: [{ id: "note-2", text: "Neu" }] } } };
  const calls = [];
  const { interaction, events } = createNoteManagementInteraction("notiz-bearbeiten", {
    number: 2,
    text: "  Neu  ",
    type: "schaden",
  });

  const handled = await handleChatInputCommand(interaction, {
    store: {
      getBookingByChannelId: async () => booking,
      resolveBookingNoteId: async (bookingId, number) => {
        calls.push({ kind: "resolve", bookingId, number });
        return "note-2";
      },
      editBookingNote: async (bookingId, noteId, updates) => {
        calls.push({ kind: "persist", bookingId, noteId, updates });
        return updatedBooking;
      },
    },
    client: {},
    syncBookingChannelFn: async ({ booking: syncedBooking }) => {
      calls.push({ kind: "sync", booking: syncedBooking });
    },
  });

  assert.equal(handled, true);
  assert.equal(events[0].kind, "defer");
  assert.deepEqual(calls[0], { kind: "resolve", bookingId: "booking-1", number: 2 });
  assert.deepEqual(calls[1], {
    kind: "persist",
    bookingId: "booking-1",
    noteId: "note-2",
    updates: {
      type: "schaden",
      text: "  Neu  ",
      updated_by: "user-1",
      updated_by_name: "Lukas",
    },
  });
  assert.deepEqual(calls[2], { kind: "sync", booking: updatedBooking });
  assert.match(events.at(-1).payload.content, /Notiz Nr\. 2 bearbeitet/);
});

test("/notiz-löschen deletes by bound id and writes a recovery audit record", async () => {
  const booking = { booking_id: "booking-1", cleaning_checklist: {} };
  const updatedBooking = { ...booking, cleaning_checklist: { meta: { notes: [] } } };
  const deletedNote = {
    id: "note-3",
    number: 3,
    type: "schaden",
    text: `Kabel defekt ${"x".repeat(500)}`,
  };
  const calls = [];
  const { interaction, events } = createNoteManagementInteraction("notiz-löschen", { number: 3 });

  const handled = await handleChatInputCommand(interaction, {
    store: {
      getBookingByChannelId: async () => booking,
      resolveBookingNoteId: async (bookingId, number) => {
        calls.push({ kind: "resolve", bookingId, number });
        return deletedNote.id;
      },
      deleteBookingNote: async (bookingId, noteId) => {
        calls.push({ kind: "persist", bookingId, noteId });
        return { booking: updatedBooking, deletedNote };
      },
    },
    audit: {
      log: async () => { throw new Error("tolerant audit path must not be used"); },
      logChecked: async (message) => calls.push({ kind: "audit", message }),
    },
    client: {},
    syncBookingChannelFn: async ({ booking: syncedBooking }) => {
      calls.push({ kind: "sync", booking: syncedBooking });
    },
  });

  assert.equal(handled, true);
  assert.equal(events[0].kind, "defer");
  assert.deepEqual(calls.slice(0, 2), [
    { kind: "resolve", bookingId: "booking-1", number: 3 },
    { kind: "persist", bookingId: "booking-1", noteId: "note-3" },
  ]);
  assert.equal(calls[2].kind, "audit");
  assert.match(calls[2].message, /booking-1/);
  assert.match(calls[2].message, /user-1/);
  assert.match(calls[2].message, /Lukas/);
  assert.match(calls[2].message, /note-3/);
  assert.match(calls[2].message, /note_number=3/);
  assert.match(calls[2].message, /schaden/);
  assert.match(calls[2].message, /Kabel defekt/);
  assert.ok(calls[2].message.length < 2000);
  assert.match(calls[2].message, /\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(calls[3], { kind: "sync", booking: updatedBooking });
  assert.match(events.at(-1).payload.content, /Notiz Nr\. 3 wurde gelöscht/);
});

test("note management commands reject channels without a booking after an ephemeral defer", async (t) => {
  for (const commandName of ["notiz-bearbeiten", "notiz-löschen"]) {
    await t.test(commandName, async () => {
      const { interaction, events } = createNoteManagementInteraction(commandName);
      const handled = await handleChatInputCommand(interaction, {
        store: { getBookingByChannelId: async () => null },
        client: {},
      });

      assert.equal(handled, true);
      assert.equal(events[0].kind, "defer");
      assert.ok(events[0].payload.flags);
      assert.match(events.at(-1).payload.content, /keine Buchung gefunden/);
    });
  }
});

test("note management commands report nonexistent note numbers without refreshing", async (t) => {
  for (const commandName of ["notiz-bearbeiten", "notiz-löschen"]) {
    await t.test(commandName, async () => {
      let syncCalls = 0;
      const { interaction, events } = createNoteManagementInteraction(commandName, { number: 99 });
      const handled = await handleChatInputCommand(interaction, {
        store: {
          getBookingByChannelId: async () => ({ booking_id: "booking-1" }),
          resolveBookingNoteId: async () => {
            const err = new Error("Notiz Nr. 99 wurde nicht gefunden.");
            err.code = "BOOKING_NOTE_NOT_FOUND";
            throw err;
          },
        },
        client: {},
        syncBookingChannelFn: async () => { syncCalls += 1; },
      });

      assert.equal(handled, true);
      assert.equal(syncCalls, 0);
      assert.equal(events.at(-1).payload.content, "❌ Notiz Nr. 99 wurde nicht gefunden.");
    });
  }
});

test("a failed deletion audit does not roll back deletion and is reported as a warning", async () => {
  const booking = { booking_id: "booking-1" };
  let syncCalls = 0;
  const { interaction, events } = createNoteManagementInteraction("notiz-löschen", { number: 1 });

  const handled = await handleChatInputCommand(interaction, {
    store: {
      getBookingByChannelId: async () => booking,
      resolveBookingNoteId: async () => "note-1",
      deleteBookingNote: async () => ({
        booking,
        deletedNote: { id: "note-1", type: "allgemein", text: "Wiederherstellbar" },
      }),
    },
    audit: { logChecked: async () => { throw new Error("audit unavailable"); } },
    client: {},
    syncBookingChannelFn: async () => { syncCalls += 1; },
  });

  assert.equal(handled, true);
  assert.equal(syncCalls, 1);
  assert.match(events.at(-1).payload.content, /wurde gelöscht/);
  assert.match(events.at(-1).payload.content, /Audit-Protokoll konnte nicht geschrieben werden/);
});

test("note management commands distinguish saved changes from overview sync failures", async (t) => {
  const cases = [
    ["notiz-bearbeiten", "editBookingNote", /wurde bearbeitet/],
    ["notiz-löschen", "deleteBookingNote", /wurde gelöscht/],
  ];
  for (const [commandName, methodName, successPattern] of cases) {
    await t.test(commandName, async () => {
      const booking = { booking_id: "booking-1" };
      const { interaction, events } = createNoteManagementInteraction(commandName);
      const handled = await handleChatInputCommand(interaction, {
        store: {
          getBookingByChannelId: async () => booking,
          resolveBookingNoteId: async () => "note-1",
          [methodName]: async () => methodName === "deleteBookingNote"
            ? { booking, deletedNote: { id: "note-1", type: "allgemein", text: "Alt" } }
            : booking,
        },
        client: {},
        syncBookingChannelFn: async () => {
          throw new Error("Discord unavailable");
        },
      });

      assert.equal(handled, true);
      assert.match(events.at(-1).payload.content, successPattern);
      assert.match(events.at(-1).payload.content, /Übersicht konnte nicht aktualisiert werden/);
    });
  }
});
