import { MODULE_ID } from "../constants.mjs";
import { DRUNK_STATUS } from "./status.mjs";

const STRINGS = "MY_MODULES.Drunkenness";
const LEVEL = "drunkennessLevel";
const HANGOVER = "hangoverUntil";
const HANGOVER_EXPIRY = `${MODULE_ID}.hangover`;
const CONDITIONS = [
  { stage: 5, status: "poisoned", flag: "drunkennessPoisoned" },
  { stage: 6, status: "unconscious", flag: "drunkennessUnconscious" }
];

export function stageDescriptions(level) {
  return Array.from({ length: level }, (_, index) => index + 1)
    .filter((stage) => stage !== 1 || level < 3)
    .map((stage) => game.i18n.localize(`${STRINGS}.Stage${stage}`));
}

function stageText(level) {
  return {
    name: game.i18n.format(`${STRINGS}.EffectName`, { level }),
    description: `<ul>${stageDescriptions(level)
      .map((text) => `<li>${text}</li>`)
      .join("")}</ul>`
  };
}

function stageEffect(level) {
  const changes = [];
  function rollMode(ability, roll, value) {
    changes.push({ key: `system.abilities.${ability}.${roll}.roll.mode`, type: "add", value });
  }
  if (level < 3) rollMode("cha", "check", 1);
  const disadvantaged = level >= 3 ? ["dex", "cha", "wis"] : level === 2 ? ["dex"] : [];
  for (const ability of disadvantaged) {
    rollMode(ability, "check", -1);
    rollMode(ability, "save", -1);
  }
  if (level >= 4) changes.push({ key: "system.attributes.movement.multiplier", type: "multiply", value: 0.5 });
  return {
    ...stageText(level),
    img: DRUNK_STATUS.img,
    statuses: [DRUNK_STATUS.id],
    showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS,
    system: { changes }
  };
}

async function conditionData(actor, status) {
  const condition = await getDocumentClass("ActiveEffect").fromStatusEffect(status, { parent: actor });
  const data = condition.toObject();
  // Keep the system's static ID available for poison or unconsciousness from another source.
  delete data._id;
  return data;
}

async function syncEffect(actor, flag, value, makeData) {
  const existing = actor.effects.find((effect) => effect.getFlag(MODULE_ID, flag) != null);
  if (value == null) return existing?.delete();
  if (
    existing?.getFlag(MODULE_ID, flag) === value &&
    !existing.disabled &&
    !existing.duration.expired &&
    (flag !== LEVEL || existing.statuses.has(DRUNK_STATUS.id))
  )
    return;
  const data = await makeData();
  data.flags = { ...data.flags, [MODULE_ID]: { [flag]: value } };
  data.disabled = false;
  if (existing) return existing.update(data);
  if (flag === "drunkennessUnconscious" && CONFIG.statusEffects.unconscious.riders?.includes("prone")) {
    // Both dnd5e and DAE's dependent condition can request the same rider. Give both the same existing document.
    const prone = await getDocumentClass("ActiveEffect").fromStatusEffect("prone", { parent: actor });
    if (prone.id && !actor.effects.has(prone.id)) {
      return actor.createEmbeddedDocuments("ActiveEffect", [data, prone.toObject()], { keepId: true });
    }
  }
  return actor.createEmbeddedDocuments("ActiveEffect", [data]);
}

export async function syncDrunkennessEffects(actor, { level, hangoverUntil }, enabled) {
  await syncEffect(actor, LEVEL, enabled && level > 0 ? level : null, () => stageEffect(level));
  for (const { stage, status, flag } of CONDITIONS) {
    await syncEffect(actor, flag, enabled && level >= stage ? true : null, () => conditionData(actor, status));
  }
  const now = game.time.worldTime;
  const expires = enabled && hangoverUntil != null && hangoverUntil > now ? hangoverUntil : null;
  await syncEffect(actor, HANGOVER, expires, async () => ({
    ...(await conditionData(actor, "poisoned")),
    name: game.i18n.localize(`${STRINGS}.HangoverEffect`),
    start: { time: Math.floor(now) },
    duration: {
      value: Math.ceil(hangoverUntil - Math.floor(now)),
      units: "seconds",
      expiry: HANGOVER_EXPIRY,
      expired: false
    }
  }));
}

export function setupDrunkennessEffects() {
  Hooks.once("init", () => {
    if (game.system.id !== "dnd5e") return;
    // Foundry maintains the countdown. The actor's world-time reconciliation owns the deletion.
    CONFIG.ActiveEffect.expiryEvents[HANGOVER_EXPIRY] = `${STRINGS}.HangoverEffect`;
    const prototype = CONFIG.ActiveEffect.documentClass.prototype;
    const prepare = prototype.prepareDerivedData;
    prototype.prepareDerivedData = function (...args) {
      const result = prepare.apply(this, args);
      const flags = this.flags[MODULE_ID];
      if (flags?.[LEVEL]) Object.assign(this, stageText(flags[LEVEL]));
      else if (flags?.[HANGOVER] != null) this.name = game.i18n.localize(`${STRINGS}.HangoverEffect`);
      else if (flags?.drunkennessPoisoned || flags?.drunkennessUnconscious) {
        this.name = game.i18n.localize(CONFIG.statusEffects[this.system.type].name);
      }
      return result;
    };
  });
}
