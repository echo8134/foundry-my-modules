import { MODULE_ID, SAFETY_TOOLS } from "../constants.mjs";
import { featureEnabled, registerFeature } from "../features.mjs";

const channel = `module.${MODULE_ID}`;
const boundaries = "safetyBoundaries";
export const SIGNALS = { fastForward: "fa-forward", rewind: "fa-backward" };
export const enabled = (tool) => featureEnabled("safetyEnabled") && game.settings.get(MODULE_ID, tool);
const label = (key) => game.i18n.localize(`MY_MODULES.Safety.${key}`);
export const sessionNotes = [];

function playCue() {
  if (!enabled("safetySignalSound")) return;
  // Foundry creates its interface audio channel on the first user gesture.
  game.audio.unlock
    .then(() => {
      if (enabled("safetySignalSound")) {
        return foundry.audio.AudioHelper.play({ src: CONFIG.sounds.notification, volume: 0.4 }, false);
      }
    })
    .catch((error) => console.warn(MODULE_ID, error));
}

const isSignal = (id) => typeof id === "string" && Object.hasOwn(SIGNALS, id);

function showSignal(signal) {
  let stack = document.getElementById("my-safety-announcements");
  if (!stack) {
    stack = document.createElement("div");
    stack.id = "my-safety-announcements";
    stack.popover = "manual";
    stack.setAttribute("role", "status");
    stack.setAttribute("aria-atomic", "false");
  }
  const parent = document.querySelector("dialog:modal") ?? document.body;
  if (stack.parentElement !== parent) parent.append(stack);
  stack.showPopover();
  const row = document.createElement("div");
  row.className = "my-safety-announcement";
  row.dataset.signal = signal;
  const symbol = document.createElement("i");
  symbol.className = `fa-solid ${SIGNALS[signal]}`;
  symbol.setAttribute("aria-hidden", "true");
  row.append(symbol, ` ${label(`signals.${signal}.Message`)}`);
  stack.append(row);
  setTimeout(() => {
    row.remove();
    if (!stack.childElementCount) stack.remove();
  }, 6500);
  playCue();
}

function showCard(note = "") {
  playCue();
  const previous = document.getElementById("my-safety-overlay");
  const openNotes = previous?.open && previous.querySelector("#my-safety-private-note");
  let paragraph;
  if (note) {
    sessionNotes.unshift(note);
    sessionNotes.splice(10);
    Hooks.callAll(`${MODULE_ID}.safetyNotesChanged`);
    paragraph = document.createElement("p");
    paragraph.textContent = note;
  }
  if (openNotes) {
    if (paragraph) openNotes.append(paragraph);
    return;
  }
  previous?.close();
  previous?.remove();
  const overlay = document.createElement("dialog");
  overlay.id = "my-safety-overlay";
  overlay.setAttribute("aria-labelledby", "my-safety-prompt");
  const card = document.createElement("div");
  card.className = "safety-signal";
  const symbol = document.createElement("b");
  symbol.className = "safety-symbol";
  symbol.textContent = "X";
  symbol.setAttribute("aria-hidden", "true");
  const message = document.createElement("strong");
  message.id = "my-safety-prompt";
  message.textContent = label("Prompt");
  card.append(symbol, message);
  if (paragraph) {
    const detail = document.createElement("div");
    detail.id = "my-safety-private-note";
    detail.append(paragraph);
    overlay.setAttribute("aria-describedby", detail.id);
    card.append(detail);
  }
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = label("Dismiss");
  card.append(dismiss);
  overlay.append(card);
  document.body.append(overlay);
  overlay.showModal();
  if (note) {
    overlay.addEventListener("cancel", (event) => event.preventDefault());
    dismiss.addEventListener("click", () => overlay.close());
  } else {
    const timeout = setTimeout(() => overlay.close(), 6500);
    overlay.addEventListener("close", () => clearTimeout(timeout), { once: true });
    overlay.addEventListener("click", () => overlay.close());
  }
  overlay.addEventListener("close", () => overlay.remove(), { once: true });
}

let pendingNote;

