export function createAuditService({ client, config }) {
  async function deliver(message, { required = false } = {}) {
    if (!config.auditChannelId) {
      if (required) throw new Error("Audit-Channel ist nicht konfiguriert.");
      return;
    }
    const guild = await client.guilds.fetch(config.guildId);
    const channel = await guild.channels.fetch(config.auditChannelId);
    if (!channel?.isTextBased()) {
      if (required) throw new Error("Audit-Channel ist kein Textkanal.");
      return;
    }
    const ts = Math.floor(Date.now() / 1000);
    const prefix = `<t:${ts}:f> `;
    const rawMessage = String(message ?? "");
    const completeMessage = `${prefix}${rawMessage}`;
    const boundedMessage = completeMessage.length <= 2000
      ? completeMessage
      : `${completeMessage.slice(0, 1999)}…`;
    await channel.send(boundedMessage);
  }

  return {
    async log(message) {
      try {
        await deliver(message);
      } catch (err) {
        console.error("audit log failed:", err?.message || err);
      }
    },
    async logChecked(message) {
      await deliver(message, { required: true });
    },
  };
}
