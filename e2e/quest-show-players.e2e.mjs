import { assert, check, join, joinGamemaster, MODULE_ID, PLAYER_NAME, run, waitFor } from "./harness.mjs";

const PICKER = ".my-quest-show-players";
const CONTROLS = "#context-menu .context-item";
const all = `${PICKER} [name=allPlayers]`;
const show = `${PICKER} [data-action=show]`;
const reveal = `${PICKER} [name=reveal]`;
const click = (page, selector) => page.locator(selector).click();

async function openMenu(page, sheet) {
  await page.bringToFront();
  await click(page, `${sheet} .window-header [data-action=toggleControls]`);
  await page.waitForSelector(CONTROLS, { visible: true });
  return page.$$eval(CONTROLS, (items) => items.map((item) => item.textContent.trim()));
}

async function openPicker(gm, sheet) {
  await gm.waitForSelector(PICKER, { hidden: true });
  const labels = await openMenu(gm, sheet);
  assert(labels.includes("Detach Window") && labels.includes("Show Players"), `GM header controls: ${labels}`);
  const eye = `${CONTROLS}:has(.fa-eye)`;
  assert((await gm.$eval(eye, (item) => item.textContent.trim())) === "Show Players", "wrong menu icon");
  await click(gm, eye);
  await gm.waitForSelector(PICKER, { visible: true });
}

async function closeSheet(page, sheet) {
  await page.$eval(`${sheet} .window-header [data-action=close]`, (button) => button.click());
  await page.waitForSelector(sheet, { hidden: true });
}

async function createQuest(gm) {
  return gm.evaluate(async (m) => {
    const quest = await JournalEntry.create({
      name: "Hugos Schulden",
      pages: [
        { name: "Description", type: "text", text: { content: "<p>Speak to Hugo.</p>" } },
        {
          name: "GM notes",
          type: "text",
          ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE },
          text: { content: "<p>GM secret</p>" }
        }
      ],
      flags: {
        [m]: {
          quest: {
            status: "active",
            personal: [],
            objectives: [
              { id: "ledger", text: "Find the ledger", children: [{ id: "spy", text: "Secret witness", hidden: true }] }
            ],
            rewards: [
              { id: "gold", text: "50 Gold" },
              { id: "ring", text: "Secret ring", hidden: true, locked: true }
            ]
          }
        }
      }
    });
    return quest.id;
  }, MODULE_ID);
}

await run(async () => {
  const gm = await joinGamemaster("en", ["questLogEnabled"]);
  const player = await join(PLAYER_NAME);
  const guest = await gm.evaluate(async () => {
    const user = await User.create({
      name: `Quest witness ${foundry.utils.randomID(6)}`,
      role: CONST.USER_ROLES.PLAYER
    });
    return { id: user.id, name: user.name };
  });
  let other, id;
  try {
    other = await join(guest.name);
    await waitFor(gm, (id) => game.users.get(id)?.active, guest.id);
    id = await createQuest(gm);
    const sheet = `#my-quest-sheet-${id}`;
    const guestOption = `${PICKER} [name=players][value="${guest.id}"]`;
    await gm.evaluate((m, id) => game.modules.get(m).api.quests.openQuest(`JournalEntry.${id}`), MODULE_ID, id);
    await gm.waitForSelector(sheet, { visible: true });

    await check("Show Players opens the normal player sheet for all connected players", async () => {
      assert(!(await gm.$(`${sheet} .window-content [data-action=showToPlayers]`)), "duplicate show button");
      await openPicker(gm, sheet);
      assert(await gm.$eval(all, (field) => field.checked), "all players was not selected");
      await click(gm, show);
      for (const viewer of [player, other]) {
        await viewer.waitForSelector(sheet, { visible: true });
        const text = await viewer.$eval(sheet, (app) => app.textContent);
        for (const visible of ["Speak to Hugo.", "Find the ledger", "50 Gold"]) {
          assert(text.includes(visible), `missing public content: ${visible}`);
        }
        for (const secret of ["GM secret", "Secret witness", "Secret ring"]) {
          assert(!text.includes(secret), `private quest content in the popup: ${secret}`);
        }
      }
      const labels = await openMenu(player, sheet);
      assert(labels.includes("Detach Window") && !labels.includes("Show Players"), `player header controls: ${labels}`);
      await closeSheet(player, sheet);
      await closeSheet(other, sheet);
    });

    await check("a GM can show a public quest to just one player", async () => {
      await openPicker(gm, sheet);
      await click(gm, all);
      assert(await gm.$eval(show, (button) => button.disabled), "can show an empty selection");
      await click(gm, guestOption);
      await click(gm, show);
      await other.waitForSelector(sheet, { visible: true });
      await player.evaluate(() => game.constructor.getWorldStatus(game.socket));
      assert(!(await player.$(sheet)), "unselected player received a popup");
    });

    await check("cancelling a hidden quest reveal preserves its status and permissions", async () => {
      await gm.evaluate(
        (m, id) => game.journal.get(id).update({ [`flags.${m}.quest.status`]: "hidden" }),
        MODULE_ID,
        id
      );
      await other.waitForSelector(sheet, { hidden: true });
      await openPicker(gm, sheet);
      assert(await gm.$eval(reveal, (field) => !field.checked), "reveal consent was preselected");
      assert(await gm.$eval(show, (button) => button.disabled), "hidden quest can be shown without consent");
      await click(gm, `${PICKER} [data-action=cancel]`);
      await gm.waitForSelector(PICKER, { hidden: true });
      assert(
        await gm.evaluate((m, id) => game.journal.get(id).getFlag(m, "quest").status === "hidden", MODULE_ID, id),
        "cancel revealed the quest"
      );
      for (const viewer of [player, other]) {
        assert(!(await viewer.$(sheet)), "cancel opened a popup");
        assert(
          await viewer.evaluate((id) => !game.journal.get(id)?.testUserPermission(game.user, "OBSERVER"), id),
          "cancel granted access"
        );
      }
    });

    await check("revealing a hidden quest grants access and opens it for the selected player", async () => {
      await openPicker(gm, sheet);
      await click(gm, all);
      await click(gm, guestOption);
      await click(gm, reveal);
      await click(gm, show);
      await other.waitForSelector(sheet, { visible: true });
      const quest = await gm.evaluate((m, id) => game.journal.get(id).getFlag(m, "quest"), MODULE_ID, id);
      assert(quest.status === "available", "reveal did not set the quest to Available");
      assert(quest.personal.length === 1 && quest.personal[0] === guest.id, "reveal granted the wrong players access");
      assert(!(await player.$(sheet)), "unselected player received a popup");
      assert(
        await player.evaluate((id) => !game.journal.get(id)?.testUserPermission(game.user, "OBSERVER"), id),
        "unselected player gained access"
      );
      await openPicker(gm, sheet);
      const recipients = await gm.$$eval(`${PICKER} [name=players]:enabled`, (fields) => fields.map((f) => f.value));
      assert(recipients.length === 1 && recipients[0] === guest.id, "personal quest has the wrong audience");
      await click(gm, `${PICKER} [data-action=cancel]`);
    });
  } finally {
    await other?.browserContext().close();
    await gm.evaluate(
      async (id, guestId) => {
        await game.journal.get(id)?.delete();
        await game.users.get(guestId)?.delete();
      },
      id,
      guest.id
    );
  }
});
