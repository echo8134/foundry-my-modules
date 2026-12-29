import { MODULE_ID } from "../constants.mjs";
import { registerFeature } from "../features.mjs";
import { feedbackBoxEnabled, label, openLedger, recipient } from "./ledger.mjs";
import { askGM, setupFeedbackRelay } from "./relay.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
let box;

class FeedbackBox extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "my-feedback-box",
    window: { title: "MY_MODULES.FeedbackBox.Title", icon: "fa-solid fa-lightbulb", resizable: true },
    position: { width: 490, height: "auto" },
    actions: {
      submit: () => box.submit(),
      implement: (_event, button) => box.implement(button)
    }
  };

  static PARTS = { body: { template: `modules/${MODULE_ID}/scripts/feedback-box/window.hbs`, scrollable: [""] } };

  draft = "";
  status = "";
  busy = false;

  async _prepareContext() {
    if (!game.user.isGM) return { draft: this.draft, status: this.status, busy: this.busy };
    const { entries } = await openLedger();
    const pending = [];
    const paid = [];
    for (const entry of entries.toReversed()) {
      const row = { ...entry, time: new Date(entry.time).toLocaleString() };
      if (entry.paidAt) {
        paid.push(row);
        continue;
      }
      const { actor, reconcile, missing } = recipient(entry);
      pending.push({ ...row, actorId: actor?.id, actorName: actor?.name ?? entry.actorName, reconcile, missing });
    }
    paid.sort((a, b) => b.paidAt - a.paidAt);
    return { gm: true, pending, paid };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const input = this.element.querySelector("textarea");
    input?.addEventListener("input", () => {
      this.draft = input.value;
      this.element.querySelector("[role=status]").textContent = this.status = "";
    });
  }

  async submit() {
    if (this.busy || !feedbackBoxEnabled()) return;
    const text = this.draft.trim();
    if (!text) {
      this.element.querySelector("[role=status]").textContent = this.status = label("Invalid");
      return;
    }
    if (text !== this.request?.text) {
      this.request = { action: "feedbackSubmit", text, requestId: foundry.utils.randomID() };
    }
    this.busy = true;
    this.status = label("Sending");
    try {
      await this.render();
      await askGM(this.request);
      this.request = undefined;
      this.draft = "";
      this.status = label("Saved");
    } catch (error) {
      this.status = error.message;
    } finally {
      this.busy = false;
      if (this.rendered) this.render();
    }
  }

  async implement(button) {
    if (button.disabled || !feedbackBoxEnabled()) return;
    const { id, actorId } = button.dataset;
    button.disabled = true;
    try {
      await askGM({ action: "feedbackImplement", requestId: foundry.utils.randomID(), id, actorId });
    } catch (error) {
      ui.notifications.error(error.message);
    } finally {
      if (this.rendered) this.render();
    }
  }
}

export async function toggleFeedbackBox() {
  if (!feedbackBoxEnabled()) return;
  box ??= new FeedbackBox();
  if (box.rendered) return box.close();
  try {
    await box.render({ force: true });
  } catch (error) {
    ui.notifications.error(error.message);
  }
}

function refresh() {
  if (box?.rendered && game.user.isGM) box.render();
}

export function setupFeedbackBox() {
  Hooks.once("init", () => {
    if (game.system.id !== "dnd5e") return;
    registerFeature("feedbackBox", {
      onChange: () => {
        if (!feedbackBoxEnabled()) box?.close();
        Hooks.callAll(`${MODULE_ID}.feedbackBoxToggled`);
      }
    });
    setupFeedbackRelay();
    Hooks.on(`${MODULE_ID}.feedbackBoxChanged`, refresh);
    Hooks.on("updateUser", (_user, changes) => {
      if ("character" in changes) refresh();
    });
    Hooks.on("updateActor", (_actor, changes) => {
      if ("ownership" in changes || "name" in changes) refresh();
    });
    Hooks.on("deleteActor", refresh);
    Hooks.on("deleteUser", refresh);
  });
}
