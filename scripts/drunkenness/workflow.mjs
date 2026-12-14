import { MODULE_ID } from "../constants.mjs";
import { syncDrunkennessEffects } from "./effects.mjs";
import { groupRestContext, trackGroupRests } from "./group-rest.mjs";
import {
  drinkSaveDCs,
  due,
  failedDrinkSave,
  HOUR,
  nextDrinkState,
  recover,
  restedState,
  soberState
} from "./rules.mjs";
import { setupDrunkennessPalette } from "./status.mjs";

const FLAG = "drunkenness";
const PATH = `flags.${MODULE_ID}.${FLAG}`;
const QUERY = `${MODULE_ID}.drinkAction`;
const TAB_QUERY = `${MODULE_ID}.drinkingTab`;
const I18N = "MY_MODULES.Drunkenness";
const queues = new WeakMap();
const enabled = () => game.settings.get(MODULE_ID, FLAG);

export function drunkennessState(actor) {
  return actor.getFlag(MODULE_ID, FLAG) ?? soberState();
}

export function freeUnits(actor) {
  return Math.max(0, actor.system.abilities.con.mod);
}

function updater(actor) {
  return game.users.activeGM ?? game.users.find((user) => user.active && actor.testUserPermission(user, "OWNER"));
}

function enqueue(actor, run) {
  // Two tabs belonging to the active GM both receive world-time changes.
  if (navigator.locks) return navigator.locks.request(`${MODULE_ID}.${game.world.id}.${FLAG}.${actor.uuid}`, run);
  const key = actor.token ?? actor;
  if (!queues.has(key)) queues.set(key, new foundry.utils.Semaphore());
  return queues.get(key).add(run);
}

// The GM's client rolls for a player. Post as that player, in the message mode the player chose.
function chatAs(user, mode) {
  // ChatMessage.applyMode whispers a self roll to the client that creates it, which would be the GM's.
  if (mode === "self") return { data: { author: user.id, whisper: [user.id] }, mode: "gm" };
  return { data: { author: user.id }, mode: CONFIG.ChatMessage.modes[mode] ? mode : undefined };
}

async function save(actor, dc, key, chat) {
  const rolls = await actor.rollSavingThrow(
    { ability: "con", target: dc },
    { configure: false },
    {
      data: { flavor: game.i18n.format(`${I18N}.${key}`, { dc }), ...chat?.data },
      ...(chat?.mode && { rollMode: chat.mode })
    }
  );
  return rolls?.[0];
}

async function setLevel(actor, state, units, level, drinking, chat) {
  let hours;
  if (level === 6 && state.level !== 6) {
    const roll = await new Roll("1d4 + 8").evaluate();
    await roll.toMessage(
      {
        flavor: game.i18n.localize(`${I18N}.SleepRoll`),
        speaker: ChatMessage.getSpeaker({ actor }),
        ...chat?.data
      },
      { messageMode: chat?.mode }
    );
    hours = roll.total;
  }
  const next = nextDrinkState(state, units, level, game.time.worldTime, hours);
  next.drinkId = foundry.utils.randomID();
  if (!drinking && state.nextRecovery != null && next.nextRecovery != null) next.nextRecovery = state.nextRecovery;
  // A native long rest can finish while the save or the sleep roll is being posted.
  if (!enabled() || !foundry.utils.equals(drunkennessState(actor), state)) return;
  await actor.setFlag(MODULE_ID, FLAG, next);
  await syncDrunkennessEffects(actor, next, enabled());
}

async function countDrink(actor, state, units, chat) {
  if (state.level === 6 || !Number.isSafeInteger(state.units + units + 10)) return;
  let level = state.level;
  for (const dc of drinkSaveDCs(state.units, units, freeUnits(actor))) {
    const roll = await save(actor, dc, "DrinkSave", chat);
    if (!roll) return;
    if (roll.total < dc) level = failedDrinkSave(level, units);
    if (level === 6) break;
  }
  await setLevel(actor, state, state.units + units, level, true, chat);
}

async function reconcile(actor, chat) {
  const state = drunkennessState(actor);
  const now = game.time.worldTime;
  if (enabled() && due(state, now)) {
    const { next, woke } = recover(state, now);
    if (woke) {
      // Remember the target before awarding exhaustion so reconnecting after the effect write cannot award it twice.
      const target =
        state.wakeExhaustion ??
        Math.min(actor.system.attributes.exhaustion + 1, CONFIG.DND5E.conditionTypes.exhaustion.levels);
      if (state.wakeExhaustion == null) await actor.update({ [`${PATH}.wakeExhaustion`]: target });
      if (actor.system.attributes.exhaustion < target) {
        await actor.toggleStatusEffect("exhaustion", {
          active: true,
          levels: target - actor.system.attributes.exhaustion
        });
      }
      next.wakeExhaustion = null;
    }
    if (next.pendingHangover && next.pendingHangover.at <= now) {
      const { at, dc } = next.pendingHangover;
      await syncDrunkennessEffects(actor, next, true);
      const roll = await save(actor, dc, "HangoverSave", chat);
      if (roll) {
        const until = at + Math.max(0, dc - roll.total) * HOUR;
        if (until > now) next.hangoverUntil = Math.max(next.hangoverUntil ?? until, until);
        next.pendingHangover = null;
      }
    }
    await actor.setFlag(MODULE_ID, FLAG, next);
  }
  await syncDrunkennessEffects(actor, drunkennessState(actor), enabled());
}

