import { bribeBoxEnabled, toggleBribeBox } from "./bribe-box/window.mjs";
import { MODULE_ID } from "./constants.mjs";

const SHOW_ALCOHOL = "showAlcoholHud";
const GROUP = "table-tools";

export const showAlcoholHud = () => game.settings.get(MODULE_ID, SHOW_ALCOHOL);
const alcoholEnabled = () => game.system.id === "dnd5e" && game.settings.get(MODULE_ID, "drunkenness");

export function setupTableTools() {
  Hooks.once("init", () => {
    if (game.system.id === "dnd5e") {
      game.settings.register(MODULE_ID, SHOW_ALCOHOL, {
        name: "MY_MODULES.Settings.ShowAlcoholHud",
        scope: "user",
        config: false,
        type: Boolean,
        default: false,
        onChange: () => {
          foundry.applications.instances.get("my-action-hud")?.render();
          ui.controls?.render({ reset: true });
        }
      });
    }

    Hooks.on("getSceneControlButtons", (controls) => {
      if (!alcoholEnabled() && !bribeBoxEnabled()) return;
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
            visible: alcoholEnabled(),
            toggle: true,
            active: alcoholEnabled() && showAlcoholHud(),
            onChange: (_event, active) => game.settings.set(MODULE_ID, SHOW_ALCOHOL, active)
          },
          bribe: {
            name: "bribe",
            title: "MY_MODULES.BribeBox.Open",
            icon: "fa-solid fa-sack-dollar",
            order: 1,
            visible: bribeBoxEnabled(),
            button: true,
            onChange: () => toggleBribeBox()
          }
        }
      };
    });

    Hooks.on(`${MODULE_ID}.drunkennessChanged`, refreshControls);
    Hooks.on(`${MODULE_ID}.bribeBoxToggled`, refreshControls);
  });
}

async function refreshControls() {
  const controls = ui.controls;
  if (!controls?.rendered) return;
  if (controls.control?.name === GROUP && !alcoholEnabled() && !bribeBoxEnabled()) {
    await controls.activate({ control: "tokens" });
  }
  controls.render({ reset: true });
}
