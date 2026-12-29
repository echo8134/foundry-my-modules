import { MODULE_ID } from "../constants.mjs";
import { registerWorldRequest } from "../safety/relay.mjs";
import { feedbackBoxEnabled, implement, label, openLedger } from "./ledger.mjs";

const channel = `module.${MODULE_ID}`;
const waiting = new Map();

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
    await job.promise;
  } finally {
    clearTimeout(timeout);
    waiting.delete(requestId);
  }
}

function validate(data, senderId) {
  if (!feedbackBoxEnabled()) return "Disabled";
  const user = game.users.get(senderId);
  if (!user || !game.users.activeGM?.isSelf) return "Failed";
  if (data.action === "feedbackImplement") {
    if (!user.isGM) return "GMOnly";
    if (typeof data.id !== "string" || !/^[a-zA-Z0-9]{16}$/.test(data.id)) return "Failed";
  } else {
    if (user.isGM) return "PlayersOnly";
    if (typeof data.text !== "string" || data.text.length > 1000 || !data.text.trim()) return "Invalid";
  }
}

const rewardText = (name) => game.i18n.format("MY_MODULES.FeedbackBox.Reward", { name });

async function notifyAuthor(entry) {
  if (!game.users.has(entry.userId)) return;
  const message = await ChatMessage.create({
    speaker: { alias: label("Title") },
    whisper: [entry.userId],
    flags: { [MODULE_ID]: { feedbackReward: entry.actorName } },
    content: foundry.utils.escapeHTML(rewardText(entry.actorName))
  });
  if (!message) ui.notifications.warn(label("WhisperFailed"));
}

async function handle(data, senderId, rejection) {
  const { requestId, action } = data;
  const reply = (reason) => send({ action: "feedbackReply", requestId, ok: !reason, reason }, [senderId]);
  const reason = rejection ?? validate(data, senderId);
  if (reason) return reply(reason);
  try {
    const submit = action === "feedbackSubmit";
    const ledger = await openLedger(submit);
    const entry = ledger.entries.find((row) => row.id === (submit ? requestId : data.id));
    if (submit) {
      const text = data.text.trim();
      if (entry) return reply(entry.userId === senderId && entry.text === text ? undefined : "Failed");
      ledger.entries.push({
        id: requestId,
        userId: senderId,
        name: game.users.get(senderId).name,
        text,
        time: Date.now()
      });
      await ledger.save();
    } else {
      if (!entry) return reply("Failed");
      if (entry.paidAt) return reply();
      await implement(ledger, entry, data.actorId);
      notifyAuthor(entry).catch(() => ui.notifications.warn(label("WhisperFailed")));
    }
    send(
      { action: "feedbackChanged" },
      game.users.filter((user) => user.isGM).map((user) => user.id)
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
    if (data.ok === true) job.resolve();
    else job.reject(new Error(label(data.reason ?? "Failed")));
  } else if (data?.action === "feedbackChanged" && game.user.isGM && feedbackBoxEnabled()) {
    Hooks.callAll(`${MODULE_ID}.feedbackBoxChanged`);
  }
}

export function setupFeedbackRelay() {
  registerWorldRequest("feedbackSubmit", { handle, validate });
  registerWorldRequest("feedbackImplement", { handle, validate });
  Hooks.on("dnd5e.renderChatMessage", (message, html) => {
    const name = message.getFlag(MODULE_ID, "feedbackReward");
    if (!name || !message.author?.isGM || !message.isContentVisible) return;
    html.querySelector(".message-sender").textContent = label("Title");
    html.querySelector(".message-content").textContent = rewardText(name);
  });
  Hooks.once("ready", () => game.socket.on(channel, receive));
}
