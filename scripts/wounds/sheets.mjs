import { hideExactHp, isHpResource } from "./rules.mjs";

const MASK = "my-wounds-hide-hp";

function maskCharacter(sheet) {
  const meter = sheet.element.querySelector(".meter.hit-points");
  meter?.closest(".meter-group")?.classList.toggle(MASK, hideExactHp(sheet.actor));
}

function maskGroup(sheet) {
  for (const row of sheet.element.querySelectorAll(".member[data-uuid]")) {
    const hp = row.querySelector(".hp-bar");
    if (hp) hp.classList.toggle(MASK, hideExactHp(foundry.utils.fromUuidSync(row.dataset.uuid)));
  }
}

function maskTracker(tracker) {
  const combat = tracker.viewed;
  const trackedHp = isHpResource(combat?.settings.resource);
  for (const row of tracker.element.querySelectorAll("[data-combatant-id]")) {
    const resource = row.querySelector(".token-resource");
    resource?.classList.toggle(
      MASK,
      Boolean(trackedHp && hideExactHp(combat.combatants.get(row.dataset.combatantId)?.actor))
    );
  }
}

export function refreshWoundSheets() {
  const { CharacterActorSheet, GroupActorSheet } = game.dnd5e.applications.actor;
  for (const sheet of CharacterActorSheet.instances()) maskCharacter(sheet);
  for (const sheet of GroupActorSheet.instances()) maskGroup(sheet);
  for (const tracker of foundry.applications.sidebar.tabs.CombatTracker.instances()) maskTracker(tracker);
}

export function setupWoundSheets() {
  Hooks.on("renderCharacterActorSheet", maskCharacter);
  Hooks.on("renderGroupActorSheet", maskGroup);
  Hooks.on("renderCombatTracker", maskTracker);
  Hooks.on("updateActor", (_actor, changed) => {
    if ("ownership" in changed || "folder" in changed) refreshWoundSheets();
  });
}
