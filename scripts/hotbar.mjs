import { MODULE_ID } from "./constants.mjs";
import { featureEnabled, registerFeature } from "./features.mjs";

export function setupHotbar() {
  Hooks.once("init", () => {
    const setting = `hideMacroHotbar-${game.userId}`;
    const enabled = () => featureEnabled("hotbarEnabled");
    const apply = () => {
      document.body.classList.toggle("my-hide-macro-hotbar", enabled() && game.settings.get(MODULE_ID, setting));
      Hooks.callAll(`${MODULE_ID}.hotbarVisibilityChanged`);
    };
    registerFeature("hotbar", {
      onChange: () => {
        apply();
        ui.controls?.render({ reset: true });
      }
    });
    game.settings.register(MODULE_ID, setting, {
      name: "MY_MODULES.Hotbar.Hide",
      hint: "MY_MODULES.Hotbar.Hint",
      scope: "client",
      config: false,
      type: Boolean,
      default: false,
      onChange: apply
    });
    Hooks.once("setup", apply);

    const toggle = () => {
      if (!enabled()) return false;
      game.settings.set(MODULE_ID, setting, !game.settings.get(MODULE_ID, setting));
      return true;
    };
    game.keybindings.register(MODULE_ID, "toggleMacroHotbar", {
      name: "MY_MODULES.Hotbar.Toggle",
      editable: [{ key: "KeyB", modifiers: ["Alt"] }],
      restricted: true,
      onDown: toggle
    });
    Hooks.on("getSceneControlButtons", ({ tokens }) => {
      if (!game.user.isGM || !enabled()) return;
      tokens.tools.myMacroHotbar = {
        name: "myMacroHotbar",
        title: "MY_MODULES.Hotbar.Toggle",
        icon: "fa-solid fa-keyboard",
        order: Object.keys(tokens.tools).length + 1,
        button: true,
        onChange: toggle
      };
    });
  });
}
