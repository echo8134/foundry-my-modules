// Builds a scene shaped like the Rybalka cathedral (nine levels, variants on the ground floor and the tower) and
// checks the full level list, the variant controls and the variant switching from a Gamemaster and a player client.
import { assert, check, join, joinGamemaster, MODULE_ID, PLAYER_NAME, run, waitFor } from "./harness.mjs";

const SCENE = "My Modules Levels Test";
const LEVELS = [
  "Krypta",
  "Keller",
  "Erdgeschoss",
  "Turm 1",
  "Turm 2",
  "Turm 3",
  "Turm 4",
  "Turm 5",
  "Turm 6: Glockenstuhl"
];

async function buildScene(gm) {
  return gm.evaluate(
    async (moduleId, sceneName, levelNames) => {
      for (const s of game.scenes.filter((s) => s.name === sceneName)) await s.delete();
      const id = () => foundry.utils.randomID();
      const levels = levelNames.map((name, i) => ({
        _id: id(),
        name,
        sort: i,
        elevation: { bottom: (i - 2) * 20, top: (i - 1) * 20 }
      }));
      const [, , ground, ...tower] = levels.map((l) => l._id);
      levels[2].visibility = { levels: tower.slice(0, 4) };
      const variant = (name) => ({ flags: { [moduleId]: { variant: name } } });
      const tile = (name, levelId, flag) => ({
        name,
        texture: { src: "ui/parchment.jpg" },
        x: 100,
        y: 100,
        width: 400,
        height: 300,
        levels: [levelId],
        ...(flag ? variant(flag) : {})
      });
      const scene = await Scene.create(
        {
          name: sceneName,
          width: 1200,
          height: 900,
          padding: 0,
          tokenVision: false,
          initialLevel: ground,
          levels,
          tiles: [
            tile("Ground", ground),
            tile("Ground Feast", ground, "Fest"),
            tile("Ground Night", ground, "Nacht"),
            tile("Ground Burning", ground, "Brand"),
            tile("Ground Ruined", ground, "Ruine"),
            ...tower.map((levelId, i) => tile(`Tower ${i + 1} Burning`, levelId, "Brand"))
          ],
          lights: [
            { x: 300, y: 300, levels: [ground], config: { dim: 10, bright: 5 }, ...variant("Brand") },
            { x: 600, y: 300, levels: [ground], config: { dim: 10, bright: 5 }, ...variant("Tag") }
          ],
          walls: [
            { c: [100, 500, 600, 500], levels: [ground], ...variant("Ruine") },
            { c: [100, 600, 600, 600], levels: [ground], ...variant(["Tag", "Fest", "Nacht", "Brand"]) }
          ],
          flags: { [moduleId]: { defaultName: "Tag" } }
        },
        { keepId: true }
      );
      await scene.activate();
      return { sceneId: scene.id, ground, tower };
    },
    MODULE_ID,
    SCENE,
    LEVELS
  );
}

// The state of every variant-bound document: alpha for tiles, hidden for lights, the sight restriction for walls.
const documentState = (page, sceneId) =>
  page.evaluate(
    (id, moduleId) => {
      const scene = game.scenes.get(id);
      const state = {};
      for (const t of scene.tiles) if (t.getFlag(moduleId, "variant")) state[t.name] = t.alpha;
      const label = (doc) => [doc.getFlag(moduleId, "variant")].flat().join("+");
      for (const l of scene.lights) state[`light ${label(l)}`] = l.hidden ? 0 : 1;
      for (const w of scene.walls) state[`wall ${label(w)}`] = w.sight === 0 ? 0 : 1;
      return state;
    },
    sceneId,
    MODULE_ID
  );

const shown = (state) =>
  Object.entries(state)
    .filter(([, v]) => v === 1)
    .map(([k]) => k)
    .sort();

const setClientSetting = (page, key, value) =>
  page.evaluate((m, k, v) => game.settings.set(m, k, v), MODULE_ID, key, value);

const clickVariant = (page, levelId, selector, shift = false) =>
  page.evaluate(
    (id, sel, shiftKey) => {
      const row = document.querySelector(`#scene-navigation-levels .scene-level[data-level-id="${id}"]`);
      const button = row?.closest(".level-row")?.querySelector(sel);
      if (!button) throw new Error(`no ${sel} at level ${id}`);
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey }));
    },
    levelId,
    selector,
    shift
  );

