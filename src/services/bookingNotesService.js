import { randomUUID } from "node:crypto";

import { normalizeCleaningChecklist } from "./cleaningService.js";

const ALLOWED_NOTE_TYPES = new Set(["allgemein", "sonderwunsch", "schaden", "fundsache"]);

export class BookingNoteError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "BookingNoteError";
    this.code = code;
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isPositiveNoteNumber(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function requireNextNoteNumber(value) {
  if (!isPositiveNoteNumber(value)) {
    throw new BookingNoteError(
      "BOOKING_NOTE_NUMBER_CONFLICT",
      "Es kann keine eindeutige Notiznummer mehr vergeben werden. Die Änderung wurde abgebrochen."
    );
  }
  return value;
}

function requireAllocatableNoteNumber(value) {
  requireNextNoteNumber(value);
  if (value >= Number.MAX_SAFE_INTEGER) {
    throw new BookingNoteError(
      "BOOKING_NOTE_NUMBER_CONFLICT",
      "Es kann keine eindeutige Notiznummer mehr vergeben werden. Die Änderung wurde abgebrochen."
    );
  }
  return value;
}

function requireNoteNumberIndex(notes, number) {
  if (!isPositiveNoteNumber(number)) {
    throw new BookingNoteError(
      "INVALID_BOOKING_NOTE_NUMBER",
      "Die Notiznummer muss eine positive ganze Zahl sein."
    );
  }
  const matches = notes.reduce((indexes, note, index) => {
    if (note?.number === number) indexes.push(index);
    return indexes;
  }, []);
  if (matches.length !== 1) {
    throw new BookingNoteError("BOOKING_NOTE_NOT_FOUND", `Notiz Nr. ${number} wurde nicht gefunden.`);
  }
  return matches[0];
}

function requireNoteIdIndex(notes, noteId) {
  const matches = notes.reduce((indexes, note, index) => {
    if (note?.id === noteId) indexes.push(index);
    return indexes;
  }, []);
  if (matches.length > 1) {
    throw new BookingNoteError(
      "BOOKING_NOTE_ID_CONFLICT",
      "Die ausgewählte Notiz ist nicht eindeutig. Die Änderung wurde aus Sicherheitsgründen abgebrochen."
    );
  }
  if (matches.length === 0) {
    throw new BookingNoteError(
      "BOOKING_NOTE_NOT_FOUND",
      "Die ausgewählte Notiz existiert nicht mehr. Bitte aktualisiere die Übersicht und versuche es erneut."
    );
  }
  return matches[0];
}

export function assertBookingNoteIdUnambiguous(booking, noteId) {
  const notes = booking?.cleaning_checklist?.meta?.notes;
  if (!Array.isArray(notes)) return;
  const matches = notes.filter((note) => note?.id === noteId);
  if (matches.length > 1) {
    throw new BookingNoteError(
      "BOOKING_NOTE_ID_CONFLICT",
      "Die ausgewählte Notiz ist nicht eindeutig. Die Änderung wurde aus Sicherheitsgründen abgebrochen."
    );
  }
}

function normalizeNoteText(value) {
  const text = String(value || "").trim().slice(0, 500);
  if (!text) throw new BookingNoteError("INVALID_BOOKING_NOTE_TEXT", "Die Notiz darf nicht leer sein.");
  return text;
}

function createUniqueNoteId(usedIds, id) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = id();
    const identityKey = typeof candidate === "string" ? candidate.toLowerCase() : "";
    if (UUID_PATTERN.test(identityKey) && !usedIds.has(identityKey)) {
      usedIds.add(identityKey);
      return candidate;
    }
  }
  throw new BookingNoteError(
    "BOOKING_NOTE_ID_CONFLICT",
    "Für die Notizen konnte keine eindeutige ID erzeugt werden. Die Änderung wurde abgebrochen."
  );
}

