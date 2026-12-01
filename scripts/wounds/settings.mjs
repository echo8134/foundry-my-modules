import english from "../../lang/en.json" with { type: "json" };
import { MODULE_ID } from "../constants.mjs";
import { registerFeatureMenu } from "../feature-menu.mjs";
import { refreshWoundCanvas, setupWoundCanvas } from "./canvas.mjs";
import {
  DEFAULT_STAGES,
  defaultLabelKey,
  ENABLED,
  SETTING,
  stagesEnabled,
  validStages,
  woundStages
} from "./rules.mjs";
import { refreshWoundSheets, setupWoundSheets } from "./sheets.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

class WoundConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "my-wound-stages-config",
    tag: "form",
    window: { title: "MY_MODULES.Wounds.configure", contentClasses: ["standard-form"] },
    position: { width: 440 },
    actions: {
      reset() {
        DEFAULT_STAGES.forEach(({ min }, i) => {
          this.form.elements[`min${i}`].value = min;
          this.form.elements[`label${i}`].value = "";
        });
      }
    },
    form: {
      closeOnSubmit: false,
      async handler(_event, form) {
        const rows = DEFAULT_STAGES.map((_, i) => ({
          min: form.elements[`min${i}`].valueAsNumber,
          label: form.elements[`label${i}`].value.trim()
        }));
        if (!validStages(rows)) {
          ui.notifications.warn("MY_MODULES.Wounds.invalid", { localize: true });
          return;
        }
        await game.settings.set(MODULE_ID, SETTING, rows);
        await this.close();
      }
    }
  };

  static PARTS = {
    body: { template: `modules/${MODULE_ID}/scripts/wounds/config.hbs` },
    footer: { template: "templates/generic/form-footer.hbs" }
  };

  async _prepareContext() {
    return {
      rows: woundStages().map((row, i) => ({ ...row, placeholder: english[defaultLabelKey(i)] })),
      buttons: [
        { type: "button", action: "reset", icon: "fa-solid fa-rotate-left", label: "Reset Defaults" },
        { type: "submit", icon: "fa-solid fa-floppy-disk", label: "Save Changes" }
      ]
    };
  }
}

function refresh() {
  if (!game.ready) return;
  refreshWoundCanvas();
  refreshWoundSheets();
}

export function setupWoundStages() {
  Hooks.once("init", () => {
    if (game.system.id !== "dnd5e") return;
    game.settings.register(MODULE_ID, ENABLED, {
      name: "MY_MODULES.Wounds.enabled",
      hint: "MY_MODULES.Wounds.hint",
      scope: "world",
      config: true,
      type: Boolean,
      default: false,
      onChange: refresh
    });
    game.settings.register(MODULE_ID, SETTING, {
      scope: "world",
      config: false,
      type: Array,
      default: foundry.utils.deepClone(DEFAULT_STAGES),
      onChange: refresh
    });
    registerFeatureMenu(SETTING, ENABLED, {
      name: "MY_MODULES.Wounds.menu",
      label: "MY_MODULES.Wounds.configure",
      icon: "fa-solid fa-heart-pulse",
      type: WoundConfig,
      restricted: true
    });
    setupWoundCanvas();
    setupWoundSheets();
    const refreshParty = () => {
      if (stagesEnabled()) refresh();
    };
    for (const hook of ["updateFolder", "deleteFolder"]) {
      Hooks.on(hook, (folder) => {
        if (folder.type === "Actor") refreshParty();
      });
    }
    Hooks.on("createUser", refreshParty);
    Hooks.on("deleteUser", refreshParty);
    Hooks.on("updateUser", (_user, changes) => {
      if ("role" in changes) refreshParty();
    });
  });
}
