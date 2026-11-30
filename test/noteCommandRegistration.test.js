import test from "node:test";
import assert from "node:assert/strict";
import { ApplicationCommandOptionType, PermissionsBitField } from "discord.js";

import { buildSlashCommandData } from "../src/discord/commands.js";

function commandByName(commands, name) {
  return commands.find((command) => command.name === name);
}

function optionByName(command, name) {
  return command.options.find((option) => option.name === name);
}

test("registers note edit and delete guild commands with management permissions", () => {
  const commands = buildSlashCommandData();
  const edit = commandByName(commands, "notiz-bearbeiten");
  const remove = commandByName(commands, "notiz-löschen");
  const expectedPermissions = PermissionsBitField.Flags.ManageChannels.toString();

  assert.ok(edit);
  assert.equal(edit.default_member_permissions, expectedPermissions);
  assert.deepEqual(edit.options.map((option) => option.name), ["nummer", "text", "typ"]);
  const numberOption = optionByName(edit, "nummer");
  assert.equal(numberOption.type, ApplicationCommandOptionType.Integer);
  assert.equal(numberOption.description, "Dauerhafte Nummer der Notiz aus der Übersicht");
  assert.equal(numberOption.required, true);
  assert.equal(numberOption.min_value, 1);
  assert.equal(optionByName(edit, "text").required, true);
  assert.equal(optionByName(edit, "text").max_length, 500);
  assert.equal(optionByName(edit, "typ").required, false);
  assert.deepEqual(
    optionByName(edit, "typ").choices.map((choice) => choice.value),
    ["allgemein", "sonderwunsch", "schaden", "fundsache"]
  );

  assert.ok(remove);
  assert.equal(remove.default_member_permissions, expectedPermissions);
  assert.deepEqual(remove.options.map((option) => option.name), ["nummer"]);
  assert.equal(optionByName(remove, "nummer").type, ApplicationCommandOptionType.Integer);
  assert.equal(optionByName(remove, "nummer").required, true);
  assert.equal(optionByName(remove, "nummer").min_value, 1);
});
