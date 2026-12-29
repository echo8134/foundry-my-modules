import { MODULE_ID } from "../constants.mjs";
import { featureEnabled } from "../features.mjs";

const PACK_NAME = "my-modules-feedback-box";
const journalId = "FeedbackLedger01";
const ownership = { PLAYER: "NONE", TRUSTED: "NONE", ASSISTANT: "OWNER", GAMEMASTER: "OWNER" };

export const feedbackBoxEnabled = () => game.system.id === "dnd5e" && featureEnabled("feedbackBoxEnabled");
export const label = (key, data) =>
  data ? game.i18n.format(`MY_MODULES.FeedbackBox.${key}`, data) : game.i18n.localize(`MY_MODULES.FeedbackBox.${key}`);
export const rewardGP = () => game.settings.get(MODULE_ID, "feedbackRewardGP");
export const validAmount = (value) => Number.isInteger(value) && value >= 1 && value <= 9999;

export async function openLedger(create = false) {
  if (!game.user.isGM) throw new Error(label("GMOnly"));
  let pack = game.packs.get(`world.${PACK_NAME}`);
  if (!pack && create) {
    pack = await foundry.documents.collections.CompendiumCollection.createCompendium({
      name: PACK_NAME,
      label: label("Ledger"),
      type: "JournalEntry",
      ownership
    });
    await pack.configure({ ownership, locked: false });
  }
  if (!pack) return { entries: [] };
  if (["PLAYER", "TRUSTED"].some((role) => pack.ownership[role] !== "NONE")) throw new Error(label("Restricted"));

  // Private writes skip broadcasts, so every GM tab must bypass its pack cache.
  let [journal] = await pack.getDocuments({ _id: journalId });
  if (!journal && create) {
    journal = await JournalEntry.create(
      { _id: journalId, name: label("Title") },
      { pack: pack.collection, keepId: true }
    );
  }
  const entries = structuredClone(journal?.getFlag(MODULE_ID, "feedback") ?? []);
  return {
    entries,
    journal,
    async save() {
      checkWriter();
      const saved = await journal.update(
        { [`flags.${MODULE_ID}.feedback`]: entries },
        { broadcast: false, diff: false }
      );
      if (!saved) throw new Error(label("Failed"));
    }
  };
}

function checkWriter() {
  if (!feedbackBoxEnabled() || !game.users.activeGM?.isSelf) throw new Error(label("Failed"));
}

function assignedCharacter(userId) {
  const user = game.users.get(userId);
  const actor = user?.character;
  if (actor?.type === "character" && !user.isGM && actor.testUserPermission(user, "OWNER")) return actor;
}

function receipt(actor, entry) {
  return actor?.getFlag(MODULE_ID, "feedbackRewards")?.[entry.id];
}

export function recipient(entry) {
  const previous = entry.actorId && game.actors.get(entry.actorId);
  if (entry.actorId && !previous) return { missing: true };
  if (previous && receipt(previous, entry)) return { actor: previous, reconcile: true };
  return { actor: assignedCharacter(entry.userId) };
}

async function pinRecipientBeforePayment(ledger, entry, actor, amount) {
  if (entry.actorId === actor.id && entry.amount === amount && entry.actorName === actor.name) return;
  entry.amount = amount;
  entry.actorId = actor.id;
  entry.actorName = actor.name;
  await ledger.save();
}

export async function implement(ledger, entry, expectedActorId, amount) {
  if (!validAmount(amount)) throw new Error(label("InvalidGold"));
  const { actor, reconcile } = recipient(entry);
  if (!actor || expectedActorId !== actor.id) throw new Error(label("Changed"));
  if (!reconcile) {
    await pinRecipientBeforePayment(ledger, entry, actor, amount);
    checkWriter();
    if (assignedCharacter(entry.userId)?.id !== actor.id) throw new Error(label("Changed"));
    const gp = actor.system.currency.gp;
    if (!Number.isSafeInteger(gp) || !Number.isSafeInteger(gp + amount)) throw new Error(label("Failed"));
    const updated = await actor.update({
      "system.currency.gp": gp + amount,
      [`flags.${MODULE_ID}.feedbackRewards.${entry.id}`]: Date.now()
    });
    if (!updated || !receipt(actor, entry)) throw new Error(label("Failed"));
  }
  entry.paidAt = receipt(actor, entry);
  await ledger.save();
}
