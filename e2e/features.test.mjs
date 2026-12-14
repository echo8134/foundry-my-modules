import assert from "node:assert/strict";
import { test } from "node:test";
import { MODULE_ID } from "../scripts/constants.mjs";
import { featureEnabled, setupFeatures } from "../scripts/features.mjs";

function start(t, values, scenes = []) {
  const hooks = {};
  const registered = {};
  const world = Object.entries(values).map(([key, value]) => ({ key: `${MODULE_ID}.${key}`, value }));
  world.getSetting = (key) => world.find((setting) => setting.key === key);
  globalThis.Hooks = { once: (name, fn) => (hooks[name] = fn) };
  globalThis.game = {
    world: { id: "test" },
    system: { id: "dnd5e" },
    user: { isActiveGM: true },
    data: { scenes },
    settings: {
      storage: new Map([["world", world]]),
      register: (_id, key, config) => (registered[key] = config),
      get: (_id, key) => values[key] ?? registered[key]?.default,
      set(id, key, value) {
        assert.equal(id, MODULE_ID);
        assert(!Object.hasOwn(values, key), `rewrote ${key}`);
        values[key] = value;
        world.push({ key: `${id}.${key}`, value });
        registered[key]?.onChange?.(value);
      }
    }
  };
  t.after(() => {
    delete globalThis.Hooks;
    delete globalThis.game;
  });
  setupFeatures();
  hooks.init();
  return hooks.ready;
}

test("the upgrade respects switches saved as off and a private death save recipient", async (t) => {
  const settings = {
    bribeBoxEnabled: false,
    partyGlanceEnabled: false,
    soundboardEnabled: false,
    signals: false,
    linesVeils: false,
    openDoor: false,
    xCard: false,
    privateDeathSaves: "hidden"
  };
  const ready = start(t, settings);
  assert.equal(featureEnabled("bribeBoxEnabled"), false);
  assert.equal(featureEnabled("safetyEnabled"), false);
  await Promise.all([ready(), ready()]);
  assert.equal(settings.safetyEnabled, false);
  assert.equal(settings.deathSavesEnabled, true);
  assert.equal(settings.settingsSchema, 1);
});

test("a saved level view alone restores startup features before the GM can write", async (t) => {
  const settings = {};
  const ready = start(t, settings, [{ levels: [{ flags: { [MODULE_ID]: { levelView: { scale: 1 } } } }] }]);
  game.user.isActiveGM = false;
  assert.equal(featureEnabled("levelsEnabled"), true);
  await ready();
  assert.deepEqual(settings, {});
  game.user.isActiveGM = true;
  await ready();
  assert.equal(settings.levelsEnabled, true);
  assert.equal(settings.deathSavesEnabled, false);
});

test("an interrupted migration resumes without overwriting switches", async (t) => {
  const settings = { questFolder: "Tasks" };
  const ready = start(t, settings);
  const save = game.settings.set;
  game.settings.set = (id, key, value) => {
    if (key === "soundboardEnabled") throw new Error("interrupted");
    save(id, key, value);
  };
  await assert.rejects(ready(), /interrupted/);
  assert.equal(settings.settingsSchema, undefined);
  assert.equal(settings.bribeBoxEnabled, true);
  settings.bribeBoxEnabled = false;
  await start(t, settings)();
  assert.equal(settings.bribeBoxEnabled, false);
  assert.equal(settings.soundboardEnabled, true);
  assert.equal(settings.settingsSchema, 1);
});
