import { MODULE_ID } from "../constants.mjs";
import { OptionsConfig } from "../feature-menu.mjs";
import { CATEGORY_ICONS } from "./groups.mjs";

export const ALWAYS_SHOW_CHARACTER = "actionHudAlwaysShowCharacter";
export const SHOW_EFFECTS = "actionHudShowEffects";
export const DETACH_HOTBAR = "actionHudDetachHotbar";
export const DESIGN = "actionHudDesign";
export const HIDDEN_CATEGORIES = "actionHudHiddenCategories";

export class HudConfig extends OptionsConfig {
  static SETTINGS = ["actionHudEnabled", ALWAYS_SHOW_CHARACTER, SHOW_EFFECTS, DETACH_HOTBAR, DESIGN];

  static DEFAULT_OPTIONS = {
    id: "my-action-hud-config",
    window: { title: "MY_MODULES.ActionHud.configure" }
  };

  static PARTS = {
    body: OptionsConfig.PARTS.body,
    categories: { template: `modules/${MODULE_ID}/scripts/action-hud/config.hbs`, scrollable: [""] },
    footer: OptionsConfig.PARTS.footer
  };

  async _prepareContext() {
    const hidden = game.settings.get(MODULE_ID, HIDDEN_CATEGORIES);
    return {
      ...(await super._prepareContext()),
      categories: Object.keys(CATEGORY_ICONS).map((id) => ({
        id,
        label: `MY_MODULES.ActionHud.${id}`,
        visible: !hidden.includes(id)
      }))
    };
  }

  reset() {
    super.reset();
    const hidden = game.settings.settings.get(`${MODULE_ID}.${HIDDEN_CATEGORIES}`).default;
    for (const id of Object.keys(CATEGORY_ICONS)) this.form.elements[id].checked = !hidden.includes(id);
  }

  async save(values) {
    await super.save(values);
    const hidden = new Set(game.settings.get(MODULE_ID, HIDDEN_CATEGORIES));
    let changed = false;
    for (const id of Object.keys(CATEGORY_ICONS)) {
      if (values[id] === this.form.elements[id].defaultChecked) continue;
      changed = true;
      if (values[id]) hidden.delete(id);
      else hidden.add(id);
    }
    if (changed) await game.settings.set(MODULE_ID, HIDDEN_CATEGORIES, [...hidden]);
  }
}
