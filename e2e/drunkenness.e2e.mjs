import { checkAlcoholToggle, checkCapacity, checkDrinkDesigns, HUD } from "./drunkenness-controls.mjs";
import { assert, check, join, joinGamemaster, MODULE_ID, PLAYER_NAME, run, waitFor } from "./harness.mjs";

const DIALOG = ".my-drunkenness-dialog";
const BOTTLE = '#token-hud .status-effects [data-status-id="foundry-my-modules-drunk"]';
const HOUR = 3600;

async function drinkOne(page, row) {
  await page.bringToFront();
  await page.locator(`${row} [data-drink-action="drink"]`).click();
}

async function correct(page, row, units, level) {
  await page.bringToFront();
  await page.locator(`${row} [data-drink-action="correct"]`).click();
  await page.locator(`${DIALOG} input[name="units"]`).fill(String(units));
  await page.locator(`${DIALOG} input[name="level"]`).fill(String(level));
  await page.locator(`${DIALOG} button[data-action="confirm"]`).click();
  await page.waitForSelector(DIALOG, { hidden: true });
}

async function expectRow(page, selector, units, level) {
  await page.waitForSelector(`${selector}[data-units="${units}"][data-free="2"][data-level="${level}"]`, {
    visible: true,
    timeout: 10000
  });
}

async function setWorld(gm, key, value) {
  await gm.evaluate((id, key, value) => game.settings.set(id, key, value), MODULE_ID, key, value);
}

async function advance(gm, seconds) {
  await gm.evaluate((delta) => game.time.advance(delta), seconds);
}

