import { assert, check, join, joinGamemaster, MODULE_ID, PLAYER_NAME, run, waitFor } from "./harness.mjs";

const SRD_ACTIVITY = "bsWqOT06BB3Vb2hg";
const IMPORTED_ACTIVITY = "dnd5eactivity000";
const SETTING = "privateDeathSaves";

async function createParty(gm) {
  return gm.evaluate(
    async (playerName, srdId, importedId) => {
      const { OWNER, OBSERVER } = CONST.DOCUMENT_OWNERSHIP_LEVELS;
      const source = await fromUuid("Compendium.dnd5e.equipment24.Item.phbagHealersKit0");
      const kit = source.toObject();
      delete kit._id;
      kit.name = "Verbandtasche";
      kit.system.activities[srdId].name = "Erste Hilfe";
      const imported = foundry.utils.deepClone(kit);
      imported.name = "Heilerbesteck";
      imported.system.uses.spent = 9;
      const activity = imported.system.activities[srdId];
      imported.system.activities = { [importedId]: { ...activity, _id: importedId } };
      const healerName = "Kit healer";
      const patientName = "Kit patient";
      const actors = await Actor.createDocuments([
        {
          name: healerName,
          type: "character",
          ownership: { [game.users.getName(playerName).id]: OWNER },
          items: [kit, imported],
          system: { attributes: { hp: { max: 10, value: 10 } } }
        },
        {
          name: patientName,
          type: "character",
          ownership: { default: OBSERVER },
          system: { attributes: { hp: { max: 10, value: 0 } } }
        }
      ]);
      const healer = actors.find((actor) => actor.name === healerName);
      const patient = actors.find((actor) => actor.name === patientName);
      const tokens = await Promise.all([
        healer.getTokenDocument({ x: 200, y: 200, actorLink: true }),
        patient.getTokenDocument({ x: 350, y: 200, actorLink: true }),
        patient.getTokenDocument({ x: 500, y: 200, actorLink: false })
      ]);
      const scene = await Scene.create({
        name: "Healer's Kit test",
        width: 1200,
        height: 900,
        padding: 0,
        tokenVision: false,
        ownership: { default: OBSERVER },
        tokens: tokens.map((token) => token.toObject())
      });
      return {
        healer: healer.id,
        patient: patient.id,
        kit: healer.items.getName(kit.name).id,
        imported: healer.items.getName(imported.name).id,
        scene: scene.id,
        healerToken: scene.tokens.find((token) => token.actorId === healer.id).id,
        patientToken: scene.tokens.find((token) => token.actorLink && token.actorId === patient.id).id,
        unlinked: scene.tokens.find((token) => !token.actorLink).id
      };
    },
    PLAYER_NAME,
    SRD_ACTIVITY,
    IMPORTED_ACTIVITY
  );
}

function useKit(player, f, targets) {
  return player.evaluate(
    async (actor, item, activity, targets) => {
      for (const token of [...game.user.targets]) token.setTarget(false, { releaseOthers: false });
      for (const id of targets) canvas.tokens.get(id).setTarget(true, { releaseOthers: false });
      await game.actors.get(actor).items.get(item).system.activities.get(activity).use({}, { configure: false });
    },
    f.healer,
    f.kit,
    SRD_ACTIVITY,
    targets
  );
}

