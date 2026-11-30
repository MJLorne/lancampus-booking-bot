import pg from "pg";
import { config } from "../config.js";
import {
  appendBookingNote,
  assertBookingNoteIdUnambiguous,
  deleteBookingNote as deleteBookingNoteInChecklist,
  editBookingNote as editBookingNoteInChecklist,
  normalizeBookingNoteIdentities,
  resolveBookingNoteId as resolveBookingNoteIdInChecklist,
} from "../services/bookingNotesService.js";

const { Pool } = pg;

const pool = new Pool({
  connectionString: config.databaseUrl,
});

function mapRow(row) {
  if (!row) return null;

  return {
    booking_id: row.booking_id,
    booking_date: row.booking_date,
    start_date: row.start_date,
    end_date: row.end_date,
    start_time: row.start_time,
    end_time: row.end_time,
    firstname: row.firstname,
    lastname: row.lastname,
    persons: row.persons,
    laundry_package: row.laundry_package,
    club_name: row.club_name,
    channel_id: row.channel_id,
    channel_name: row.channel_name,
    overview_message_id: row.overview_message_id,
    cleaning_overview_message_id: row.cleaning_overview_message_id,
    cleaning_select_message_id: row.cleaning_select_message_id,
    cleaning_detail_message_id: row.cleaning_detail_message_id,
    assignee: row.assignee,
    cleaning_checklist: row.cleaning_checklist,
    cleaning_picked_task: row.cleaning_picked_task,
    reminders_sent: row.reminders_sent,
    archived: row.archived,
    archived_at: row.archived_at?.toISOString?.() || row.archived_at || null,
    archived_reason: row.archived_reason || null,
    reactivated_at: row.reactivated_at?.toISOString?.() || row.reactivated_at || null,
    created_at: row.created_at?.toISOString?.() || row.created_at,
    updated_at: row.updated_at?.toISOString?.() || row.updated_at,
  };
}

export async function loadBookings() {
  const res = await pool.query(`SELECT * FROM bookings ORDER BY created_at ASC`);
  return res.rows.map(mapRow);
}

export async function saveBookings() {
  throw new Error("saveBookings is not supported for postgres storage");
}

export async function getBooking(bookingId) {
  const res = await pool.query(
    `SELECT * FROM bookings WHERE booking_id = $1 LIMIT 1`,
    [String(bookingId)]
  );
  return mapRow(res.rows[0]);
}

export async function getBookingByChannelId(channelId) {
  if (!channelId) return null;

  const res = await pool.query(
    `SELECT * FROM bookings WHERE channel_id = $1 LIMIT 1`,
    [String(channelId)]
  );
  return mapRow(res.rows[0]);
}

