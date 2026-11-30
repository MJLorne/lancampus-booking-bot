import fs from "fs/promises";
import { bookingsFile, config } from "../config.js";
import {
  appendBookingNote,
  assertBookingNoteIdUnambiguous,
  deleteBookingNote as deleteBookingNoteInChecklist,
  editBookingNote as editBookingNoteInChecklist,
  normalizeBookingNoteIdentities,
  resolveBookingNoteId as resolveBookingNoteIdInChecklist,
} from "../services/bookingNotesService.js";

let writeQueue = Promise.resolve();

async function ensureDataDir() {
  await fs.mkdir(config.dataDir, { recursive: true });
}

function withLock(fn) {
  writeQueue = writeQueue.then(fn, fn);
  return writeQueue;
}

export async function loadBookings() {
  try {
    await ensureDataDir();
    const raw = await fs.readFile(bookingsFile, "utf8");
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export async function saveBookings(bookings) {
  await ensureDataDir();
  const tmp = `${bookingsFile}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(bookings, null, 2), "utf8");
  await fs.rename(tmp, bookingsFile);
}

export async function getBooking(bookingId) {
  const bookings = await loadBookings();
  return bookings.find((b) => String(b.booking_id) === String(bookingId)) || null;
}

export async function getBookingByChannelId(channelId) {
  if (!channelId) return null;
  const bookings = await loadBookings();
  return bookings.find((b) => String(b.channel_id) === String(channelId)) || null;
}

export async function upsertBooking(entry) {
  return withLock(async () => {
    const bookings = await loadBookings();
    const idx = bookings.findIndex((b) => String(b.booking_id) === String(entry.booking_id));
    const now = new Date().toISOString();

    const merged = {
      ...(idx >= 0 ? bookings[idx] : {}),
      ...entry,
      updated_at: now,
      created_at: idx >= 0 ? bookings[idx].created_at : now,
      reminders_sent: idx >= 0 ? (bookings[idx].reminders_sent || {}) : (entry.reminders_sent || {}),
      archived: entry.archived ?? (idx >= 0 ? bookings[idx].archived : false) ?? false,
      cleaning_checklist: entry.cleaning_checklist ?? (idx >= 0 ? bookings[idx].cleaning_checklist : undefined),
    };

    if (idx >= 0) bookings[idx] = merged;
    else bookings.push(merged);

    await saveBookings(bookings);
    return merged;
  });
}

export async function updateBooking(bookingId, patch) {
  return withLock(async () => {
    const bookings = await loadBookings();
    const idx = bookings.findIndex((b) => String(b.booking_id) === String(bookingId));
    if (idx < 0) return null;

    bookings[idx] = {
      ...bookings[idx],
      ...patch,
      updated_at: new Date().toISOString(),
    };

    await saveBookings(bookings);
    return bookings[idx];
  });
}

export async function mutateCleaningChecklist(bookingId, mutate, { beforeNormalize } = {}) {
  return withLock(async () => {
    const bookings = await loadBookings();
    const idx = bookings.findIndex((b) => String(b.booking_id) === String(bookingId));
    if (idx < 0) return null;

    beforeNormalize?.(bookings[idx]);
    const cleaning = normalizeBookingNoteIdentities(bookings[idx]);
    const nextCleaning = await mutate(cleaning, bookings[idx]);
    bookings[idx] = {
      ...bookings[idx],
      cleaning_checklist: normalizeBookingNoteIdentities({
        ...bookings[idx],
        cleaning_checklist: nextCleaning ?? cleaning,
      }),
      updated_at: new Date().toISOString(),
    };

    await saveBookings(bookings);
    return bookings[idx];
  });
}

export async function addBookingNote(bookingId, note) {
  return mutateCleaningChecklist(bookingId, (cleaning, booking) =>
    appendBookingNote({ ...booking, cleaning_checklist: cleaning }, note)
  );
}

export async function resolveBookingNoteId(bookingId, number) {
  let noteId;
  const booking = await mutateCleaningChecklist(bookingId, (cleaning, currentBooking) => {
    const resolved = resolveBookingNoteIdInChecklist({
      ...currentBooking,
      cleaning_checklist: cleaning,
    }, number);
    noteId = resolved.noteId;
    return resolved.cleaning;
  });
  return booking ? noteId : null;
}

export async function editBookingNote(bookingId, noteId, updates) {
  return mutateCleaningChecklist(
    bookingId,
    (cleaning, booking) => editBookingNoteInChecklist(
      { ...booking, cleaning_checklist: cleaning },
      noteId,
      updates
    ),
    { beforeNormalize: (booking) => assertBookingNoteIdUnambiguous(booking, noteId) }
  );
}

export async function deleteBookingNote(bookingId, noteId) {
  let deletedNote;
  const booking = await mutateCleaningChecklist(
    bookingId,
    (cleaning, currentBooking) => {
      deletedNote = cleaning.meta?.notes?.find((note) => note?.id === noteId);
      return deleteBookingNoteInChecklist({ ...currentBooking, cleaning_checklist: cleaning }, noteId);
    },
    { beforeNormalize: (currentBooking) => assertBookingNoteIdUnambiguous(currentBooking, noteId) }
  );
  return booking ? { booking, deletedNote } : null;
}

export async function markReminderSent(bookingId, daysBefore) {
  return withLock(async () => {
    const bookings = await loadBookings();
    const idx = bookings.findIndex((b) => String(b.booking_id) === String(bookingId));
    if (idx < 0) return;

    const reminders = { ...(bookings[idx].reminders_sent || {}) };
    reminders[String(daysBefore)] = new Date().toISOString();

    bookings[idx] = {
      ...bookings[idx],
      reminders_sent: reminders,
      updated_at: new Date().toISOString(),
    };

    await saveBookings(bookings);
  });
}