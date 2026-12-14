import { assert, check, join, joinGamemaster, MODULE_ID, PLAYER_NAME, run, waitFor } from "./harness.mjs";

const ENABLED = "woundStagesEnabled";
const TIERS = "woundStages";

async function createParty(gm) {
  return gm.evaluate(async (playerName) => {
    const { OWNER, OBSERVER } = CONST.DOCUMENT_OWNERSHIP_LEVELS;
    const player = game.users.getName(playerName);
    const created = [];
    globalThis.woundTestDocuments = created;
    const peer = await User.create({ name: "Wound stages peer", role: CONST.USER_ROLES.PLAYER });
    created.push(peer);
    const characters = await Actor.createDocuments(
      [
        ["Arin", "character", player.id],
        ["Brynn", "character", peer.id],
        ["Guard", "npc", peer.id]
      ].map(([name, type, owner]) => ({
        name,
        type,
        ownership: { default: OBSERVER, [owner]: OWNER },
        system: {
          attributes: { hp: { value: 80, max: 100, temp: 40 } },
          ...(type === "character" && { resources: { primary: { value: 2, max: 3 } } })
        },
        prototypeToken: {
          actorLink: true,
          displayBars: CONST.TOKEN_DISPLAY_MODES.ALWAYS,
          bar1: { attribute: "attributes.hp" },
          bar2: { attribute: "attributes.hp" }
        }
      }))
    );
    created.push(...characters);
    const [own, other, npc] = characters;
    const party = await Actor.create({
      type: "group",
      name: "Wound stages party",
      ownership: { default: OBSERVER },
      system: { members: [own, other].map((actor) => ({ actor: actor.id })) }
    });
    created.push(party);
    const tokens = await Promise.all(
      characters.map((actor, i) => actor.getTokenDocument({ x: 400 + i * 200, y: 450 }))
    );
    const scene = await Scene.create({
      name: "Wound stages test",
      width: 1400,
      height: 900,
      padding: 0,
      initial: { x: 700, y: 450, scale: 1 },
      tokenVision: false,
      ownership: { default: OBSERVER },
      tokens: tokens.map((doc) => doc.toObject())
    });
    created.push(scene);
    const tokenId = (id) => scene.tokens.find((token) => token.actorId === id).id;
    return {
      scene: scene.id,
      own: own.id,
      other: other.id,
      group: party.id,
      ownToken: tokenId(own.id),
      otherToken: tokenId(other.id),
      npcToken: tokenId(npc.id)
    };
  }, PLAYER_NAME);
}

async function viewScene(page, id) {
  await waitFor(page, (scene) => game.scenes.has(scene), id);
  await page.evaluate(async (scene) => {
    await game.user.sheet.close({ animate: false });
    await game.scenes.get(scene).view();
  }, id);
  await waitFor(page, (scene) => canvas.ready && !canvas.loading && canvas.scene.id === scene, id);
}

const setEnabled = (gm, enabled) =>
  gm.evaluate((mod, key, value) => game.settings.set(mod, key, value), MODULE_ID, ENABLED, enabled);

async function hover(page, id) {
  const { x, y } = await page.evaluate((id) => canvas.stage.worldTransform.apply(canvas.tokens.get(id).center), id);
  await page.mouse.move(x, y, { steps: 4 });
  await waitFor(page, (id) => canvas.tokens.get(id).hover, id);
}

const expectStage = (page, id, label) =>
  waitFor(
    page,
    (id, label) => {
      const tip = canvas.tokens.get(id).tooltip;
      return tip.worldVisible && tip.text === label;
    },
    id,
    label
  );

const expectBars = (page, id, visible) =>
  waitFor(
    page,
    (id, visible) => {
      const bars = canvas.tokens.get(id).bars;
      return [bars.bar1, bars.bar2].every((bar) => bar.worldVisible === visible);
    },
    id,
    visible
  );

const openSheet = (page, id) =>
  page.evaluate(
    (id) =>
      game.actors
        .get(id)
        .sheet.render({ force: true })
        .then(() => true),
    id
  );