export async function upsertBooking(entry) {
  const now = new Date().toISOString();

  const values = {
    booking_id: String(entry.booking_id),
    booking_date: entry.booking_date ?? null,
    start_date: entry.start_date,
    end_date: entry.end_date,
    start_time: entry.start_time ?? null,
    end_time: entry.end_time ?? null,
    firstname: entry.firstname ?? null,
    lastname: entry.lastname ?? null,
    persons: entry.persons ?? null,
    laundry_package: entry.laundry_package ?? null,
    club_name: entry.club_name ?? null,
    channel_id: entry.channel_id ?? null,
    channel_name: entry.channel_name ?? null,
    overview_message_id: entry.overview_message_id ?? null,
    cleaning_overview_message_id: entry.cleaning_overview_message_id ?? null,
    cleaning_select_message_id: entry.cleaning_select_message_id ?? null,
    cleaning_detail_message_id: entry.cleaning_detail_message_id ?? null,
    assignee: entry.assignee ?? null,
    cleaning_checklist: entry.cleaning_checklist ?? {},
    cleaning_picked_task: entry.cleaning_picked_task ?? {},
    reminders_sent: entry.reminders_sent ?? {},
    archived: entry.archived ?? false,
    archived_at: entry.archived_at ?? null,
    archived_reason: entry.archived_reason ?? null,
    reactivated_at: entry.reactivated_at ?? null,
    updated_at: now,
    created_at: entry.created_at ?? now,
  };

  const res = await pool.query(
  `
  INSERT INTO bookings (
    booking_id,
    booking_date,
    start_date,
    end_date,
    start_time,
    end_time,
    firstname,
    lastname,
    persons,
    laundry_package,
    club_name,
    channel_id,
    channel_name,
    overview_message_id,
    cleaning_overview_message_id,
    cleaning_select_message_id,
    cleaning_detail_message_id,
    assignee,
    cleaning_checklist,
    cleaning_picked_task,
    reminders_sent,
    archived,
    archived_at,
    archived_reason,
    reactivated_at,
    created_at,
    updated_at
  )
  VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
    $12, $13, $14, $15, $16, $17,
    $18::jsonb, $19::jsonb, $20::jsonb, $21::jsonb,
    $22, $23::timestamptz, $24, $25, $26::timestamptz, $27::timestamptz
  )
  ON CONFLICT (booking_id) DO UPDATE SET
    booking_date = EXCLUDED.booking_date,
    start_date = EXCLUDED.start_date,
    end_date = EXCLUDED.end_date,
    start_time = EXCLUDED.start_time,
    end_time = EXCLUDED.end_time,
    firstname = EXCLUDED.firstname,
    lastname = EXCLUDED.lastname,
    persons = EXCLUDED.persons,
    laundry_package = EXCLUDED.laundry_package,
    club_name = EXCLUDED.club_name,
    channel_id = EXCLUDED.channel_id,
    channel_name = EXCLUDED.channel_name,
    overview_message_id = EXCLUDED.overview_message_id,
    cleaning_overview_message_id = EXCLUDED.cleaning_overview_message_id,
    cleaning_select_message_id = EXCLUDED.cleaning_select_message_id,
    cleaning_detail_message_id = EXCLUDED.cleaning_detail_message_id,
    assignee = EXCLUDED.assignee,
    cleaning_checklist = EXCLUDED.cleaning_checklist,
    cleaning_picked_task = EXCLUDED.cleaning_picked_task,
    reminders_sent = EXCLUDED.reminders_sent,
    archived = EXCLUDED.archived,
    archived_at = EXCLUDED.archived_at,
    archived_reason = EXCLUDED.archived_reason,
    reactivated_at = EXCLUDED.reactivated_at,
    updated_at = EXCLUDED.updated_at
  RETURNING *
  `,
  [
    values.booking_id,
    values.booking_date,
    values.start_date,
    values.end_date,
    values.start_time,
    values.end_time,
    values.firstname,
    values.lastname,
    values.persons,
    values.laundry_package,
    values.club_name,
    values.channel_id,
    values.channel_name,
    values.overview_message_id,
    values.cleaning_overview_message_id,
    values.cleaning_select_message_id,
    values.cleaning_detail_message_id,
    JSON.stringify(values.assignee),
    JSON.stringify(values.cleaning_checklist),
    JSON.stringify(values.cleaning_picked_task),
    JSON.stringify(values.reminders_sent),
    values.archived,
    values.archived_at,
    values.archived_reason,
    values.reactivated_at,
    values.created_at,
    values.updated_at,
  ]
);

  return mapRow(res.rows[0]);
}

const UPDATE_COLUMNS = {
  booking_date: "",
  start_date: "",
  end_date: "",
  start_time: "",
  end_time: "",
  firstname: "",
  lastname: "",
  persons: "",
  laundry_package: "",
  club_name: "",
  channel_id: "",
  channel_name: "",
  overview_message_id: "",
  cleaning_overview_message_id: "",
  cleaning_select_message_id: "",
  cleaning_detail_message_id: "",
  assignee: "::jsonb",
  cleaning_checklist: "::jsonb",
  cleaning_picked_task: "::jsonb",
  reminders_sent: "::jsonb",
  archived: "",
  archived_at: "::timestamptz",
  archived_reason: "",
  reactivated_at: "::timestamptz",
};

export async function updateBooking(bookingId, patch) {
  const entries = Object.entries(patch || {}).filter(([key]) => Object.hasOwn(UPDATE_COLUMNS, key));
  if (!entries.length) return getBooking(bookingId);

  const values = [String(bookingId)];
  const assignments = entries.map(([key, value], index) => {
    const cast = UPDATE_COLUMNS[key];
    values.push(cast === "::jsonb" ? JSON.stringify(value ?? null) : value);
    return `${key} = $${index + 2}${cast}`;
  });
  assignments.push("updated_at = NOW()");

  const res = await pool.query(
    `UPDATE bookings SET ${assignments.join(", ")} WHERE booking_id = $1 RETURNING *`,
    values
  );
  return mapRow(res.rows[0]);
}

