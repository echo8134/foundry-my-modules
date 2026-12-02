import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { isDeepStrictEqual } from "node:util";

async function openPicker(whileOpen, flag = { status: "active", personal: [] }) {
  const gm = { id: "gm", isGM: true, active: true };
  const players = ["alice", "bob"].map((id) => ({ id, active: true, isGM: false }));
  const entry = {
    id: "quest",
    documentName: "JournalEntry",
    getFlag: () => flag,
    testUserPermission: () => true
  };
  const sent = [];
  globalThis.game = {
    user: gm,
    users: [gm, ...players],
    journal: new Map([[entry.id, entry]]),
    i18n: { localize: (key) => key },
    socket: { emit: (...args) => sent.push(args) }
  };
  globalThis.foundry = {
    utils: {
      Semaphore: class {},
      isPlainObject: (item) => item?.constructor === Object,
      equals: isDeepStrictEqual,
      deepClone: structuredClone
    },
    applications: {
      handlebars: { renderTemplate: async () => "" },
      api: {
        DialogV2: {
          wait: async () => {
            const selection = new FormData();
            for (const player of players) selection.append("players", player.id);
            whileOpen({ flag, players, selection });
            return selection;
          }
        }
      }
    }
  };
  globalThis.ui = { notifications: { warn() {} } };
  const { showToPlayers } = await import("../scripts/quests/show-to-players.mjs");
  await showToPlayers(entry);
  return sent;
}

afterEach(() => {
  delete globalThis.game;
  delete globalThis.foundry;
  delete globalThis.ui;
});

test("a player who disconnects while the picker is open receives no popup", async () => {
  const sent = await openPicker(({ players }) => {
    players[0].active = false;
  });
  assert.deepEqual(sent, [
    ["module.foundry-my-modules", { action: "showQuest", questId: "quest" }, { recipients: ["bob"] }]
  ]);
});

test("changing a public quest to Hidden while the picker is open requires fresh consent", async () => {
  const sent = await openPicker(({ flag }) => {
    flag.status = "hidden";
  });
  assert.deepEqual(sent, []);
});

test("changing the personal assignment while the picker is open excludes the removed player", async () => {
  const sent = await openPicker(({ flag }) => {
    flag.personal = ["alice"];
  });
  assert.deepEqual(
    sent.map(([, , options]) => options.recipients),
    [["alice"]]
  );
});

test("consent to reveal a hidden personal quest expires if another GM changes its audience", async () => {
  const sent = await openPicker(
    ({ flag, selection }) => {
      selection.set("reveal", "on");
      flag.personal = ["alice", "bob"];
    },
    { status: "hidden", personal: ["alice"] }
  );
  assert.deepEqual(sent, []);
});
