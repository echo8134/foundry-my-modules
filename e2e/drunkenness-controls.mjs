import { assert, check, MODULE_ID, waitFor } from "./harness.mjs";

const GROUP = '#scene-controls-layers button[data-control="table-tools"]';
const ALCOHOL = '#scene-controls-tools button[data-tool="alcohol"]';
export const HUD = "#my-action-hud .my-drunkenness";

export async function checkAlcoholToggle(player, gm, actorId) {
  await check("Table Tools toggles the player's strip and remembers it after reload", async () => {
    await player.bringToFront();
    const hudActor = `#my-action-hud [data-actor="Actor.${actorId}"] .hud-bar`;
    await player.waitForSelector(hudActor, { visible: true });
    const setting = await player.evaluate((id) => {
      const { default: initial, scope } = game.settings.settings.get(`${id}.showAlcoholHud`);
      return { initial, scope };
    }, MODULE_ID);
    assert(setting.initial === false && setting.scope === "user", "the strip must default off for each user");
    assert(!(await player.$(HUD)), "strip visible before opting in");
    const gmChoice = await gm.evaluate((id) => game.settings.get(id, "showAlcoholHud"), MODULE_ID);

    await player.locator(GROUP).click();
    for (const visible of [true, false, true]) {
      await player.locator(ALCOHOL).click();
      await player.waitForSelector(HUD, visible ? { visible: true } : { hidden: true });
    }
    assert(
      (await gm.evaluate((id) => game.settings.get(id, "showAlcoholHud"), MODULE_ID)) === gmChoice,
      "toggling the player's strip changed the GM's choice"
    );
    await player.reload({ waitUntil: "domcontentloaded" });
    await player.waitForFunction(() => globalThis.game?.ready && globalThis.canvas?.ready && !canvas.loading, {
      timeout: 180000
    });
    await player.waitForSelector(hudActor, { visible: true });
    await player.waitForSelector(HUD, { visible: true });
  });
}

export async function checkDrinkDesigns(player, sheet) {
  await check(
    "the open bottle drawer and the HUD share the personal HUD design and follow both native palettes",
    async () => {
      const surfaces = [sheet, HUD];
      await player.evaluate((id) => game.settings.set(id, "actionHudDesign", "menu"), MODULE_ID);
      for (const row of surfaces) await player.waitForSelector(`${row}.menu-design`, { visible: true });
      const colors = [];
      for (const theme of ["dark", "light"]) {
        await player.evaluate((theme) => {
          const config = game.settings.get("core", "uiConfig");
          game.configureUI({ ...config, colorScheme: { applications: theme, interface: theme } });
        }, theme);
        await player.waitForSelector(`#interface.theme-${theme}`);
        colors.push(
          await player.evaluate(
            (selectors) => selectors.map((s) => getComputedStyle(document.querySelector(s)).color),
            surfaces
          )
        );
      }
      assert(
        colors[0].every((dark, index) => dark !== colors[1][index]),
        `dark/light text colors in drawer and HUD: ${JSON.stringify(colors)}`
      );
      await player.evaluate(() => game.configureUI(game.settings.get("core", "uiConfig")));
      await player.evaluate((id) => game.settings.set(id, "actionHudDesign", "wood"), MODULE_ID);
      for (const row of surfaces) await player.waitForSelector(`${row}:not(.menu-design)`, { visible: true });
    }
  );
}

export async function checkCapacity(page, selectors, filled, expected) {
  for (const selector of selectors) {
    await waitFor(
      page,
      (selector, filled, expected) => {
        const row = document.querySelector(selector);
        return (
          row?.querySelectorAll(".drink-cup").length === 2 &&
          row.querySelectorAll(".drink-cup.filled").length === filled &&
          row.querySelector(".drink-limit").textContent.trim() === expected
        );
      },
      selector,
      filled,
      expected
    );
  }
}
