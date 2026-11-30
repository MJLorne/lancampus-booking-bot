import { MessageFlags, PermissionsBitField, REST, Routes, SlashCommandBuilder } from "discord.js";
import { config } from "../config.js";
import { syncBookingChannel } from "../services/bookingService.js";
import { BookingNoteError, noteTypeLabel } from "../services/bookingNotesService.js";
import { buildFullName } from "../utils/booking.js";

const NOTE_TYPE_CHOICES = [
  { name: "Allgemeine Notiz", value: "allgemein" },
  { name: "Sonderwunsch", value: "sonderwunsch" },
  { name: "Schaden", value: "schaden" },
  { name: "Fundsache", value: "fundsache" },
];

function publicPersistenceError(err, action) {
  if (err instanceof BookingNoteError || err?.code === "BOOKING_NOTE_NOT_FOUND") {
    return err.message;
  }
  return `Notiz konnte nicht ${action} werden. Bitte versuche es erneut.`;
}

function neutralizeAuditText(value, maxLength = 500) {
  return String(value ?? "").replace(/@/g, "@\u200b").slice(0, maxLength);
}

function deletionAuditMessage({ bookingId, actorId, actorName, note, deletedAt }) {
  return [
    "🗑️ Buchungsnotiz gelöscht",
    `booking=${neutralizeAuditText(bookingId, 120)}`,
    `actor_id=${neutralizeAuditText(actorId || "unbekannt", 64)}`,
    `actor_name=${neutralizeAuditText(actorName || "Unbekannt", 100)}`,
    `note_id=${neutralizeAuditText(note?.id || "unbekannt", 36)}`,
    `note_number=${neutralizeAuditText(note?.number || "unbekannt", 12)}`,
    `type=${neutralizeAuditText(note?.type || "allgemein", 24)}`,
    `deleted_at=${deletedAt}`,
    `text=${neutralizeAuditText(note?.text || "", 500)}`,
  ].join(" | ");
}

export function buildSlashCommandData() {
  return [
    new SlashCommandBuilder()
      .setName("refresh")
      .setDescription("Aktualisiert Embed + Topic für die aktuelle Buchung")
      .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageChannels),
    new SlashCommandBuilder()
      .setName("bookings")
      .setDescription("Zeigt alle aktiven Buchungen sortiert nach Anreisedatum")
      .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageChannels),
    new SlashCommandBuilder()
      .setName("notiz")
      .setDescription("Hinterlegt eine Notiz in der LanCampus-Übersicht")
      .addStringOption((option) => option
        .setName("typ")
        .setDescription("Art der Notiz")
        .setRequired(true)
        .addChoices(...NOTE_TYPE_CHOICES))
      .addStringOption((option) => option
        .setName("text")
        .setDescription("Inhalt der Notiz")
        .setRequired(true)
        .setMaxLength(500)),
    new SlashCommandBuilder()
      .setName("notiz-bearbeiten")
      .setDescription("Bearbeitet eine Notiz anhand ihrer dauerhaften Nummer")
      .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageChannels)
      .addIntegerOption((option) => option
        .setName("nummer")
        .setDescription("Dauerhafte Nummer der Notiz aus der Übersicht")
        .setRequired(true)
        .setMinValue(1))
      .addStringOption((option) => option
        .setName("text")
        .setDescription("Neuer Inhalt der Notiz")
        .setRequired(true)
        .setMaxLength(500))
      .addStringOption((option) => option
        .setName("typ")
        .setDescription("Neue Art der Notiz (optional)")
        .setRequired(false)
        .addChoices(...NOTE_TYPE_CHOICES)),
    new SlashCommandBuilder()
      .setName("notiz-löschen")
      .setDescription("Löscht eine Notiz anhand ihrer dauerhaften Nummer")
      .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageChannels)
      .addIntegerOption((option) => option
        .setName("nummer")
        .setDescription("Dauerhafte Nummer der Notiz aus der Übersicht")
        .setRequired(true)
        .setMinValue(1)),
  ].map((command) => command.toJSON());
}

