import { MODULE_ID } from "../constants.mjs";
import { canViewQuest, questView, updateQuest } from "./data.mjs";

function eligiblePlayers(entry, quest) {
  return game.users.filter((user) => {
    if (!user.active || user.isGM) return false;
    if (quest.status === "hidden") return !quest.personal.length || quest.personal.includes(user.id);
    return canViewQuest(entry, user);
  });
}

function syncSelection(_event, dialog) {
  const form = dialog.element.querySelector("form");
  const boxes = Array.from(form.querySelectorAll("input[name=players]"));
  const { allPlayers, reveal } = form.elements;
  const show = form.querySelector('[data-action="show"]');
  form.addEventListener("change", ({ target }) => {
    if (target === allPlayers) {
      for (const box of boxes) box.checked = allPlayers.checked;
    }
    const count = boxes.filter((box) => box.checked).length;
    allPlayers.checked = count === boxes.length;
    allPlayers.indeterminate = count > 0 && count < boxes.length;
    show.disabled = !count || (reveal && !reveal.checked);
  });
}

export async function showToPlayers(entry, windowId) {
  if (!game.user.isGM) return;
  const quest = questView(entry);
  if (!quest) return;
  const players = eligiblePlayers(entry, quest);
  const hidden = quest.status === "hidden";
  const content = await foundry.applications.handlebars.renderTemplate(
    `modules/${MODULE_ID}/scripts/quests/show-to-players.hbs`,
    {
      players: players.map(({ id, name }) => ({ id, name })),
      revealLabel:
        hidden && (quest.personal.length ? "MY_MODULES.Quests.RevealPersonal" : "MY_MODULES.Quests.RevealSelected")
    }
  );
  const selection = await foundry.applications.api.DialogV2.wait({
    classes: ["my-quest-show-players"],
    window: { title: `${game.i18n.localize("MY_MODULES.Quests.ShowToPlayers")} · ${entry.name}` },
    renderOptions: { window: { windowId } },
    position: { width: 400 },
    modal: true,
    content,
    render: syncSelection,
    buttons: [
      {
        action: "show",
        label: "MY_MODULES.Quests.ShowToPlayers",
        icon: "fa-solid fa-eye",
        disabled: hidden || !players.length,
        callback: (_event, button) => new FormData(button.form)
      },
      { action: "cancel", label: "COMMON.Cancel", callback: () => false }
    ]
  });
  if (!selection || !game.user.isGM || game.journal.get(entry.id) !== entry) return;
  const current = questView(entry);
  if (!current) return;
  const selectedIds = selection.getAll("players");
  const selected = eligiblePlayers(entry, current).filter((user) => selectedIds.includes(user.id));
  if (!selected.length) return;
  if (current.status === "hidden") {
    if (!hidden || !selection.has("reveal") || !foundry.utils.equals(current.personal, quest.personal)) {
      return ui.notifications.warn("MY_MODULES.Quests.AudienceChanged", { localize: true });
    }
    await updateQuest(entry, {
      status: "available",
      personal: current.personal.length ? undefined : selected.map((user) => user.id)
    });
  }
  const recipients = selected
    .filter((user) => user.active && !user.isGM && canViewQuest(entry, user))
    .map((user) => user.id);
  if (recipients.length) {
    game.socket.emit(`module.${MODULE_ID}`, { action: "showQuest", questId: entry.id }, { recipients });
  }
}
