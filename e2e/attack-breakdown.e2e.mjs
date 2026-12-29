import { assert, check, join, joinGamemaster, PLAYER_NAME, run, waitFor } from "./harness.mjs";

const dialog = ".roll-configuration";
const chatRow = (id) => `#chat [data-message-id="${id}"]`;

async function createArcher(gm) {
  return gm.evaluate(async () => {
    const id = foundry.utils.randomID();
    const actor = await Actor.create({
      name: "Breakdown test archer",
      type: "npc",
      system: {
        abilities: { dex: { value: 16 } },
        details: { cr: 5 },
        rolls: { attack: { bonus: "1d4[Segen]" } }
      },
      items: [
        {
          name: "Longbow +1",
          type: "weapon",
          system: {
            type: { value: "martialR" },
            properties: ["mgc"],
            magicalBonus: "1",
            proficient: 1,
            equipped: true,
            activities: {
              [id]: { _id: id, type: "attack", attack: { ability: "dex", type: { value: "ranged" } } }
            }
          }
        }
      ]
    });
    return actor.id;
  });
}

async function openResult(page, id) {
  await page.bringToFront();
  const selector = chatRow(id);
  const button = `${selector} button.dice-roll`;
  await page.waitForSelector(button, { visible: true, timeout: 10000 });
  const visible = () => page.$eval(`${selector} .my-attack-breakdown`, (el) => el.checkVisibility());
  assert(!(await visible()), "attack modifiers visible before clicking the result");
  await page.$eval(button, (el) => el.click());
  const panel = `${selector} .roll-breakdown:popover-open`;
  await page.waitForSelector(panel, { visible: true, timeout: 5000 });
  const text = await page.$eval(panel, (el) => el.textContent.replaceAll(/\s/g, ""));
  await page.$eval(button, (el) => el.click());
  assert(!(await visible()), "attack modifiers stayed visible after closing the result");
  return text;
}

