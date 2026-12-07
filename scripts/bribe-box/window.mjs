import { MODULE_ID } from "../constants.mjs";
import { coin, coinArt, cornerArt, definitions, sackArt } from "./art.mjs";
import { bindDrag, clink } from "./coin.mjs";
import { COIN_VALUE, readLedger, setting, summarize } from "./ledger.mjs";
import { askGM, label, ownCoins, setupBribeRelay } from "./relay.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const priced = (row) => ({ ...row, euros: row.coins * COIN_VALUE });
const tabText = () =>
  ownCoins === null ? label("TabUnavailable") : label(ownCoins === 1 ? "TabOne" : "Tab", priced({ coins: ownCoins }));
const motion = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;
const announceName = "Show the bribe announcement to everyone";
const visibilityNames = { secret: "Secret", anon: "Anon", named: "Named" };
const visibilityChoices = { nobody: "secret", someone: "anon", named: "named" };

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
    if (game.user.isGM) {
      const entries = await readLedger();
      const rows = summarize(entries).map(priced);
      return {
        gm: true,
        rows,
        announce: setting("bribeAnnouncements"),
        announceName,
        total: priced({
          coins: rows.reduce((sum, row) => sum + row.coins, 0),
          anon: rows.reduce((sum, row) => sum + row.anon, 0),
          secret: rows.reduce((sum, row) => sum + row.secret, 0)
        }),
        log: entries.toReversed().map((entry) => ({
          ...entry,
          time: new Date(entry.time).toLocaleString(),
          label: visibilityNames[entry.visibility]
        }))
      };
    }
    const visible = setting("bribePublic");
    const rows = [...visible.named, { name: label("ChoiceAnon"), coins: visible.anon, anon: true }].map(priced);
    const selected = selectedChoice(setting("bribeVisibility"));
    return {
      bribe: this.view === "bribe",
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
    for (const view of game.user.isGM ? ["ledger"] : ["bribe", "ledger"]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "bribe-view";
      button.textContent = game.user.isGM ? "Ledger" : label(view === "bribe" ? "Bribe" : "Ledger");
      button.setAttribute("aria-pressed", String(game.user.isGM || view === this.view));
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

  _onClose(options) {
    super._onClose(options);
    launcher?.setAttribute("aria-expanded", "false");
  }

  async toss(body) {
    if (this.busy || !setting("bribeBoxEnabled")) return;
    if (!game.users.activeGM || !game.socket.connected) {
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
      await askGM("bribeToss", { visibility, note: this.note });
      await fall?.finished;
      this.note = note.value = "";
      this.status = label(`Delivered${visibilityNames[visibility]}`);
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

let launcher;
let box;
let unread = 0;

function requestOwnTab() {
  askGM("bribeRead").catch((error) => ui.notifications.warn(error.message));
}

function labelLauncher() {
  if (!launcher) return;
  const title = game.user.isGM ? "Open the bribe ledger" : label("Open");
  const count = unread === 1 ? "1 new bribe" : `${unread} new bribes`;
  launcher.title = launcher.ariaLabel = unread ? `${title}, ${count}` : title;
  if (unread) launcher.dataset.unread = String(unread);
  else delete launcher.dataset.unread;
}

function refresh() {
  if (!box?.rendered) return;
  if (game.user.isGM || box.view === "ledger") box.render();
  else {
    const total = box.element.querySelector(".bribe-tab-total");
    if (total) total.textContent = tabText();
  }
}

function showToast(message, privateToast) {
  if (privateToast && !box?.rendered) {
    unread++;
    labelLauncher();
  }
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

function mountLauncher(_app, element) {
  const list = element.querySelector("#scene-controls-layers");
  if (!list) return;
  list.querySelector(".bribe-launcher-item")?.remove();
  if (!setting("bribeBoxEnabled")) return;
  const item = document.createElement("li");
  item.className = "bribe-launcher-item";
  launcher = document.createElement("button");
  launcher.id = "bribe-launcher";
  launcher.type = "button";
  launcher.className = "control ui-control";
  launcher.innerHTML = cornerArt;
  labelLauncher();
  launcher.setAttribute("aria-controls", "my-bribe-box");
  launcher.setAttribute("aria-expanded", String(Boolean(box?.rendered)));
  launcher.addEventListener("click", async () => {
    box ??= new BribeBox(game.user.isGM ? { window: { title: "The Bribe Ledger" } } : {});
    if (box.rendered) return box.close();
    try {
      await box.render({ force: true });
      unread = 0;
      labelLauncher();
      launcher?.setAttribute("aria-expanded", "true");
      if (!game.user.isGM) requestOwnTab();
    } catch (error) {
      ui.notifications.error(error.message);
    }
  });
  item.append(launcher);
  list.prepend(item);
}

export function setupBribeBox() {
  setupBribeRelay(showToast, coin);
  Hooks.once("init", () => {
    game.settings.register(MODULE_ID, "bribeBoxEnabled", {
      name: "Bribe Box",
      hint: "Show the Bribe Box corner button and enable coin tosses.",
      scope: "world",
      config: true,
      type: Boolean,
      default: true,
      onChange: () => {
        if (!setting("bribeBoxEnabled")) box?.close();
        ui.controls?.render();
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
  Hooks.on("renderSceneControls", mountLauncher);
  Hooks.on("userConnected", (user, connected) => {
    if (user.isGM && connected && box?.rendered && !game.user.isGM) requestOwnTab();
  });
  Hooks.on(`${MODULE_ID}.bribeBoxChanged`, refresh);
}
