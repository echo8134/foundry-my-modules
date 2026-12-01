import { MODULE_ID } from "../constants.mjs";

const FLAG = "drunkennessGroupRest";

export function trackGroupRests(readState) {
  const pending = new Map();
  Hooks.on("dnd5e.longRest", (group, config) => {
    if (group.type !== "group" || !game.settings.get(MODULE_ID, "drunkenness")) return;
    const advances = game.user.isGM && game.settings.get("dnd5e", "calendarConfig").enabled;
    const end = game.time.worldTime + (advances ? Math.max(0, config.duration) * 60 : 0);
    // dnd5e copies the group config into auto-rests, then advances the clock after the last member.
    if (config.autoRest) config[FLAG] = end;
    else pending.set(group.id, end);
  });
  Hooks.on("preCreateChatMessage", (message) => {
    if (message.type !== "request" || message.system.handler !== "rest" || message.system.data.type !== "long") return;
    const end = pending.get(message.speaker.actor);
    if (end === undefined) return;
    pending.delete(message.speaker.actor);
    const members = message.system.targets.map(({ actor }) => {
      const { drinkId, level } = readState(fromUuidSync(actor));
      return { actor, drinkId: drinkId ?? null, level };
    });
    // A player may accept the request after the group clock has already reduced their level.
    message.updateSource({ [`flags.${MODULE_ID}.${FLAG}`]: { end, members } });
  });
  Hooks.on("dnd5e.groupRestCompleted", (group) => pending.delete(group.id));
}

export function groupRestContext(actor, config, state) {
  const request = config.request?.getFlag(MODULE_ID, FLAG);
  const member = request?.members.find((entry) => entry.actor === actor.uuid);
  if (member) return { end: request.end, level: member.level, stale: member.drinkId !== (state.drinkId ?? null) };
  if (Number.isFinite(config[FLAG])) return { end: config[FLAG], level: state.level, stale: false };
  return null;
}
