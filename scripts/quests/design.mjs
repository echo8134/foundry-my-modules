import { MODULE_ID } from "../constants.mjs";

const DESIGN = "questLogDesign";

function applyDesign(design) {
  const menu = design === "menu";
  document.body.classList.toggle("my-quest-menu-design", menu);
  for (const { window } of foundry.applications.detached.windows.values()) {
    window.document.body.classList.toggle("my-quest-menu-design", menu);
  }
}

export function registerQuestDesign() {
  game.settings.register(MODULE_ID, DESIGN, {
    name: "MY_MODULES.Quests.Design",
    hint: "MY_MODULES.Quests.DesignHint",
    scope: "client",
    config: true,
    type: String,
    choices: { wood: "MY_MODULES.ActionHud.designWood", menu: "MY_MODULES.ActionHud.designMenu" },
    default: "wood",
    onChange: applyDesign
  });
  applyDesign(game.settings.get(MODULE_ID, DESIGN));
}