const optionSelector = (name) => `.my-variant-option[data-variant="${name}"]`;
const BASE_ONLY = ["light Tag", "wall Tag+Fest+Nacht+Brand"];
const sameList = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

// Polls until exactly the expected variant documents are on: a sync writes one document type after the other.
async function expectShown(page, sceneId, expected) {
  let on = [];
  for (let i = 0; i < 40; i++) {
    on = shown(await documentState(page, sceneId));
    if (sameList(on, expected)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`on: ${on.join(", ")}; expected: ${[...expected].sort().join(", ")}`);
}

await run(async () => {
  const gm = await joinGamemaster("en", ["levelsEnabled"]);
  const { sceneId, ground, tower } = await buildScene(gm);
  await waitFor(gm, (id) => canvas.scene?.id === id, sceneId);

  await check(
    "on load the active GM switches every variant but the base state off and saves what it switched",
    async () => {
      await expectShown(gm, sceneId, BASE_ONLY);
      const restore = await gm.evaluate(
        (id, m) => game.scenes.get(id).walls.contents[0].getFlag(m, "restore"),
        sceneId,
        MODULE_ID
      );
      assert(restore?.sight > 0, `wall restore flag is ${JSON.stringify(restore)}`);
    }
  );

  await check("initiative adds only the viewed floor's active tokens and keeps each distinct guard", async () => {
    const result = await gm.evaluate(
      async (moduleId, floors) => {
        const scene = canvas.scene;
        const actor = await Actor.create({ name: "Tower guard", type: "npc" });
        const combat = await Combat.create({ scene: scene.id, active: true });
        const guard = (name, level, elevation) => ({ name, level, elevation, actorLink: true, actorId: actor.id });
        const tokens = await scene.createEmbeddedDocuments("Token", [
          ...floors.map((level, i) => guard(`Floor ${i}`, level, i * 20)),
          { ...guard("Ambush", floors[0], 0), hidden: true },
          { ...guard("Night guard", floors[0], 0), flags: { [moduleId]: { variant: "Nacht" } } }
        ]);
        try {
          const loaded = actor.getActiveTokens().length;
          await tokens[0].toggleCombatant({ active: true, combat });
          await actor.rollInitiative({ createCombatants: true });
          const names = () => combat.combatants.map((c) => c.token.name);
          const groundRoster = names();
          await scene.view({ level: floors[1] });
          await TokenDocument.implementation.createCombatants(tokens, { combat });
          return { loaded, groundRoster, towerRoster: names() };
        } finally {
          await scene.view({ level: floors[0] });
          await combat.delete();
          await scene.deleteEmbeddedDocuments(
            "Token",
            tokens.map((token) => token.id)
          );
          await actor.delete();
        }
      },
      MODULE_ID,
      [ground, ...tower.slice(0, 4)]
    );
    assert(result.loaded === 7, JSON.stringify(result));
    assert(sameList(result.groundRoster, ["Floor 0", "Ambush"]), JSON.stringify(result));
    assert(sameList(result.towerRoster, ["Floor 0", "Ambush", "Floor 1"]), JSON.stringify(result));
  });

  await check("the default list scrolls, the full list shows all nine levels without scrolling", async () => {
    const measure = () =>
      gm.evaluate(() => {
        const menu = document.querySelector("#scene-navigation-levels");
        return { rows: menu.querySelectorAll(".level-row").length, scrolls: menu.scrollHeight > menu.clientHeight + 1 };
      });
    await setClientSetting(gm, "variantStyle", "arrows");
    await setClientSetting(gm, "fullLevelList", false);
    await waitFor(gm, () => !document.querySelector("#scene-navigation-levels.my-full-level-list"));
    const before = await measure();
    assert(before.rows === 9 && before.scrolls, `default list: ${JSON.stringify(before)}`);
    await setClientSetting(gm, "fullLevelList", true);
    await waitFor(gm, () => document.querySelector("#scene-navigation-levels.my-full-level-list"));
    const after = await measure();
    assert(after.rows === 9 && !after.scrolls, `full list: ${JSON.stringify(after)}`);
  });

  await check("the dropdown shows the viewed level and folds the list out and in", async () => {
    const state = () =>
      gm.evaluate(() => {
        const toggle = document.querySelector("#scene-navigation .my-level-dropdown");
        const menu = document.querySelector("#scene-navigation-levels");
        return { label: toggle?.textContent.trim(), listShown: menu.offsetParent !== null };
      });
    const clickToggle = () =>
      gm.evaluate(() =>
        document
          .querySelector("#scene-navigation .my-level-dropdown .scene-level")
          .dispatchEvent(new MouseEvent("click", { bubbles: true }))
      );
    await setClientSetting(gm, "levelDropdownOpen", false);
    await setClientSetting(gm, "levelDropdown", true);
    await waitFor(gm, () => document.querySelector("#scene-navigation .my-level-dropdown"));
    const closed = await state();
    assert(closed.label === "Erdgeschoss" && !closed.listShown, `closed: ${JSON.stringify(closed)}`);
    await clickToggle();
    await waitFor(gm, () => document.querySelector("#scene-navigation-levels")?.offsetParent !== null);
    await clickToggle();
    await waitFor(gm, () => document.querySelector("#scene-navigation-levels")?.offsetParent === null);
    await setClientSetting(gm, "levelDropdown", false);
    await waitFor(gm, () => !document.querySelector("#scene-navigation .my-level-dropdown"));
  });

  await check("the API lists the variants of each level", async () => {
    const variants = await gm.evaluate(
      (id, m) => game.modules.get(m).api.getVariants(game.scenes.get(id)),
      sceneId,
      MODULE_ID
    );
    const byLevel = Object.fromEntries(variants.map((v) => [v.levelId, v.variants.join("/")]));
    assert(byLevel[ground] === "Tag/Fest/Nacht/Brand/Ruine", `ground: ${byLevel[ground]}`);
    for (const id of tower) assert(byLevel[id] === "Tag/Brand", `tower level ${id}: ${byLevel[id]}`);
    assert(variants.length === 7, `${variants.length} levels with variants`);
  });

  await check("the arrows step the ground floor from Tag to Fest, shown as ◀ Fest ▶", async () => {
    await clickVariant(gm, ground, ".my-variant-step:last-child");
    const labelAt = (id) =>
      document
        .querySelector(`#scene-navigation-levels .scene-level[data-level-id="${id}"]`)
        ?.closest(".level-row")
        ?.querySelector(".my-variant-name")?.textContent;
    await waitFor(gm, `(${labelAt})("${ground}") === "Fest"`);
    const label = await gm.evaluate(labelAt, ground);
    assert(label === "Fest", `ground label is ${label}`);
    await expectShown(gm, sceneId, ["Ground Feast", "wall Tag+Fest+Nacht+Brand"]);
  });

  await check("in the tree, Brand switches only the ground floor, shift-click every level that has it", async () => {
    await setClientSetting(gm, "variantStyle", "tree");
    await waitFor(gm, () => document.querySelector(".my-variant-tree"));
    await clickVariant(gm, ground, optionSelector("Brand"));
    await expectShown(gm, sceneId, ["Ground Burning", "light Brand", "wall Tag+Fest+Nacht+Brand"]);
    await clickVariant(gm, ground, optionSelector("Brand"), true);
    await expectShown(gm, sceneId, [
      "Ground Burning",
      ...tower.map((_, i) => `Tower ${i + 1} Burning`),
      "light Brand",
      "wall Tag+Fest+Nacht+Brand"
    ]);
  });

  await check("a click on Tag at Turm 1 resets only that level", async () => {
    await clickVariant(gm, tower[0], optionSelector("Tag"));
    await expectShown(gm, sceneId, [
      "Ground Burning",
      ...tower.slice(1).map((_, i) => `Tower ${i + 2} Burning`),
      "light Brand",
      "wall Tag+Fest+Nacht+Brand"
    ]);
  });

  await check("Ruine swaps the church walls for its own and shift-click on Tag resets every level", async () => {
    await clickVariant(gm, ground, optionSelector("Ruine"));
    await expectShown(gm, sceneId, [
      "Ground Ruined",
      "wall Ruine",
      ...tower.slice(1).map((_, i) => `Tower ${i + 2} Burning`)
    ]);
    await clickVariant(gm, ground, optionSelector("Tag"), true);
    await expectShown(gm, sceneId, BASE_ONLY);
    const active = await gm.evaluate((id, m) => game.scenes.get(id).getFlag(m, "active"), sceneId, MODULE_ID);
    assert(Object.keys(active ?? {}).length === 0, `active is ${JSON.stringify(active)}`);
  });

  await check("a second sync writes nothing", async () => {
    const writes = await gm.evaluate(async (id) => {
      let count = 0;
      const hook = Hooks.on("preUpdateTile", () => {
        count++;
      });
      const scene = game.scenes.get(id);
      await scene.update({ "flags.foundry-my-modules.active": _replace({}) });
      await new Promise((r) => setTimeout(r, 500));
      Hooks.off("preUpdateTile", hook);
      return count;
    }, sceneId);
    assert(writes === 0, `${writes} tile writes`);
  });

  const player = await join(PLAYER_NAME);
  await check("a player sees the full level list but no variant controls", async () => {
    await setClientSetting(player, "fullLevelList", true);
    await waitFor(player, () => document.querySelector("#scene-navigation-levels .level-row"));
    const seen = await player.evaluate(() => ({
      rows: document.querySelectorAll("#scene-navigation-levels .level-row").length,
      controls: document.querySelectorAll(".my-variant").length
    }));
    assert(seen.rows === 9, `player sees ${seen.rows} levels`);
    assert(seen.controls === 0, `player sees ${seen.controls} variant controls`);
  });

  await player.evaluate(
    (id, moduleId) => {
      const scene = game.scenes.get(id);
      globalThis.variantTokenLeaks = [];
      // Record every state delivered to the player, including those between two awaited writes on the GM.
      for (const event of ["createToken", "updateToken", "updateScene"]) {
        Hooks.on(event, (doc) => {
          if (doc !== scene && doc.parent !== scene) return;
          const active = scene.getFlag(moduleId, "active") ?? {};
          for (const token of scene.tokens) {
            const variant = token.getFlag(moduleId, "variant");
            const on = active[token.level] ?? "Tag";
            if (variant && ![variant].flat().includes(on) && !token._source.hidden) {
              variantTokenLeaks.push(`${event}: ${token.name} visible during ${on}`);
            }
          }
        });
      }
    },
    sceneId,
    MODULE_ID
  );

  const switchGround = (name) =>
    gm.evaluate(
      (id, levelId, m, variant) => game.modules.get(m).api.setVariant(game.scenes.get(id), levelId, variant),
      sceneId,
      ground,
      MODULE_ID,
      name
    );
  const expectTokens = async (...visible) => {
    await waitFor(
      player,
      (id, names) => {
        const tokens = game.scenes.get(id).tokens;
        return tokens.size === 8 && tokens.every((t) => t.hidden === !names.includes(t.name));
      },
      sceneId,
      visible
    );
    const leaks = await player.evaluate(() => variantTokenLeaks);
    assert(leaks.length === 0, leaks.join("\n"));
  };

  await check("late tokens arrive in their active state on the player client", async () => {
    await gm.evaluate(
      async (id, moduleId, ground, tower) => {
        const token = (name, level, variant, hidden = false) => ({
          name,
          level,
          hidden,
          x: 400,
          y: 400,
          elevation: level === ground ? 0 : 20,
          flags: variant ? { [moduleId]: { variant } } : {}
        });
        await game.scenes
          .get(id)
          .createEmbeddedDocuments("Token", [
            token("Day guard", ground, "Tag"),
            token("Guest", ground, ["Fest", "Wache"]),
            token("Ambush", ground, "Fest", true),
            token("Scout", ground, "Fest", true),
            token("Lookout", ground, "Fest"),
            token("Bell ringer", tower, "Tag"),
            token("Resident", ground),
            token("Secret", ground, null, true)
          ]);
      },
      sceneId,
      MODULE_ID,
      ground,
      tower[0]
    );
    await expectTokens("Day guard", "Bell ringer", "Resident");
  });

  await check("ground-floor variants switch without exposing inactive tokens or a GM-hidden ambush", async () => {
    await switchGround("Fest");
    await expectTokens("Guest", "Lookout", "Bell ringer", "Resident");
    await waitFor(player, (id) => game.scenes.get(id).tokens.getName("Guest").object?.isVisible, sceneId);
    await switchGround("Tag");
    await expectTokens("Day guard", "Bell ringer", "Resident");
  });

  await check("manual visibility edits while off take effect when the token's variant returns", async () => {
    await waitFor(gm, () => canvas.ready && canvas.tokens.placeables.some((token) => token.name === "Lookout"));
    await gm.evaluate(async (id) => {
      await game.scenes.get(id).tokens.getName("Scout").update({ hidden: false });
    }, sceneId);
    await switchGround("Fest");
    await gm.evaluate(async (id) => {
      const tokens = game.scenes.get(id).tokens;
      const lookout = tokens.getName("Lookout").object;
      lookout.control();
      await canvas.hud.token.bind(lookout);
    }, sceneId);
    await gm.locator('#token-hud [data-action="visibility"]').click();
    await waitFor(gm, () => document.querySelector('#token-hud [data-action="visibility"].active'));
    await switchGround("Tag");
    await switchGround("Fest");
    await expectTokens("Guest", "Scout", "Bell ringer", "Resident");
  });

  await check("a token can supply a variant by itself and removing its flag restores the GM's choice", async () => {
    await switchGround("Wache");
    await expectTokens("Guest", "Bell ringer", "Resident");
    await gm.evaluate(
      async (id, moduleId) => {
        const tokens = game.scenes.get(id).tokens;
        await tokens.getName("Scout").unsetFlag(moduleId, "variant");
        await tokens.getName("Lookout").unsetFlag(moduleId, "variant");
      },
      sceneId,
      MODULE_ID
    );
    await expectTokens("Guest", "Scout", "Bell ringer", "Resident");
  });

  await check("scene updates apply token edits and a level switch together", async () => {
    await gm.evaluate(
      async (id, m) => {
        const scene = game.scenes.get(id);
        await scene.update({
          tokens: [
            { _id: scene.tokens.getName("Ambush").id, hidden: false },
            { _id: scene.tokens.getName("Scout").id, flags: { [m]: { variant: "Brand" } } }
          ]
        });
      },
      sceneId,
      MODULE_ID
    );
    await expectTokens("Guest", "Bell ringer", "Resident");
    await gm.evaluate(
      async (id, m, level) => {
        const scene = game.scenes.get(id);
        await scene.update({
          flags: { [m]: { active: { [level]: "Fest" } } },
          tokens: [{ _id: scene.tokens.getName("Scout").id, flags: { [m]: { variant: "Fest" } } }]
        });
      },
      sceneId,
      MODULE_ID,
      ground
    );
    await expectTokens("Guest", "Ambush", "Scout", "Bell ringer", "Resident");
  });

  await check(
    "the first player view of an older scene hides its inactive tokens before GM synchronization",
    async () => {
      const legacy = await gm.evaluate(async (m) => {
        const scene = await Scene.create(
          {
            name: "Variant tokens before synchronization",
            tokenVision: false,
            ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
            tokens: [{ name: "Guest", flags: { [m]: { variant: "Fest" } } }, { name: "Resident" }]
          },
          { noHook: true }
        );
        return scene.id;
      }, MODULE_ID);
      try {
        await waitFor(player, (id) => game.scenes.has(id), legacy);
        await waitFor(player, () => canvas.ready && !canvas.loading);
        const firstDraw = await player.evaluate(async (id) => {
          const scene = game.scenes.get(id);
          const drawn = [];
          const hook = Hooks.on("drawToken", (token) => {
            if (token.scene === scene)
              drawn.push({ name: token.name, hidden: token.document.hidden, source: token.document._source.hidden });
          });
          try {
            await scene.view();
            return drawn;
          } finally {
            Hooks.off("drawToken", hook);
          }
        }, legacy);
        assert(
          firstDraw.length === 2 &&
            firstDraw.every((token) => token.hidden === (token.name === "Guest") && !token.source),
          JSON.stringify(firstDraw)
        );
        await gm.evaluate(
          async (id, m) => {
            const scene = game.scenes.get(id);
            await game.modules.get(m).api.setVariant(scene, scene.levels.contents[0].id, "Fest");
          },
          legacy,
          MODULE_ID
        );
        await waitFor(player, (id) => game.scenes.get(id).tokens.getName("Guest").object?.mesh?.visible, legacy);
      } finally {
        await gm.evaluate((id) => game.scenes.get(id).delete(), legacy);
      }
    }
  );
});