await run(async () => {
  const gm = await joinGamemaster("de", ["attackBreakdownEnabled"]);
  const player = await join(PLAYER_NAME, "", "en");
  for (const page of [gm, player]) {
    await page.evaluate(async () => {
      await game.user.sheet.close({ animate: false });
      ui.sidebar.expand();
      ui.sidebar.changeTab("chat", "primary");
    });
  }
  await gm.bringToFront();
  const actorId = await createArcher(gm);
  try {
    await check("the die opens the attack sources and changing the situational bonus keeps them open", async () => {
      await gm.evaluate((id) => {
        const attack = game.actors.get(id).items.getName("Longbow +1").system.activities.contents[0];
        attack.rollAttack({}, {}, { rollMode: "public" });
      }, actorId);
      const dice = `${dialog} .rolls .dice li`;
      await gm.waitForSelector(dice, { visible: true });
      const details = `${dialog} .my-attack-details`;
      assert(await gm.$(`${details}:not([open])`), "breakdown should start closed");
      await gm.hover(`${dice}:last-child`);
      assert(!(await gm.$eval(`${details} summary`, (el) => el.textContent.includes("Segen"))), "source in summary");
      assert(!(await gm.$(`${dice} button[title], ${details}[open]`)), "hover revealed attack sources");
      const paused = await gm.evaluate(() => game.paused);
      await gm.focus(`${details} summary`);
      await gm.keyboard.press("Space");
      assert(await gm.$(`${details}[open]`), "Space should expand the formula");
      await gm.keyboard.press("Enter");
      assert(await gm.$(`${details}:not([open])`), "Enter should collapse the formula");
      assert((await gm.evaluate(() => game.paused)) === paused, "Space toggled the game pause");
      await gm.click(`${dice}:last-child`);
      const text = await gm.$eval(`${details}[open]`, (el) => el.textContent.replaceAll(/\s/g, ""));
      assert(/Geschicklichkeit\+3.*Übungsbonus\+3.*Waffenbonus\+1.*Segen\+1d4/.test(text), text);
      assert(await gm.$eval(`${details} .my-attack-selected`, (row) => row.textContent.includes("Segen")), "wrong die");
      const situational = gm.locator(`${dialog} input[name="roll.0.situational"]`);
      await situational.fill("1d4");
      await gm.keyboard.press("Tab");
      await waitFor(gm, () => document.querySelectorAll(".roll-configuration .dice li").length === 3);
      assert(!(await gm.$(".my-attack-selected")), "selection leaked to a different d4 after the formula changed");
      await situational.fill("-2");
      await gm.keyboard.press("Tab");
      await waitFor(gm, () =>
        document
          .querySelector(".my-attack-details[open] .my-attack-breakdown")
          ?.textContent.includes("Situationsbonus−2")
      );
      await gm.click(`${dialog} button[data-action="advantage"]`);
    });

    await check(
      "the same roll shows both +3 sources in each viewer's language, including after chat rerender",
      async () => {
        await waitFor(gm, (id) => game.messages.some((m) => m.speaker.actor === id && m.type === "attack"), actorId);
        const { id, formula, d20, bonus, total } = await gm.evaluate((id) => {
          const message = game.messages.find((m) => m.speaker.actor === id && m.type === "attack");
          const [roll] = message.rolls;
          return {
            id: message.id,
            formula: roll.formula,
            d20: roll.dice[0].total,
            bonus: roll.dice[1].total,
            total: roll.total
          };
        }, actorId);
        assert(formula === "2d20adv - 2 + 3 + 3 + 1 + 1d4[Segen]", formula);
        assert(total === d20 + 3 + 3 + 1 + bonus - 2, "wrong attack total");
        const de = await openResult(gm, id);
        assert(/Geschicklichkeit\+3.*Übungsbonus\+3.*Waffenbonus\+1/.test(de), de);
        assert(de.includes(`Segen1d4+${bonus}`) && de.endsWith(`Gesamt${total}`), de);
        await waitFor(player, (id) => game.messages.has(id), id);
        await player.evaluate((id) => ui.chat.updateMessage(game.messages.get(id)), id);
        const en = await openResult(player, id);
        assert(/Dexterity\+3.*ProficiencyBonus\+3/i.test(en) && en.endsWith(`Total${total}`), en);
      }
    );

    await check("a private attack without a dialog shows sources only to its audience", async () => {
      await gm.bringToFront();
      const id = await gm.evaluate(async (id) => {
        const attack = game.actors.get(id).items.getName("Longbow +1").system.activities.contents[0];
        const [roll] = await attack.rollAttack({}, { configure: false }, { rollMode: "gm" });
        return roll.parent.id;
      }, actorId);
      const de = await openResult(gm, id);
      assert(de.includes("Übungsbonus+3"), de);
      await waitFor(player, (id) => game.messages.has(id), id);
      const hidden = await player.evaluate(async (id) => {
        const message = game.messages.get(id);
        const row = await message.renderHTML();
        return !message.isContentVisible && !/Segen|Dexterity|Proficiency/i.test(row.textContent);
      }, id);
      assert(hidden, "a player could see the GM's private modifiers");
    });

    await check("two d4s in a single bonus retain their distinct labels and opposite signs", async () => {
      const { id, added, subtracted } = await gm.evaluate(async (id) => {
        const actor = game.actors.get(id);
        await actor.update({ "system.rolls.attack.bonus": "1d4[Segen] - 1d4[Fluch]" });
        const attack = actor.items.getName("Longbow +1").system.activities.contents[0];
        const [roll] = await attack.rollAttack({ disadvantage: true }, { configure: false }, { rollMode: "public" });
        return { id: roll.parent.id, added: roll.dice[1].total, subtracted: roll.dice[2].total };
      }, actorId);
      const de = await openResult(gm, id);
      assert(new RegExp(`Segen.*\\+${added}.*Fluch.*[−-]${subtracted}`).test(de), de);
    });
  } finally {
    await gm.evaluate(async (id) => {
      const ids = game.messages.filter((m) => m.speaker.actor === id).map((m) => m.id);
      if (ids.length) await ChatMessage.deleteDocuments(ids);
      await game.actors.get(id).delete();
    }, actorId);
  }
});
