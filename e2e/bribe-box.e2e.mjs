import { assert, check, dismissHardwareWarning, join, joinGamemaster, MODULE_ID, run, waitFor } from "./harness.mjs";

const box = "#my-bribe-box";
const ledger = `${box} .bribe-ledger`;
const toss = `${box} [data-action="toss"]`;
const packName = "world.my-modules-bribe-box";

async function open(page) {
  await page.click('#scene-controls-layers [data-control="table-tools"]');
  await page.click('#scene-controls-tools [data-tool="bribe"]');
  await page.waitForSelector(box, { visible: true });
}

async function showView(page, view) {
  await page.click(`${box} .bribe-view[data-view="${view}"]`);
  await page.waitForSelector(`${box} .bribe-view[data-view="${view}"][aria-pressed="true"]`);
}

async function openPublicLedger(page) {
  await page.$eval(`${box} .window-header`, (header) =>
    [...header.querySelectorAll("button")].find((button) => button.textContent.trim() === "Ledger").click()
  );
  await page.waitForSelector(ledger, { visible: true });
}

async function expectDenied(page, action, data, reason) {
  const result = await page.evaluate(
    async (id, action, data, reason) => {
      const { askGM } = await import(`/modules/${id}/scripts/bribe-box/relay.mjs`);
      const expected = game.i18n.localize(`MY_MODULES.BribeBox.${reason}`);
      try {
        await askGM(action, data);
        return { accepted: true };
      } catch (error) {
        return { expected, message: error.message };
      }
    },
    MODULE_ID,
    action,
    data,
    reason
  );
  assert(
    !result.accepted && result.message === result.expected,
    `expected ${reason} for ${action}, got ${JSON.stringify(result)}`
  );
}

const waitForCooldown = () => new Promise((resolve) => setTimeout(resolve, 1100));

async function ownTab(page, coins) {
  await waitFor(
    page,
    (n) =>
      document.querySelector(".bribe-tab-total")?.textContent ===
      game.i18n.format(n === 1 ? "MY_MODULES.BribeBox.TabOne" : "MY_MODULES.BribeBox.Tab", { coins: n, euros: n * 10 }),
    coins
  );
}

