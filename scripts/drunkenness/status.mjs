import { MODULE_ID } from "../constants.mjs";

export const DRUNK_STATUS = {
  id: `${MODULE_ID}-drunk`,
  name: "MY_MODULES.Drunkenness.Drunk",
  img: `modules/${MODULE_ID}/assets/drunk.svg`,
  hud: { actorTypes: ["character", "npc"] },
  order: Infinity
};

export function setupDrunkennessPalette(toggle) {
  function refresh() {
    if (game.settings.get(MODULE_ID, "drunkenness")) {
      CONFIG.statusEffects[DRUNK_STATUS.id] = { ...DRUNK_STATUS, name: game.i18n.localize(DRUNK_STATUS.name) };
    } else delete CONFIG.statusEffects[DRUNK_STATUS.id];
    const hud = canvas.hud?.token;
    if (hud?.rendered) hud.render();
  }

  // dnd5e rebuilds CONFIG.statusEffects during i18nInit.
  Hooks.once("setup", refresh);
  Hooks.on(`${MODULE_ID}.drunkennessChanged`, refresh);
  Hooks.on("renderTokenHUD", (hud, element) => {
    const bottle = element.querySelector(`[data-status-id="${DRUNK_STATUS.id}"]`);
    if (!bottle) return;
    const actor = hud.actor;
    // The native dnd5e action deletes an active status directly, skipping the drinking rules.
    const onClick = (event) => {
      if (event.button !== 0 && event.button !== 2) return;
      event.stopPropagation();
      if (actor === hud.actor)
        toggle(actor).catch((error) => ui.notifications.error(foundry.utils.escapeHTML(error.message)));
    };
    bottle.onclick = onClick;
    bottle.onauxclick = onClick;
  });
}