export async function registerSlashCommands(client) {
  const commands = buildSlashCommandData();
  const rest = new REST({ version: "10" }).setToken(client.token);

  await rest.put(
    Routes.applicationGuildCommands(client.user.id, config.guildId),
    { body: commands }
  );

  console.log("✅ Slash commands /refresh, /bookings, /notiz, /notiz-bearbeiten und /notiz-löschen registriert");
}

export async function handleChatInputCommand(interaction, deps) {
  const { store, client } = deps;

  if (!interaction.isChatInputCommand()) return false;

  if (interaction.commandName === "notiz") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const channel = interaction.channel;
    let type;
    let updatedBooking;

    try {
      const booking = await store.getBookingByChannelId(channel?.id);

      if (!booking) {
        await interaction.editReply({ content: "❌ Für diesen Channel wurde keine Buchung gefunden." });
        return true;
      }

      type = interaction.options.getString("typ", true);
      const text = interaction.options.getString("text", true);
      const memberName = interaction.member?.displayName || interaction.user?.username || "Unbekannt";
      updatedBooking = await store.addBookingNote(booking.booking_id, {
        type,
        text,
        created_by: interaction.user?.id || null,
        created_by_name: memberName,
      });
      if (!updatedBooking) throw new Error("Buchung wurde beim Speichern nicht gefunden.");
    } catch (err) {
      console.error("note persistence failed:", err);
      await interaction.editReply({
        content: `❌ ${publicPersistenceError(err, "gespeichert")}`,
      }).catch(() => {});
      return true;
    }

    try {
      const sync = deps.syncBookingChannelFn || syncBookingChannel;
      await sync({ channel, booking: updatedBooking, client, store, member: interaction.member });
      await interaction.editReply({ content: `✅ ${noteTypeLabel(type)} gespeichert und Übersicht aktualisiert.` });
    } catch (err) {
      console.error("note overview sync failed:", err);
      await interaction.editReply({
        content: `✅ ${noteTypeLabel(type)} wurde gespeichert. ⚠️ Die Übersicht konnte nicht aktualisiert werden; /refresh kann dies nachholen.`,
      }).catch(() => {});
    }
    return true;
  }

  if (interaction.commandName === "notiz-bearbeiten") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const channel = interaction.channel;
    let number;
    let updatedBooking;

    try {
      number = interaction.options.getInteger("nummer", true);
      const type = interaction.options.getString("typ");
      const text = interaction.options.getString("text", true);
      const booking = await store.getBookingByChannelId(channel?.id);
      if (!booking) {
        await interaction.editReply({ content: "❌ Für diesen Channel wurde keine Buchung gefunden." });
        return true;
      }

      const memberName = interaction.member?.displayName || interaction.user?.username || "Unbekannt";
      const noteId = await store.resolveBookingNoteId(booking.booking_id, number);
      if (!noteId) throw new Error("booking missing while resolving note");
      updatedBooking = await store.editBookingNote(booking.booking_id, noteId, {
        type,
        text,
        updated_by: interaction.user?.id || null,
        updated_by_name: memberName,
      });
      if (!updatedBooking) throw new Error("booking missing while editing note");
    } catch (err) {
      console.error("note edit persistence failed:", err);
      await interaction.editReply({
        content: `❌ ${publicPersistenceError(err, "bearbeitet")}`,
      }).catch(() => {});
      return true;
    }

    try {
      const sync = deps.syncBookingChannelFn || syncBookingChannel;
      await sync({ channel, booking: updatedBooking, client, store, member: interaction.member });
      await interaction.editReply({ content: `✅ Notiz Nr. ${number} bearbeitet und Übersicht aktualisiert.` });
    } catch (err) {
      console.error("note edit overview sync failed:", err);
      await interaction.editReply({
        content: `✅ Notiz Nr. ${number} wurde bearbeitet. ⚠️ Die Übersicht konnte nicht aktualisiert werden; /refresh kann dies nachholen.`,
      }).catch(() => {});
    }
    return true;
  }

  if (interaction.commandName === "notiz-löschen") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const channel = interaction.channel;
    let number;
    let updatedBooking;
    let deletedNote;

    try {
      number = interaction.options.getInteger("nummer", true);
      const booking = await store.getBookingByChannelId(channel?.id);
      if (!booking) {
        await interaction.editReply({ content: "❌ Für diesen Channel wurde keine Buchung gefunden." });
        return true;
      }

      const noteId = await store.resolveBookingNoteId(booking.booking_id, number);
      if (!noteId) throw new Error("booking missing while resolving note");
      const deletion = await store.deleteBookingNote(booking.booking_id, noteId);
      if (!deletion) throw new Error("booking missing while deleting note");
      updatedBooking = deletion.booking;
      deletedNote = deletion.deletedNote;
    } catch (err) {
      console.error("note delete persistence failed:", err);
      await interaction.editReply({
        content: `❌ ${publicPersistenceError(err, "gelöscht")}`,
      }).catch(() => {});
      return true;
    }

    const warnings = [];
    const auditLog = deps.audit?.logChecked || deps.audit?.log;
    if (auditLog) {
      const actorName = interaction.member?.displayName || interaction.user?.username || "Unbekannt";
      try {
        await auditLog.call(deps.audit, deletionAuditMessage({
          bookingId: updatedBooking.booking_id,
          actorId: interaction.user?.id,
          actorName,
          note: deletedNote,
          deletedAt: new Date().toISOString(),
        }));
      } catch (err) {
        console.error("note deletion audit failed:", err);
        warnings.push("Das Audit-Protokoll konnte nicht geschrieben werden.");
      }
    }

    try {
      const sync = deps.syncBookingChannelFn || syncBookingChannel;
      await sync({ channel, booking: updatedBooking, client, store, member: interaction.member });
    } catch (err) {
      console.error("note delete overview sync failed:", err);
      warnings.push("Die Übersicht konnte nicht aktualisiert werden; /refresh kann dies nachholen.");
    }
    const status = warnings.length
      ? `✅ Notiz Nr. ${number} wurde gelöscht. ⚠️ ${warnings.join(" ")}`
      : `✅ Notiz Nr. ${number} wurde gelöscht und Übersicht aktualisiert.`;
    await interaction.editReply({ content: status }).catch(() => {});
    return true;
  }

  if (interaction.commandName === "bookings") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const all = await store.loadBookings();
    const active = all
      .filter((b) => !b.archived)
      .sort((a, b) => (a.start_date || "").localeCompare(b.start_date || ""));

    if (!active.length) {
      await interaction.editReply({ content: "📋 Keine aktiven Buchungen." });
      return true;
    }

    const lines = active.map((b) => {
      const name = buildFullName(b.lastname, b.firstname) || "—";
      const assignee = b.assignee?.display_name || "⚠️ kein Betreuer";
      const ch = b.channel_id ? `<#${b.channel_id}>` : "—";
      const status = b.cleaning_checklist?.meta?.completed ? "✅" : b.assignee?.user_id ? "🟢" : "🟡";
      return `${status} **${b.start_date}** – ${name} ${ch} _(${assignee})_`;
    });

    const header = `📋 **Aktive Buchungen (${active.length})**\n\n`;
    const chunks = [];
    let current = header;
    for (const line of lines) {
      if (current.length + line.length + 1 > 1900) {
        chunks.push(current);
        current = "";
      }
      current += line + "\n";
    }
    if (current) chunks.push(current);

    await interaction.editReply({ content: chunks[0] });
    for (const chunk of chunks.slice(1)) {
      await interaction.followUp({ content: chunk, flags: MessageFlags.Ephemeral });
    }
    return true;
  }

  if (interaction.commandName === "refresh") {
    const channel = interaction.channel;
    const booking = await store.getBookingByChannelId(channel?.id);

    if (!booking) {
      await interaction.reply({
        content: "❌ Für diesen Channel wurde keine Buchung gefunden.",
        flags: MessageFlags.Ephemeral
      });
      return true;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      await syncBookingChannel({ channel, booking, client, store, member: interaction.member });
      await interaction.editReply({ content: "✅ Buchungskanal wurde aktualisiert." });
    } catch (err) {
      console.error("refresh failed:", err);
      await interaction.editReply({
        content: `❌ /refresh fehlgeschlagen: ${err?.message || "Unbekannter Fehler"}`
      }).catch(() => {});
    }

    return true;
  }

  return false;
}
