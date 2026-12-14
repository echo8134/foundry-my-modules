import { MODULE_ID, SAFETY_TOOLS } from "./constants.mjs";

export function registerFeatureMenu(key, enabledKey, menu) {
  game.settings.registerMenu(MODULE_ID, key, menu);
  // Foundry renders all menus before any settings in the module tab.
  Hooks.on("renderSettingsConfig", (_app, element) => {
    const button = element.querySelector(`button[data-key="${MODULE_ID}.${key}"]`);
    const toggle = element.querySelector(`[name="${MODULE_ID}.${enabledKey}"]`);
    if (button && toggle) button.closest(".form-group").before(toggle.closest(".form-group"));
  });
}

export const MENU_BUTTONS = [
  { type: "button", action: "reset", icon: "fa-solid fa-rotate-left", label: "MY_MODULES.Settings.Reset" },
  { type: "button", action: "close", icon: "fa-solid fa-xmark", label: "MY_MODULES.Settings.Cancel" },
  { type: "submit", icon: "fa-solid fa-floppy-disk", label: "MY_MODULES.Settings.Save" }
];

const setting = (key) => game.settings.settings.get(`${MODULE_ID}.${key}`);
const worldSetting = (key) => setting(key).scope === "world";
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class OptionsConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    tag: "form",
    window: { contentClasses: ["standard-form"] },
    position: { width: 520 },
    actions: {
      reset() {
        this.reset();
      }
    },
    form: {
      closeOnSubmit: true,
      handler(_event, _form, data) {
        return this.save(data.object);
      }
    }
  };

  static PARTS = {
    body: { template: `modules/${MODULE_ID}/scripts/feature-menu.hbs`, scrollable: [""] },
    footer: { template: "templates/generic/form-footer.hbs" }
  };

  async _prepareContext() {
    const { BooleanField, StringField } = foundry.data.fields;
    const keys = this.constructor.SETTINGS.filter((key) => !worldSetting(key) || game.user.can("SETTINGS_MODIFY"));
    this.original = Object.fromEntries(keys.map((key) => [key, game.settings.get(MODULE_ID, key)]));
    return {
      rootId: this.id,
      options: keys.map((key) => {
        const { type, choices, name, hint } = setting(key);
        const field = type === Boolean ? new BooleanField() : new StringField({ required: true, choices });
        return { key, field, name, hint, value: this.original[key] };
      }),
      buttons: MENU_BUTTONS
    };
  }

  reset() {
    for (const key of Object.keys(this.original)) {
      const input = this.form.elements[key];
      if (input.type === "checkbox") input.checked = setting(key).default;
      else input.value = setting(key).default;
    }
  }

  async save(values) {
    for (const [key, original] of Object.entries(this.original)) {
      if (Object.hasOwn(values, key) && values[key] !== original) await game.settings.set(MODULE_ID, key, values[key]);
    }
  }
}

function menu(id, iconName, options, enabledKey = `${id}Enabled`) {
  const label = `MY_MODULES.Settings.${id}.Configure`;
  const icon = `fa-solid fa-${iconName}`;
  class FeatureConfig extends OptionsConfig {
    static DEFAULT_OPTIONS = { id: `my-${id}-config`, window: { title: label, icon } };
    static SETTINGS = options;
  }
  registerFeatureMenu(id, enabledKey, {
    name: `MY_MODULES.Settings.${id}.Name`,
    label,
    icon,
    type: FeatureConfig,
    restricted: options.every(worldSetting)
  });
}

export function registerOptionMenus() {
  menu("bribeBox", "sack-dollar", ["bribeAnnouncements"]);
  menu("soundboard", "music", ["soundboardPlaylist"]);
  menu("safety", "cards-blank", [...SAFETY_TOOLS, "safetySignalSound"]);
  if (game.system.id === "dnd5e") {
    menu("drunkenness", "wine-bottle", ["hangover", "showAlcoholHud"], "drunkenness");
    menu("deathSaves", "skull", ["showDeathSaveCounters", "privateDeathSaves"]);
  }
  menu("names", "tags", ["tokenNameFormat", "friendlyHoverNames"]);
  menu("questLog", "scroll", ["questFolder", "questLogDesign"]);
  menu("levels", "layer-group", ["showLevels", "fullLevelList", "levelDropdown", "variantStyle"]);
  menu("hotbar", "keyboard", [`hideMacroHotbar-${game.userId}`]);
}
