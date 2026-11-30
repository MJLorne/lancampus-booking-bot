import { randomUUID } from "node:crypto";

import { normalizeCleaningChecklist } from "./cleaningService.js";

const ALLOWED_NOTE_TYPES = new Set(["allgemein", "sonderwunsch", "schaden", "fundsache"]);

function requireNoteIndex(notes, number) {
  if (!Number.isInteger(number) || number <= 0) {
    throw new Error("Die Notiznummer muss eine positive ganze Zahl sein.");
  }
  const index = number - 1;
  if (index >= notes.length) {
    throw new Error(`Notiz Nr. ${number} wurde nicht gefunden.`);
  }
  return index;
}

function normalizeNoteText(value) {
  const text = String(value || "").trim().slice(0, 500);
  if (!text) throw new Error("Die Notiz darf nicht leer sein.");
  return text;
}

export function appendBookingNote(booking, note, { now = () => new Date(), id = randomUUID } = {}) {
  const cleaning = normalizeCleaningChecklist(booking?.cleaning_checklist);
  cleaning.meta ??= {};
  const existingNotes = Array.isArray(cleaning.meta.notes) ? cleaning.meta.notes : [];
  const type = ALLOWED_NOTE_TYPES.has(note?.type) ? note.type : "allgemein";
  const text = normalizeNoteText(note?.text);

  cleaning.meta.notes = [
    ...existingNotes,
    {
      id: id(),
      type,
      text,
      created_by: note?.created_by || null,
      created_by_name: String(note?.created_by_name || "Unbekannt").slice(0, 100),
      created_at: now().toISOString(),
    },
  ].slice(-50);

  return cleaning;
}

export function editBookingNote(booking, number, updates, { now = () => new Date() } = {}) {
  const cleaning = normalizeCleaningChecklist(booking?.cleaning_checklist);
  cleaning.meta ??= {};
  const notes = Array.isArray(cleaning.meta.notes) ? cleaning.meta.notes : [];
  const index = requireNoteIndex(notes, number);
  const existing = notes[index] && typeof notes[index] === "object" ? notes[index] : {};
  const hasTypeUpdate = updates?.type !== undefined && updates?.type !== null;
  if (hasTypeUpdate && !ALLOWED_NOTE_TYPES.has(updates.type)) {
    throw new Error("Ungültiger Notiztyp.");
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

export function deleteBookingNote(booking, number) {
  const cleaning = normalizeCleaningChecklist(booking?.cleaning_checklist);
  cleaning.meta ??= {};
  const notes = Array.isArray(cleaning.meta.notes) ? cleaning.meta.notes : [];
  const index = requireNoteIndex(notes, number);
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