await run(async () => {
  const gm = await joinGamemaster("en", ["healerKitEnabled", "actionHudWorldEnabled", "deathSavesEnabled"]);
  const player = await join(PLAYER_NAME, "", "de");
  const f = await createParty(gm);
  const old = await gm.evaluate(
    (mod, key) => ({
      mode: game.settings.get(mod, key),
      dice: game.settings.get("core", "diceConfiguration"),
      journal: game.journal.has("MyDeathSaveRules")
    }),
    MODULE_ID,
    SETTING
  );
  try {
    for (const page of [gm, player]) {
      await waitFor(page, (id) => game.scenes.has(id), f.scene);
      await page.evaluate(async (id) => {
        await game.user.sheet.close({ animate: false });
        await game.scenes.get(id).view();
      }, f.scene);
      await waitFor(page, (id) => canvas.ready && !canvas.loading && !!canvas.tokens.get(id)?.mesh, f.patientToken);
    }
    await player.evaluate((id) => canvas.tokens.get(id).control(), f.healerToken);
    assert(
      await player.evaluate((id) => !canvas.tokens.get(id).actor.isOwner, f.patientToken),
      "player owns the target"
    );

    for (const [label, targets, warning] of [
      ["no target", [], "Target"],
      ["two targets", [f.patientToken, f.unlinked], "Target"],
      ["a healthy target", [f.healerToken], "Dying"],
      ["a dead target", [f.patientToken], "Dying"]
    ]) {
      await check(`Stabilize warns and preserves the kit with ${label}`, async () => {
        if (label === "a dead target") {
          await gm.evaluate(
            (id) => game.actors.get(id).toggleStatusEffect(CONFIG.specialStatusEffects.DEFEATED, { active: true }),
            f.patient
          );
          await waitFor(
            player,
            (id) => canvas.tokens.get(id).actor.statuses.has(CONFIG.specialStatusEffects.DEFEATED),
            f.patientToken
          );
        }
        await player.evaluate(() => ui.notifications.clear());
        await player.waitForSelector("#notifications .notification", { hidden: true });
        await useKit(player, f, targets);
        const spent = await player.evaluate((f) => game.actors.get(f.healer).items.get(f.kit).system.uses.spent, f);
        assert(spent === 0, `kit spent ${spent} uses`);
        await waitFor(
          player,
          (warning) =>
            document
              .querySelector("#notifications")
              ?.textContent.includes(game.i18n.localize(`MY_MODULES.HealerKit.${warning}`)),
          warning
        );
        const untouched = await gm.evaluate(
          (f) =>
            !game.messages.some((m) => m.speaker.actor === f.healer && m.type === "usage") &&
            !canvas.scene.tokens.some((token) => token.actor?.statuses.has("stable")),
          f
        );
        assert(untouched, "an invalid use posted a card or stabilized a creature");
      });
    }
    await gm.evaluate(
      (id) => game.actors.get(id).toggleStatusEffect(CONFIG.specialStatusEffects.DEFEATED, { active: false }),
      f.patient
    );

    await check("the player can cancel the kit dialog, then confirm the last charge on an unlinked token", async () => {
      await gm.evaluate(
        (id) => canvas.scene.tokens.get(id).actor.update({ "system.attributes.death.failure": 2 }),
        f.unlinked
      );
      await waitFor(
        player,
        (id) => !canvas.tokens.get(id).actor.statuses.has(CONFIG.specialStatusEffects.DEFEATED),
        f.unlinked
      );
      const openDialog = () =>
        player.evaluate((f) => {
          canvas.tokens.get(f.unlinked).setTarget(true, { releaseOthers: true });
          void game.actors.get(f.healer).items.get(f.imported).use();
        }, f);
      await openDialog();
      await player.locator(".activity-usage [data-action=close]").click();
      await player.waitForSelector(".activity-usage", { hidden: true });
      const unchanged = await gm.evaluate(
        (f) =>
          game.actors.get(f.healer).items.get(f.imported)?.system.uses.spent === 9 &&
          !canvas.scene.tokens.get(f.unlinked).actor.statuses.has("stable") &&
          !game.messages.some((m) => m.type === "usage" && m.speaker.actor === f.healer),
        f
      );
      assert(unchanged, "closing the dialog used the kit or stabilized its target");

      await openDialog();
      await player.locator(".activity-usage [data-action=use]").click();
      await waitFor(
        gm,
        (f) =>
          !game.actors.get(f.healer).items.has(f.imported) &&
          canvas.scene.tokens.get(f.unlinked).actor.statuses.has("stable") &&
          canvas.scene.tokens.get(f.unlinked).actor.system.attributes.death.failure === 0,
        f
      );
      assert(
        await gm.evaluate((id) => !game.actors.get(id).statuses.has("stable"), f.patient),
        "the base actor was stabilized"
      );
    });

    await check("taking damage ends kit stabilization even while the target remains at zero HP", async () => {
      await gm.evaluate((id) => canvas.scene.tokens.get(id).actor.applyDamage(1), f.unlinked);
      await waitFor(
        player,
        (id) => {
          const actor = canvas.tokens.get(id).actor;
          return actor.system.attributes.hp.value === 0 && !actor.statuses.has("stable");
        },
        f.unlinked
      );
    });

    await check(
      "Stabilize spends one charge, clears both counters, and publishes two hidden rolls in order",
      async () => {
        await gm.evaluate(
          async (f, mod, key) => {
            await game.settings.set(mod, key, "hidden");
            canvas.tokens.get(f.patientToken).control();
            let face = 14;
            CONFIG.Dice.fulfillment.methods.kitTest = {
              label: "Kit test d20",
              interactive: false,
              handler: () => face
            };
            await game.settings.set("core", "diceConfiguration", {
              ...game.settings.get("core", "diceConfiguration"),
              d20: "kitTest"
            });
            const patient = game.actors.get(f.patient);
            await patient.rollDeathSave({}, { configure: false });
            face = 5;
            await patient.rollDeathSave({}, { configure: false });
          },
          f,
          MODULE_ID,
          SETTING
        );
        const skull = `#my-action-hud [data-actor="Actor.${f.patient}"] [data-action="deathSave"]`;
        await gm.waitForSelector(skull, { visible: true });
        await waitFor(
          player,
          (id, mod) => {
            const { success, failure } = canvas.tokens.get(id).actor.system.attributes.death;
            const notices = game.messages.filter(
              (m) => m.speaker.actor === canvas.tokens.get(id).actor.id && m.getFlag(mod, "hiddenDeathSave")
            );
            return (
              success === 1 &&
              failure === 1 &&
              notices.length === 2 &&
              notices.every((m) => !m.getFlag(mod, "hiddenDeathSave").rolls)
            );
          },
          f.patientToken,
          MODULE_ID
        );
        await useKit(player, f, [f.patientToken]);
        await waitFor(
          gm,
          (f) => {
            const patient = game.actors.get(f.patient);
            const { success, failure } = patient.system.attributes.death;
            return (
              patient.statuses.has("stable") &&
              success === 0 &&
              failure === 0 &&
              patient.system.attributes.hp.value === 0 &&
              game.actors.get(f.healer).items.get(f.kit).system.uses.spent === 1
            );
          },
          f
        );
        await gm.waitForSelector(skull, { hidden: true });
        await waitFor(
          player,
          (f, mod, activityId) => {
            const cards = game.messages.filter(
              (m) =>
                m.type === "usage" &&
                m.getAssociatedItem()?.id === f.kit &&
                m.getAssociatedActivity()?.id === activityId
            );
            const reveals = game.messages.filter(
              (m) => m.speaker.actor === f.patient && m.getFlag(mod, "hiddenDeathSave")?.rolls
            );
            if (cards.length !== 1 || reveals.length !== 1) return false;
            const [message] = reveals;
            const { rolls, outcome } = message.getFlag(mod, "hiddenDeathSave");
            const row = document.querySelector(`#chat [data-message-id="${message.id}"] .message-content`);
            return (
              !message.blind &&
              !message.whisper.length &&
              outcome === "stable" &&
              rolls.map((r) => r.die).join(",") === "14,5" &&
              row?.querySelectorAll("li").length === 2 &&
              row.textContent.includes(
                game.i18n.format("MY_MODULES.DeathSaves.Outcome.stable", { name: game.actors.get(f.patient).name })
              )
            );
          },
          f,
          MODULE_ID,
          SRD_ACTIVITY
        );
      }
    );

    await check("the sheet and HUD offer death saves again after healing and a fresh drop to zero", async () => {
      await gm.evaluate((mod, key) => game.settings.set(mod, key, "off"), MODULE_ID, SETTING);
      const button = await gm.evaluate(async (id) => {
        const sheet = game.actors.get(id).sheet;
        await sheet.render({ force: true });
        if (!sheet.element.querySelector(".death-tray.open")) sheet.element.querySelector(".death-tab")?.click();
        return `#${CSS.escape(sheet.id)} [data-action="roll"][data-type="deathSave"]`;
      }, f.patient);
      const skull = `#my-action-hud [data-actor="Actor.${f.patient}"] [data-action="deathSave"]`;
      const available = (selector) => {
        const el = document.querySelector(selector);
        return el?.checkVisibility() && !el.disabled;
      };
      assert(!(await gm.evaluate(available, button)), "a stabilized character could roll from the sheet");
      const hp = (value) =>
        gm.evaluate(
          (id, value) => game.actors.get(id).update({ "system.attributes.hp.value": value }),
          f.patient,
          value
        );
      await hp(4);
      await waitFor(
        player,
        (id) => {
          const patient = game.actors.get(id);
          return patient.system.attributes.hp.value === 4 && !patient.statuses.has("stable");
        },
        f.patient
      );
      await gm.waitForSelector(skull, { hidden: true });
      await hp(0);
      await gm.waitForSelector(skull, { visible: true });
      await waitFor(gm, available, button);
      await gm.locator(button).click();
      await gm.waitForSelector('.roll-configuration [data-action="normal"]', { visible: true });
    });
  } finally {
    await Promise.all(
      [gm, player].map((page) =>
        page.evaluate(async () => {
          await game.scenes.active?.view();
        })
      )
    );
    await gm.evaluate(
      async (f, old, mod, key) => {
        await game.settings.set("core", "diceConfiguration", old.dice);
        delete CONFIG.Dice.fulfillment.methods.kitTest;
        await game.settings.set(mod, key, old.mode);
        if (!old.journal) await game.journal.get("MyDeathSaveRules")?.delete();
        await game.scenes.get(f.scene)?.delete();
        const messages = game.messages.filter((m) => [f.healer, f.patient].includes(m.speaker.actor));
        if (messages.length) await ChatMessage.deleteDocuments(messages.map((m) => m.id));
        await Actor.deleteDocuments([f.healer, f.patient]);
      },
      f,
      old,
      MODULE_ID,
      SETTING
    );
  }
});