const closeSheet = (page, id) => page.evaluate((id) => game.actors.get(id).sheet.close({ animate: false }), id);
const expectSheetHp = (page, id, visible) =>
  waitFor(
    page,
    (id, visible) => {
      const sheet = game.actors.get(id).sheet;
      const meter = sheet.element.querySelector('.hit-points[role="meter"]');
      return (
        sheet.rendered &&
        (visible ? meter?.checkVisibility() && meter.getAttribute("aria-valuenow") === "80" : !meter?.checkVisibility())
      );
    },
    id,
    visible
  );

await run(async () => {
  const gm = await joinGamemaster("en", ["actionHudWorldEnabled"]);
  const player = await join(PLAYER_NAME, "", "de");
  const previous = await gm.evaluate(
    (settings) =>
      settings.map(([mod, key]) => ({
        mod,
        key,
        value: game.settings.get(mod, key),
        existed: !!game.settings.storage.get("world").getSetting(`${mod}.${key}`)
      })),
    [
      [MODULE_ID, ENABLED],
      [MODULE_ID, TIERS],
      ["core", "combatTrackerConfig"]
    ]
  );
  try {
    const ids = await createParty(gm);
    await viewScene(gm, ids.scene);
    await viewScene(player, ids.scene);
    await gm.evaluate(
      (mod, key) => game.settings.set(mod, key, game.settings.settings.get(`${mod}.${key}`).default),
      MODULE_ID,
      TIERS
    );
    await setEnabled(gm, false);

    await check("an observer's open character sheet and both token HP bars follow the world switch", async () => {
      await expectBars(player, ids.otherToken, true);
      await openSheet(player, ids.other);
      await expectSheetHp(player, ids.other, true);
      await setEnabled(gm, true);
      await expectBars(player, ids.otherToken, false);
      await expectSheetHp(player, ids.other, false);
      await setEnabled(gm, false);
      await expectBars(player, ids.otherToken, true);
      await expectSheetHp(player, ids.other, true);
      await closeSheet(player, ids.other);
      await setEnabled(gm, true);
    });

    await check(
      "the German hover label follows all five stages, including zero, while temporary HP stays high",
      async () => {
        await hover(player, ids.otherToken);
        await expectStage(player, ids.otherToken, "Unverletzt");
        for (const [hp, label] of [
          [60, "Leicht verwundet"],
          [30, "Verwundet"],
          [15, "Schwer verwundet"],
          [5, "Dem Tode nah"],
          [0, "Dem Tode nah"]
        ]) {
          await gm.evaluate(
            (id, hp) =>
              game.actors
                .get(id)
                .update({ "system.attributes.hp.value": hp })
                .then(() => true),
            ids.other,
            hp
          );
          await expectStage(player, ids.otherToken, label);
          await expectBars(player, ids.otherToken, false);
        }
        assert(!(await player.$(".my-party-glance-ring")), "Party Glance showed the observer a ring");
      }
    );

    await check("owners and GMs keep exact HP, and player-owned NPCs keep their normal token bars", async () => {
      await expectBars(gm, ids.otherToken, true);
      await expectBars(player, ids.ownToken, true);
      await expectBars(player, ids.npcToken, true);
      await hover(player, ids.ownToken);
      await expectStage(player, ids.ownToken, "");
      await expectStage(player, ids.otherToken, "");
      await player.evaluate((id) => canvas.tokens.get(id).control(), ids.ownToken);
      await player.waitForSelector(`#my-action-hud .hud-body[data-actor="Actor.${ids.own}"]`, { visible: true });
      await openSheet(player, ids.own);
      await expectSheetHp(player, ids.own, true);
      await closeSheet(player, ids.own);
      await gm.evaluate(
        (id) =>
          game.actors
            .get(id)
            .update({ "system.attributes.hp.value": 80 })
            .then(() => true),
        ids.other
      );
      await openSheet(gm, ids.other);
      await expectSheetHp(gm, ids.other, true);
      await closeSheet(gm, ids.other);
    });

    await check("a group sheet preserves the owner's HP and conceals the other member's HP", async () => {
      await openSheet(player, ids.group);
      await waitFor(
        player,
        ({ group, own, other }) => {
          const list = game.actors.get(group).sheet.element;
          const row = (id) => list.querySelector(`.member[data-uuid="Actor.${id}"]`);
          const ownMeter = row(own)?.querySelector(".hit-points");
          const otherMeter = row(other)?.querySelector(".hit-points");
          return (
            ownMeter?.checkVisibility() &&
            ownMeter.getAttribute("aria-valuenow") === "80" &&
            otherMeter &&
            !otherMeter.checkVisibility()
          );
        },
        ids
      );
      await closeSheet(player, ids.group);
    });

    await check("the combat tracker shows an HP resource only for the player's own character", async () => {
      const combatId = await gm.evaluate(async ({ scene, own, other, ownToken, otherToken }) => {
        const config = game.settings.get("core", "combatTrackerConfig");
        await game.settings.set("core", "combatTrackerConfig", { ...config, resource: "attributes.hp.value" });
        const combat = await Combat.create({ scene, active: true });
        globalThis.woundTestDocuments.push(combat);
        await combat.createEmbeddedDocuments("Combatant", [
          { tokenId: ownToken, actorId: own, sceneId: scene },
          { tokenId: otherToken, actorId: other, sceneId: scene }
        ]);
        return combat.id;
      }, ids);
      await waitFor(player, (id) => game.combats.get(id)?.combatants.size === 2, combatId);
      await player.evaluate(async (id) => {
        ui.sidebar.expand();
        ui.sidebar.changeTab("combat", "primary");
        await ui.combat.render({ force: true, combat: game.combats.get(id) });
      }, combatId);
      await waitFor(
        player,
        (own, other) => {
          const resource = (id) => {
            const member = ui.combat.viewed.combatants.find((doc) => doc.actorId === id);
            return ui.combat.element.querySelector(`[data-combatant-id="${member?.id}"] .token-resource`);
          };
          const mine = resource(own),
            theirs = resource(other);
          return mine?.checkVisibility() && mine.textContent.trim() === "80" && theirs && !theirs.checkVisibility();
        },
        ids.own,
        ids.other
      );
    });

    await check("a second bar tracking a different resource stays visible", async () => {
      await gm.evaluate(
        ({ scene, otherToken }) =>
          game.scenes
            .get(scene)
            .tokens.get(otherToken)
            .update({ "bar2.attribute": "resources.primary" })
            .then(() => true),
        ids
      );
      await waitFor(
        player,
        (id) => {
          const { bars, document } = canvas.tokens.get(id);
          return document.bar2.attribute === "resources.primary" && bars.bar2.worldVisible && !bars.bar1.worldVisible;
        },
        ids.otherToken
      );
    });

    await check("saving a threshold and custom label updates a token under the pointer", async () => {
      await hover(player, ids.otherToken);
      await expectStage(player, ids.otherToken, "Unverletzt");
      await gm.evaluate(() => game.settings.sheet.render({ force: true }).then(() => true));
      await gm.click(`#settings-config nav [data-tab="${MODULE_ID}"]`);
      await gm.locator(`#settings-config [data-key="${MODULE_ID}.${TIERS}"]`).click();
      const menu = "#my-wound-stages-config";
      await gm.waitForSelector(menu, { visible: true });
      await gm.$eval(menu, (form) => {
        form.elements.min0.value = "85";
        form.elements.label1.value = "Angeschlagen";
        form.requestSubmit();
      });
      await expectStage(player, ids.otherToken, "Angeschlagen");
      await setEnabled(gm, false);
      await expectStage(player, ids.otherToken, "");
      await expectBars(player, ids.otherToken, true);
    });
  } finally {
    await gm.evaluate(async (previous) => {
      for (const { mod, key, existed, value } of previous) {
        if (existed) await game.settings.set(mod, key, value);
        else await game.settings.storage.get("world").getSetting(`${mod}.${key}`)?.delete();
      }
      for (const doc of (globalThis.woundTestDocuments ?? []).reverse()) await doc.delete();
      delete globalThis.woundTestDocuments;
    }, previous);
  }
});