export function normalizeBookingNoteIdentities(booking, { id = randomUUID } = {}) {
  const cleaning = normalizeCleaningChecklist(booking?.cleaning_checklist);
  cleaning.meta ??= {};
  const notes = Array.isArray(cleaning.meta.notes) ? cleaning.meta.notes : [];

  const usedNumbers = new Set();
  let maxNumber = 0;
  for (const note of notes) {
    if (isPositiveNoteNumber(note?.number) && !usedNumbers.has(note.number)) {
      usedNumbers.add(note.number);
      maxNumber = Math.max(maxNumber, note.number);
    }
  }
  let nextNumber = isPositiveNoteNumber(cleaning.meta.next_note_number)
    ? Math.max(cleaning.meta.next_note_number, maxNumber + 1)
    : maxNumber + 1;

  const assignedNumbers = new Set();
  const usedIds = new Set();
  cleaning.meta.notes = notes.map((rawNote) => {
    const note = rawNote && typeof rawNote === "object" ? rawNote : {};
    let number = note.number;
    if (!isPositiveNoteNumber(number) || assignedNumbers.has(number)) {
      while (usedNumbers.has(nextNumber) || assignedNumbers.has(nextNumber)) nextNumber += 1;
      requireAllocatableNoteNumber(nextNumber);
      number = nextNumber;
      nextNumber += 1;
    }
    assignedNumbers.add(number);
    usedNumbers.add(number);

    let noteId = note.id;
    const identityKey = typeof noteId === "string" ? noteId.toLowerCase() : "";
    if (!UUID_PATTERN.test(identityKey) || usedIds.has(identityKey)) {
      noteId = createUniqueNoteId(usedIds, id);
    } else {
      usedIds.add(identityKey);
    }
    return { ...note, id: noteId, number };
  });

  const normalizedMax = cleaning.meta.notes.reduce(
    (maximum, note) => Math.max(maximum, note.number),
    0
  );
  cleaning.meta.next_note_number = requireNextNoteNumber(
    Math.max(nextNumber, normalizedMax + 1)
  );
  return cleaning;
}

export const assignMissingBookingNoteIds = normalizeBookingNoteIdentities;

export function resolveBookingNoteId(booking, number, options) {
  const cleaning = normalizeBookingNoteIdentities(booking, options);
  const noteId = cleaning.meta.notes[requireNoteNumberIndex(cleaning.meta.notes, number)].id;
  return { cleaning, noteId };
}

export function appendBookingNote(booking, note, { now = () => new Date(), id = randomUUID } = {}) {
  const cleaning = normalizeBookingNoteIdentities(booking, { id });
  const existingNotes = Array.isArray(cleaning.meta.notes) ? cleaning.meta.notes : [];
  const type = ALLOWED_NOTE_TYPES.has(note?.type) ? note.type : "allgemein";
  const text = normalizeNoteText(note?.text);
  const noteId = createUniqueNoteId(
    new Set(existingNotes.map((entry) => entry.id.toLowerCase())),
    id
  );

  const number = requireAllocatableNoteNumber(cleaning.meta.next_note_number);
  cleaning.meta.notes = [
    ...existingNotes,
    {
      id: noteId,
      number,
      type,
      text,
      created_by: note?.created_by || null,
      created_by_name: String(note?.created_by_name || "Unbekannt").slice(0, 100),
      created_at: now().toISOString(),
    },
  ].slice(-50);
  cleaning.meta.next_note_number = number + 1;

  return cleaning;
}

export function editBookingNote(booking, noteId, updates, { now = () => new Date(), id = randomUUID } = {}) {
  assertBookingNoteIdUnambiguous(booking, noteId);
  const cleaning = normalizeBookingNoteIdentities(booking, { id });
  const notes = Array.isArray(cleaning.meta.notes) ? cleaning.meta.notes : [];
  const index = requireNoteIdIndex(notes, noteId);
  const existing = notes[index] && typeof notes[index] === "object" ? notes[index] : {};
  const hasTypeUpdate = updates?.type !== undefined && updates?.type !== null;
  if (hasTypeUpdate && !ALLOWED_NOTE_TYPES.has(updates.type)) {
    throw new BookingNoteError("INVALID_BOOKING_NOTE_TYPE", "Ungültiger Notiztyp.");
  }

  cleaning.meta.notes = notes.map((note, noteIndex) => noteIndex === index ? {
    ...existing,
    ...(hasTypeUpdate ? { type: updates.type } : {}),
    text: normalizeNoteText(updates?.text),
    updated_by: updates?.updated_by || null,
    updated_by_name: String(updates?.updated_by_name || "Unbekannt").slice(0, 100),
    updated_at: now().toISOString(),
  } : note);

  return cleaning;
}

export function deleteBookingNote(booking, noteId, { id = randomUUID } = {}) {
  assertBookingNoteIdUnambiguous(booking, noteId);
  const cleaning = normalizeBookingNoteIdentities(booking, { id });
  const notes = Array.isArray(cleaning.meta.notes) ? cleaning.meta.notes : [];
  const index = requireNoteIdIndex(notes, noteId);
  cleaning.meta.notes = notes.filter((_, noteIndex) => noteIndex !== index);
  return cleaning;
}

export function noteTypeLabel(type) {
  return {
    allgemein: "Notiz",
    sonderwunsch: "Sonderwunsch",
    schaden: "Schaden",
    fundsache: "Fundsache",
  }[type] || "Notiz";
}
