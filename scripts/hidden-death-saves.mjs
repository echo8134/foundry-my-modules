import { MODULE_ID } from "./constants.mjs";
import { featureEnabled } from "./features.mjs";

export const HIDDEN = "hidden";
const OPEN = "hiddenDeathRolls";
const CLOSED = "hiddenDeathReveals";
const CHAT = "hiddenDeathSave";
const prefix = `flags.${MODULE_ID}.`;
const strings = "MY_MODULES.DeathSaves";
const hiddenRolls = new WeakSet();

export function hidesDeathResults(actor) {
  return (
    (featureEnabled("deathSavesEnabled") && game.settings.get(MODULE_ID, "privateDeathSaves") === HIDDEN) ||
    !!actor?.getFlag(MODULE_ID, OPEN)
  );
}

export function configureHiddenRolls(rolls) {
  for (const roll of rolls) {
    hiddenRolls.add(roll);
    // dnd5e evaluates before applying the chat mode, so a physical dice prompt could show the result.
    const evaluate = roll.evaluate;
    roll.evaluate = function (options) {
      return evaluate.call(this, { ...options, allowInteractive: false });
    };
  }
}

export function rollResult(roll) {
  const success = roll.total >= (roll.options.target ?? 10);
  return {
    die: roll.d20?.values[0] ?? null,
    total: roll.total,
    result: success ? (roll.isCritical ? "critical" : "success") : roll.isFumble ? "fumble" : "failure"
  };
}

function recordRoll([roll], { updates, outcome }) {
  if (!hiddenRolls.has(roll)) return;
  const id = foundry.utils.randomID();
  updates[`${prefix}${OPEN}.${id}`] = { notice: foundry.utils.randomID(), roll: rollResult(roll), outcome };
}

function statusOutcome(actor) {
  const { hp, death } = actor.system.attributes;
  if (hp.value > 0) return "healed";
  if (death.failure >= 3) return "death";
  if (actor.statuses.has(CONFIG.specialStatusEffects.DEFEATED)) return "death";
  if (death.success >= 3 || actor.statuses.has("stable") || actor.getFlag(MODULE_ID, "actionHudStable"))
    return "stable";
}

function closeSeries(actor, changes, rolls, outcome) {
  // The first roll reserves the summary's message ID so simultaneous endings and retries publish it once.
  const id = Object.keys(rolls)[0];
  foundry.utils.setProperty(changes, `${prefix}${CLOSED}.${id}`, { rolls, outcome });
  const flags = changes.flags[MODULE_ID];
  if (actor.getFlag(MODULE_ID, OPEN)) flags[OPEN] = _del;
  else delete flags[OPEN];
}

function onActorChange(actor, changes) {
  const stored = actor.getFlag(MODULE_ID, OPEN);
  const added = changes.flags?.[MODULE_ID]?.[OPEN];
  if (!stored && !added) return;
  const attributes = changes.system?.attributes;
  const rolls = { ...stored, ...added };
  const last = Object.values(added ?? {}).at(-1);
  let outcome = last?.outcome;
  if (!outcome && attributes?.hp?.value > 0) outcome = "healed";
  if (!outcome && attributes?.death?.failure >= 3) outcome = "death";
  if (!outcome && (attributes?.death?.success >= 3 || changes.flags?.[MODULE_ID]?.actionHudStable === true))
    outcome = "stable";
  if (outcome) closeSeries(actor, changes, rolls, outcome);
}

function chatContent({ name, rolls, outcome }) {
  const format = (key, data) => foundry.utils.escapeHTML(game.i18n.format(`${strings}.${key}`, data));
  if (!rolls) return format("HiddenNotice", { name });
  const rows = rolls.map(({ die, total, result }) => {
    const label = game.i18n.localize(`${strings}.Result.${result}`);
    return `<li>${format("HiddenRoll", { die: die ?? "–", total, result: label })}</li>`;
  });
  return `<p>${format("HiddenSeries", { name })}</p><ol>${rows.join("")}</ol><p>${format(`Outcome.${outcome}`, { name })}</p>`;
}

async function post(actor, id, card) {
  if (game.messages.has(id)) return;
  const message = await ChatMessage.create(
    {
      _id: id,
      speaker: ChatMessage.getSpeaker({ actor }),
      content: chatContent(card),
      flags: { [MODULE_ID]: { [CHAT]: card } }
    },
    { keepId: true, messageMode: "public" }
  );
  if (!message) throw new Error("Could not post the death save message.");
}

async function publish(actor) {
  const name = actor.name;
  for (const [id, series] of Object.entries(actor.getFlag(MODULE_ID, CLOSED) ?? {})) {
    const entries = Object.values(series.rolls);
    for (const { notice } of entries) await post(actor, notice, { name });
    await post(actor, id, { name, rolls: entries.map((entry) => entry.roll), outcome: series.outcome });
    await actor.unsetFlag(MODULE_ID, `${CLOSED}.${id}`);
  }
  for (const { notice } of Object.values(actor.getFlag(MODULE_ID, OPEN) ?? {})) await post(actor, notice, { name });
}

const publishing = new WeakMap();
function schedule(actor) {
  if (!publishing.has(actor)) publishing.set(actor, new foundry.utils.Semaphore());
  return publishing
    .get(actor)
    .add(publish, actor)
    .catch((error) => {
      console.error(`${MODULE_ID} | Could not publish death saves for ${actor.uuid}`, error);
    });
}

function closeOnStatus(actor) {
  const rolls = actor?.getFlag(MODULE_ID, OPEN);
  if (!rolls) return;
  const outcome = statusOutcome(actor);
  if (!outcome) return;
  const changes = {};
  closeSeries(actor, changes, rolls, outcome);
  return actor.update(changes);
}

export function setupHiddenDeathSaves() {
  const writer = (userId) => game.users.activeGM?.isSelf ?? userId === game.user.id;
  Hooks.on("dnd5e.rollDeathSave", recordRoll);
  Hooks.on("preUpdateActor", onActorChange);
  Hooks.on("updateActor", (actor, changes, _options, userId) => {
    const flags = changes.flags?.[MODULE_ID];
    if ((flags?.[OPEN] || flags?.[CLOSED]) && writer(userId)) schedule(actor);
  });
  for (const hook of ["createActiveEffect", "updateActiveEffect"]) {
    Hooks.on(hook, (effect, ...args) => {
      if (writer(args.at(-1))) return closeOnStatus(effect.target);
    });
  }
  Hooks.once("ready", () => {
    const recover = (actor) => {
      if (!actor?.isOwner || !(actor.getFlag(MODULE_ID, OPEN) || actor.getFlag(MODULE_ID, CLOSED))) return;
      if (game.users.activeGM && !game.user.isActiveGM) return;
      if (!closeOnStatus(actor)) schedule(actor);
    };
    for (const actor of game.actors) recover(actor);
    for (const scene of game.scenes) {
      for (const token of scene.tokens) {
        if (!token.actorLink && (token.delta?.getFlag(MODULE_ID, OPEN) || token.delta?.getFlag(MODULE_ID, CLOSED)))
          recover(token.actor);
      }
    }
  });
  Hooks.on("dnd5e.renderChatMessage", (message, html) => {
    const card = message.getFlag(MODULE_ID, CHAT);
    if (card) html.querySelector(".message-content").innerHTML = chatContent(card);
  });
}
