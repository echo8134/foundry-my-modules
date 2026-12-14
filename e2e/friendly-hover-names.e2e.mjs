import { assert, check, join, joinGamemaster, MODULE_ID, PLAYER_NAME, run, waitFor } from "./harness.mjs";

const setting = "friendlyHoverNames";

async function hover(page, id) {
  const { x, y } = await page.evaluate(async (id) => {
    await foundry.canvas.animation.CanvasAnimation.getAnimation("canvas.animatePan")?.promise;
    const point = canvas.clientCoordinatesFromCanvas(canvas.tokens.get(id).center);
    if (document.elementFromPoint(point.x, point.y) !== canvas.app.view) throw new Error("Token is obscured");
    return point;
  }, id);
  await page.mouse.move(x - 70, y);
  await page.mouse.move(x, y);
  await waitFor(page, (id) => canvas.tokens.get(id)?.hover, id);
}

const expectNameplate = (page, id, visible) =>
  waitFor(
    page,
    (id, visible) => {
      const token = canvas.tokens.get(id);
      return (
        token?.nameplate &&
        !token.renderFlags.has("refreshState") &&
        token.nameplate.visible === visible &&
        token.nameplate.text === token.document.name
      );
    },
    id,
    visible
  );

await run(async () => {
  const gm = await joinGamemaster("en", ["namesEnabled"]);
  const original = await gm.evaluate(
    (m, key) => ({
      enabled: game.settings.get(m, key),
      format: game.settings.get(m, "tokenNameFormat"),
      scene: game.scenes.active?.id
    }),
    MODULE_ID,
    setting
  );
  const enable = (value) => gm.evaluate((m, key, v) => game.settings.set(m, key, v), MODULE_ID, setting, value);
  let sceneId, actorId, tableId;
  try {
    await enable(false);
    await gm.evaluate((m) => game.settings.set(m, "tokenNameFormat", "{name}"), MODULE_ID);
    tableId = await gm.evaluate(async () => {
      const table = await RollTable.create({
        name: "Hover test names",
        formula: "1d1",
        results: [{ type: "text", name: "Mira", range: [1, 1], weight: 1 }]
      });
      return table.id;
    });
    actorId = await gm.evaluate(
      async (m, id) => {
        const actor = await Actor.create({
          name: "Hover test villager",
          type: "npc",
          prototypeToken: { actorLink: false, displayName: CONST.TOKEN_DISPLAY_MODES.NONE },
          flags: { [m]: { randomName: { tables: [game.tables.get(id).uuid] } } }
        });
        return actor.id;
      },
      MODULE_ID,
      tableId
    );
    sceneId = await gm.evaluate(async () => {
      const scene = await Scene.create({
        name: "Friendly hover names test",
        width: 1400,
        height: 1000,
        padding: 0,
        tokenVision: false,
        initial: { x: 650, y: 450, scale: 1 }
      });
      await scene.activate();
      return scene.id;
    });
    const createToken = (x, y, disposition, extra) =>
      gm.evaluate(
        async (sceneId, actorId, x, y, disposition, extra) => {
          const scene = game.scenes.get(sceneId);
          const actor = game.actors.get(actorId);
          const token = await actor.getTokenDocument(
            { x, y, disposition: CONST.TOKEN_DISPOSITIONS[disposition], ...extra },
            { parent: scene }
          );
          const [created] = await scene.createEmbeddedDocuments("Token", [token.toObject()]);
          return created.id;
        },
        sceneId,
        actorId,
        x,
        y,
        disposition,
        extra
      );
    const friendly = await createToken(400, 300, "FRIENDLY", { name: "Mayor" });
    const neutral = await createToken(550, 300, "NEUTRAL", { name: "Stranger" });
    const hostile = await createToken(700, 300, "HOSTILE", { name: "Bandit" });
    const secret = await createToken(400, 500, "SECRET", { name: "Undercover" });
    const always = await gm.evaluate(() => CONST.TOKEN_DISPLAY_MODES.ALWAYS);
    const herald = await createToken(550, 500, "FRIENDLY", { name: "Herald", displayName: always });
    const player = await join(PLAYER_NAME);
    await player.evaluate(() => game.user.sheet.close({ animate: false }));
    await player.bringToFront();
    await waitFor(player, (id) => canvas.scene.id === id && canvas.tokens.placeables.length === 5, sceneId);

    await check("enabling the world setting reveals an existing friendly NPC under the player's pointer", async () => {
      await hover(player, friendly);
      await expectNameplate(player, friendly, false);
      await enable(true);
      await expectNameplate(player, friendly, true);
      await hover(player, neutral);
      await expectNameplate(player, friendly, false);
      await expectNameplate(player, neutral, false);
      await hover(player, hostile);
      await expectNameplate(player, hostile, false);
      await expectNameplate(player, secret, false);
      await expectNameplate(player, herald, true);
    });

    await check("a newly placed villager shows its drawn name and loses it when it turns hostile", async () => {
      const villager = await createToken(700, 500, "FRIENDLY");
      await waitFor(player, (id) => canvas.tokens.get(id)?.nameplate, villager);
      await hover(player, villager);
      await expectNameplate(player, villager, true);
      const drawn = await player.evaluate((id) => canvas.tokens.get(id).nameplate.text, villager);
      assert(drawn === "Mira", `Expected a name from the table, got ${drawn}`);
      await gm.evaluate(
        (id) => canvas.scene.tokens.get(id).update({ disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE }),
        villager
      );
      await expectNameplate(player, villager, false);
      await gm.evaluate(
        (id) => canvas.scene.tokens.get(id).update({ disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY }),
        villager
      );
      await expectNameplate(player, villager, true);
    });

    await check("the GM can keep Never for one friendly token in its configuration", async () => {
      const field = `input[name="flags.${MODULE_ID}.friendlyHoverNameOverride"]`;
      await gm.evaluate((id) => canvas.scene.tokens.get(id).sheet.render({ force: true }), friendly);
      await gm.waitForSelector(field);
      await gm.$eval(field, (checkbox) => {
        checkbox.click();
        checkbox.form.requestSubmit();
      });
      await gm.waitForSelector(field, { hidden: true });
      await hover(player, friendly);
      await expectNameplate(player, friendly, false);
      await gm.evaluate((id) => canvas.scene.tokens.get(id).sheet.render({ force: true }), friendly);
      await gm.waitForSelector(field);
      await gm.$eval(field, (checkbox) => {
        if (!checkbox.checked) throw new Error("Missing token override");
        checkbox.click();
        checkbox.form.requestSubmit();
      });
      await expectNameplate(player, friendly, true);
    });

    await check("giving a player ownership and disabling the feature each restore the configured display", async () => {
      await hover(player, friendly);
      await expectNameplate(player, friendly, true);
      const changeOwnership = (level) =>
        gm.evaluate(
          (id, playerName, level) =>
            game.actors.get(id).update({
              [`ownership.${game.users.getName(playerName).id}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS[level]
            }),
          actorId,
          PLAYER_NAME,
          level
        );
      await changeOwnership("OWNER");
      await waitFor(player, (id) => canvas.tokens.get(id)?.actor.hasPlayerOwner, friendly);
      await hover(player, friendly);
      await expectNameplate(player, friendly, false);
      await changeOwnership("NONE");
      await waitFor(
        player,
        (id) => canvas.tokens.get(id)?.nameplate && !canvas.tokens.get(id).actor.hasPlayerOwner,
        friendly
      );
      await hover(player, friendly);
      await expectNameplate(player, friendly, true);
      await enable(false);
      await expectNameplate(player, friendly, false);
      await expectNameplate(player, herald, true);
    });

    await check("a GM's display edit back to Never survives enabling automatic names again", async () => {
      await gm.evaluate(
        (id) => canvas.scene.tokens.get(id).update({ displayName: CONST.TOKEN_DISPLAY_MODES.NONE }),
        herald
      );
      await hover(player, herald);
      await expectNameplate(player, herald, false);
      await enable(true);
      await waitFor(player, (m, key) => game.settings.get(m, key), MODULE_ID, setting);
      await expectNameplate(player, herald, false);
      await hover(player, friendly);
      await expectNameplate(player, friendly, true);
    });
  } finally {
    await enable(original.enabled);
    await gm.evaluate((m, format) => game.settings.set(m, "tokenNameFormat", format), MODULE_ID, original.format);
    await gm.evaluate(
      async (original, scene, actor, table) => {
        await game.scenes.get(original)?.activate();
        await game.scenes.get(scene)?.delete();
        await game.actors.get(actor)?.delete();
        await game.tables.get(table)?.delete();
      },
      original.scene,
      sceneId,
      actorId,
      tableId
    );
  }
});
