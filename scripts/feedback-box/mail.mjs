import { MODULE_ID } from "../constants.mjs";

const rsa = { name: "RSA-OAEP", hash: "SHA-256" };
const aes = { name: "AES-GCM", length: 256 };
const encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const decode = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
const context = (userId, id) => new TextEncoder().encode(JSON.stringify([game.world.id, userId, id]));

export const publicKey = () => game.settings.get(MODULE_ID, "feedbackPublicKey");

// The private key stays in the restricted compendium. Only publish its counterpart after the write succeeds.
async function prepareMailbox(journal) {
  let keys = journal.getFlag(MODULE_ID, "feedbackKeys");
  if (!keys) {
    const pair = await crypto.subtle.generateKey(
      { ...rsa, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
      true,
      ["wrapKey", "unwrapKey"]
    );
    keys = {
      public: encode(await crypto.subtle.exportKey("spki", pair.publicKey)),
      private: encode(await crypto.subtle.exportKey("pkcs8", pair.privateKey))
    };
    const saved = await journal.update({ [`flags.${MODULE_ID}.feedbackKeys`]: keys }, { broadcast: false });
    if (!saved) throw new Error("Could not save Feedback Box keys");
  }
  if (publicKey() !== keys.public) await game.settings.set(MODULE_ID, "feedbackPublicKey", keys.public);
  return keys.private;
}

export async function postMail({ id, text, time }) {
  const key = await crypto.subtle.importKey("spki", decode(publicKey()), rsa, false, ["wrapKey"]);
  const secret = await crypto.subtle.generateKey(aes, true, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder().encode(JSON.stringify({ text, time }));
  const box = {
    iv: encode(iv),
    key: encode(await crypto.subtle.wrapKey("raw", secret, key, rsa)),
    data: encode(
      await crypto.subtle.encrypt({ name: aes.name, iv, additionalData: context(game.userId, id) }, secret, bytes)
    )
  };
  await game.user.setFlag(MODULE_ID, `feedbackMail.${id}`, box);
  if (!game.user.getFlag(MODULE_ID, "feedbackMail")?.[id]) throw new Error("Unsent feedback");
}

async function readMail(privateKey, userId, id, box) {
  if (box.key?.length !== 344 || box.iv?.length !== 16 || box.data?.length > 9000) throw new Error("Invalid mail");
  const key = await crypto.subtle.importKey("pkcs8", decode(privateKey), rsa, false, ["unwrapKey"]);
  const secret = await crypto.subtle.unwrapKey("raw", decode(box.key), key, rsa, aes, false, ["decrypt"]);
  const bytes = await crypto.subtle.decrypt(
    { name: aes.name, iv: decode(box.iv), additionalData: context(userId, id) },
    secret,
    decode(box.data)
  );
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function validText(text) {
  return typeof text === "string" && text.length <= 1000 && !!text.trim();
}

export function suggestion(user, id, { text, time }) {
  const now = Date.now();
  return {
    id,
    userId: user.id,
    name: user.name,
    text: text.trim(),
    time: Number.isSafeInteger(time) && time > 0 && time <= now ? time : now
  };
}

export async function collectMail(ledger) {
  const key = await prepareMailbox(ledger.journal);
  const collected = [];
  for (const user of game.users) {
    if (user.isGM) continue;
    for (const [id, box] of Object.entries(user.getFlag(MODULE_ID, "feedbackMail") ?? {})) {
      if (!/^[a-zA-Z0-9]{16}$/.test(id)) continue;
      let note;
      try {
        note = await readMail(key, user.id, id, box);
      } catch {
        continue;
      }
      if (!validText(note?.text)) continue;
      const previous = ledger.entries.find((row) => row.id === id);
      if (previous && (previous.userId !== user.id || previous.text !== note.text.trim())) continue;
      if (!previous) ledger.entries.push(suggestion(user, id, note));
      collected.push({ user, id });
    }
  }
  if (!collected.length) return;
  await ledger.save();
  for (const { user, id } of collected) await user.unsetFlag(MODULE_ID, `feedbackMail.${id}`);
}
