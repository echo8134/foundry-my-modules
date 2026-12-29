import { assert, check, join, joinGamemaster, MODULE_ID, run, waitFor } from "./harness.mjs";

const box = "#my-feedback-box";
const log = `${box} [data-action="log"]`;
const implement = `${box} [data-action="implement"]`;
const packName = "world.my-modules-feedback-box";

async function open(page) {
  await page.bringToFront();
  await page.evaluate(() => game.user.sheet.close({ animate: false }));
  await page.locator('#scene-controls-layers [data-control="table-tools"]').click();
  await page.locator('#scene-controls-tools [data-tool="feedback"]').click();
  await page.waitForSelector(box, { visible: true });
  assert(!(await page.$eval(box, (node) => node.textContent.includes("MY_MODULES."))), "untranslated box");
}

async function reconnect(gm) {
  await gm.reload({ waitUntil: "domcontentloaded" });
  await waitFor(gm, () => globalThis.game?.ready && globalThis.canvas?.ready && !canvas.loading);
  await open(gm);
}

async function request(page, data, error) {
  const result = await page.evaluate(
    async (id, data, error) => {
      const { askGM } = await import(`/modules/${id}/scripts/feedback-box/relay.mjs`);
      try {
        await askGM({ ...data, requestId: foundry.utils.randomID() });
        return { ok: true };
      } catch (e) {
        return { ok: false, message: e.message, expected: game.i18n.localize(`MY_MODULES.FeedbackBox.${error}`) };
      }
    },
    MODULE_ID,
    data,
    error
  );
  assert(error ? !result.ok && result.message === result.expected : result.ok, JSON.stringify(result));
}