async function mutateCleaningChecklistWithClient(client, bookingId, mutate, { beforeNormalize } = {}) {
  const selected = await client.query(
    "SELECT * FROM bookings WHERE booking_id = $1 FOR UPDATE",
    [String(bookingId)]
  );
  const booking = mapRow(selected.rows[0]);
  if (!booking) return null;

  beforeNormalize?.(booking);
  const cleaning = normalizeBookingNoteIdentities(booking);
  const nextCleaning = await mutate(cleaning, booking);
  const updated = await client.query(
    "UPDATE bookings SET cleaning_checklist = $2::jsonb, updated_at = NOW() WHERE booking_id = $1 RETURNING *",
    [String(bookingId), JSON.stringify(normalizeBookingNoteIdentities({
      ...booking,
      cleaning_checklist: nextCleaning ?? cleaning,
    }))]
  );
  return mapRow(updated.rows[0]);
}

export async function withTransaction(operation, { connect = () => pool.connect() } = {}) {
  const client = await connect();
  let releaseError;
  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      releaseError = rollbackError;
    }
    throw err;
  } finally {
    client.release(releaseError);
  }
}

export async function mutateCleaningChecklist(bookingId, mutate) {
  return withTransaction((client) => mutateCleaningChecklistWithClient(client, bookingId, mutate));
}

export async function addBookingNote(bookingId, note) {
  return mutateCleaningChecklist(bookingId, (cleaning, booking) =>
    appendBookingNote({ ...booking, cleaning_checklist: cleaning }, note)
  );
}

export async function resolveBookingNoteIdWithClient(client, bookingId, number) {
  let noteId;
  const booking = await mutateCleaningChecklistWithClient(client, bookingId, (cleaning, currentBooking) => {
    const resolved = resolveBookingNoteIdInChecklist({
      ...currentBooking,
      cleaning_checklist: cleaning,
    }, number);
    noteId = resolved.noteId;
    return resolved.cleaning;
  });
  return booking ? noteId : null;
}

export async function resolveBookingNoteId(bookingId, number) {
  return withTransaction((client) => resolveBookingNoteIdWithClient(client, bookingId, number));
}

export async function editBookingNoteWithClient(client, bookingId, noteId, updates) {
  return mutateCleaningChecklistWithClient(
    client,
    bookingId,
    (cleaning, booking) => editBookingNoteInChecklist(
      { ...booking, cleaning_checklist: cleaning },
      noteId,
      updates
    ),
    { beforeNormalize: (booking) => assertBookingNoteIdUnambiguous(booking, noteId) }
  );
}

export async function editBookingNote(bookingId, noteId, updates) {
  return withTransaction((client) => editBookingNoteWithClient(client, bookingId, noteId, updates));
}

export async function deleteBookingNoteWithClient(client, bookingId, noteId) {
  let deletedNote;
  const booking = await mutateCleaningChecklistWithClient(
    client,
    bookingId,
    (cleaning, currentBooking) => {
      deletedNote = cleaning.meta?.notes?.find((note) => note?.id === noteId);
      return deleteBookingNoteInChecklist({ ...currentBooking, cleaning_checklist: cleaning }, noteId);
    },
    { beforeNormalize: (currentBooking) => assertBookingNoteIdUnambiguous(currentBooking, noteId) }
  );
  return booking ? { booking, deletedNote } : null;
}

export async function deleteBookingNote(bookingId, noteId) {
  return withTransaction((client) => deleteBookingNoteWithClient(client, bookingId, noteId));
}

export async function markReminderSent(bookingId, daysBefore) {
  const current = await getBooking(bookingId);
  if (!current) return null;

  const reminders = { ...(current.reminders_sent || {}) };
  reminders[String(daysBefore)] = new Date().toISOString();
  return updateBooking(bookingId, { reminders_sent: reminders });
}

export async function closeStore() {
  await pool.end();
}