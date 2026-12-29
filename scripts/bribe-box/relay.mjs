import { MODULE_ID } from "../constants.mjs";
import { featureEnabled } from "../features.mjs";
import { registerWorldRequest } from "../safety/relay.mjs";
import {
  archiveReceipts,
  COIN_VALUE,
  publicLedger,
  readLedger,
  readReceiptHistory,
  setting,
  settleTab,
  summarize,
  VISIBILITIES,
  writeLedger
} from "./ledger.mjs";

const channel = `module.${MODULE_ID}`;
const changed = `${MODULE_ID}.bribeBoxChanged`;
const waiting = new Map();
export let ownCoins = null;
export const label = (key, data) =>
  data ? game.i18n.format(`MY_MODULES.BribeBox.${key}`, data) : game.i18n.localize(`MY_MODULES.BribeBox.${key}`);

function send(action, data, recipients) {
  game.socket.emit(channel, { ...data, action }, { recipients });
}

export function askGM(action, data) {
  const gm = game.users.activeGM;
  if (!gm || !game.socket.connected) return Promise.reject(new Error(label("NeedGM")));
  const requestId = foundry.utils.randomID();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      waiting.delete(requestId);
      reject(new Error(label("NoReply")));
    }, 12000);
    waiting.set(requestId, { gm: gm.id, resolve, reject, timeout });
    send(action, { ...data, requestId }, [gm.id]);
  });
}

function updateTab(rows, userId) {
  send("bribeTab", { coins: rows.find((row) => row.userId === userId)?.coins ?? 0 }, [userId]);
}

function publicText(name, suffix) {
  return name === undefined ? label(`Anonymous${suffix}`) : label(`Named${suffix}`, { name });
}

async function projectPublic(entries) {
  const next = publicLedger(entries);
  if (JSON.stringify(next) !== JSON.stringify(setting("bribePublic"))) {
    await game.settings.set(MODULE_ID, "bribePublic", next);
  }
}

const gmRecipients = () => game.users.filter((user) => user.isGM).map((user) => user.id);
const privateMessage = "Private message";

function receipt(entry) {
  const table = { named: `${entry.name} has bribed the GM.`, anon: "Someone has bribed the GM.", secret: "Nothing." };
  return {
    name: entry.name,
    amount: COIN_VALUE,
    note: entry.note,
    tableSaw: table[entry.visibility] + (entry.announce ? " (with a pop-up)" : ""),
    total: entry.coins * COIN_VALUE
  };
}

async function announceBribe(entry) {
  const gmIds = gmRecipients();
  send("bribePrivateToast", { name: entry.name }, gmIds);
  const cards = [
    ChatMessage.create(
      { _id: entry.messageId, whisper: gmIds, content: privateMessage },
      { messageMode: "gm", keepId: true }
    )
  ];
  if (entry.visibility !== "secret") {
    const name = entry.visibility === "named" ? entry.name : undefined;
    if (entry.announce)
      send(
        "bribeAnnouncement",
        { name },
        game.users.filter((user) => user.active).map((user) => user.id)
      );
    cards.push(
      ChatMessage.create(
        {
          speaker: { alias: "Bribe Box" },
          content: foundry.utils.escapeHTML(publicText(name, "Chat")),
          flags: { [MODULE_ID]: { bribePublicChat: { name: name ?? null } } }
        },
        { messageMode: "public" }
      )
    );
  }
  for (const result of await Promise.allSettled(cards)) {
    if (result.status === "rejected") ui.notifications.error(result.reason.message);
  }
}

function requestError(data, senderId) {
  if (!featureEnabled("bribeBoxEnabled")) return "Disabled";
  const sender = game.users.get(senderId);
  if (!sender) return "Failed";
  if (data.action === "bribeSettle" && !sender.isGM) return "GMOnly";
  if (data.action !== "bribeToss") return;
  if (sender.isGM) return "PlayersOnly";
  if (!VISIBILITIES.includes(data.visibility)) return "InvalidVisibility";
  if (typeof data.note !== "string" || data.note.length > 280) return "InvalidNote";
}

async function relayRequest(data, senderId, rejection) {
  const { action, requestId, visibility } = data;
  // Permissions and the feature switch may change while a valid request waits for the writer.
  const reason = rejection ?? requestError(data, senderId);
  if (reason) return send("bribeReply", { requestId, ok: false, reason }, [senderId]);

  let saved = false;
  try {
    let entries = await readLedger();
    if (action === "bribeToss" && !entries.some((entry) => entry.id === requestId)) {
      const row = summarize(entries).find((row) => row.userId === senderId);
      const entry = {
        id: requestId,
        messageId: foundry.utils.randomID(),
        userId: senderId,
        name: game.users.get(senderId).name,
        visibility,
        announce: visibility !== "secret" && setting("bribeAnnouncements"),
        note: data.note.trim(),
        time: Date.now(),
        coins: (row?.coins ?? 0) + 1
      };
      entries = [...entries, entry];
      await writeLedger(entries);
      saved = true;

      await announceBribe(entry);
    } else if (action === "bribeSettle") {
      entries = settleTab(entries, data.userId, data.through);
      await writeLedger(entries);
      saved = true;
      send("bribeSettled", {}, gmRecipients());
    }

    const rows = summarize(entries);
    const userId = action === "bribeSettle" ? data.userId : senderId;
    if (game.users.has(userId)) updateTab(rows, userId);
    await projectPublic(entries);
    send("bribeReply", { requestId, ok: true }, [senderId]);
  } catch (error) {
    ui.notifications.error(error.message);
    send("bribeReply", saved ? { requestId, ok: true } : { requestId, ok: false, reason: "Failed" }, [senderId]);
  }
}

