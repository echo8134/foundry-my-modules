import { MODULE_ID } from "./constants.mjs";
import { featureEnabled } from "./features.mjs";

const TAB = `${MODULE_ID}.healerKitTab`;
const USE = `${MODULE_ID}.useHealerKit`;
const STABLE = "healerKitStable";
const ACTIVITIES = new Set(["bsWqOT06BB3Vb2hg", "dnd5eactivity000"]);
const pending = new WeakMap();

export function isStabilize(activity) {
  // Free Rules and migrated PHB kits use different IDs for the same activity.
  return (
    activity?.item.system.identifier === "healers-kit" &&
    activity.type === "utility" &&
    ACTIVITIES.has(activity.id) &&
    kitChargeIndex(activity) >= 0
  );
}

function kitChargeIndex(activity) {
  return activity.consumption.targets.findIndex(
    (entry) =>
      entry.type === "itemUses" && (!entry.target || entry.target === activity.item.id) && Number(entry.value) === 1
  );
}

export function targetFailure(token) {
  const actor = token?.actor;
  if (!["character", "npc"].includes(actor?.type) || actor.system.attributes.hp.value !== 0) return "Dying";
  const { death } = actor.system.attributes;
  if (token.combatant?.isDefeated || actor.statuses.has(CONFIG.specialStatusEffects.DEFEATED) || death.failure >= 3)
    return "Dying";
  if (actor.statuses.has("stable") || actor.getFlag(MODULE_ID, "actionHudStable") || death.success >= 3)
    return "Stable";
}

export function kitStableEffect(actor) {
  if (!featureEnabled("healerKitEnabled")) return;
  return actor.effects.find((effect) => effect.getFlag(MODULE_ID, STABLE) && effect.statuses.has("stable"));
}

function warn(key) {
  ui.notifications.warn(`MY_MODULES.HealerKit.${key}`, { localize: true });
  return false;
}

async function stabilize({ itemUuid, activityId, tokenUuid, action }, { user }) {
  if (!game.user.isActiveGM || !user.active) return { failure: "GM" };
  const kit = fromUuidSync(itemUuid);
  const activity = kit?.system?.activities?.get(activityId);
  if (!isStabilize(activity) || kit.actor?.pack || !kit.actor?.testUserPermission(user, "OWNER"))
    return { failure: "Kit" };

  const token = fromUuidSync(tokenUuid);
  if (token?.documentName !== "Token" || (!user.isGM && (token.hidden || token.parent.id !== user.viewedScene)))
    return { failure: "Target" };
  const failure = targetFailure(token);
  if (failure) return { failure };

  if (kit.system.uses.value < 1 || kit.system.quantity < 1) return { failure: "Charge" };

  const { spent } = kit.system.uses;
  const quantity = kit.system.quantity;
  const effect = await ActiveEffect.implementation.fromStatusEffect("stable");
  effect.updateSource({ flags: { [MODULE_ID]: { [STABLE]: true } } });
  const consume = { consume: { action: action === true, resources: [kitChargeIndex(activity)] } };
  pending.set(consume, { token, effect, spent, quantity });
  const message = {};
  const updates = await activity.consume(consume, message);
  if (!updates) return { failure: targetFailure(token) ?? "Charge" };
  delete updates.operations;
  return { updates, deltas: message.data.system.deltas };
}

function addStabilization(activity, config, _message, updates) {
  const state = pending.get(config);
  if (!state) return;
  const { token, effect, spent, quantity } = state;
  const kit = activity.actor.items.get(activity.item.id);
  if (!kit || kit.system.uses.spent !== spent || kit.system.quantity !== quantity) return false;
  if (targetFailure(token)) return false;
  const actor = token.actor;
  updates.operations ??= [];
  if (actor.system.attributes.death.success || actor.system.attributes.death.failure) {
    updates.operations.push({
      action: "update",
      documentName: "Actor",
      parent: actor.parent,
      updates: [{ _id: actor.id, "system.attributes.death.success": 0, "system.attributes.death.failure": 0 }]
    });
  }
  updates.operations.push({
    action: "create",
    documentName: "ActiveEffect",
    parent: actor,
    data: [effect.toObject()],
    keepId: true
  });
}

function prepareUse(activity) {
  if (!isStabilize(activity)) return;
  if (!game.users.activeGM) return warn("GM");
  if (game.user.targets.size !== 1) return warn("Target");
  const [target] = game.user.targets;
  const failure = target.actor?.system.attributes?.hp ? targetFailure(target.document) : null;
  if (failure) return warn(failure);

  // dnd5e calls consume on this usage's item clone after its dialog and uses the returned deltas for the player's card.
  activity.consume = async (config, message) => {
    const gm = game.users.activeGM;
    if (!gm) return warn("GM");
    if (game.user.targets.size !== 1 || !game.user.targets.has(target)) return warn("Target");
    const resources = config.consume?.resources;
    if (
      config.consume !== true &&
      resources !== true &&
      !(Array.isArray(resources) && resources.includes(kitChargeIndex(activity)))
    )
      return warn("Charge");
    const request = {
      itemUuid: activity.item.uuid,
      activityId: activity.id,
      tokenUuid: target.document.uuid,
      action: config.consume === true || config.consume?.action === true
    };
    try {
      const tab = await gm.query(TAB, {}, { timeout: 10000 });
      const result = await gm.query(USE, { ...request, tab }, { timeout: 15000 });
      if (result.failure) return warn(result.failure);
      foundry.utils.setProperty(message, "data.system.deltas", result.deltas);
      return result.updates;
    } catch (error) {
      console.error(`${MODULE_ID} | Could not stabilize with healer's kit`, error);
      return warn("Failed");
    }
  };
}

export function setupHealerKit() {
  Hooks.once("init", () => {
    if (game.system.id !== "dnd5e" || !featureEnabled("healerKitEnabled")) return;
    const queue = new foundry.utils.Semaphore();
    CONFIG.queries[TAB] = () => game.socket.id;
    CONFIG.queries[USE] = (request, context) => {
      if (request?.tab !== game.socket.id) return new Promise(() => {});
      // Two uses can reach different tabs of the active GM. Re-read both documents once this use holds the lock.
      if (navigator.locks) return navigator.locks.request(`${USE}.${game.world.id}`, () => stabilize(request, context));
      return queue.add(stabilize, request, context);
    };
    Hooks.on("dnd5e.preUseActivity", prepareUse);
    Hooks.on("dnd5e.activityConsumption", addStabilization);
    Hooks.on("dnd5e.applyDamage", (actor, amount) => {
      if (amount > 0) return kitStableEffect(actor)?.delete();
    });
    Hooks.on("updateActor", (actor, changes, _options, userId) => {
      if (userId === game.user.id && changes.system?.attributes?.hp?.value > 0) return kitStableEffect(actor)?.delete();
    });
  });
}