export function request(data, onDelivered) {
  const gm = game.users.activeGM;
  if (!gm || !game.socket.connected) {
    ui.notifications.warn(label("NeedGM"));
    return false;
  }
  let requestId = foundry.utils.randomID();
  if (data.action === "xCard" && data.note) {
    // A double-click retries the same card while its private note awaits confirmation.
    if (pendingNote?.gm === gm.id && pendingNote.note === data.note) requestId = pendingNote.requestId;
    clearTimeout(pendingNote?.timeout);
    const timeout = setTimeout(() => {
      pendingNote = undefined;
      ui.notifications.warn(label("NeedGM"));
    }, 12000);
    pendingNote = { gm: gm.id, requestId, note: data.note, onDelivered, timeout };
  }
  game.socket.emit(channel, { ...data, requestId }, { recipients: [gm.id] });
  return true;
}

async function changeBoundary({ action, requestId, id, kind, text }, senderId) {
  if (!game.users.activeGM?.isSelf || !enabled("linesVeils")) return;
  const entries = game.settings.get(MODULE_ID, boundaries);
  const value = typeof text === "string" && text.trim().slice(0, 200);
  let next;
  if (action === "add" && ["line", "veil"].includes(kind) && value) {
    if (entries.some((entry) => entry.id === requestId)) return;
    next = [...entries, { id: requestId, kind, text: value }];
  } else if (game.users.get(senderId)?.isGM && entries.some((entry) => entry.id === id)) {
    if (action === "edit" && value)
      next = entries.map((entry) => (entry.id === id ? { ...entry, text: value } : entry));
    if (action === "remove") next = entries.filter((entry) => entry.id !== id);
  }
  if (next) await game.settings.set(MODULE_ID, boundaries, next);
}

const worldRequests = new Map();

export function registerWorldRequest(action, { handle, validate, cooldownMs = 0 }) {
  worldRequests.set(action, { handle, validate, cooldownMs, coolingDown: new Set() });
}

const pending = new Map();
const coolingDown = new Set();
let pendingWrite = Promise.resolve();

function finishRequest(requestId) {
  const job = pending.get(requestId);
  if (!job) return;
  clearTimeout(job.timeout);
  pending.delete(requestId);
  job.finish();
}

function relaySignal({ requestId, signal }) {
  if (!enabled("signals")) return;
  game.socket.emit(channel, { action: "showSignal", requestId, signal });
  showSignal(signal);
}

function displayCard(requestId) {
  const job = pending.get(requestId);
  showCard(job?.data.note);
  if (job?.data.note && job.writer === game.socket.id) {
    game.socket.emit(channel, { action: "noteReceived", requestId }, { recipients: [job.senderId] });
  }
}

async function relayCard({ requestId, followUp }) {
  if (!enabled("xCard") || game.messages.has(requestId)) return;
  if (followUp) {
    // Targeted sockets echo to every tab of this GM, including the writer.
    game.socket.emit(channel, { action: "showCard", requestId }, { recipients: [game.user.id] });
    return;
  }
  const message = await ChatMessage.create(
    {
      _id: requestId,
      speaker: { alias: label("Card") },
      content: label("Prompt"),
      flags: { [MODULE_ID]: { xCard: true } }
    },
    { messageMode: "public", keepId: true }
  );
  if (!message) return;
  game.socket.emit(channel, { action: "showCard", requestId });
  displayCard(requestId);
}

async function runClaim({ requestId, tab }) {
  const job = pending.get(requestId);
  if (!job) return;
  if (job.writer && job.writer !== tab) return;
  clearTimeout(job.timeout);
  if (tab !== game.socket.id) {
    // Release the queue if the writing tab disappears. It renews its claim while Foundry is saving.
    job.timeout = setTimeout(() => finishRequest(requestId), 120000);
  }
  if (job.writer) return;
  job.writer = tab;
  if (tab !== game.socket.id) return;
  const renew = setInterval(() => claimRequest(requestId), 10000);
  try {
    if (job.data.action === "xCard") await relayCard(job.data);
    else if (job.data.action === "signal") relaySignal(job.data);
    else if (worldRequests.has(job.data.action)) {
      await worldRequests.get(job.data.action).handle(job.data, job.senderId, job.rejection);
    } else await changeBoundary(job.data, job.senderId);
  } catch (error) {
    ui.notifications.error(error.message);
  } finally {
    clearInterval(renew);
    game.socket.emit(channel, { action: "finished", requestId }, { recipients: [game.user.id] });
  }
}

// Foundry 14 upserts top-level chat IDs. All GM tabs see the same first claim echoed by the server.
function claimRequest(requestId) {
  game.socket.emit(channel, { action: "claim", requestId, tab: game.socket.id }, { recipients: [game.user.id] });
}

