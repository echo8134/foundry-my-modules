import { DESIGN } from "../action-hud/config.mjs";
import { MODULE_ID } from "../constants.mjs";
import { showAlcoholHud } from "../table-tools.mjs";
import { stageDescriptions } from "./effects.mjs";
import { drinkSaveDCs } from "./rules.mjs";
import { correctDrunkenness, drink, drunkennessState, freeUnits } from "./workflow.mjs";

const key = (name) => `MY_MODULES.Drunkenness.${name}`;
const label = (name) => game.i18n.localize(key(name));
const format = (name, data) => game.i18n.format(key(name), data);
const enabled = () => game.settings.get(MODULE_ID, "drunkenness");
const openDrinkSheets = new WeakSet();
const expandedHudStages = new WeakSet();

function savePreview(units, amount, free) {
  const first = drinkSaveDCs(units, amount, free).next().value;
  if (first === undefined) return label("NoSave");
  const last = drinkSaveDCs(units + amount - 1, 1, free).next().value;
  return first === last ? format("PreviewSave", { dc: first }) : format("PreviewSaves", { first, last });
}

async function openDialog(actor, correct) {
  if (!enabled() || !actor?.isOwner || (correct && !game.user.isGM)) return;
  const { units, level } = drunkennessState(actor);
  const esc = foundry.utils.escapeHTML;
  const fields = `<label class="form-group">${esc(label(correct ? "TotalUnits" : "DrinkUnits"))}
    <input type="number" name="units" min="${correct ? 0 : 1}" step="1" value="${correct ? units : 2}" required autofocus></label>`;
  const details = correct
    ? `<label class="form-group">${esc(label("Level"))}
      <input type="number" name="level" min="0" max="6" step="1" value="${level}" required></label>`
    : `<p class="hint">${esc(label("Cocktail"))}</p><p class="drink-preview" aria-live="polite"></p>`;
  let actorUpdate;
  const result = await foundry.applications.api.DialogV2.wait({
    classes: ["my-drunkenness-dialog"],
    window: { title: game.i18n.format(key(correct ? "CorrectTitle" : "DrinkTitle"), { actor: actor.name }) },
    content: fields + details,
    rejectClose: false,
    render: (_event, dialog) => {
      const confirm = dialog.element.querySelector('[data-action="confirm"]');
      const preview = dialog.element.querySelector(".drink-preview");
      const update = () => {
        const amount = confirm.form.elements.units.valueAsNumber;
        const { units: consumed, level } = drunkennessState(actor);
        confirm.disabled =
          !confirm.form.checkValidity() || !Number.isSafeInteger(correct ? amount : consumed + amount + 10);
        if (preview && level === 6) {
          confirm.disabled = true;
          preview.textContent = label("CannotDrink");
          return;
        }
        if (preview) preview.textContent = confirm.disabled ? "" : savePreview(consumed, amount, freeUnits(actor));
      };
      confirm.form.addEventListener("input", update);
      if (preview) {
        if (actorUpdate !== undefined) Hooks.off("updateActor", actorUpdate);
        actorUpdate = Hooks.on("updateActor", (changed) => {
          if (changed === actor) update();
        });
      }
      update();
    },
    close: () => {
      if (actorUpdate !== undefined) Hooks.off("updateActor", actorUpdate);
    },
    buttons: [
      {
        action: "confirm",
        label: correct ? "COMMON.Confirm" : key("Drink"),
        default: true,
        callback: (_event, button) => ({
          units: button.form.elements.units.valueAsNumber,
          level: button.form.elements.level?.valueAsNumber
        })
      },
      { action: "cancel", type: "button", label: "COMMON.Cancel", callback: () => false }
    ]
  });
  if (!result) return;
  if (correct) await correctDrunkenness(actor, result.units, result.level);
  else await drink(actor, result.units);
}

function actionButton(action, icon, name, hint = name) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "unbutton always-interactive";
  button.dataset.drinkAction = action;
  button.dataset.tooltipText = label(hint);
  if (hint !== name) button.setAttribute("aria-description", label(hint));
  button.setAttribute("aria-label", label(name));
  const image = document.createElement("i");
  image.className = `fa-solid ${icon}`;
  image.inert = true;
  button.append(image);
  if (action !== "toggle") button.append(label(name));
  return button;
}

