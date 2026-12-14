import { assert, MODULE_ID, waitFor } from "./harness.mjs";

export async function checkQuestDesign(gm, player, row, sheet) {
  const log = "#my-quest-log";
  const tracker = "#my-quest-tracker";
  const board = `${log} .window-content`;
  const select = '#my-questLog-config select[name="questLogDesign"]';
  const surfaces = [
    [board, "board.webp"],
    [`${row} .quest-link`, "note.webp"],
    [row, "nail.webp", "::before"],
    [`${log} .quest-tabs button:not(.active)`, "note.webp"],
    [`${log} [data-action=toggleTracker]`, "note.webp"],
    [`${sheet} .window-content`, "parchment.webp"],
    [`${tracker} .window-header`, "board.webp"],
    [`${tracker} .window-content`, "parchment.webp"]
  ];
  async function checkTextures(wood) {
    for (const [selector, texture, pseudo] of surfaces) {
      const visibleTexture = await player.$eval(
        selector,
        (el, pseudo, texture) => {
          const style = getComputedStyle(el, pseudo);
          return (!pseudo || style.content !== "none") && style.backgroundImage.includes(texture);
        },
        pseudo,
        texture
      );
      assert(visibleTexture === wood, `${selector}${pseudo ?? ""} ${wood ? "lost" : "retained"} ${texture}`);
    }
  }

  await player.$eval(`${row} [data-action=openQuest]`, (button) => button.click());
  await player.waitForSelector(`${sheet} .quest-title`, { visible: true });
  await player.$eval(`${log} [data-action=toggleTracker]`, (button) => button.click());
  await player.waitForSelector(`${tracker} [data-action=toggleObjectives]`, { visible: true });
  await checkTextures(true);
  await gm.evaluate((id) => game.settings.set(id, "questLogDesign", "wood"), MODULE_ID);
  await player.evaluate(() => game.settings.sheet.render({ force: true }));
  await player.locator(`#settings-config nav [data-tab="${MODULE_ID}"]`).click();
  await player.locator(`#settings-config [data-key="${MODULE_ID}.questLog"]`).click();
  await player.waitForSelector(select, { visible: true });
  assert((await player.$eval(select, (field) => field.value)) === "wood", "expected the wood default");
  await player.select(select, "menu");
  await player.locator("#my-questLog-config button[type=submit]").click();
  await player.waitForSelector("#my-questLog-config", { hidden: true });
  await player.evaluate(() => game.settings.sheet.close());
  await player.waitForSelector("#settings-config", { hidden: true });
  await checkTextures(false);
  assert(await player.$eval(row, (el) => getComputedStyle(el).transform === "none"), "tilted menu card");
  assert(
    await gm.$eval(board, (el) => getComputedStyle(el).backgroundImage.includes("board.webp")),
    "the player's design changed the GM's board"
  );

  const text = [`${row} .quest-name`, `${sheet} .quest-title`, `${tracker} [data-action=toggleObjectives]`];
  await player.bringToFront();
  await player.mouse.move(0, 0);
  for (const applications of ["dark", "light"]) {
    const native = await player.evaluate((theme) => {
      const config = game.settings.get("core", "uiConfig");
      game.configureUI({ ...config, colorScheme: { ...config.colorScheme, applications: theme } });
      const button = document.createElement("button");
      const title = document.createElement("h1");
      document.querySelector("#my-quest-log .window-content").append(button, title);
      const colors = [button, title, button].map((el) => getComputedStyle(el).color);
      button.remove();
      title.remove();
      return colors;
    }, applications);
    await waitFor(
      player,
      (selectors, colors) => selectors.every((s, i) => getComputedStyle(document.querySelector(s)).color === colors[i]),
      text,
      native
    );
  }

  await player.reload({ waitUntil: "domcontentloaded" });
  await player.waitForFunction(() => globalThis.game?.ready && globalThis.canvas?.ready, { timeout: 180000 });
  await player.evaluate(() => game.user.sheet.close({ animate: false }));
  await player.locator("#scene-controls-layers button[data-control=quests]").click();
  await player.waitForSelector(row, { visible: true });
  assert(
    !(await player.$eval(board, (el) => getComputedStyle(el).backgroundImage.includes("board.webp"))),
    "the menu design was lost on reload"
  );
}
