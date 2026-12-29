import { MODULE_ID, SAFETY_TOOLS } from "./constants.mjs";

const SCHEMA = "settingsSchema";
const saved = (key) => game.settings.storage.get("world").getSetting(`${MODULE_ID}.${key}`);
const pending = new Map();

export function featureEnabled(key) {
  // Hooks and canvas setup run before Foundry allows the GM to write world settings.
  if (pending.has(key) && !saved(key)) return pending.get(key);
  return game.settings.get(MODULE_ID, key);
}

export function registerFeature(id, { key = `${id}Enabled`, onChange, requiresReload = false } = {}) {
  game.settings.register(MODULE_ID, key, {
    name: `MY_MODULES.Settings.${id}.Name`,
    hint: `MY_MODULES.Settings.${id}.Hint`,
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    requiresReload,
    onChange
  });
}

function usedBefore() {
  return game.settings.storage.get("world").some(({ key, user }) => user === null && key.startsWith(`${MODULE_ID}.`));
}

function legacyFeatures() {
  const values = {
    bribeBoxEnabled: true,
    soundboardEnabled: true,
    safetyEnabled: SAFETY_TOOLS.some((key) => saved(key)?.value ?? true),
    namesEnabled: true,
    questLogEnabled: true,
    levelsEnabled: true,
    hotbarEnabled: true,
    diceTrayEnabled: true,
    cursorsEnabled: true,
    tilesEnabled: true
  };
  if (game.system.id === "dnd5e") {
    Object.assign(values, {
      actionHudWorldEnabled: true,
      partyGlanceEnabled: true,
      deathSavesEnabled:
        !!saved("showDeathSaveCounters")?.value || (saved("privateDeathSaves")?.value ?? "off") !== "off",
      harvestingEnabled: true,
      healerKitEnabled: true
    });
  }
  return values;
}

function skipUnchanged({ formData }) {
  // Foundry submits every switch. Leave untouched defaults to the migration writer.
  for (const [key, value] of pending) {
    const name = `${MODULE_ID}.${key}`;
    if (formData.object?.[name] === value && !saved(key)) delete formData.object[name];
  }
}

function showPendingSwitches() {
  // The marker can arrive between Foundry reading the settings and rendering the form.
  const keys = [...pending.keys()];
  Hooks.on("renderSettingsConfig", function updateSwitches(app) {
    for (const key of keys) {
      const input = app.form.elements[`${MODULE_ID}.${key}`];
      if (input) input.checked = featureEnabled(key);
    }
    if (pending.size) app.form.addEventListener("formdata", skipUnchanged);
    else Hooks.off("renderSettingsConfig", updateSwitches);
  });
}

async function migrate() {
  const canWrite = () => game.socket.connected && !game.settings.get(MODULE_ID, SCHEMA);
  for (const [key, value] of pending) {
    if (!canWrite()) return;
    if (!saved(key)) await game.settings.set(MODULE_ID, key, value);
  }
  if (canWrite()) await game.settings.set(MODULE_ID, SCHEMA, 1);
}

export function setupFeatures() {
  const earlier = new Set();
  let ready = false;

  function startMigration() {
    if (!ready || earlier.size || game.settings.get(MODULE_ID, SCHEMA)) return;
    if (navigator.locks) return navigator.locks.request(`${MODULE_ID}.${game.world.id}.${SCHEMA}`, migrate);
    return migrate();
  }

  function userConnected(user, connected) {
    if (!connected && earlier.delete(user.id)) return startMigration();
  }

  Hooks.once("init", () => {
    game.settings.register(MODULE_ID, SCHEMA, {
      scope: "world",
      config: false,
      type: Number,
      default: 0,
      onChange: () => {
        pending.clear();
        Hooks.off("userConnected", userConnected);
      }
    });
    if (!game.settings.get(MODULE_ID, SCHEMA) && usedBefore()) {
      for (const [key, value] of Object.entries(legacyFeatures())) {
        if (!saved(key)) pending.set(key, value);
      }
    }

    const startup = ["names", "questLog", "levels", "diceTray", "cursors", "tiles"];
    if (game.system.id === "dnd5e") startup.push("harvesting", "attackBreakdown", "healerKit");
    for (const id of startup) registerFeature(id, { requiresReload: true });
  });
  Hooks.once("setup", () => {
    const eligible = (user) => user?.isGM && user.can("SETTINGS_MODIFY");
    if (game.settings.get(MODULE_ID, SCHEMA) || !eligible(game.user)) return;
    // Foundry lists users in connection order. Returning GMs join behind us.
    for (const id of game.data.activeUsers) {
      if (id === game.userId) break;
      if (eligible(game.users.get(id))) earlier.add(id);
    }
    if (earlier.size) Hooks.on("userConnected", userConnected);
    if (pending.size) showPendingSwitches();
    Hooks.once("ready", () => {
      ready = true;
      return startMigration();
    });
  });
}