function renderControls(container, actor, hud) {
  if (!container) return;
  container.querySelector(".my-drunkenness")?.remove();
  if (!enabled() || !actor?.isOwner || actor.pack || !["character", "npc"].includes(actor.type)) return;
  if (hud && !showAlcoholHud()) return;

  const { units, level } = drunkennessState(actor);
  const free = freeUnits(actor);
  const remaining = Math.max(0, free - units);
  const nextSave = drinkSaveDCs(units, 1, free).next().value;
  const limit =
    level === 6
      ? label("CannotDrink")
      : nextSave !== undefined
        ? format("NextSave", { dc: nextSave })
        : format(remaining === 1 ? "RemainingOne" : "Remaining", { count: remaining });
  const stage = format("CurrentStage", { level, name: label(`StageName${level}`) });
  const effects = level ? stageDescriptions(level) : [label("Stage0")];

  const row = document.createElement("section");
  row.className = "my-drunkenness";
  row.classList.toggle("menu-design", game.settings.get(MODULE_ID, DESIGN) === "menu");
  row.setAttribute("aria-label", label("Tray"));
  Object.assign(row.dataset, { units, free, level });
  const esc = foundry.utils.escapeHTML;
  row.innerHTML = `<div class="drink-summary">
    <strong class="drink-title"><i class="fa-solid fa-wine-bottle" inert></i> ${esc(label("Tray"))}</strong>
    <span class="drink-count">${esc(format(units === 1 ? "ConsumedOne" : "Consumed", { units }))}</span>
  </div>
  <div class="drink-limit"><span class="drink-cups" aria-hidden="true">${Array.from(
    { length: free },
    (_, index) => `<i class="drink-cup${index < units ? " filled" : ""}"></i>`
  ).join("")}</span><strong>${esc(limit)}</strong></div>
  <details class="drink-stage"${!hud || expandedHudStages.has(actor) ? " open" : ""}><summary>${esc(stage)}</summary>
    <ul class="drink-effects">${effects.map((text) => `<li>${esc(text)}</li>`).join("")}</ul>
  </details>
  <div class="drink-actions"></div>`;
  if (game.user.isGM)
    row.querySelector(".drink-summary").append(actionButton("correct", "fa-pen-to-square", "Adjust", "Correct"));
  const one = actionButton("drink", "fa-wine-glass", "OneMore", "OneMoreHint");
  const amount = actionButton("amount", "fa-ellipsis", "Amount");
  one.disabled = amount.disabled = level === 6;
  row.querySelector(".drink-actions").append(one, amount);
  if (hud) {
    row.querySelector(".drink-stage").addEventListener("toggle", ({ currentTarget }) => {
      if (currentTarget.open) expandedHudStages.add(actor);
      else expandedHudStages.delete(actor);
    });
  }
  row.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-drink-action]");
    if (!button || button.disabled || (hud && hud.currentActor(button) !== actor)) return;
    try {
      if (button.dataset.drinkAction === "drink") await drink(actor, 1);
      else await openDialog(actor, button.dataset.drinkAction === "correct");
    } catch (error) {
      ui.notifications.error(error.message);
    }
  });
  if (hud) container.prepend(row);
  else container.append(row);
  return row;
}

function closeDrinkTray(event) {
  event.currentTarget.closest(".card").querySelector('.my-drunkenness-tab[aria-expanded="true"]')?.click();
}

function renderNpcTray(sheet, sidebar) {
  sidebar.querySelector(".my-drunkenness-npc")?.remove();
  const tray = document.createElement("details");
  tray.className = "my-drunkenness-npc pills-group";
  const controls = renderControls(tray, sheet.actor);
  if (!controls) {
    openDrinkSheets.delete(sheet);
    return;
  }
  controls.querySelector(".drink-title").remove();
  const { level } = controls.dataset;
  const esc = foundry.utils.escapeHTML;
  const summary = document.createElement("summary");
  summary.dataset.keyboardFocus = "true";
  summary.innerHTML = `<h3 class="icon">
    <i class="fa-solid fa-wine-bottle" inert></i>
    <span class="roboto-upper">${esc(label("Tray"))}</span>
    ${level === "0" ? "" : `<span class="text">${esc(label(`StageName${level}`))}</span>`}
    <i class="fa-solid fa-chevron-right" inert></i>
  </h3>`;
  tray.prepend(summary);
  tray.open = openDrinkSheets.has(sheet);
  tray.addEventListener("toggle", () => {
    if (tray.open) openDrinkSheets.add(sheet);
    else openDrinkSheets.delete(sheet);
  });
  sidebar.append(tray);
}

function renderSheet(sheet) {
  const sidebar = sheet.element.querySelector(".sidebar");
  if (!sidebar) return;
  if (sheet.actor.type === "npc") return renderNpcTray(sheet, sidebar);
  const skull = sidebar.querySelector(".card .death-tab");
  if (!skull) return;
  const deathTray = skull.closest(".death-tray");
  sidebar.querySelector(".my-drunkenness-tray")?.remove();
  const tray = document.createElement("div");
  tray.className = "my-drunkenness-tray";
  const controls = renderControls(tray, sheet.actor);
  if (!controls) {
    openDrinkSheets.delete(sheet);
    return;
  }
  controls.id = `${sheet.id}-drunkenness`;
  const tab = actionButton("toggle", "fa-wine-bottle", "Tray");
  tab.classList.add("my-drunkenness-tab", "card-tab", "horizontal");
  tab.setAttribute("aria-controls", controls.id);
  tray.prepend(tab);
  deathTray.after(tray);

  const setOpen = (open) => {
    if (open) openDrinkSheets.add(sheet);
    else openDrinkSheets.delete(sheet);
    controls.inert = !open;
    tray.classList.toggle("open", open);
    tab.setAttribute("aria-expanded", String(open));
  };
  setOpen(!deathTray.classList.contains("open") && openDrinkSheets.has(sheet));
  tab.addEventListener("click", () => {
    const open = !openDrinkSheets.has(sheet);
    if (open && deathTray.classList.contains("open")) skull.click();
    setOpen(open);
  });
  skull.addEventListener("click", closeDrinkTray);
}

function renderHud(hud) {
  const body = hud.element.querySelector(".hud-body");
  if (body) renderControls(body, hud.currentActor(body), hud);
}

export function setupDrunkennessViews() {
  Hooks.once("init", () => {
    if (game.system.id !== "dnd5e") return;
    Hooks.on("renderCharacterActorSheet", renderSheet);
    Hooks.on("renderNPCActorSheet", renderSheet);
    Hooks.on("renderActionHud", renderHud);
    Hooks.on(`${MODULE_ID}.actionHudDesignChanged`, (design) => {
      for (const row of document.querySelectorAll(".my-drunkenness"))
        row.classList.toggle("menu-design", design === "menu");
    });
    Hooks.on(`${MODULE_ID}.drunkennessChanged`, () => {
      const { CharacterActorSheet, NPCActorSheet } = game.dnd5e.applications.actor;
      for (const app of foundry.applications.instances.values()) {
        if (app.id === "my-action-hud") renderHud(app);
        else if (app instanceof CharacterActorSheet || app instanceof NPCActorSheet) renderSheet(app);
      }
    });
  });
}
