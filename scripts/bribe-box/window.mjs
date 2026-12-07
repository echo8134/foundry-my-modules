import { MODULE_ID } from "../constants.mjs";
import { coin, coinArt, definitions, sackArt } from "./art.mjs";
import { bindDrag, clink } from "./coin.mjs";
import { COIN_VALUE, readLedger, setting, summarize } from "./ledger.mjs";
import { askGM, label, ownCoins, setupBribeRelay } from "./relay.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const priced = (row) => ({ ...row, euros: row.coins * COIN_VALUE });
const gmPreview = "DM preview: your tosses are not recorded.";
const tabText = () => {
  if (game.user.isGM) return gmPreview;
  if (ownCoins === null) return label("TabUnavailable");
  return label(ownCoins === 1 ? "TabOne" : "Tab", priced({ coins: ownCoins }));
};
const motion = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;
const announceName = "Show the bribe announcement to everyone";
const visibilityNames = { secret: "Secret", anon: "Anon", named: "Named" };
const visibilityChoices = { nobody: "secret", someone: "anon", named: "named" };
const gmViews = { gmLedger: "DM Ledger", gmLog: "DM Log" };
const views = () => ["bribe", "ledger", ...(game.user.isGM ? Object.keys(gmViews) : [])];
const viewLabel = (view) => gmViews[view] ?? label(view === "bribe" ? "Bribe" : "Ledger");

export const bribeBoxEnabled = () => setting("bribeBoxEnabled");

function selectedChoice(value) {
  if (Object.hasOwn(visibilityChoices, value)) return value;
  // The original client setting used the ledger labels.
  return value === "secret" ? "nobody" : "someone";
}

class BribeBox extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "my-bribe-box",
    window: { title: "MY_MODULES.BribeBox.Title", icon: "fa-solid fa-coins", resizable: true },
    position: { width: 600, height: "auto" },
    actions: {
      toss: (_event, button) => box.toss(button.closest(".bribe-body")),
      settle: (_event, button) => box.settle(button)
    }
  };

  static PARTS = { body: { template: `modules/${MODULE_ID}/scripts/bribe-box/window.hbs`, scrollable: [""] } };

  view = "bribe";
  note = "";
  status = "";
  busy = false;

  async _prepareContext() {
    const view = views().includes(this.view) ? this.view : "bribe";
    const context = { view, [view]: true };
    if (view === "gmLedger" || view === "gmLog") {
      const entries = await readLedger();
      if (view === "gmLog") {
        context.log = entries.toReversed().map((entry) => ({
          ...entry,
          time: new Date(entry.time).toLocaleString(),
          label: visibilityNames[entry.visibility]
        }));
        return context;
      }
      const rows = summarize(entries).map(priced);
      return {
        ...context,
        rows,
        announce: setting("bribeAnnouncements"),
        announceName,
        total: priced({
          coins: rows.reduce((sum, row) => sum + row.coins, 0),
          anon: rows.reduce((sum, row) => sum + row.anon, 0),
          secret: rows.reduce((sum, row) => sum + row.secret, 0)
        })
      };
    }
    const visible = setting("bribePublic");
    const rows = [...visible.named, { name: label("ChoiceAnon"), coins: visible.anon, anon: true }].map(priced);
    const selected = selectedChoice(setting("bribeVisibility"));
    return {
      ...context,
      rows,
      tab: tabText(),
      status: this.status,
      note: this.note,
      busy: this.busy,
      total: priced({ coins: rows.reduce((sum, row) => sum + row.coins, 0) }),
      choices: Object.entries(visibilityChoices).map(([value, visibility]) => ({
        value,
        name: label(`Choice${visibilityNames[visibility]}`),
        description: label(`Hint${visibilityNames[visibility]}`, { name: game.user.name }),
        checked: selected === value
      }))
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const header = this.element.querySelector(".window-header");
    for (const button of header.querySelectorAll(".bribe-view")) button.remove();
    const close = header.querySelector('[data-action="close"]');
    for (const view of views()) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "bribe-view";
      button.dataset.view = view;
      button.textContent = viewLabel(view);
      button.setAttribute("aria-pressed", String(view === context.view));
      button.addEventListener("click", async () => {
        if (view === this.view || this.busy) return;
        this.view = view;
        await this.render();
        this.element.querySelector('.bribe-view[aria-pressed="true"]')?.focus();
      });
      if (close) close.before(button);
      else header.append(button);
    }
    const body = this.element.querySelector(".bribe-body");
    const note = body.querySelector("textarea");
    note?.addEventListener("input", () => {
      this.note = note.value;
    });
    body.querySelector(".bribe-choices")?.addEventListener("change", (event) => {
      game.settings.set(MODULE_ID, "bribeVisibility", event.target.value);
    });
    const announce = body.querySelector("#bribe-announce");
    announce?.addEventListener("change", async () => {
      try {
        await game.settings.set(MODULE_ID, "bribeAnnouncements", announce.checked);
      } catch (error) {
        announce.checked = setting("bribeAnnouncements");
        ui.notifications.error(error.message);
      }
    });
    const stage = body.querySelector(".bribe-stage");
    if (stage) {
      stage.querySelector(".bribe-coin").innerHTML = coinArt;
      stage.insertAdjacentHTML("beforeend", sackArt);
      bindDrag(
        stage,
        () => this.toss(body),
        () => this.busy
      );
    }
  }

  async toss(body) {
    if (this.busy || !setting("bribeBoxEnabled")) return;
    if (!game.user.isGM && (!game.users.activeGM || !game.socket.connected)) {
      body.querySelector(".bribe-coin").style.translate = "";
      body.querySelector(".bribe-status").textContent = this.status = label("NeedGM");
      return;
    }
    this.busy = true;
    const button = body.querySelector('[data-action="toss"]');
    const note = body.querySelector("textarea");
    const status = body.querySelector(".bribe-status");
    const token = body.querySelector(".bribe-coin");
    const sack = body.querySelector(".bribe-sack");
    const visibility = visibilityChoices[selectedChoice(body.querySelector(".bribe-choices input:checked")?.value)];
    button.disabled = note.disabled = true;
    status.textContent = this.status = "";
    const origin = token.getBoundingClientRect();
    const target = sack.querySelector(".mouth").getBoundingClientRect();
    const x = target.x + target.width / 2 - origin.x - origin.width / 2;
    const y = target.y + target.height / 2 - origin.y - origin.height / 2;
    sack.classList.add("over");
    const fall = motion()
      ? token.animate(
          [
            { transform: "none", opacity: 1 },
            { transform: `translate(${x}px, ${y}px)`, opacity: 1, offset: 0.55 },
            { transform: `translate(${x}px, ${y + 40}px) scale(.35)`, opacity: 0 }
          ],
          { duration: 620, easing: "ease-in-out", fill: "forwards" }
        )
      : null;
    clink(fall ? 0.45 : 0);
    try {
      if (!game.user.isGM) await askGM("bribeToss", { visibility, note: this.note });
      await fall?.finished;
      this.note = note.value = "";
      this.status = game.user.isGM
        ? "Test toss. GMs can't bribe themselves, so nothing was recorded."
        : label(`Delivered${visibilityNames[visibility]}`);
      if (motion()) {
        sack.animate([{ transform: "rotate(-4deg)" }, { transform: "rotate(3deg)" }, { transform: "none" }], 450);
        token.animate(
          [
            { transform: "scale(.4)", opacity: 0 },
            { transform: "none", opacity: 1 }
          ],
          380
        );
      }
    } catch (error) {
      this.status = error.message;
    } finally {
      fall?.cancel();
      token.style.translate = "";
      sack.classList.remove("over");
      this.busy = button.disabled = note.disabled = false;
      status.textContent = this.status;
      if (this.rendered && !body.isConnected) this.render();
    }
  }

  async settle(button) {
    button.disabled = true;
    try {
      await askGM("bribeSettle", { userId: button.dataset.userId, through: button.dataset.through });
      this.render();
    } catch (error) {
      button.disabled = false;
      ui.notifications.error(error.message);
    }
  }
}

