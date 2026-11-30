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