async function dragCoin(page) {
  const center = (selector) =>
    page.$eval(selector, (element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
  const start = await center(".bribe-coin");
  const end = await center(".bribe-sack");
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.waitForSelector(".bribe-sack.over", { visible: true });
  await page.mouse.up();
}

async function publicTotals(page, name, named, anonymous, total) {
  await waitFor(
    page,
    (selector, name, named, anonymous, total) => {
      const table = document.querySelector(selector);
      if (!table) return false;
      const rows = [...table.tBodies[0].rows];
      const account = rows.find((row) => row.cells[0].textContent === name);
      const shared = rows.find((row) => row.cells[0].textContent === "Anonymous");
      const hasAmounts = (row, n) =>
        row?.cells[1].textContent === String(n) && row.cells[2].textContent === `${10 * n} €`;
      return (
        (named ? hasAmounts(account, named) : !account) &&
        hasAmounts(shared, anonymous) &&
        hasAmounts(table.tFoot.rows[0], total)
      );
    },
    ledger,
    name,
    named,
    anonymous,
    total
  );
}

await run(async () => {
  const gm = await joinGamemaster("de");
  const stamp = Date.now();
  const payer = `Bribe payer ${stamp}`;
  const reader = `Bribe reader ${stamp}`;
  const notePrefix = `Private slip ${stamp}`;
  let legacyId;
  const original = await gm.evaluate(
    async (id, packId) => {
      const pack = game.packs.get(packId);
      return {
        enabled: game.settings.get(id, "bribeBoxEnabled"),
        announce: game.settings.get(id, "bribeAnnouncements"),
        public: game.settings.get(id, "bribePublic"),
        hadPack: Boolean(pack),
        hadEntry: Boolean(pack && (await pack.getIndex()).getName("Bribe Box Ledger")),
        messages: game.messages.map((message) => message.id)
      };
    },
    MODULE_ID,
    packName
  );

  const users = await gm.evaluate(
    async (...names) =>
      (await User.createDocuments(names.map((name) => ({ name, role: CONST.USER_ROLES.PLAYER })))).map(
        (user) => user.id
      ),
    payer,
    reader
  );
  const payerId = await gm.evaluate((name) => game.users.getName(name).id, payer);
  try {
    await gm.evaluate(async (id) => {
      await game.settings.set(id, "bribeBoxEnabled", true);
      await game.settings.set(id, "bribeAnnouncements", true);
    }, MODULE_ID);
    const player = await join(payer, "", "en");
    const observer = await join(reader, "", "en");
    const clients = [gm, player, observer];

    for (const page of clients) {
      await open(page);
      await page.evaluate(() => {
        window.bribeToasts = [];
        new MutationObserver((records) => {
          for (const record of records) {
            for (const node of record.addedNodes) {
              if (node instanceof Element && node.matches(".bribe-toast") && node.checkVisibility()) {
                window.bribeToasts.push({ text: node.textContent, private: node.classList.contains("private") });
              }
            }
          }
        }).observe(document.body, { childList: true, subtree: true });
      });
    }
    await ownTab(player, 0);
    await ownTab(observer, 0);
    assert(
      (await gm.$$eval(`${box} .bribe-view`, (buttons) => buttons.map((button) => button.dataset.view).join())) ===
        "bribe,ledger,gmLedger,gmLog" &&
        (await observer.$$eval(`${box} .bribe-view`, (buttons) =>
          buttons.map((button) => button.dataset.view).join()
        )) === "bribe,ledger",
      "the GM should see all four views and players only Bribe and Ledger"
    );
    await showView(gm, "gmLedger");
    assert(
      (await gm.$eval(`${box} .bribe-body h1`, (heading) => heading.textContent)) === "The DM Ledger",
      "the German GM did not see the English DM ledger title"
    );
    await openPublicLedger(observer);
    const base = await observer.$eval(ledger, (table) => ({
      anonymous: Number(
        [...table.tBodies[0].rows].find((row) => row.cells[0].textContent === "Anonymous").cells[1].textContent
      ),
      total: Number(table.tFoot.rows[0].cells[1].textContent)
    }));
    await observer.evaluate((prefix) => {
      window.bribePrivateTraffic = [];
      game.socket.onAny((event, ...args) => {
        if (JSON.stringify(args).includes(prefix)) window.bribePrivateTraffic.push(event);
      });
    }, notePrefix);

    const testCards = [];
    const scenarios = [
      { visibility: "secret", badge: "Secret", named: 0, anon: 0, popup: false },
      { visibility: "anon", badge: "Anon", named: 0, anon: 1, popup: true },
      { visibility: "named", badge: "Named", named: 1, anon: 1, popup: true },
      { visibility: "anon", badge: "Anon", named: 1, anon: 2, popup: false }
    ];
    for (const [index, { visibility, badge, named, anon, popup }] of scenarios.entries()) {
      const n = index + 1;
      const note = `${notePrefix} ${n} <b>literal</b>`;
      const publicName = visibility === "named" ? payer : "Someone";
      const chatText = `${publicName} has bribed the GM.`;
      await check(
        `coin ${n} records ${visibility} visibility with the correct chat, toast and ledger audiences`,
        async () => {
          if (index === 3) {
            await showView(gm, "gmLedger");
            await gm.click("#bribe-announce");
            await waitFor(gm, (id) => game.settings.get(id, "bribeAnnouncements") === false, MODULE_ID);
          }
          const previous = await gm.evaluate(() => game.messages.map((message) => message.id));
          for (const page of clients)
            await page.evaluate(() => {
              window.bribeToasts.length = 0;
            });
          if (index) await waitForCooldown();
          const choice = { secret: "nobody", anon: "someone", named: "named" }[visibility];
          await player.click(`.bribe-choices label:has(input[value="${choice}"])`);
          await player.type("#bribe-note", note);
          if (index === 1) await dragCoin(player);
          else {
            await player.focus(toss);
            await player.keyboard.press("Enter");
          }
          await ownTab(player, n);
          await waitFor(
            player,
            () =>
              document.querySelector("#bribe-note")?.value === "" &&
              !document.querySelector('[data-action="toss"]')?.disabled
          );
          await showView(gm, "gmLog");
          await waitFor(
            gm,
            (note, name, label) =>
              [...document.querySelectorAll(".bribe-log li")].some(
                (li) =>
                  li.querySelector("blockquote")?.textContent === note &&
                  li.querySelector("strong")?.textContent === name &&
                  li.querySelector(".bribe-badge")?.textContent === label &&
                  li.querySelector("time")?.textContent
              ),
            note,
            payer,
            badge
          );
          await showView(gm, "gmLedger");
          const account = await gm.$eval(`tr[data-account="${payerId}"]`, (row) =>
            [...row.cells].slice(1, 5).map((cell) => cell.textContent)
          );
          assert(
            account.join("|") === [n, anon, 1, `${n * 10} €`].join("|"),
            "incorrect GM balance or visibility counts"
          );
          await publicTotals(observer, payer, named, base.anonymous + anon, base.total + anon + named);
          await ownTab(observer, 0);
          const cards = await gm.evaluate(
            (previous) =>
              game.messages
                .filter((m) => !previous.includes(m.id))
                .map((m) => ({
                  id: m.id,
                  private: m.whisper.length > 0,
                  gmOnly: m.whisper.every((recipient) => game.users.get(recipient)?.isGM),
                  public: !m.whisper.length && !m.blind
                })),
            previous
          );
          testCards.push(...cards.map((card) => ({ ...card, visibility })));
          const whispers = cards.filter((card) => card.private);
          const publicCards = cards.filter((card) => !card.private);
          assert(whispers.length === 1 && whispers[0].gmOnly, "expected one GM-only chat card");
          const rawWhisper = await gm.evaluate(
            (id) => JSON.stringify(game.messages.get(id).toObject()),
            whispers[0].id
          );
          assert(
            ![notePrefix, payer, payerId, "bribePrivate"].some((value) => rawWhisper.includes(value)),
            "the stored whisper contains private receipt data"
          );
          await waitFor(
            gm,
            (id, fragments) => {
              const content = document.querySelector(`[data-message-id="${id}"] .message-content`)?.textContent;
              return content && fragments.every((text) => content.includes(text));
            },
            whispers[0].id,
            [
              payer,
              "10 €",
              note,
              visibility === "secret" ? "Nothing." : chatText + (popup ? " (with a pop-up)" : ""),
              `${n * 10} €`
            ]
          );
          assert(publicCards.length === Number(visibility !== "secret"), "wrong number of public chat messages");
          for (const card of publicCards) {
            assert(card.public, "public message was whispered");
            for (const page of clients) {
              await waitFor(
                page,
                (id, named, payer) => {
                  const expected = game.i18n.format(`MY_MODULES.BribeBox.${named ? "NamedChat" : "AnonymousChat"}`, {
                    name: payer
                  });
                  return (
                    document.querySelector(`[data-message-id="${id}"] .message-content`)?.textContent.trim() ===
                    expected
                  );
                },
                card.id,
                visibility === "named",
                payer
              );
            }
            if (visibility === "anon") {
              const raw = await observer.evaluate((id) => JSON.stringify(game.messages.get(id).toObject()), card.id);
              assert(!raw.includes(payer) && !raw.includes(payerId), "anonymous public message disclosed the payer");
            }
          }
          for (const page of clients) {
            const toasts = await page.evaluate(() => window.bribeToasts);
            const publics = toasts.filter((toast) => !toast.private);
            const privates = toasts.filter((toast) => toast.private);
            assert(publics.length === Number(popup), "wrong public pop-up count");
            if (popup) {
              const expected = await page.evaluate(
                (named, name) =>
                  game.i18n.format(`MY_MODULES.BribeBox.${named ? "NamedToast" : "AnonymousToast"}`, { name }),
                visibility === "named",
                payer
              );
              assert(publics[0].text === `${expected} +10 €`, "wrong public pop-up");
            }
            assert(privates.length === Number(page === gm), "wrong private pop-up audience");
            if (page === gm)
              assert(privates[0].text === `${payer} slipped you a gold coin. +10 €`, "wrong private pop-up");
          }
          assert(
            await observer.evaluate(
              (prefix, packId, id) => {
                const visibleMessage = document.querySelector(".bribe-private-chat");
                const leaked = [
                  document.body.textContent,
                  JSON.stringify(game.messages.map((m) => m.toObject())),
                  JSON.stringify(game.settings.get(id, "bribePublic"))
                ].some((text) => text.includes(prefix));
                return (
                  !leaked &&
                  !visibleMessage &&
                  !document.querySelector(".bribe-log, #bribe-announce, [data-action='settle']") &&
                  !game.packs.get(packId)?.visible &&
                  window.bribePrivateTraffic.length === 0
                );
              },
              notePrefix,
              packName,
              MODULE_ID
            ),
            "the observer received private bribe data or GM controls"
          );
        }
      );
    }
    await check("the GM rejects unauthorized settlement, invalid visibility and oversized notes", async () => {
      const row = `tr[data-account="${payerId}"]`;
      const through = await gm.$eval(`${row} [data-action="settle"]`, (button) => button.dataset.through);
      const before = await gm.evaluate(() => game.messages.size);
      await expectDenied(player, "bribeSettle", { userId: payerId, through }, "GMOnly");
      await expectDenied(player, "bribeToss", { visibility: "unknown", note: "" }, "InvalidVisibility");
      await expectDenied(player, "bribeToss", { visibility: "named", note: "x".repeat(281) }, "InvalidNote");
      assert(
        (await gm.$eval(row, (el) => el.cells[1].textContent)) === String(scenarios.length),
        "rejected request changed the tab"
      );
      assert((await gm.evaluate(() => game.messages.size)) === before, "rejected request created a chat message");
      await showView(gm, "gmLog");
      const entries = await gm.$$eval(
        ".bribe-log li strong",
        (names, payer) => names.filter((el) => el.textContent === payer).length,
        payer
      );
      assert(entries === scenarios.length, "rejected toss reached the GM log");
      await ownTab(player, scenarios.length);
    });
    await check("repeated reads are rate limited before the GM writes, and GMs cannot toss coins", async () => {
      await player.evaluate(async (id) => {
        const { askGM } = await import(`/modules/${id}/scripts/bribe-box/relay.mjs`);
        const [first, second] = await Promise.allSettled([askGM("bribeRead"), askGM("bribeRead")]);
        if (
          first.status !== "fulfilled" ||
          second.status !== "rejected" ||
          second.reason.message !== game.i18n.localize("MY_MODULES.BribeBox.Cooldown")
        ) {
          throw new Error("expected one successful read and one cooldown reply");
        }
      }, MODULE_ID);
      await expectDenied(gm, "bribeToss", { visibility: "anon", note: "" }, "PlayersOnly");
    });
    await check("a player cannot enable the GM announcement setting", async () => {
      const denied = await player.evaluate(async (id) => {
        try {
          await game.settings.set(id, "bribeAnnouncements", true);
          return false;
        } catch {
          return true;
        }
      }, MODULE_ID);
      assert(denied, "player could enable bribe announcements");
      for (const page of [player, gm]) {
        assert(
          (await page.evaluate((id) => game.settings.get(id, "bribeAnnouncements"), MODULE_ID)) === false,
          "GM world setting changed"
        );
      }
    });
    await check("reloading a player's session reveals only named coins and the shared anonymous total", async () => {
      await observer.reload({ waitUntil: "domcontentloaded" });
      await waitFor(observer, () => globalThis.game?.ready && globalThis.canvas?.ready && !canvas.loading);
      await open(observer);
      await openPublicLedger(observer);
      await publicTotals(observer, payer, 1, base.anonymous + 2, base.total + 3);
      await ownTab(observer, 0);
      const privateData = await observer.evaluate(
        (id, packId, prefix, payer, payerId, cards) => {
          const publicLedger = game.settings.get(id, "bribePublic");
          const account = publicLedger.named.find((row) => row.name === payer);
          if (
            account?.coins !== 1 ||
            Object.keys(account).sort().join() !== "coins,name" ||
            Object.keys(publicLedger).sort().join() !== "anon,named"
          )
            return "non-public ledger fields or balance";
          if (
            document.querySelector(".bribe-private-chat, .bribe-log, #bribe-announce, [data-action='settle']") ||
            game.packs.get(packId)?.visible
          )
            return "GM content";
          if (
            [
              document.body.textContent,
              JSON.stringify(game.data),
              JSON.stringify(game.messages.map((m) => m.toObject()))
            ].some((text) => text.includes(prefix))
          )
            return "private note";
          const joinedMessages = Array.isArray(game.data.messages) ? game.data.messages : [];
          for (const card of cards) {
            const message = game.messages.get(card.id);
            const raw = JSON.stringify([joinedMessages.find((row) => row._id === card.id), message?.toObject()]);
            if (card.private) {
              if (raw.includes(payer) || raw.includes(payerId) || message?.getFlag(id, "bribePrivate"))
                return "private card details";
            } else if (card.visibility === "anon" && (!message || raw.includes(payer) || raw.includes(payerId))) {
              return "anonymous payer or missing public card";
            }
          }
          return null;
        },
        MODULE_ID,
        packName,
        notePrefix,
        payer,
        payerId,
        testCards
      );
      assert(privateData === null, `observer reload exposed ${privateData}`);
    });
    await check("settlement clears the payer's balance and preserves the public record and GM log", async () => {
      const settle = `[data-action="settle"][data-user-id="${payerId}"]`;
      await showView(gm, "gmLedger");
      await gm.click(settle);
      await waitFor(
        gm,
        (selector) => {
          const button = document.querySelector(selector);
          const row = button?.closest("tr");
          return button?.disabled && row.cells[1].textContent === "0" && row.cells[4].textContent === "0 €";
        },
        settle
      );
      await ownTab(player, 0);
      await observer.reload({ waitUntil: "domcontentloaded" });
      await waitFor(observer, () => globalThis.game?.ready && globalThis.canvas?.ready && !canvas.loading);
      await open(observer);
      await ownTab(observer, 0);
      await openPublicLedger(observer);
      await publicTotals(observer, payer, 1, base.anonymous + 2, base.total + 3);
      await showView(gm, "gmLog");
      const log = await gm.$$eval(
        ".bribe-log li",
        (rows, prefix) => rows.filter((row) => row.textContent.includes(prefix)).length,
        notePrefix
      );
      assert(log === scenarios.length, "settlement erased a GM log entry");
    });
    legacyId = await gm.evaluate(
      async (id, name) => {
        const card = { name, amount: 10, total: 10, tableSaw: "Nothing.", note: "Old private receipt" };
        const message = await ChatMessage.create(
          {
            whisper: [game.user.id],
            content: "A bribe",
            speaker: { alias: "Bribe Box" },
            flags: { [id]: { bribePrivate: card } }
          },
          { messageMode: "gm" }
        );
        return message.id;
      },
      MODULE_ID,
      payer
    );
    await waitFor(
      observer,
      (mid, id) => game.messages.get(mid)?.getFlag(id, "bribePrivate")?.note === "Old private receipt",
      legacyId,
      MODULE_ID
    );
    await check("an offline GM leaves the coin and note in the player's box", async () => {
      const url = gm.url();
      try {
        await gm.goto("about:blank");
        await waitFor(player, () => !game.users.activeGM);
        await player.type("#bribe-note", "Keep this coin");
        await player.click(toss);
        await waitFor(
          player,
          () =>
            document.querySelector(".bribe-status")?.textContent === game.i18n.localize("MY_MODULES.BribeBox.NeedGM")
        );
        await ownTab(player, 0);
        assert(await player.$eval("#bribe-note", (el) => el.value === "Keep this coin"), "lost the unsent note");
      } finally {
        await gm.goto(url, { waitUntil: "domcontentloaded" });
        await waitFor(gm, () => globalThis.game?.ready && globalThis.canvas?.ready && !canvas.loading);
        await dismissHardwareWarning(gm);
      }
      await open(gm);
      await showView(gm, "gmLog");
      const log = await gm.$$eval(
        ".bribe-log li",
        (rows, name) => rows.filter((row) => row.querySelector("strong")?.textContent === name).length,
        payer
      );
      assert(log === scenarios.length, "the offline coin was counted or the GM log did not survive reconnect");
      await waitFor(
        gm,
        (prefix, count) =>
          [...document.querySelectorAll(".bribe-private-chat blockquote")].filter((el) =>
            el.textContent.includes(prefix)
          ).length === count,
        notePrefix,
        scenarios.length
      );
    });
    await check("existing GM whispers retain their receipts without storing private details in chat", async () => {
      await waitFor(
        gm,
        (mid, id) =>
          !game.messages.get(mid)?.getFlag(id, "bribePrivate") &&
          document
            .querySelector(`[data-message-id="${mid}"] .bribe-private-chat`)
            ?.textContent.includes("Old private receipt"),
        legacyId,
        MODULE_ID
      );
      await waitFor(observer, (mid, id) => !game.messages.get(mid)?.getFlag(id, "bribePrivate"), legacyId, MODULE_ID);
      await observer.reload({ waitUntil: "domcontentloaded" });
      await waitFor(observer, () => globalThis.game?.ready && globalThis.canvas?.ready && !canvas.loading);
      const raw = await observer.evaluate(
        (mid) => JSON.stringify([game.messages.get(mid)?.toObject(), game.data.messages?.find?.((m) => m._id === mid)]),
        legacyId
      );
      assert(!raw.includes(payer) && !raw.includes("Old private receipt"), "old receipt exposed on reconnect");
    });
    await check("a disabled Bribe Box still replies to a pending client request", async () => {
      await gm.evaluate((id) => game.settings.set(id, "bribeBoxEnabled", false), MODULE_ID);
      await waitFor(player, (id) => !game.settings.get(id, "bribeBoxEnabled"), MODULE_ID);
      await expectDenied(player, "bribeRead", {}, "Disabled");
    });
  } finally {
    await gm.evaluate(
      async (id, packId, saved, users, legacyId) => {
        const pack = game.packs.get(packId);
        const entry = pack && (await pack.getIndex()).getName("Bribe Box Ledger");
        const receipts = new Set([legacyId]);
        if (entry) {
          const document = await pack.getDocument(entry._id);
          const records = document.getFlag(id, "bribes") ?? [];
          for (const record of records) if (users.includes(record.userId)) receipts.add(record.messageId);
          const remaining = records.filter((record) => !users.includes(record.userId));
          if (!saved.hadEntry && !remaining.length) await document.delete();
          else {
            const changes = { [`flags.${id}.bribes`]: remaining };
            if (legacyId) changes[`flags.${id}.legacyReceipts.-=${legacyId}`] = null;
            await document.update(changes, { broadcast: false });
          }
        }
        if (!saved.hadPack && pack && !(await pack.getIndex()).size) await pack.deleteCompendium();
        const created = game.messages
          .filter(
            (m) =>
              !saved.messages.includes(m.id) &&
              (m.getFlag(id, "bribePublicChat") || m.getFlag(id, "bribePrivate") || receipts.has(m.id))
          )
          .map((m) => m.id);
        if (created.length) await ChatMessage.deleteDocuments(created);
        await game.settings.set(id, "bribePublic", saved.public);
        await game.settings.set(id, "bribeAnnouncements", saved.announce);
        await game.settings.set(id, "bribeBoxEnabled", saved.enabled);
        await User.deleteDocuments(users);
      },
      MODULE_ID,
      packName,
      original,
      users,
      legacyId
    );
  }
});
