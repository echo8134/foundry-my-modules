import { assert, check, join, joinGamemaster, MODULE_ID, run, waitFor } from "./harness.mjs";

const box = "#my-feedback-box";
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
    const player = await join(name, "", "de");
    await check("a player can privately suggest a change before a character is assigned", async () => {
      await open(player);
      assert(!(await player.$(implement)), "player has a payment control");
      await player.type(`${box} textarea`, note);
      await player.click(`${box} [data-action="submit"]`);
      await waitFor(player, (selector) => document.querySelector(selector)?.value === "", `${box} textarea`);
      await open(gm);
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

    await gm.evaluate(({ user, actor }) => game.users.get(user).update({ character: actor }), fixture);
    await reconnect(gm);
    const button = `${implement}[data-id="${id}"]`;
    const payment = { action: "feedbackImplement", id, actorId: fixture.actor };
    await check("the player cannot award gold through the GM relay", async () => {
      await gm.waitForSelector(button, { visible: true });
      await request(player, payment, "GMOnly");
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
    await check("checking off an offline player's idea pays 10 gp once and keeps the note", async () => {
      assert(await gm.$eval(box, (el, name) => el.textContent.includes(name), fixture.character), "no recipient");
      await gm.evaluate((pack) => {
        const hook = Hooks.on("preUpdateJournalEntry", (doc) => {
          if (doc.pack !== pack) return;
          Hooks.off("preUpdateJournalEntry", hook);
          return false;
        });
      }, packName);
      await gm.click(button);
      await waitFor(gm, (id) => game.actors.get(id).system.currency.gp === 17, fixture.actor);
      await waitFor(gm, (selector) => document.querySelector(selector)?.textContent.includes("already paid"), button);
      await gm.click(button);
      await gm.waitForSelector(`${box} .feedback-paid[data-id="${id}"]`);
      await reconnect(gm);
      assert(await gm.$eval(box, (node, text) => node.textContent.includes(text), note), "history missing");
      assert(!(await gm.$(button)), "paid suggestion reopened");
      await Promise.all([request(gm, payment), request(gm, payment)]);
      const whispers = await gm.evaluate(
        ({ user, character }) =>
          game.messages.filter(
            (m) => m.whisper.length === 1 && m.whisper.includes(user) && m.content.includes(character)
          ).length,
        fixture
      );
      assert(whispers === 1, `expected one private receipt, got ${whispers}`);
      const { gp, sp } = await purse();
      assert(gp === 17 && sp === 4, `expected 17 gp and 4 sp, got ${gp} gp and ${sp} sp`);
    });
  } finally {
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
