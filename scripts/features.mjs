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
  if (game.settings.storage.get("world").some((setting) => setting.key.startsWith(`${MODULE_ID}.`))) return true;
  const flagged = (doc) => doc.flags?.[MODULE_ID];
  if (["actors", "journal", "users", "messages"].some((key) => game.data[key]?.some(flagged))) return true;
  return game.data.scenes.some(
    (scene) =>
      flagged(scene) ||
      ["levels", "tokens", "tiles", "lights", "sounds", "walls"].some((key) => scene[key]?.some(flagged))
  );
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

async function migrate() {
  if (!game.user.isActiveGM || game.settings.get(MODULE_ID, SCHEMA)) return;
  for (const [key, value] of pending) {
    if (!saved(key)) await game.settings.set(MODULE_ID, key, value);
  }
  await game.settings.set(MODULE_ID, SCHEMA, 1);
}

export function setupFeatures() {
  Hooks.once("init", () => {
    game.settings.register(MODULE_ID, SCHEMA, {
      scope: "world",
      config: false,
      type: Number,
      default: 0,
      onChange: () => pending.clear()
    });
    if (!game.settings.get(MODULE_ID, SCHEMA) && usedBefore()) {
      for (const [key, value] of Object.entries(legacyFeatures())) {
        if (!saved(key)) pending.set(key, value);
      }
    }

    const startup = ["names", "questLog", "levels", "diceTray", "cursors", "tiles"];
    if (game.system.id === "dnd5e") startup.push("harvesting", "healerKit");
    for (const id of startup) registerFeature(id, { requiresReload: true });
  });
  Hooks.once("ready", () => {
    if (!game.user.isActiveGM || game.settings.get(MODULE_ID, SCHEMA)) return;
    if (navigator.locks) return navigator.locks.request(`${MODULE_ID}.${game.world.id}.${SCHEMA}`, migrate);
    return migrate();
  });
}