let box;

function requestOwnTab() {
  askGM("bribeRead").catch((error) => ui.notifications.warn(error.message));
}

function refresh() {
  if (!box?.rendered) return;
  if (box.view !== "bribe") box.render();
  else {
    const total = box.element.querySelector(".bribe-tab-total");
    if (total) total.textContent = tabText();
  }
}

function showToast(message, privateToast) {
  let stack = document.querySelector("#bribe-toasts");
  if (!stack) {
    stack = document.createElement("div");
    stack.id = "bribe-toasts";
    stack.popover = "manual";
  }
  const parent = document.querySelector("dialog:modal") ?? document.body;
  if (stack.parentElement !== parent) parent.append(stack);
  stack.showPopover();
  const row = document.createElement("div");
  row.className = privateToast ? "bribe-toast private" : "bribe-toast public";
  row.setAttribute("role", "status");
  const amount = document.createElement("span");
  amount.className = "bribe-amount";
  amount.textContent = ` +${COIN_VALUE} €`;
  row.append(coin(), message, amount);
  stack.append(row);
  setTimeout(() => {
    row.remove();
    if (!stack.childElementCount) stack.remove();
  }, 4000);
}

export async function toggleBribeBox() {
  box ??= new BribeBox();
  if (box.rendered) return box.close();
  try {
    await box.render({ force: true });
    if (!game.user.isGM) requestOwnTab();
  } catch (error) {
    ui.notifications.error(error.message);
  }
}

export function setupBribeBox() {
  setupBribeRelay(showToast, coin);
  Hooks.once("init", () => {
    game.settings.register(MODULE_ID, "bribeBoxEnabled", {
      name: "Bribe Box",
      hint: "Show the Bribe Box in Table Tools and enable coin tosses.",
      scope: "world",
      config: true,
      type: Boolean,
      default: true,
      onChange: () => {
        if (!setting("bribeBoxEnabled")) box?.close();
        Hooks.callAll(`${MODULE_ID}.bribeBoxToggled`);
      }
    });
    game.settings.register(MODULE_ID, "bribeAnnouncements", {
      name: announceName,
      hint: "Show a pop-up for anonymous and named bribes. Their chat messages still appear.",
      scope: "world",
      config: true,
      type: Boolean,
      default: true,
      onChange: refresh
    });
    game.settings.register(MODULE_ID, "bribeVisibility", {
      scope: "client",
      config: false,
      type: String,
      choices: Object.fromEntries(
        Object.entries(visibilityChoices).map(([value, visibility]) => [
          value,
          `MY_MODULES.BribeBox.Choice${visibilityNames[visibility]}`
        ])
      ),
      default: "someone"
    });
    game.settings.register(MODULE_ID, "bribePublic", {
      scope: "world",
      config: false,
      type: Object,
      default: { named: [], anon: 0 },
      onChange: refresh
    });
  });
  Hooks.once("ready", () => {
    document.body.insertAdjacentHTML("beforeend", definitions);
  });
  Hooks.on("userConnected", (user, connected) => {
    if (user.isGM && connected && box?.rendered && !game.user.isGM) requestOwnTab();
  });
  Hooks.on(`${MODULE_ID}.bribeBoxChanged`, refresh);
}
