import assert from "node:assert/strict";
import { test } from "node:test";
import { archiveReceipts, publicLedger, settleTab, summarize } from "../scripts/bribe-box/ledger.mjs";

test("settling a mixed tab preserves the all-time public record, later coins and other accounts", () => {
  const users = new Map([["a", { name: "Renamed" }]]);
  const entries = [
    { id: "1", userId: "a", name: "First name", visibility: "named" },
    { id: "2", userId: "b", name: "First name", visibility: "anon" },
    { id: "3", userId: "a", name: "Renamed", visibility: "secret", note: "Private" },
    { id: "4", userId: "c", name: "Secret payer", visibility: "secret" },
    { id: "5", userId: "a", name: "Renamed", visibility: "anon" }
  ];
  const initial = summarize(entries, users);
  assert.deepEqual(publicLedger(entries, users), { named: [{ name: "Renamed", coins: 1 }], anon: 2 });
  const through = initial.find((row) => row.userId === "a").through;
  entries.push({ id: "6", userId: "a", name: "Renamed", visibility: "anon" });
  const before = publicLedger(entries, users);
  const settled = settleTab(entries, "a", through);
  assert.deepEqual(settleTab(settled, "a", through), settled);
  assert.deepEqual(
    settled.filter((entry) => entry.settled).map((entry) => entry.id),
    ["1", "3", "5"]
  );
  assert.equal(settled[2].note, "Private");
  const rows = summarize(settled, users);
  assert.deepEqual(
    rows.map(({ userId, coins }) => [userId, coins]),
    [
      ["b", 1],
      ["a", 1],
      ["c", 1]
    ]
  );
  assert.deepEqual(before, { named: [{ name: "Renamed", coins: 1 }], anon: 3 });
  assert.deepEqual(publicLedger(settled, users), before);
  const paid = settleTab(settled, "a", "6");
  assert.equal(summarize(paid, users).find((row) => row.userId === "a").coins, 0);
  assert.deepEqual(publicLedger(paid, users), before);
  assert.equal(paid.length, entries.length);
});

test("an interrupted receipt archive must be safe to retry before chat is scrubbed", async (t) => {
  const cards = { whisper: { name: "Player", note: "Private" } };
  let saved;
  const journal = {
    update: async () => undefined,
    getFlag: (_id, key) => (key === "legacyReceipts" ? saved : undefined)
  };
  const pack = {
    ownership: { PLAYER: "NONE", TRUSTED: "NONE" },
    getDocuments: async () => [journal]
  };
  globalThis.game = { user: { isGM: true }, packs: new Map([["world.my-modules-bribe-box", pack]]) };
  t.after(() => {
    delete globalThis.game;
  });
  await assert.rejects(archiveReceipts(cards), /archive/i);
  saved = { whisper: { name: "Player" } };
  await assert.rejects(archiveReceipts(cards), /archive/i);
  saved = structuredClone(cards);
  await archiveReceipts(cards);
});
