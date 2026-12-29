import { MODULE_ID } from "../constants.mjs";

const PACK_NAME = "my-modules-bribe-box";
const journalId = "BribeBoxLedger01";
const ownership = { PLAYER: "NONE", TRUSTED: "NONE", ASSISTANT: "OWNER", GAMEMASTER: "OWNER" };

export const COIN_VALUE = 10;
export const VISIBILITIES = ["secret", "anon", "named"];
export const setting = (key) => game.settings.get(MODULE_ID, key);

async function ledger(create = false) {
  if (!game.user.isGM) return;
  let pack = game.packs.get(`world.${PACK_NAME}`);
  if (!pack && create) {
    pack = await foundry.documents.collections.CompendiumCollection.createCompendium({
      name: PACK_NAME,
      label: "Bribe Box (GM only)",
      type: "JournalEntry",
      ownership
    });
    await pack.configure({ ownership, locked: false });
  }
  if (!pack) return;
  if (["PLAYER", "TRUSTED"].some((role) => pack.ownership[role] !== "NONE")) {
    throw new Error("The Bribe Box compendium must be restricted to gamemasters.");
  }
  // Other GM tabs write without broadcasting the private entries. Read from storage, bypassing the pack cache.
  const [entry] = await pack.getDocuments({ _id: journalId });
  if (entry) return entry;
  if (create) {
    return JournalEntry.create({ _id: journalId, name: "Bribe Box Ledger" }, { pack: pack.collection, keepId: true });
  }
}

export async function readLedger() {
  return (await ledger())?.getFlag(MODULE_ID, "bribes") ?? [];
}

export async function readReceiptHistory() {
  const document = await ledger();
  return {
    entries: document?.getFlag(MODULE_ID, "bribes") ?? [],
    legacy: document?.getFlag(MODULE_ID, "legacyReceipts") ?? {}
  };
}

export async function archiveReceipts(cards) {
  const document = await ledger(true);
  await document.update({ [`flags.${MODULE_ID}.legacyReceipts`]: cards }, { broadcast: false });
  // Foundry hooks can cancel writes without throwing. A retry may already have the complete archive.
  const { legacy } = await readReceiptHistory();
  for (const [id, card] of Object.entries(cards)) {
    if (Object.entries(card).some(([key, value]) => legacy[id]?.[key] !== value)) {
      throw new Error("Incomplete Bribe Box receipt archive.");
    }
  }
}

export async function writeLedger(entries) {
  const document = await ledger(true);
  await document.update({ [`flags.${MODULE_ID}.bribes`]: entries }, { broadcast: false, diff: false });
}

function emptyTab(userId, name) {
  return { userId, name, coins: 0, anon: 0, secret: 0, named: 0 };
}

export function summarize(entries, users = game.users) {
  const rows = new Map();
  for (const [userId, user] of users.entries()) {
    if (!user.isGM) rows.set(userId, emptyTab(userId, user.name));
  }
  for (const { id, userId, name, visibility, settled } of entries) {
    const row = rows.get(userId) ?? emptyTab(userId, users.get(userId)?.name ?? name);
    if (!settled) {
      row.through = id;
      row.coins++;
      row[visibility]++;
    }
    rows.set(userId, row);
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId));
}

export function settleTab(entries, userId, through) {
  const cutoff = entries.findIndex((entry) => entry.userId === userId && entry.id === through);
  return entries.map((entry, index) =>
    index <= cutoff && entry.userId === userId && !entry.settled ? { ...entry, settled: true } : entry
  );
}

export function publicLedger(entries, users = game.users) {
  const named = new Map();
  let anon = 0;
  for (const { userId, name, visibility } of entries) {
    if (visibility === "anon") anon++;
    if (visibility !== "named") continue;
    const row = named.get(userId) ?? { name: users.get(userId)?.name ?? name, coins: 0 };
    row.coins++;
    named.set(userId, row);
  }
  return { named: [...named.values()].sort((a, b) => a.name.localeCompare(b.name)), anon };
}
