import { MODULE_ID } from "../constants.mjs";
import { registerWorldRequest } from "../safety/relay.mjs";
import { feedbackBoxEnabled, implement, label, openLedger, validAmount } from "./ledger.mjs";
import { collectMail, postMail, publicKey, suggestion, validText } from "./mail.mjs";

const channel = `module.${MODULE_ID}`;
const changed = () => Hooks.callAll(`${MODULE_ID}.feedbackBoxChanged`);
const waiting = new Map();
const history = new Map();

function send(data, recipients) {
  game.socket.emit(channel, data, { recipients });
}

export async function askGM(data) {
  const gm = game.users.activeGM;
  if (!gm || !game.socket.connected) throw new Error(label("NeedGM"));
  const { requestId } = data;
  const job = Promise.withResolvers();
  waiting.set(requestId, { ...job, gm: gm.id });
  const timeout = setTimeout(() => job.reject(new Error(label("NoReply"))), 12000);
  try {
    send(data, [gm.id]);
    return await job.promise;
  } finally {
    clearTimeout(timeout);
    waiting.delete(requestId);
  }
}

const localKey = () => `${MODULE_ID}.feedback.${game.world.id}.${game.userId}`;

function outbox() {
  return JSON.parse(localStorage.getItem(localKey()) ?? "[]");
}

export async function submitFeedback(data) {
  if (!feedbackBoxEnabled()) throw new Error(label("Disabled"));
  if (!validText(data.text)) throw new Error(label("Invalid"));
  const entry = suggestion(game.user, data.requestId, data);
  let status = "Saved";
  if (game.users.activeGM && game.socket.connected) {
    await askGM(data);
  } else {
    entry.queued = true;
    if (crypto.subtle && publicKey() && game.socket.connected) {
      await postMail(entry);
      status = "SentOffline";
    } else {
      entry.localOnly = true;
      localStorage.setItem(localKey(), JSON.stringify([...outbox(), entry]));
      status = "LocalOnly";
    }
  }
  history.set(entry.id, entry);
  return label(status);
}

export async function ownFeedback() {
  for (const entry of outbox()) history.set(entry.id, entry);
  if (game.users.activeGM && game.socket.connected) {
    const rows = await askGM({ action: "feedbackRead", requestId: foundry.utils.randomID() });
    for (const entry of rows) history.set(entry.id, entry);
  }
  return [...history.values()];
}

function refresh() {
  sync().catch((error) => ui.notifications.warn(error.message));
}

async function sync() {
  if (!feedbackBoxEnabled() || !game.users.activeGM || !game.socket.connected) return;
  if (game.user.isGM) {
    if (game.users.activeGM.isSelf && crypto.subtle) {
      await askGM({ action: "feedbackCollect", requestId: foundry.utils.randomID() });
    }
    return;
  }
  for (const { id, text, time } of outbox()) {
    await askGM({ action: "feedbackSubmit", requestId: id, text, time });
    localStorage.setItem(localKey(), JSON.stringify(outbox().filter((row) => row.id !== id)));
    history.set(id, suggestion(game.user, id, { text, time }));
  }
  changed();
}

function validate(data, senderId) {
  if (!feedbackBoxEnabled()) return "Disabled";
  const user = game.users.get(senderId);
  if (!user || !game.users.activeGM?.isSelf) return "Failed";
  if (data.action === "feedbackImplement" || data.action === "feedbackCollect") {
    if (!user.isGM) return "GMOnly";
    if (data.action === "feedbackCollect") return;
    if (typeof data.id !== "string" || !/^[a-zA-Z0-9]{16}$/.test(data.id)) return "Failed";
    if (!validAmount(data.amount)) return "InvalidGold";
  } else {
    if (user.isGM) return "PlayersOnly";
    if (data.action === "feedbackSubmit" && !validText(data.text)) return "Invalid";
  }
}

async function notifyAuthor(entry) {
  if (!game.users.has(entry.userId)) return;
  const reward = { name: entry.actorName, amount: entry.amount ?? 10 };
  const message = await ChatMessage.create({
    speaker: { alias: label("Title") },
    whisper: [entry.userId],
    flags: { [MODULE_ID]: { feedbackReward: reward } },
    content: foundry.utils.escapeHTML(label("Reward", reward))
  });
  if (!message) ui.notifications.warn(label("WhisperFailed"));
}

