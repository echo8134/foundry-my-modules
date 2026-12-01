import { hideExactHp, isHpResource, stagesEnabled, woundLabel } from "./rules.mjs";

const BAR_SLOTS = ["bar1", "bar2"];

function refreshTokens(tokens) {
  const hud = canvas.hud?.token;
  for (const token of tokens) {
    token.renderFlags.set({ refreshBars: true, refreshTooltip: true });
    if (hud?.object === token) hud.render();
  }
}

export function refreshWoundCanvas() {
  if (canvas?.ready) refreshTokens(canvas.tokens.placeables);
}

export function setupWoundCanvas() {
  const tokenClass = CONFIG.Token.objectClass.prototype;
  const getTooltipText = tokenClass._getTooltipText;
  tokenClass._getTooltipText = function (...args) {
    const text = getTooltipText.apply(this, args);
    if (!this.hover || this.document.isSecret || this.document.alpha === 0 || !hideExactHp(this.actor)) return text;
    return [text, woundLabel(this.actor)].filter(Boolean).join("\n");
  };

  // dnd5e draws numeric HP changes above tokens before firing its damage and healing hooks.
  const actorClass = CONFIG.Actor.documentClass.prototype;
  const displayTokenEffect = actorClass._displayTokenEffect;
  actorClass._displayTokenEffect = function (...args) {
    if (!hideExactHp(this)) return displayTokenEffect.apply(this, args);
  };

  Hooks.on("hoverToken", (token) => {
    if (hideExactHp(token.actor)) token.renderFlags.set({ refreshTooltip: true });
  });
  Hooks.on("refreshToken", (token, flags) => {
    if (!flags.refreshBars || !hideExactHp(token.actor)) return;
    for (const slot of BAR_SLOTS) {
      if (isHpResource(token.document[slot].attribute)) token.bars[slot].visible = false;
    }
  });
  Hooks.on("renderTokenHUD", (hud, element) => {
    if (!hideExactHp(hud.document?.actor)) return;
    for (const slot of BAR_SLOTS) {
      if (isHpResource(hud.document[slot].attribute)) element.querySelector(`input[name="${slot}"]`)?.remove();
    }
  });
  const refreshActor = (actor) => {
    if (actor?.type === "character" && canvas?.ready && !game.user.isGM && stagesEnabled())
      refreshTokens(actor.getActiveTokens());
  };
  Hooks.on("updateActor", refreshActor);
  for (const action of ["create", "update", "delete"]) {
    for (const type of ["Item", "ActiveEffect"]) Hooks.on(`${action}${type}`, (doc) => refreshActor(doc.actor));
  }
}