await run(async () => {
  const gm = await joinGamemaster("de", ["actionHudWorldEnabled"]);
  const player = await join(PLAYER_NAME, "", "en");
  await player.setViewport({ width: 1600, height: 1100 });
  const previous = await gm.evaluate(
    (moduleId, name) => ({
      character: game.users.getName(name).character?.id ?? null,
      clock: game.time.worldTime,
      enabled: game.settings.get(moduleId, "drunkenness"),
      hangover: game.settings.get(moduleId, "hangover")
    }),
    MODULE_ID,
    PLAYER_NAME
  );
  const playerSettings = await player.evaluate(
    (id) =>
      Object.fromEntries(
        ["actionHudEnabled", "actionHudAlwaysShowCharacter", "showAlcoholHud", "actionHudDesign"].map((key) => [
          key,
          game.settings.get(id, key)
        ])
      ),
    MODULE_ID
  );
  const gmDevice = await gm.browser().createBrowserContext();
  await gmDevice.setCookie(...(await gm.browserContext().cookies()));
  const otherGM = await gmDevice.newPage();
  await otherGM.goto(gm.url(), { waitUntil: "domcontentloaded" });
  await otherGM.waitForFunction(() => globalThis.game?.ready && globalThis.canvas?.ready, { timeout: 180000 });
  let actorId;
  let tokenId;
  try {
    await setWorld(gm, "drunkenness", true);
    await setWorld(gm, "hangover", false);
    actorId = await gm.evaluate(async (name) => {
      const owner = game.users.getName(name);
      const actor = await Actor.create({
        name: "E2E Drunkenness",
        type: "character",
        ownership: { [owner.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
        system: {
          abilities: { con: { value: 14 } },
          attributes: { movement: { speeds: { walk: 30, fly: 40 } }, hp: { value: 2, max: 10 } }
        }
      });
      await owner.update({ character: actor.id });
      return actor.id;
    }, PLAYER_NAME);
    tokenId = await gm.evaluate(async (id) => {
      const { sceneX, sceneY } = canvas.dimensions;
      const doc = await game.actors
        .get(id)
        .getTokenDocument({ actorLink: true, x: sceneX + 300, y: sceneY + 300 }, { parent: canvas.scene });
      const [token] = await canvas.scene.createEmbeddedDocuments("Token", [doc.toObject()]);
      return token.id;
    }, actorId);
    for (const page of [gm, otherGM]) {
      await page.evaluate((id) => {
        Hooks.on("dnd5e.preRollSavingThrow", (config) => {
          if (config.subject.id !== id || config.ability !== "con") return;
          // Only the second cocktail unit succeeds. dnd5e still evaluates and posts each native save.
          config.rolls[0].parts.push(config.target === 15 ? "100" : "-100");
        });
      }, actorId);
    }
    await waitFor(player, (id) => game.user.character?.id === id, actorId);
    await player.evaluate(async (id) => {
      canvas.tokens.releaseAll();
      await game.settings.set(id, "actionHudEnabled", true);
      await game.settings.set(id, "actionHudAlwaysShowCharacter", true);
      await game.settings.set(id, "showAlcoholHud", false);
    }, MODULE_ID);
    await checkAlcoholToggle(player, gm, actorId);
    const [gmWindow, playerWindow] = await Promise.all(
      [gm, player].map((page) =>
        page.evaluate(async (id) => {
          await game.user.sheet.close({ animate: false });
          ui.sidebar.expand();
          ui.sidebar.changeTab("chat", "primary");
          const actor = game.actors.get(id);
          await actor.sheet.render({ force: true });
          actor.sheet.setPosition({ left: 10, top: 10 });
          return `#${CSS.escape(actor.sheet.id)}`;
        }, actorId)
      )
    );
    const gmSheet = `${gmWindow} .my-drunkenness`;
    const sheet = `${playerWindow} .my-drunkenness`;
    const expectCounters = async (units, level) => {
      await Promise.all([expectRow(gm, gmSheet, units, level), expectRow(player, sheet, units, level)]);
      await Promise.all(
        [gm, player].map((page) =>
          waitFor(
            page,
            (id, mod, level) => {
              const effect = game.actors.get(id).effects.find((e) => e.getFlag(mod, "drunkennessLevel"));
              return level
                ? effect?.name === game.i18n.format("MY_MODULES.Drunkenness.EffectName", { level })
                : !effect;
            },
            actorId,
            MODULE_ID,
            level
          )
        )
      );
      await expectRow(player, HUD, units, level);
    };
    const saves = () =>
      gm.evaluate(
        (id) =>
          game.messages
            .filter((msg) => msg.speaker.actor === id && msg.type === "save" && msg.system.ability === "con")
            .map((msg) => ({ dc: msg.rolls[0].options.target, total: msg.rolls[0].total })),
        actorId
      );
    // The GM's tab rolls a player's save. The message still belongs to the player, in the player's message mode.
    const lastSaves = (count) =>
      player.evaluate(
        (id, count) =>
          game.messages
            .filter((msg) => msg.speaker.actor === id && msg.type === "save" && msg.system.ability === "con")
            .slice(-count)
            .map((msg) => ({ author: msg.author?.name, whisper: msg.whisper.map((id) => game.users.get(id)?.name) })),
        actorId,
        count
      );
    const messageModes = async (gmMode, playerMode) => {
      for (const page of [gm, otherGM])
        await page.evaluate((mode) => game.settings.set("core", "messageMode", mode), gmMode);
      await player.evaluate((mode) => game.settings.set("core", "messageMode", mode), playerMode);
    };
    const rest = (advanceTime) =>
      gm.evaluate(
        (id, advanceTime) =>
          game.actors
            .get(id)
            .longRest({ dialog: false, chat: false, advanceBastionTurn: false, advanceTime })
            .then(() => true),
        actorId,
        advanceTime
      );
    const status = (name, value) =>
      waitFor(player, (id, name, value) => game.actors.get(id).statuses.has(name) === value, actorId, name, value);

    await check("the bottle and skull tabs sit side by side and open one drawer at a time", async () => {
      for (const [page, window] of [
        [gm, gmWindow],
        [player, playerWindow]
      ]) {
        await page.bringToFront();
        const bottle = `${window} .my-drunkenness-tab`;
        await page.waitForSelector(`${bottle}[aria-expanded="false"]`, { visible: true });
        const layout = await page.$eval(window, (sheet) => {
          const skull = sheet.querySelector(".death-tab").getBoundingClientRect();
          const bottle = sheet.querySelector(".my-drunkenness-tab").getBoundingClientRect();
          return (
            !sheet.querySelector(".stats .my-drunkenness") &&
            Math.abs(bottle.top - skull.top) < 2 &&
            Math.abs(bottle.height - skull.height) < 2 &&
            Math.abs(bottle.width - skull.width) < 2 &&
            (bottle.left >= skull.right || skull.left >= bottle.right)
          );
        });
        assert(layout, "expected matching tabs beside each other and no drinking row below the hit dice");
        await page.focus(bottle);
        await page.keyboard.press("Enter");
        await expectRow(page, `${window} .my-drunkenness-tray.open .my-drunkenness`, 0, 0);
        await page.keyboard.press("Tab");
        assert(
          await page.evaluate(() => !!document.activeElement?.closest(".my-drunkenness")),
          "Tab skipped the open bottle drawer"
        );
        await page.locator(`${window} .death-tab`).click();
        await page.waitForSelector(`${window} .death-tray.open`);
        await page.waitForSelector(`${bottle}[aria-expanded="false"]`);
        await page.locator(bottle).click();
        await page.waitForSelector(`${bottle}[aria-expanded="true"]`);
        assert(!(await page.$(`${window} .death-tray.open`)), "death saves stayed open with the bottle drawer");
      }
    });

    await checkDrinkDesigns(player, sheet);
    await check("the player sees one-glass and amount controls and can read the stage in the HUD", async () => {
      for (const row of [sheet, HUD]) {
        assert(!(await player.$(`${row} [data-drink-action="correct"]`)), "player saw a correction control");
        const buttons = await player.$$eval(`${row} [data-drink-action]`, (els) =>
          els.map((el) => el.textContent.trim())
        );
        assert(buttons.includes("One more glass …") && buttons.includes("Amount …"), JSON.stringify(buttons));
      }
      const quick = await gm.$eval(`${gmSheet} [data-drink-action="drink"]`, (el) => el.textContent.trim());
      assert(quick === "Noch ein Glas …", `German quick drink label: ${quick}`);
      await player.locator(`${HUD} .drink-stage summary`).click();
      await player.waitForSelector(`${HUD} .drink-effects`, { visible: true });
    });
    await otherGM.evaluate(async (id) => {
      const token = canvas.tokens.get(id);
      canvas.pan({ ...token.center, scale: 1 });
      token.control();
      await canvas.hud.token.bind(token);
    }, tokenId);
    await otherGM.bringToFront();
    await otherGM.locator('#token-hud button[data-palette="effects"]').click();
    const expectBottle = async (active) => {
      await otherGM.waitForSelector(`${BOTTLE}${active ? ".active" : ":not(.active)"}`, { visible: true });
      await waitFor(
        otherGM,
        (id, selector, active) => {
          const image = document.querySelector(selector);
          if (!image?.naturalWidth) return false;
          const texture = foundry.canvas.TextureLoader.loader.getCache(image.getAttribute("src"));
          const token = canvas.tokens.get(id);
          const drawn = token.effects.children.some((icon) => texture && icon.texture?.baseTexture === texture);
          return (
            token.effects.renderable && drawn === active && token.actor.statuses.has(image.dataset.statusId) === active
          );
        },
        tokenId,
        BOTTLE,
        active
      );
    };

    await check(
      "the palette bottle sets level one and shows the bottle on the token, even with zero units",
      async () => {
        await expectBottle(false);
        await otherGM.locator(BOTTLE).click();
        await expectCounters(0, 1);
        await expectBottle(true);
        for (const [page, label] of [
          [gm, "Betrunken"],
          [player, "Drunk"]
        ]) {
          const properties = await page.evaluate(
            async (id, mod) => {
              const effect = game.actors.get(id).effects.find((e) => e.getFlag(mod, "drunkennessLevel"));
              return (await effect.getPreviewContext()).properties;
            },
            actorId,
            MODULE_ID
          );
          assert(properties.includes(label), `missing ${label} in the effect preview: ${properties}`);
        }
        await otherGM.locator(BOTTLE).click();
        await expectCounters(0, 0);
        await expectBottle(false);
      }
    );

    await check("the player's open amount preview follows corrections from the GM", async () => {
      await player.bringToFront();
      await player.locator(`${HUD} [data-drink-action="amount"]`).click();
      const preview = `${DIALOG} .drink-preview`;
      await waitFor(player, (s) => document.querySelector(s)?.textContent === "No saving throw", preview);
      await correct(gm, gmSheet, 2, 0);
      await waitFor(player, (s) => document.querySelector(s)?.textContent.includes("13–14"), preview);
      await correct(gm, gmSheet, 0, 0);
      await waitFor(player, (s) => document.querySelector(s)?.textContent === "No saving throw", preview);
      await player.bringToFront();
      await player.locator(`${DIALOG} [data-action="cancel"]`).click();
    });

    await check("one player drink counts once from the sheet or HUD with two GM sessions open", async () => {
      await expectCounters(0, 0);
      await checkCapacity(player, [sheet, HUD], 0, "2 units left without a save");
      await drinkOne(player, sheet);
      await expectCounters(1, 0);
      await checkCapacity(player, [sheet, HUD], 1, "1 unit left without a save");
      await drinkOne(player, HUD);
      await expectCounters(2, 0);
      await checkCapacity(player, [sheet, HUD], 2, "Next unit: CON save DC 13");
      await checkCapacity(gm, [gmSheet], 2, "Nächste Einheit: KON-Rettungswurf SG 13");
      assert((await saves()).length === 0, "a free unit triggered a saving throw");
    });

    await check("the third unit tests DC 13 and gives advantage on Charisma checks", async () => {
      await messageModes("gm", "public");
      await drinkOne(player, sheet);
      await expectCounters(3, 1);
      await expectBottle(true);
      const rolls = await saves();
      assert(rolls.length === 1 && rolls[0].dc === 13 && rolls[0].total < 13, JSON.stringify(rolls));
      const posted = await lastSaves(1);
      assert(
        posted.length === 1 && posted[0].author === PLAYER_NAME && !posted[0].whisper.length,
        `the player's public save should be the player's own message: ${JSON.stringify(posted)}`
      );
      const [check, skill, save] = await player.evaluate(async (id) => {
        const actor = game.actors.get(id);
        const quiet = { configure: false };
        const chat = { create: false };
        return [
          (await actor.rollAbilityCheck({ ability: "cha" }, quiet, chat))[0].hasAdvantage,
          (await actor.rollSkill({ skill: "prf" }, quiet, chat))[0].hasAdvantage,
          (await actor.rollSavingThrow({ ability: "cha" }, quiet, chat))[0].hasAdvantage
        ];
      }, actorId);
      assert(
        check && skill && !save,
        "level 1 should give advantage on CHA and Performance checks but leave CHA saves unchanged"
      );
    });

    await check("a two-unit cocktail with one failure adds two levels and replaces Charisma advantage", async () => {
      await messageModes("public", "self");
      await player.bringToFront();
      await player.locator(`${HUD} [data-drink-action="amount"]`).click();
      const field = player.locator(`${DIALOG} input[name="units"]`);
      const initial = await field.map((el) => el.value).wait();
      assert(initial === "2", `default cocktail quantity: ${initial}`);
      for (const [amount, expected] of [
        ["1", [14]],
        ["2", [14, 15]]
      ]) {
        await field.fill(amount);
        const preview = await player.$eval(`${DIALOG} .drink-preview`, (el) => el.textContent);
        assert(
          JSON.stringify(preview.match(/\d+/g)?.map(Number)) === JSON.stringify(expected),
          `preview for ${amount} units: ${preview}`
        );
      }
      await player.locator(`${DIALOG} button[data-action="confirm"]`).click();
      await player.waitForSelector(DIALOG, { hidden: true });
      await expectCounters(5, 3);
      await player.waitForSelector(`${HUD} .drink-stage[open]`);
      for (const row of [sheet, HUD]) {
        const effects = await player.$eval(`${row} .drink-effects`, (el) => el.textContent);
        assert(effects.includes("Dexterity") && effects.includes("Charisma and Wisdom"), effects);
        assert(!effects.includes("Advantage on Charisma checks."), `obsolete benefit in level 3: ${effects}`);
      }
      const dcs = (await saves()).map(({ dc }) => dc);
      assert(dcs.join(",") === "13,14,15", JSON.stringify(dcs));
      const selfRolls = await lastSaves(2);
      assert(
        selfRolls.length === 2 &&
          selfRolls.every(({ author, whisper }) => author === PLAYER_NAME && whisper.join() === PLAYER_NAME),
        `the player's self rolls should be whispered to the player alone: ${JSON.stringify(selfRolls)}`
      );
      await messageModes("public", "public");
      const modes = await player.evaluate(async (id) => {
        const actor = game.actors.get(id);
        const results = [];
        for (const ability of ["dex", "cha", "wis"]) {
          for (const method of ["rollAbilityCheck", "rollSavingThrow"]) {
            const [roll] = await actor[method]({ ability }, { configure: false }, { create: false });
            results.push(roll.hasDisadvantage && !roll.hasAdvantage);
          }
        }
        return results;
      }, actorId);
      assert(modes.every(Boolean), JSON.stringify(modes));
    });

    await check("GM corrections change all speeds, and four hours remove two levels", async () => {
      await otherGM.bringToFront();
      await otherGM.locator(BOTTLE).click();
      await expectCounters(5, 0);
      await expectBottle(false);
      await correct(gm, gmSheet, 5, 4);
      await expectCounters(5, 4);
      await waitFor(
        player,
        (id) => {
          const speed = game.actors.get(id).system.attributes.movement.speeds;
          return speed.walk === 15 && speed.fly === 20;
        },
        actorId
      );
      await advance(gm, 4 * HOUR);
      await expectCounters(5, 2);
      const stage = await gm.$eval(`${gmSheet} .drink-stage summary`, (el) => el.textContent);
      assert(stage.includes("2") && stage.includes("Wankend"), `level 2 label: ${stage}`);
      const effects = await gm.$eval(`${gmSheet} .drink-effects`, (el) => el.textContent);
      assert(effects.includes("Vorteil auf Charismawürfe") && effects.includes("Geschicklichkeitswürfe"), effects);
      await waitFor(player, (id) => game.actors.get(id).system.attributes.movement.speeds.walk === 30, actorId);
    });

    await check("a long rest tests the pre-rest level and the hangover expires by its margin", async () => {
      await setWorld(gm, "hangover", true);
      await rest(true);
      await expectCounters(0, 0);
      await status("poisoned", true);
      const rolls = await saves();
      const last = rolls.at(-1);
      assert(rolls.length === 4 && last.dc === 8 && last.total < last.dc, JSON.stringify(rolls));
      await advance(gm, (last.dc - last.total) * HOUR - 1);
      await status("poisoned", true);
      await advance(gm, 1);
      await status("poisoned", false);
    });

    // Both tabs share a GM account, so dnd5e 6.1.0 would try to apply Bloodied twice when we set HP to 1.
    await gmDevice.close();
    await check("level six grants no rest benefits and waking adds one exhaustion", async () => {
      await setWorld(gm, "hangover", false);
      await correct(gm, gmSheet, 5, 5);
      await status("poisoned", true);
      await gm.evaluate((id) => {
        window.proneAttempts = 0;
        Hooks.on("preCreateActiveEffect", (effect) => {
          if (effect.parent?.id === id && effect.statuses.has("prone")) window.proneAttempts++;
        });
      }, actorId);
      await drinkOne(player, HUD);
      await expectCounters(6, 6);
      for (const row of [sheet, HUD]) {
        for (const action of ["drink", "amount"]) {
          assert(await player.$(`${row} [data-drink-action="${action}"]:disabled`), `active ${action} at level six`);
        }
      }
      await status("unconscious", true);
      await status("prone", true);
      await gm.evaluate((id) => game.actors.get(id).update({ "system.attributes.hp.value": 1 }), actorId);
      const delay = await gm.evaluate(
        (id, mod) => game.actors.get(id).getFlag(mod, "drunkenness").wakeAt - game.time.worldTime,
        actorId,
        MODULE_ID
      );
      assert(delay >= 9 * HOUR && delay <= 12 * HOUR, `sleep lasts ${delay}s`);
      await rest(false);
      await advance(gm, delay - 1);
      await expectCounters(6, 6);
      await advance(gm, 1);
      await expectCounters(6, 0);
      await status("unconscious", false);
      assert((await gm.evaluate(() => window.proneAttempts)) === 1, "level six must create prone exactly once");
      await status("poisoned", false);
      await advance(gm, HOUR);
      const awake = await gm.evaluate((id) => {
        const { hp, exhaustion } = game.actors.get(id).system.attributes;
        return { hp: hp.value, exhaustion };
      }, actorId);
      assert(awake.hp === 1 && awake.exhaustion === 1, JSON.stringify(awake));
      await rest(false);
      await expectCounters(0, 0);
      assert((await saves()).length === 5, "rest rolled another hangover despite the setting");
    });

    await check(
      "the world switch removes drunkenness controls and effects but preserves unrelated poison",
      async () => {
        await gm.evaluate((id) => game.actors.get(id).toggleStatusEffect("poisoned", { active: true }), actorId);
        await correct(gm, gmSheet, 3, 4);
        await expectCounters(3, 4);
        await gm.evaluate((id) => canvas.hud.token.bind(canvas.tokens.get(id)).then(() => true), tokenId);
        await gm.waitForSelector(BOTTLE);
        await setWorld(gm, "drunkenness", false);
        await player.waitForSelector(HUD, { hidden: true });
        await player.waitForSelector(`${playerWindow} .my-drunkenness-tab`, { hidden: true });
        await waitFor(gm, (selector) => !document.querySelector(selector), BOTTLE);
        await waitFor(player, (id) => game.actors.get(id).system.attributes.movement.speeds.walk === 30, actorId);
        await status("poisoned", true);
        await setWorld(gm, "drunkenness", true);
        await gm.waitForSelector(BOTTLE);
        for (const [page, window] of [
          [gm, gmWindow],
          [player, playerWindow]
        ]) {
          await page.bringToFront();
          await page.locator(`${window} .my-drunkenness-tab`).click();
        }
        await expectCounters(3, 4);
        await waitFor(player, (id) => game.actors.get(id).system.attributes.movement.speeds.walk === 15, actorId);
      }
    );

    await check(
      "both automatic and requested group rests use the level at the start and poison from the end",
      async () => {
        const calendar = await gm.evaluate(() => game.settings.get("dnd5e", "calendarConfig"));
        const groupId = await gm.evaluate(
          async (id) =>
            (
              await Actor.create({
                name: "E2E Drinking Party",
                type: "group",
                system: { members: [{ actor: id }] }
              })
            ).id,
          actorId
        );
        try {
          await gm.evaluate(
            (calendar) => game.settings.set("dnd5e", "calendarConfig", { ...calendar, enabled: true }),
            calendar
          );
          await setWorld(gm, "hangover", true);
          for (const autoRest of [true, false]) {
            await correct(gm, gmSheet, 5, 3);
            await expectCounters(5, 3);
            const count = (await saves()).length;
            await gm.evaluate(
              async (id, autoRest) => {
                await game.actors
                  .get(id)
                  .longRest({ dialog: false, chat: false, autoRest, duration: 480, advanceBastionTurn: false });
              },
              groupId,
              autoRest
            );
            if (!autoRest) {
              await expectCounters(5, 0);
              await player.evaluate(
                async (id, groupId) => {
                  const request = game.messages.contents.findLast(
                    (message) => message.type === "request" && message.speaker.actor === groupId
                  );
                  await CONFIG.DND5E.requests.rest(game.actors.get(id), request, {
                    ...request.system.data,
                    dialog: false,
                    chat: false
                  });
                },
                actorId,
                groupId
              );
            }
            await expectCounters(0, 0);
            await waitFor(
              gm,
              (id, mod) => !!game.actors.get(id).getFlag(mod, "drunkenness").hangoverUntil,
              actorId,
              MODULE_ID
            );
            const rolls = await saves();
            const last = rolls.at(-1);
            assert(rolls.length === count + 1 && last.dc === 12, JSON.stringify(rolls));
            const duration = await gm.evaluate(
              (id, mod) => game.actors.get(id).getFlag(mod, "drunkenness").hangoverUntil - game.time.worldTime,
              actorId,
              MODULE_ID
            );
            assert(duration === (12 - last.total) * HOUR, `group hangover duration ${duration}s`);
            await advance(gm, duration);
            await waitFor(
              gm,
              (id, mod) => !game.actors.get(id).getFlag(mod, "drunkenness").hangoverUntil,
              actorId,
              MODULE_ID
            );
          }
        } finally {
          await gm.evaluate(
            async (id, calendar) => {
              const messages = game.messages.filter((msg) => msg.speaker.actor === id);
              await ChatMessage.deleteDocuments(messages.map((msg) => msg.id));
              await game.actors.get(id).delete();
              await game.settings.set("dnd5e", "calendarConfig", calendar);
            },
            groupId,
            calendar
          );
        }
      }
    );

    await check("an unlinked NPC sobers up independently and observers cannot use its controls", async () => {
      const npcId = await gm.evaluate(
        async (name) =>
          (
            await Actor.create({
              name: "E2E Bartender",
              type: "npc",
              ownership: { [game.users.getName(name).id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER }
            })
          ).id,
        PLAYER_NAME
      );
      let sceneId;
      try {
        await waitFor(player, (id) => game.actors.has(id), npcId);
        const observerSheet = await player.evaluate(async (id) => {
          const actor = game.actors.get(id);
          await actor.sheet.render({ force: true });
          return `#${CSS.escape(actor.sheet.id)}`;
        }, npcId);
        await player.waitForSelector(`${observerSheet} .sidebar`, { visible: true });
        assert(
          !(await player.$(`${observerSheet} :is(.my-drunkenness-npc, .my-drunkenness)`)),
          "observer saw NPC drink controls"
        );
        sceneId = await gm.evaluate(async (id) => {
          const token = await game.actors
            .get(id)
            .getTokenDocument({ actorLink: false, level: Scene.metadata.defaultLevelId });
          return (await Scene.create({ name: "E2E Tavern", tokens: [token.toObject()] })).id;
        }, npcId);
        const npcSheet = await gm.evaluate(async (id) => {
          const actor = game.scenes.get(id).tokens.contents[0].actor;
          await actor.sheet.render({ force: true });
          return `#${CSS.escape(actor.sheet.id)}`;
        }, sceneId);
        const row = `${npcSheet} .my-drunkenness`;
        const toggle = `${npcSheet} .my-drunkenness-npc > summary`;
        const controlsVisible = () => gm.$eval(row, (controls) => controls.checkVisibility());
        await gm.bringToFront();
        await gm.waitForSelector(toggle, { visible: true });
        assert(!(await controlsVisible()), "NPC drink controls started expanded");
        await gm.locator(toggle).click();
        await correct(gm, row, 3, 2);
        await gm.waitForSelector(`${row}[data-level="2"]`, { visible: true });
        assert(await controlsVisible(), "NPC drink controls closed after adjusting the level");
        await gm.focus(toggle);
        await gm.keyboard.press("Space");
        assert(!(await controlsVisible()), "Space did not close the NPC drink controls");
        assert(
          await gm.$eval(toggle, (summary) =>
            summary.textContent.includes(game.i18n.localize("MY_MODULES.Drunkenness.StageName2"))
          ),
          "collapsed NPC tray did not show the current stage"
        );
        await advance(gm, 4 * HOUR);
        await gm.waitForSelector(`${row}[data-units="3"][data-level="0"]`);
        assert(!(await controlsVisible()), "sobering up reopened the NPC drink controls");
        assert(
          await gm.evaluate((id, mod) => !game.actors.get(id).getFlag(mod, "drunkenness"), npcId, MODULE_ID),
          "unlinked NPC changed its base actor"
        );
      } finally {
        await gm.evaluate(
          async (scene, npc) => {
            await game.scenes.get(scene)?.delete();
            await game.actors.get(npc).delete();
          },
          sceneId,
          npcId
        );
      }
    });
  } finally {
    if (!gmDevice.closed) await gmDevice.close();
    await gm.evaluate(
      async (id, tokenId, mod, name, prev) => {
        await game.users.getName(name).update({ character: prev.character });
        if (tokenId) await canvas.scene.tokens.get(tokenId)?.delete();
        if (id) {
          const messages = game.messages.filter((msg) => msg.speaker.actor === id);
          await ChatMessage.deleteDocuments(messages.map((msg) => msg.id));
          await game.actors.get(id)?.delete();
        }
        await game.time.advance(prev.clock - game.time.worldTime);
        await game.settings.set(mod, "hangover", prev.hangover);
        await game.settings.set(mod, "drunkenness", prev.enabled);
      },
      actorId,
      tokenId,
      MODULE_ID,
      PLAYER_NAME,
      previous
    );
    await player.evaluate(
      async (id, settings) => {
        for (const [key, value] of Object.entries(settings)) await game.settings.set(id, key, value);
      },
      MODULE_ID,
      playerSettings
    );
  }
});