function receive(data, senderId, showToast) {
  if (!game.users.get(senderId)?.isGM) return;
  const { action, requestId, name } = data ?? {};
  if (action === "bribeReply") {
    const job = waiting.get(requestId);
    if (!job || senderId !== job.gm) return;
    clearTimeout(job.timeout);
    waiting.delete(requestId);
    if (data.ok) job.resolve();
    else job.reject(new Error(label(data.reason ?? "Failed")));
    return;
  }
  if (!featureEnabled("bribeBoxEnabled") || senderId !== game.users.activeGM?.id) return;
  if (action === "bribeTab" && Number.isSafeInteger(data.coins) && data.coins >= 0) {
    ownCoins = data.coins;
    Hooks.callAll(changed);
  } else if (action === "bribePrivateToast" && game.user.isGM && typeof name === "string") {
    showToast(`${name} slipped you a gold coin.`, true);
    Hooks.callAll(changed);
  } else if (action === "bribeSettled" && game.user.isGM) {
    Hooks.callAll(changed);
  } else if (action === "bribeAnnouncement" && (name === undefined || typeof name === "string")) {
    showToast(publicText(name, "Toast"));
  }
}

async function protectOldReceipts() {
  const cards = {};
  const updates = [];
  for (const message of game.messages) {
    const card = message.getFlag(MODULE_ID, "bribePrivate");
    if (
      !message.whisper.length ||
      message.content !== "A bribe" ||
      typeof card?.note !== "string" ||
      typeof card.name !== "string" ||
      typeof card.tableSaw !== "string" ||
      !Number.isFinite(card.amount) ||
      !Number.isFinite(card.total)
    )
      continue;
    const { name, amount, total, note, tableSaw } = card;
    cards[message.id] = { name, amount, total, note, tableSaw };
    updates.push({
      _id: message.id,
      content: privateMessage,
      "speaker.alias": "GM",
      [`flags.${MODULE_ID}.-=bribePrivate`]: null
    });
  }
  if (!updates.length) return;
  // A whisper's flags reach every player. Archive old cards before clearing them.
  await archiveReceipts(cards);
  await ChatMessage.updateDocuments(updates);
  if (updates.some(({ _id }) => game.messages.get(_id)?.getFlag(MODULE_ID, "bribePrivate"))) {
    throw new Error("Incomplete Bribe Box chat cleanup.");
  }
}

let pendingLedger;
async function privateReceipt(message) {
  const flag = message.getFlag(MODULE_ID, "bribePrivate");
  if (flag && typeof flag !== "string") return flag;
  if (!flag && (!message.id || !message.whisper?.length || message.content !== privateMessage)) return;

  function lookup({ entries, legacy }) {
    if (!flag && legacy[message.id]) return legacy[message.id];
    const entry = entries.find((entry) => (flag ? entry.id === flag : entry.messageId === message.id));
    return entry && receipt(entry);
  }

  // Share reads during chat reload, but another GM tab may have saved a toss since the read started.
  if (pendingLedger) {
    const card = lookup(await pendingLedger);
    if (card) return card;
  }
  pendingLedger ??= readReceiptHistory().finally(() => {
    pendingLedger = undefined;
  });
  return lookup(await pendingLedger);
}

async function renderChat(message, html, coin) {
  if (!message.isContentVisible || !message.author?.isGM) return;
  const content = html.querySelector(".message-content");
  if (!content) return;
  const publicCard = message.getFlag(MODULE_ID, "bribePublicChat");
  if (publicCard) {
    const sender = html.querySelector(".message-sender");
    if (sender) sender.textContent = label("Title");
    content.classList.add("bribe-public-chat");
    content.replaceChildren(coin(), publicText(publicCard.name ?? undefined, "Chat"));
  } else if (game.user.isGM) {
    const card = await privateReceipt(message);
    if (!card) return;
    const heading = document.createElement("header");
    heading.textContent = "A bribe · only GMs see this";
    const line = document.createElement("p");
    line.textContent = `${card.name} slipped you a gold coin. ${card.amount} €`;
    const detail = document.createElement("p");
    detail.textContent = `The table saw: ${card.tableSaw} · ${card.name}’s tab is now ${card.total} €.`;
    content.classList.add("bribe-private-chat");
    content.replaceChildren(heading, line);
    if (card.note) {
      const note = document.createElement("blockquote");
      note.textContent = card.note;
      content.append(note);
    }
    content.append(detail);
  }
}

export function setupBribeRelay(showToast, coin) {
  for (const action of ["bribeToss", "bribeSettle", "bribeRead"]) {
    registerWorldRequest(action, {
      handle: relayRequest,
      validate: requestError,
      cooldownMs: action === "bribeSettle" ? 0 : 1000
    });
  }
  Hooks.once("init", () => {
    const chatHook = game.system.id === "dnd5e" ? "dnd5e.renderChatMessage" : "renderChatMessageHTML";
    Hooks.on(chatHook, (message, html) => {
      renderChat(message, html, coin).catch((error) => console.warn(MODULE_ID, error));
    });
  });
  Hooks.once("ready", () => {
    game.socket.on(channel, (data, senderId) => receive(data, senderId, showToast));
    if (game.users.activeGM?.isSelf) {
      protectOldReceipts().catch(() => ui.notifications.error(label("ArchiveFailed"), { permanent: true }));
    }
  });
}
