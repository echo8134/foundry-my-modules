import { MODULE_ID } from "./constants.mjs";
import { featureEnabled } from "./features.mjs";

const SETTING = "friendlyHoverNames";
const OVERRIDE = "friendlyHoverNameOverride";
const overridePath = `flags.${MODULE_ID}.${OVERRIDE}`;

function keepsConfiguredMode(token) {
  const override = token.getFlag(MODULE_ID, OVERRIDE);
  if (typeof override === "boolean") return override;
  const prototype = token.baseActor?.prototypeToken;
  return prototype != null && token._source.displayName !== prototype.displayName;
}

export function usesFriendlyHoverName(token, enabled = game.settings.get(MODULE_ID, SETTING)) {
  return (
    enabled &&
    token.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY &&
    !!token.actor &&
    !token.actor.hasPlayerOwner &&
    !keepsConfiguredMode(token)
  );
}

function refreshFriendlyHoverName(token, flags) {
  if (!flags.refreshState || !token.nameplate || !usesFriendlyHoverName(token.document)) return;
  token.nameplate.visible = !token.document.isSecret && token._canViewMode(CONST.TOKEN_DISPLAY_MODES.HOVER);
}

function prepareFriendlyHoverNameEdit(token, changes) {
  if (!game.user.isGM || !("displayName" in changes) || changes.displayName === token._source.displayName) return;
  const override = foundry.utils.getProperty(changes, overridePath);
  if (typeof override !== "boolean") foundry.utils.setProperty(changes, overridePath, true);
}

function refreshNames() {
  if (canvas?.ready) canvas.tokens.setAllRenderFlags({ refreshState: true });
}

function addDisplayOverride(sheet, element) {
  if (!game.user.isGM || sheet.isPrototype || sheet.document.parent?.documentName !== "Scene") return;
  const display = element.querySelector('[name="displayName"]');
  const group = display?.closest(".form-group");
  if (!group || element.querySelector(`[name="${overridePath}"]`)) return;
  const field = new foundry.data.fields.BooleanField();
  const control = field.toFormGroup(
    {
      label: "MY_MODULES.Names.FriendlyHover.Override",
      hint: "MY_MODULES.Names.FriendlyHover.OverrideHint",
      localize: true,
      rootId: sheet.id
    },
    { name: overridePath, value: keepsConfiguredMode(sheet.document) }
  );
  group.after(control);
  display.addEventListener("change", () => {
    control.querySelector("input").checked = true;
  });
}

export function setupFriendlyHoverNames() {
  Hooks.once("init", () => {
    game.settings.register(MODULE_ID, SETTING, {
      name: "MY_MODULES.Names.FriendlyHover.Name",
      hint: "MY_MODULES.Names.FriendlyHover.Hint",
      scope: "world",
      config: false,
      type: Boolean,
      default: false,
      onChange: refreshNames
    });
    if (featureEnabled("namesEnabled")) watchFriendlyNames();
  });
}

function watchFriendlyNames() {
  Hooks.on("refreshToken", refreshFriendlyHoverName);
  Hooks.on("preUpdateToken", prepareFriendlyHoverNameEdit);
  Hooks.on("updateToken", (token, changes) => {
    if (game.settings.get(MODULE_ID, SETTING) && "flags" in changes) {
      token.object?.renderFlags.set({ refreshState: true });
    }
  });
  Hooks.on("updateActor", (actor, changes) => {
    if (!canvas?.ready || !game.settings.get(MODULE_ID, SETTING)) return;
    if (!("ownership" in changes) && !foundry.utils.hasProperty(changes, "prototypeToken.displayName")) return;
    for (const token of canvas.tokens.placeables) {
      if (token.document.actorId === actor.id) token.renderFlags.set({ refreshState: true });
    }
  });
  const refreshOwners = () => {
    if (game.settings.get(MODULE_ID, SETTING)) refreshNames();
  };
  Hooks.on("createUser", refreshOwners);
  Hooks.on("deleteUser", refreshOwners);
  Hooks.on("updateUser", (_user, changes) => {
    if ("role" in changes) refreshOwners();
  });
  Hooks.on("renderTokenConfig", addDisplayOverride);
}
