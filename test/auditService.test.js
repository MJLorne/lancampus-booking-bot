import test from "node:test";
import assert from "node:assert/strict";

import { createAuditService } from "../src/services/auditService.js";

test("checked audit logging exposes Discord delivery failures without changing tolerant log", async () => {
  const client = {
    guilds: {
      fetch: async () => ({
        channels: {
          fetch: async () => ({
            isTextBased: () => true,
            send: async () => { throw new Error("audit send failed"); },
          }),
        },
      }),
    },
  };
  const audit = createAuditService({
    client,
    config: { guildId: "guild-1", auditChannelId: "audit-1" },
  });

  await assert.doesNotReject(audit.log("tolerant"));
  await assert.rejects(audit.logChecked("checked"), /audit send failed/);

  const disabledAudit = createAuditService({
    client,
    config: { guildId: "guild-1", auditChannelId: "" },
  });
  await assert.doesNotReject(disabledAudit.log("tolerant without channel"));
  await assert.rejects(disabledAudit.logChecked("checked without channel"), /nicht konfiguriert/);
});

test("audit messages stay within Discord's limit while retaining identity and content", async () => {
  const sent = [];
  const client = {
    guilds: {
      fetch: async () => ({
        channels: {
          fetch: async () => ({
            isTextBased: () => true,
            send: async (message) => sent.push(message),
          }),
        },
      }),
    },
  };
  const audit = createAuditService({
    client,
    config: { guildId: "guild-1", auditChannelId: "audit-1" },
  });
  const message = [
    "🗑️ Buchungsnotiz gelöscht",
    "booking=booking-1",
    "actor_id=user-1",
    "note_id=00000000-0000-4000-8000-000000000001",
    "deleted_at=2026-11-30T12:00:00.000Z",
    `text=wichtiger-inhalt-${"x".repeat(3000)}`,
  ].join(" | ");

  await audit.logChecked(message);

  assert.equal(sent.length, 1);
  assert.ok(sent[0].length <= 2000);
  assert.match(sent[0], /booking=booking-1/);
  assert.match(sent[0], /note_id=00000000-0000-4000-8000-000000000001/);
  assert.match(sent[0], /deleted_at=2026-11-30T12:00:00.000Z/);
  assert.match(sent[0], /text=wichtiger-inhalt-/);
  assert.match(sent[0], /…$/);
});
