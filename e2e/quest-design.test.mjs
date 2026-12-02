import assert from "node:assert/strict";
import { test } from "node:test";
import { registerQuestDesign } from "../scripts/quests/design.mjs";

test("the saved quest design applies on startup and switches in every open Foundry window", (t) => {
  const document = () => ({ body: { classList: { toggle: t.mock.fn() } } });
  const main = document();
  const popup = document();
  const windows = new Map();
  const register = t.mock.fn();
  globalThis.document = main;
  globalThis.foundry = { applications: { detached: { windows } } };
  globalThis.game = { settings: { register, get: () => "menu" } };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.foundry;
    delete globalThis.game;
  });

  registerQuestDesign();
  const [moduleId, key, setting] = register.mock.calls[0].arguments;
  assert.equal(moduleId, "foundry-my-modules");
  assert.equal(key, "questLogDesign");
  assert.equal(setting.default, "wood");
  assert.equal(setting.scope, "client");
  assert.deepEqual(main.body.classList.toggle.mock.calls[0].arguments, ["my-quest-menu-design", true]);

  windows.set("quest-sheet", { window: { document: popup } });
  setting.onChange("wood");
  setting.onChange("menu");
  for (const { body } of [main, popup]) {
    const calls = body.classList.toggle.mock.calls.slice(-2).map((call) => call.arguments);
    assert.deepEqual(calls, [
      ["my-quest-menu-design", false],
      ["my-quest-menu-design", true]
    ]);
  }
});
