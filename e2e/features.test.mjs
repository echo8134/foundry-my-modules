import assert from "node:assert/strict";
import { test } from "node:test";
import { MODULE_ID } from "../scripts/constants.mjs";
import { featureEnabled, setupFeatures } from "../scripts/features.mjs";

const gm = { id: "gm", isGM: true, isActiveGM: true, can: () => true };
const player = { id: "player", isGM: false, can: () => false };

function start(t, values, { scenes = [], personal = [], user = gm, connected = [user], hooks = {} } = {}) {
  const registered = {};
  const world = Object.entries(values).map(([key, value]) => ({ key: `${MODULE_ID}.${key}`, value, user: null }));
  world.push(...personal);
  world.getSetting = (key, owner = null) => world.find((setting) => setting.key === key && setting.user === owner);
  const on = (name, fn) => (hooks[name] = fn);
  globalThis.Hooks = { once: on, on, off: (name) => delete hooks[name] };
  globalThis.game = {
    world: { id: "test" },
    system: { id: "dnd5e" },
    user,
    userId: user.id,
    socket: { connected: true },
    users: new Map(connected.map((u) => [u.id, u])),
    data: { scenes, activeUsers: connected.map((u) => u.id) },
    settings: {
      storage: new Map([["world", world]]),
      register: (_id, key, config) => (registered[key] = config),
      get: (_id, key) => values[key] ?? registered[key]?.default,
      set(id, key, value) {
        assert.equal(id, MODULE_ID);
        assert(!Object.hasOwn(values, key), `rewrote ${key}`);
        values[key] = value;
        world.push({ key: `${id}.${key}`, value, user: null });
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
  hooks.setup?.();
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
  assert.equal(featureEnabled("attackBreakdownEnabled"), false);
  assert.equal(settings.settingsSchema, 1);
});

test("imported scenes with module flags leave a new world off", async (t) => {
  const settings = {};
  const scenes = [{ levels: [{ flags: { [MODULE_ID]: { levelView: { scale: 1 } } } }] }];
  const ready = start(t, settings, { scenes });
  const enabled = featureEnabled("levelsEnabled");
  await ready();
  assert.equal(enabled, false);
  assert.deepEqual(settings, { settingsSchema: 1 });
});

test("a personal setting saved before the first GM connects leaves a new world off", async (t) => {
  const settings = {};
  const personal = [{ key: `${MODULE_ID}.showAlcoholHud`, user: player.id, value: true }];
  await start(t, settings, { personal, connected: [player, gm] })();
  assert.deepEqual(settings, { settingsSchema: 1 });
});

test("a GM takes over after the earlier GMs leave, even if one rejoins", async (t) => {
  const settings = { questFolder: "Tasks" };
  const first = { ...gm, id: "first" };
  const second = { ...gm, id: "second" };
  const hooks = {};
  const ready = start(t, settings, { connected: [first, second, gm], hooks });
  assert.equal(featureEnabled("levelsEnabled"), true);
  await ready();
  await hooks.userConnected?.(first, false);
  await hooks.userConnected?.(first, true);
  assert.deepEqual(settings, { questFolder: "Tasks" });
  await hooks.userConnected?.(second, false);
  assert.equal(settings.levelsEnabled, true);
  assert.equal(settings.settingsSchema, 1);
});

test("only the first eligible GM migrates even if a later GM becomes activeGM", async (t) => {
  const settings = { questFolder: "Tasks" };
  const assistant = { id: "assistant", isGM: true, can: () => false };
  const first = { ...gm, id: "z", isActiveGM: false };
  const second = { ...gm, id: "a" };
  await start(t, settings, { user: second, connected: [assistant, first, second] })();
  assert.deepEqual(settings, { questFolder: "Tasks" });
  await start(t, settings, { user: first, connected: [assistant, first] })();
  assert.equal(settings.questLogEnabled, true);
  assert.equal(settings.settingsSchema, 1);
});

test("a disconnected writer stops before the next switch or marker", async (t) => {
  const settings = { questFolder: "Tasks" };
  const ready = start(t, settings);
  const save = game.settings.set;
  game.settings.set = (...args) => {
    save(...args);
    game.socket.connected = false;
  };
  await ready();
  assert.deepEqual(settings, { questFolder: "Tasks", bribeBoxEnabled: true });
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