async function handle(data, senderId, rejection) {
  const { requestId, action } = data;
  const reply = (reason, entries) =>
    send({ action: "feedbackReply", requestId, ok: !reason, reason, entries }, [senderId]);
  const reason = rejection ?? validate(data, senderId);
  if (reason) return reply(reason);
  try {
    const submit = action === "feedbackSubmit";
    const collect = action === "feedbackCollect";
    const ledger = await openLedger(submit || collect);
    if (action === "feedbackRead")
      return reply(
        undefined,
        ledger.entries.filter((row) => row.userId === senderId)
      );
    const entry = ledger.entries.find((row) => row.id === (submit ? requestId : data.id));
    if (collect) {
      await collectMail(ledger);
    } else if (submit) {
      if (entry) return reply(entry.userId === senderId && entry.text === data.text.trim() ? undefined : "Failed");
      ledger.entries.push(suggestion(game.users.get(senderId), requestId, data));
      await ledger.save();
    } else {
      if (!entry) return reply("Failed");
      if (entry.paidAt) return reply();
      await implement(ledger, entry, data.actorId, data.amount);
      notifyAuthor(entry).catch(() => ui.notifications.warn(label("WhisperFailed")));
    }
    send(
      { action: "feedbackChanged" },
      game.users.filter((user) => user.isGM || user.id === entry?.userId).map((user) => user.id)
    );
    reply();
  } catch (error) {
    ui.notifications.error(error.message);
    reply("Failed");
  }
}

function receive(data, senderId) {
  if (senderId !== game.users.activeGM?.id || !game.users.get(senderId)?.isGM) return;
  if (data?.action === "feedbackReply") {
    const job = waiting.get(data.requestId);
    if (job?.gm !== senderId) return;
    if (data.ok === true) job.resolve(data.entries);
    else job.reject(new Error(label(data.reason ?? "Failed")));
  } else if (data?.action === "feedbackReady" && !game.user.isGM) {
    refresh();
  } else if (data?.action === "feedbackChanged" && feedbackBoxEnabled()) {
    changed();
  }
}

export function setupFeedbackRelay() {
  game.settings.register(MODULE_ID, "feedbackRewardGP", {
    scope: "world",
    config: false,
    type: Number,
    default: 10,
    onChange: changed
  });
  game.settings.register(MODULE_ID, "feedbackPublicKey", {
    scope: "world",
    config: false,
    type: String,
    default: ""
  });
  for (const action of ["feedbackSubmit", "feedbackImplement", "feedbackRead", "feedbackCollect"]) {
    registerWorldRequest(action, { handle, validate });
  }
  Hooks.on("dnd5e.renderChatMessage", (message, html) => {
    const reward = message.getFlag(MODULE_ID, "feedbackReward");
    if (!reward || !message.author?.isGM || !message.isContentVisible) return;
    html.querySelector(".message-sender").textContent = label("Title");
    html.querySelector(".message-content").textContent = label(
      "Reward",
      typeof reward === "string" ? { name: reward, amount: 10 } : reward
    );
  });
  Hooks.once("ready", () => {
    game.socket.on(channel, receive);
    // A GM appears online before their socket listeners are ready to accept the local outbox.
    if (game.users.activeGM?.isSelf && feedbackBoxEnabled()) game.socket.emit(channel, { action: "feedbackReady" });
    Hooks.on(`${MODULE_ID}.feedbackBoxToggled`, refresh);
    Hooks.on("userConnected", (user, connected) => {
      if (!user.isGM || connected || !feedbackBoxEnabled()) return;
      if (game.users.activeGM) refresh();
      else changed();
    });
    Hooks.on("updateUser", (user, changes) => {
      const mail = changes.flags?.[MODULE_ID]?.feedbackMail;
      if (!mail || !feedbackBoxEnabled()) return;
      if (user.isSelf) changed();
      if (game.user.isGM && Object.keys(mail).some((key) => !key.startsWith("-="))) refresh();
    });
    refresh();
  });
}