await run(async () => {
  const gm = await joinGamemaster("en", ["feedbackBoxEnabled"]);
  const url = gm.url();
  await waitFor(gm, (id) => game.settings.get(id, "feedbackPublicKey"), MODULE_ID);
  const original = await gm.evaluate((id) => game.settings.get(id, "feedbackRewardGP"), MODULE_ID);
  const name = `Scribe ${Date.now()}`;
  const note = `Pin <b>our map</b> to the journal. ${Date.now()}`;
  const fixture = await gm.evaluate(
    async (name, pack) => {
      const user = await User.create({ name, role: CONST.USER_ROLES.PLAYER });
      const actor = await Actor.create({
        type: "character",
        name: `Quill ${user.id}`,
        ownership: { [user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
        system: { currency: { gp: 7, sp: 4 } }
      });
      return { user: user.id, actor: actor.id, character: actor.name, hadPack: game.packs.has(pack) };
    },
    name,
    packName
  );

  let id;
  const purse = () => gm.evaluate((id) => game.actors.get(id).system.currency, fixture.actor);
  try {
    let player = await join(name, "", "de");
    await check("a private idea survives both the GM being away and the player signing off", async () => {
      await open(player);
      assert(!(await player.$(implement)), "player has a payment control");
      await gm.goto("about:blank");
      await waitFor(player, () => !game.users.activeGM);
      await player.type(`${box} textarea`, note);
      await player.click(log);
      await player.waitForSelector(`${box} [data-action="inbox"][aria-pressed=false]`);
      await player.click(`${box} [data-action="inbox"]`);
      await player.waitForSelector(`${box} textarea`);
      assert(await player.$eval(`${box} textarea`, (el, text) => el.value === text, note), "lost draft");
      await player.click(`${box} [data-action="submit"]`);
      await waitFor(player, (selector) => document.querySelector(selector)?.value === "", `${box} textarea`);
      await player.click(log);
      await player.waitForSelector(`${box} article`);
      assert(await player.$eval(box, (el, text) => el.textContent.includes(text), note), "missing queued idea");
      assert(
        await player.evaluate(
          (id, note) => {
            const mail = game.user.getFlag(id, "feedbackMail");
            return Object.keys(mail ?? {}).length === 1 && !JSON.stringify(game.user.flags).includes(note);
          },
          MODULE_ID,
          note
        ),
        "expected an encrypted envelope"
      );
      await player.browserContext().close();
      await gm.goto(url, { waitUntil: "domcontentloaded" });
      await waitFor(gm, () => globalThis.game?.ready && globalThis.canvas?.ready && !canvas.loading);
      await waitFor(
        gm,
        (uid, id) => !Object.keys(game.users.get(uid).getFlag(id, "feedbackMail") ?? {}).length,
        fixture.user,
        MODULE_ID
      );
      await open(gm);
      player = await join(name, "", "de");
      assert(await gm.$eval(box, (node, text) => node.textContent.includes(text), note), "lost or rendered HTML");
      assert(await gm.$eval(box, (node, name) => node.textContent.includes(name), name), "missing author");
      id = await gm.$$eval(
        `${box} article`,
        (rows, text) => rows.find((row) => row.textContent.includes(text)).dataset.id,
        note
      );
      assert(!(await gm.$(`${implement}[data-id="${id}"]:enabled`)), "offered to pay without a character");
      assert(!(await player.evaluate((pack) => game.packs.get(pack)?.visible, packName)), "player sees inbox");
      assert(!(await gm.evaluate((note) => game.messages.some((m) => m.content.includes(note)), note)), "note in chat");
    });

    await check("the GM can change the default and it survives reload", async () => {
      await gm.bringToFront();
      await gm.locator(`${box} [name=feedbackRewardGP]`).fill("15");
      await gm.click(`${box} [data-action=saveReward]`);
      await waitFor(gm, (id) => game.settings.get(id, "feedbackRewardGP") === 15, MODULE_ID);
    });
    await gm.evaluate(({ user, actor }) => game.users.get(user).update({ character: actor }), fixture);
    const localNote = `Show our quest log at the start. ${Date.now()}`;
    await check("a browser-only idea is delivered once when the GM finishes loading", async () => {
      await gm.goto("about:blank");
      await waitFor(player, () => !game.users.activeGM);
      await player.evaluate(
        async (id, text) => {
          Object.defineProperty(crypto, "subtle", { value: undefined, configurable: true });
          try {
            const { submitFeedback } = await import(`/modules/${id}/scripts/feedback-box/relay.mjs`);
            const status = await submitFeedback({
              action: "feedbackSubmit",
              text,
              requestId: foundry.utils.randomID()
            });
            if (status !== game.i18n.localize("MY_MODULES.FeedbackBox.LocalOnly")) throw new Error(status);
          } finally {
            delete crypto.subtle;
          }
        },
        MODULE_ID,
        localNote
      );
      await gm.goto(url, { waitUntil: "domcontentloaded" });
      await waitFor(gm, () => globalThis.game?.ready && globalThis.canvas?.ready && !canvas.loading);
      await open(gm);
      await waitFor(
        gm,
        (selector, text) => document.querySelector(selector)?.textContent.includes(text),
        box,
        localNote
      );
    });
    const button = `${implement}[data-id="${id}"]`;
    const payment = { action: "feedbackImplement", id, actorId: fixture.actor, amount: 25 };
    await check("the player cannot award gold through the GM relay", async () => {
      await gm.waitForSelector(button, { visible: true });
      await request(player, payment, "GMOnly");
      await request(player, { action: "feedbackCollect" }, "GMOnly");
      for (const amount of [0, -1, 1.5, 10000, "55"]) await request(gm, { ...payment, amount }, "InvalidGold");
      assert((await purse()).gp === 7, "player changed the gold balance");
    });

    await check("a cancelled actor update leaves the reward unpaid", async () => {
      await gm.evaluate(() => {
        Hooks.once("preUpdateActor", () => false);
      });
      await request(gm, payment, "Failed");
      assert((await purse()).gp === 7, "the cancelled payment changed the balance");
    });

    await player.browserContext().close();
    await waitFor(gm, (user) => !game.users.get(user).active, fixture.user);
    await check("an override pays the offline player once and records the actual amount", async () => {
      assert(await gm.$eval(box, (el, name) => el.textContent.includes(name), fixture.character), "no recipient");
      const amount = `${box} article[data-id="${id}"] [name=amount]`;
      assert(await gm.$eval(amount, (el) => el.value === "15"), "default reward did not stick");
      await gm.locator(amount).fill("25");
      await gm.evaluate((pack) => {
        const hook = Hooks.on("preUpdateJournalEntry", (doc) => {
          if (doc.pack !== pack) return;
          Hooks.off("preUpdateJournalEntry", hook);
          return false;
        });
      }, packName);
      await gm.click(button);
      await waitFor(gm, (id) => game.actors.get(id).system.currency.gp === 32, fixture.actor);
      await waitFor(gm, (selector) => document.querySelector(selector)?.textContent.includes("already paid"), button);
      await gm.click(button);
      await gm.waitForSelector(button, { hidden: true });
      await gm.evaluate((id, value) => game.settings.set(id, "feedbackRewardGP", value), MODULE_ID, original);
      await reconnect(gm);
      await gm.click(log);
      const paid = `${box} .feedback-paid[data-id="${id}"]`;
      await gm.waitForSelector(paid);
      assert(
        await gm.$eval(paid, (el) => el.textContent.includes("Paid 25 gp") && el.querySelectorAll("time").length === 2),
        "missing payment details"
      );
      assert(await gm.$eval(box, (node, text) => node.textContent.includes(text), note), "history missing");
      assert(!(await gm.$(button)), "paid suggestion reopened");
      await Promise.all([request(gm, payment), request(gm, payment)]);
      const whispers = await gm.evaluate(
        ({ user, character }) =>
          game.messages.filter(
            (m) =>
              m.whisper.length === 1 &&
              m.whisper.includes(user) &&
              m.content.includes(character) &&
              m.content.includes("25 gp")
          ).length,
        fixture
      );
      assert(whispers === 1, `expected one private receipt, got ${whispers}`);
      const { gp, sp } = await purse();
      assert(gp === 32 && sp === 4, `expected 32 gp and 4 sp, got ${gp} gp and ${sp} sp`);
    });
    await check("the player can read their own paid entry after signing back in", async () => {
      player = await join(name, "", "de");
      await open(player);
      await player.click(log);
      const paid = `${box} .feedback-paid[data-id="${id}"]`;
      await player.waitForSelector(paid);
      assert(
        await player.$eval(paid, (el, text) => el.textContent.includes(text) && el.textContent.includes("25 GM"), note),
        "player history missing"
      );
      const texts = await player.$$eval(`${box} article p`, (rows) => rows.map((row) => row.textContent));
      assert(
        texts.length === 2 && texts.includes(localNote) && texts.includes(note),
        "unexpected personal feedback log"
      );
    });
  } finally {
    if (gm.url() === "about:blank") {
      await gm.goto(url, { waitUntil: "domcontentloaded" });
      await waitFor(gm, () => globalThis.game?.ready && globalThis.canvas?.ready && !canvas.loading);
    }
    await gm.evaluate((id, value) => game.settings.set(id, "feedbackRewardGP", value), MODULE_ID, original);
    await gm.evaluate(
      async ({ actor, user, hadPack }, packName, moduleId) => {
        const pack = game.packs.get(packName);
        if (pack) {
          for (const doc of await pack.getDocuments()) {
            const entries = doc.getFlag(moduleId, "feedback") ?? [];
            const kept = entries.filter((entry) => entry.userId !== user);
            if (kept.length === entries.length) continue;
            if (!hadPack && !kept.length) await doc.delete();
            else await doc.update({ [`flags.${moduleId}.feedback`]: kept }, { broadcast: false });
          }
          if (!hadPack && !(await pack.getIndex()).size) await pack.deleteCompendium();
        }
        const messages = game.messages.filter((m) => m.whisper.includes(user) && m.content.includes(`Quill ${user}`));
        if (messages.length) await ChatMessage.deleteDocuments(messages.map((m) => m.id));
        await game.actors.get(actor)?.delete();
        await game.users.get(user)?.delete();
      },
      fixture,
      packName,
      MODULE_ID
    );
  }
});
