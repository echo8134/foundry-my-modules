import { MODULE_ID } from "../constants.mjs";
import { registerFeature } from "../features.mjs";
import { feedbackBoxEnabled, label, openLedger, recipient, rewardGP, validAmount } from "./ledger.mjs";
import { askGM, ownFeedback, setupFeedbackRelay, submitFeedback } from "./relay.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const canSetReward = () => game.user.isGM && game.user.can("SETTINGS_MODIFY");
const formatTime = (time) => new Date(time).toLocaleString(game.i18n.lang);
let box;

class FeedbackBox extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "my-feedback-box",
    window: { title: "MY_MODULES.FeedbackBox.Title", icon: "fa-solid fa-lightbulb", resizable: true },
    position: { width: 490, height: "auto" },
    actions: {
      inbox: () => box.showLog(false),
      log: () => box.showLog(true),
      saveReward: (_event, button) => box.saveReward(button),
      submit: () => box.submit(),
      implement: (_event, button) => box.implement(button)
    }
  };

  static PARTS = { body: { template: `modules/${MODULE_ID}/scripts/feedback-box/window.hbs`, scrollable: [""] } };

  log = false;
  amounts = new Map();
  paying = new Set();
  draft = "";
  status = "";
  busy = false;

  async _prepareContext() {
    const gm = game.user.isGM;
    const context = { gm, log: this.log, reward: String(rewardGP()), busy: this.busy };
    if (!gm && !this.log) return { ...context, draft: this.draft, status: this.status };
    const entries = gm ? (await openLedger()).entries : await ownFeedback();
    const rows = [];
    for (const entry of entries.toSorted((a, b) => b.time - a.time)) {
      if (!context.log && entry.paidAt) continue;
      const row = { ...entry, time: formatTime(entry.time) };
      if (entry.paidAt) {
        row.paidAt = formatTime(entry.paidAt);
      } else if (gm) {
        const { actor, reconcile, missing } = recipient(entry);
        row.actorId = actor?.id;
        row.actorName = actor?.name ?? entry.actorName;
        row.reconcile = reconcile;
        row.missing = missing;
        row.paying = this.paying.has(entry.id);
      }
      if (row.paidAt || row.reconcile) row.amount = entry.amount ?? 10;
      else row.amount = this.amounts.get(entry.id) ?? context.reward;
      rows.push(row);
    }
    return {
      ...context,
      rows,
      offline: !gm && (!game.users.activeGM || !game.socket.connected),
      canSetReward: canSetReward(),
      defaultReward: this.defaultDraft ?? context.reward
    };
  }

  _preSyncPartState(partId, element, prior, state) {
    super._preSyncPartState(partId, element, prior, state);
    const input = prior.querySelector("textarea:focus, input:focus");
    if (!input) return;
    state.focus = `#${CSS.escape(input.id)}`;
    const next = element.querySelector(state.focus);
    if (!next || next.disabled) return;
    if (input.matches("textarea")) {
      next.value = this.draft;
      next.setSelectionRange(input.selectionStart, input.selectionEnd, input.selectionDirection);
    } else if (input.value !== input.defaultValue) {
      next.value = input.value;
    }
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const input = this.element.querySelector("textarea");
    input?.addEventListener("input", () => {
      this.draft = input.value;
      this.element.querySelector("[role=status]").textContent = this.status = "";
    });
    const reward = this.element.querySelector('[name="feedbackRewardGP"]');
    reward?.addEventListener("input", () => {
      this.defaultDraft = reward.value;
    });
    for (const amount of this.element.querySelectorAll('[name="amount"]')) {
      const row = amount.closest("article");
      const button = row.querySelector('[data-action="implement"]');
      const update = () => {
        const value = amount.valueAsNumber;
        const valid = validAmount(value);
        button.disabled = !valid || !button.dataset.actorId || this.paying.has(row.dataset.id);
        button.querySelector("span").textContent = label("Implement", { amount: valid ? value : "—" });
      };
      amount.addEventListener("input", () => {
        this.amounts.set(row.dataset.id, amount.value);
        update();
      });
      update();
    }
  }

  async showLog(log) {
    if (this.log === log) return;
    this.log = log;
    try {
      await this.render();
      this.element.querySelector('nav [aria-pressed="true"]')?.focus();
    } catch (error) {
      this.log = !log;
      ui.notifications.error(error.message);
    }
  }

  async saveReward(button) {
    if (!canSetReward() || this.busy || !feedbackBoxEnabled()) return;
    const input = this.element.querySelector('[name="feedbackRewardGP"]');
    const amount = input.valueAsNumber;
    if (!validAmount(amount)) return input.reportValidity();
    this.busy = button.disabled = input.disabled = true;
    try {
      await game.settings.set(MODULE_ID, "feedbackRewardGP", amount);
      this.defaultDraft = undefined;
    } catch (error) {
      ui.notifications.error(error.message);
    } finally {
      this.busy = false;
      if (this.rendered) this.render();
    }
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
      this.status = await submitFeedback(this.request);
      this.request = undefined;
      this.draft = "";
    } catch (error) {
      this.status = error.message;
    } finally {
      this.busy = false;
      if (this.rendered) this.render();
    }
  }

  async implement(button) {
    if (!game.user.isGM || button.disabled || !feedbackBoxEnabled()) return;
    const { id, actorId } = button.dataset;
    const input = button.closest("article").querySelector('[name="amount"]');
    const amount = input ? input.valueAsNumber : Number(button.dataset.amount);
    if (!validAmount(amount) || this.paying.has(id)) return;
    this.paying.add(id);
    button.disabled = true;
    if (input) input.disabled = true;
    try {
      await askGM({ action: "feedbackImplement", requestId: foundry.utils.randomID(), id, actorId, amount });
      this.amounts.delete(id);
    } catch (error) {
      ui.notifications.error(error.message);
    } finally {
      this.paying.delete(id);
      if (this.rendered) this.render();
    }
  }
}

export async function toggleFeedbackBox() {
  if (!feedbackBoxEnabled()) return;
  box ??= new FeedbackBox();
  if (box.rendered) return box.close();
  try {
    box.log = false;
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
    Hooks.on(`${MODULE_ID}.feedbackBoxChanged`, () => {
      if (box?.rendered) box.render();
    });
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
