import { MODULE_ID } from "../constants.mjs";
import { correctDrunkenness, drink, drunkennessState, freeUnits } from "./workflow.mjs";

const key = (name) => `MY_MODULES.Drunkenness.${name}`;
const label = (name) => game.i18n.localize(key(name));
const enabled = () => game.settings.get(MODULE_ID, "drunkenness");
const openDrinkSheets = new WeakSet();

async function openDialog(actor, correct) {
  if (!enabled() || !actor?.isOwner || (correct && !game.user.isGM)) return;
  const { units, level } = drunkennessState(actor);
  const esc = foundry.utils.escapeHTML;
  const fields = `<label class="form-group">${esc(label(correct ? "TotalUnits" : "DrinkUnits"))}
    <input type="number" name="units" min="${correct ? 0 : 1}" step="1" value="${correct ? units : 1}" required autofocus></label>`;
  const details = correct
    ? `<label class="form-group">${esc(label("Level"))}
      <input type="number" name="level" min="0" max="6" step="1" value="${level}" required></label>`
    : `<p class="hint">${esc(label("Cocktail"))}</p>`;
  const result = await foundry.applications.api.DialogV2.wait({
    classes: ["my-drunkenness-dialog"],
    window: { title: game.i18n.format(key(correct ? "CorrectTitle" : "DrinkTitle"), { actor: actor.name }) },
    content: fields + details,
    rejectClose: false,
    render: (_event, dialog) => {
      const confirm = dialog.element.querySelector('[data-action="confirm"]');
      confirm.form.addEventListener("input", () => {
        confirm.disabled = !confirm.form.checkValidity();
      });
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

function actionButton(action, icon, name) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "unbutton always-interactive";
  button.dataset.drinkAction = action;
  button.dataset.tooltipText = label(name);
  button.setAttribute("aria-label", label(name));
  const image = document.createElement("i");
  image.className = `fa-solid ${icon}`;
  image.inert = true;
  button.append(image);
  return button;
}

function renderControls(container, actor, hud) {
  if (!container) return;
  container.querySelector(".my-drunkenness")?.remove();
  if (!enabled() || !actor?.isOwner || actor.pack || !["character", "npc"].includes(actor.type)) return;
  const { units, level } = drunkennessState(actor);
  if (hud && !units && !level) return;
  const free = freeUnits(actor);
  const row = document.createElement("div");
  row.className = "my-drunkenness";
  Object.assign(row.dataset, { units, free, level });
  const drinkButton = actionButton("drink", "fa-wine-bottle", "Drink");
  drinkButton.disabled = level === 6;
  const summary = document.createElement("span");
  summary.textContent = game.i18n.format(key("Summary"), { units, free, level });
  row.append(drinkButton, summary);
  if (game.user.isGM) row.append(actionButton("correct", "fa-pen-to-square", "Correct"));
  row.addEventListener("click", (event) => {
    const button = event.target.closest("[data-drink-action]");
    if (!button || (hud && hud.currentActor(button) !== actor)) return;
    openDialog(actor, button.dataset.drinkAction === "correct").catch((error) => ui.notifications.error(error.message));
  });
  if (hud) container.prepend(row);
  else container.append(row);
  return row;
}

function closeDrinkTray(event) {
  event.currentTarget.closest(".card").querySelector('.my-drunkenness-tab[aria-expanded="true"]')?.click();
}

function renderSheet(sheet) {
  const sidebar = sheet.element.querySelector(".sidebar");
  if (sheet.actor.type === "npc") return renderControls(sidebar, sheet.actor);
  const skull = sidebar?.querySelector(".card .death-tab");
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
  controls.querySelector('[data-drink-action="drink"]').append(label("Drink"));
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
    Hooks.on(`${MODULE_ID}.drunkennessChanged`, () => {
      const { CharacterActorSheet, NPCActorSheet } = game.dnd5e.applications.actor;
      for (const app of foundry.applications.instances.values()) {
        if (app.id === "my-action-hud") renderHud(app);
        else if (app instanceof CharacterActorSheet || app instanceof NPCActorSheet) renderSheet(app);
      }
    });
  });
}