async function handle(request, { user }) {
  if (typeof request?.actor !== "string") return;
  const actor = fromUuidSync(request.actor);
  if (
    !["character", "npc"].includes(actor?.type) ||
    actor.pack ||
    actor.documentName !== "Actor" ||
    !updater(actor)?.isSelf ||
    !user.active ||
    !actor.testUserPermission(user, "OWNER") ||
    !Number.isSafeInteger(request.units) ||
    request.units < 0 ||
    !["correct", "drink", "refresh", "toggle"].includes(request.action)
  )
    return;
  const chat = chatAs(user, request.messageMode);
  return enqueue(actor, async () => {
    await reconcile(actor, chat);
    if (!enabled()) return;
    const state = drunkennessState(actor);
    if (request.action === "toggle") await setLevel(actor, state, state.units, state.level ? 0 : 1, false, chat);
    if (request.action === "drink" && request.units > 0) await countDrink(actor, state, request.units, chat);
    if (
      request.action === "correct" &&
      user.isGM &&
      Number.isInteger(request.level) &&
      request.level >= 0 &&
      request.level <= 6
    ) {
      await setLevel(actor, state, request.units, request.level, false, chat);
    }
  });
}

async function request(actor, action, units = 0, level) {
  const authority = updater(actor);
  const data = { action, actor: actor.uuid, units, level, messageMode: CONFIG.Dice.BasicRoll.getMessageMode() };
  if (authority?.isSelf) return handle(data, { user: game.user });
  if (!authority) return;
  // User.query broadcasts to every session of the account. Address the action to the first tab that answers.
  const tab = await authority.query(TAB_QUERY, {}, { timeout: 10000 });
  return authority.query(QUERY, { ...data, tab }, { timeout: 30000 });
}

export function drink(actor, units) {
  return request(actor, "drink", units);
}

export function correctDrunkenness(actor, units, level) {
  return request(actor, "correct", units, level);
}

function* trackedActors() {
  for (const actor of game.actors) if (actor.getFlag(MODULE_ID, FLAG)) yield actor;
  for (const scene of game.scenes) {
    for (const token of scene.tokens) {
      if (
        token.actorLink ||
        !(token._source.delta?.flags?.[MODULE_ID]?.[FLAG] || token.baseActor?.getFlag(MODULE_ID, FLAG))
      )
        continue;
      if (token.actor) yield token.actor;
    }
  }
}

async function refresh(dueOnly, tab) {
  if (!game.ready || (dueOnly && !enabled())) return;
  if (tab ? tab !== game.socket.id : game.users.activeGM && !game.user.isActiveGM) return;
  for (const actor of trackedActors()) {
    if (dueOnly && !due(drunkennessState(actor), game.time.worldTime)) continue;
    if (updater(actor)?.isSelf) await enqueue(actor, () => reconcile(actor));
    else if (tab) await request(actor, "refresh");
  }
}

export function setupDrunkennessWorkflow() {
  Hooks.once("init", () => {
    if (game.system.id !== "dnd5e") return;
    for (const [key, name] of [
      [FLAG, "Enabled"],
      ["hangover", "Hangover"]
    ]) {
      game.settings.register(MODULE_ID, key, {
        name: `${I18N}.${name}`,
        hint: `${I18N}.${name}Hint`,
        scope: "world",
        config: key === FLAG,
        type: Boolean,
        default: false,
        onChange: (_value, options) => {
          Hooks.callAll(`${MODULE_ID}.drunkennessChanged`);
          return refresh(false, options?.[TAB_QUERY]);
        }
      });
    }
    setupDrunkennessPalette((actor) => request(actor, "toggle"));
    CONFIG.queries[TAB_QUERY] = () => game.socket.id;
    CONFIG.queries[QUERY] = (data, context) =>
      data?.tab === game.socket.id ? handle(data, context) : new Promise(() => {});
    // Foundry broadcasts time and world settings to every GM session. Stamp the originating tab before the write.
    for (const hook of ["preCreateSetting", "preUpdateSetting"]) {
      Hooks.on(hook, (setting, _data, options) => {
        if (game.user.isGM && ["core.time", `${MODULE_ID}.${FLAG}`, `${MODULE_ID}.hangover`].includes(setting.key)) {
          options[TAB_QUERY] = game.socket.id;
        }
      });
    }
    Hooks.once("ready", () => refresh(false));
    Hooks.on("updateWorldTime", (_worldTime, _delta, options) => refresh(true, options?.[TAB_QUERY]));
    trackGroupRests(drunkennessState);
    Hooks.on("dnd5e.preLongRest", (actor, config) => {
      if (!enabled()) return;
      const state = drunkennessState(actor);
      if (state.level === 6 || groupRestContext(actor, config, state)?.level === 6) {
        ui.notifications.warn(`${I18N}.SleepRest`, { localize: true });
        return false;
      }
    });
    Hooks.on("dnd5e.preRestCompleted", (actor, result, config) => {
      if (!enabled() || result.type !== "long" || !actor.getFlag(MODULE_ID, FLAG)) return;
      const state = drunkennessState(actor);
      const group = groupRestContext(actor, config, state);
      if (state.level === 6 || group?.level === 6) return false;
      if (group?.stale) return;
      // dnd5e writes this result before it advances world time. Capture the pre-rest level in that same update.
      const end = group?.end ?? game.time.worldTime + (config.advanceTime && game.user.isGM ? config.duration * 60 : 0);
      foundry.utils.setProperty(
        result.updateData,
        PATH,
        restedState({ ...state, level: group?.level ?? state.level }, game.settings.get(MODULE_ID, "hangover"), end)
      );
    });
    Hooks.on("dnd5e.restCompleted", (actor, result) => {
      if (enabled() && result.type === "long" && actor.getFlag(MODULE_ID, FLAG)) return request(actor, "refresh");
    });
  });
}