function queueRequest(data, senderId) {
  const { requestId } = data;
  if (pending.has(requestId)) return;
  const route = worldRequests.get(data.action);
  let rejection;
  if (route) {
    rejection = route.validate(data, senderId);
    if (!rejection && route.cooldownMs) {
      if (route.coolingDown.has(senderId)) rejection = "Cooldown";
      else {
        route.coolingDown.add(senderId);
        setTimeout(() => route.coolingDown.delete(senderId), route.cooldownMs);
      }
    }
  } else if (data.action === "xCard") {
    if (!enabled("xCard") || typeof data.note !== "string" || game.messages.has(requestId)) return;
    const note = data.note.trim().slice(0, 200);
    const followUp = coolingDown.has(senderId);
    if (followUp && !note) return;
    if (!followUp) {
      coolingDown.add(senderId);
      setTimeout(() => coolingDown.delete(senderId), 3000);
    }
    data = { action: "xCard", requestId, note, followUp };
  } else if (data.action === "signal") {
    if (!enabled("signals") || !isSignal(data.signal)) return;
  } else if (!["add", "edit", "remove"].includes(data.action)) return;

  const { promise, resolve } = Promise.withResolvers();
  const job = { data, senderId, rejection, finish: resolve };
  pending.set(requestId, job);
  const claim = () => {
    if (pending.get(requestId) === job && !job.writer) {
      job.timeout = setTimeout(() => finishRequest(requestId), 120000);
      claimRequest(requestId);
    }
    return promise;
  };
  // A rejection needs one GM tab to reply, but no turn in the shared write queue.
  if (rejection || data.action === "xCard" || data.action === "signal") claim();
  // Wait for the previous writer on whichever GM tab won before reading the shared setting.
  else pendingWrite = pendingWrite.then(claim);
}

function receive(data, senderId) {
  if (!data || typeof data !== "object") return;
  const { action, requestId } = data;
  if (typeof requestId !== "string" || !/^[a-zA-Z0-9]{16}$/.test(requestId)) return;
  const gm = game.users.activeGM;
  if (!gm || !game.users.has(senderId)) return;
  if (action === "noteReceived") {
    if (senderId !== gm.id || pendingNote?.gm !== senderId || pendingNote.requestId !== requestId) return;
    clearTimeout(pendingNote.timeout);
    pendingNote.onDelivered?.();
    pendingNote = undefined;
    return;
  }
  if (action === "showCard") {
    if (enabled("xCard") && senderId === gm.id) displayCard(requestId);
    return;
  }
  if (action === "showSignal") {
    if (senderId === gm.id && enabled("signals") && isSignal(data.signal)) showSignal(data.signal);
    return;
  }
  if (!gm.isSelf) return;
  if (action === "claim" || action === "finished") {
    if (senderId !== gm.id) return;
    if (action === "claim") return runClaim(data);
    return finishRequest(requestId);
  }
  queueRequest(data, senderId);
}

function renderSafetyMessage(message, html) {
  if (!message.isContentVisible) return;
  const xCard = message.getFlag(MODULE_ID, "xCard") === true;
  if (xCard) {
    // Replace the entire sender: dnd5e adds the relay GM's name and avatar here.
    html.querySelector(".message-sender").textContent = label("Card");
  } else if (message.getFlag(MODULE_ID, "openDoor") !== true) return;
  html.querySelector(".message-content").textContent = label(xCard ? "Prompt" : "Break");
}

export function setupRelay(onToolsChanged, onBoundariesChanged) {
  Hooks.once("init", () => {
    const chatHook = game.system.id === "dnd5e" ? "dnd5e.renderChatMessage" : "renderChatMessageHTML";
    Hooks.on(chatHook, renderSafetyMessage);
    registerFeature("safety", { onChange: onToolsChanged });
    for (const tool of SAFETY_TOOLS) {
      game.settings.register(MODULE_ID, tool, {
        name: `MY_MODULES.Safety.${tool}.Setting`,
        scope: "world",
        config: false,
        type: Boolean,
        default: true,
        onChange: onToolsChanged
      });
    }
    game.settings.register(MODULE_ID, "safetySignalSound", {
      name: "MY_MODULES.Safety.safetySignalSound.Setting",
      scope: "client",
      config: false,
      type: Boolean,
      default: true
    });
    game.settings.register(MODULE_ID, boundaries, {
      scope: "world",
      config: false,
      type: Array,
      default: [],
      onChange: onBoundariesChanged
    });
  });
  Hooks.once("ready", () => game.socket.on(channel, receive));
}
