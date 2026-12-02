import { MODULE_ID } from "./constants.mjs";

const SHOW_ALCOHOL = "showAlcoholHud";
const GROUP = "table-tools";

export const showAlcoholHud = () => game.settings.get(MODULE_ID, SHOW_ALCOHOL);

export function setupTableTools() {
  Hooks.once("init", () => {
    if (game.system.id !== "dnd5e") return;
    game.settings.register(MODULE_ID, SHOW_ALCOHOL, {
      scope: "user",
      config: false,
      type: Boolean,
      default: false,
      onChange: () => {
        foundry.applications.instances.get("my-action-hud")?.render();
        ui.controls?.render({ reset: true });
      }
    });

    Hooks.on("getSceneControlButtons", (controls) => {
      const previous = controls.safety ?? controls.quests ?? controls.notes;
      controls[GROUP] = {
        name: GROUP,
        title: "MY_MODULES.TableTools.Title",
        icon: "fa-solid fa-toolbox",
        order: (previous?.order ?? 0) + 0.1,
        tools: {
          alcohol: {
            name: "alcohol",
            title: "MY_MODULES.TableTools.Alcohol",
            icon: "fa-solid fa-wine-bottle",
            order: 0,
            visible: game.settings.get(MODULE_ID, "drunkenness"),
            toggle: true,
            active: showAlcoholHud(),
            onChange: (_event, active) => game.settings.set(MODULE_ID, SHOW_ALCOHOL, active)
          }
        }
      };
    });

    Hooks.on(`${MODULE_ID}.drunkennessChanged`, async () => {
      const controls = ui.controls;
      if (!controls?.rendered) return;
      if (controls.control?.name === GROUP && !game.settings.get(MODULE_ID, "drunkenness")) {
        await controls.activate({ control: "tokens" });
      }
      controls.render({ reset: true });
    });
  });
}
