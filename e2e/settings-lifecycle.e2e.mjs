import {
  assert,
  browserErrors,
  check,
  join,
  joinGamemaster,
  MODULE_ID,
  PLAYER_NAME,
  run,
  waitFor
} from "./harness.mjs";

const stage = process.argv[2];
const tab = `#settings-config .tab[data-tab="${MODULE_ID}"]`;
const legacy = {
  questFolder: "Old Quests",
  soundboardPlaylist: "Old Playlist",
  xCard: false,
  showDeathSaveCounters: true,
  woundStagesEnabled: true,
  friendlyHoverNames: true
};
const upgraded = {
  ...legacy,
  actionHudWorldEnabled: true,
  partyGlanceEnabled: true,
  bribeBoxEnabled: true,
  soundboardEnabled: true,
  safetyEnabled: true,
  deathSavesEnabled: true,
  questLogEnabled: true,
  levelsEnabled: true,
  namesEnabled: true,
  hotbarEnabled: true,
  diceTrayEnabled: true,
  cursorsEnabled: true,
  tilesEnabled: true,
  harvestingEnabled: true,
  healerKitEnabled: true,
  drunkenness: false
};
const changes = {
  bribeBoxEnabled: false,
  safetyEnabled: false,
  actionHudWorldEnabled: false,
  questFolder: "New Quests"
};

async function expectSettings(page, expected) {
  const values = await page.evaluate(
    (id, keys) => Object.fromEntries(keys.map((key) => [key, game.settings.get(id, key)])),
    MODULE_ID,
    Object.keys(expected)
  );
  for (const [key, value] of Object.entries(expected))
    assert(values[key] === value, `${key}: expected ${value}, got ${values[key]}`);
}

async function save(page, settings) {
  await page.evaluate(
    async (id, values) => {
      for (const [key, value] of Object.entries(values)) await game.settings.set(id, key, value);
    },
    MODULE_ID,
    settings
  );
}

async function openSettings(page) {
  await page.evaluate(async () => {
    await game.user.sheet.close({ animate: false });
    await game.settings.sheet.render({ force: true });
  });
  await page.locator(`#settings-config nav [data-tab="${MODULE_ID}"]`).click();
  await page.waitForSelector(tab, { visible: true });
}

async function checkFresh(page) {
  const visible = await page.evaluate((id) => {
    const switches = [...game.settings.settings.values()].filter((s) => s.namespace === id && s.config);
    return {
      switches: switches.length,
      active: switches
        .filter((s) => s.type !== Boolean || s.scope !== "world" || game.settings.get(id, s.key))
        .map((s) => s.key),
      messages: game.messages.filter((message) => !message.getFlag("core", "nue")).length,
      controls: ["quests", "safety", "table-tools"].filter((key) => ui.controls.controls[key]),
      tools: ["myMacroHotbar", "myHarvest", "myHerbalism"].filter((key) => ui.controls.controls.tokens.tools[key])
    };
  }, MODULE_ID);
  assert(
    visible.switches === 17 &&
      !visible.active.length &&
      !visible.messages &&
      !visible.controls.length &&
      !visible.tools.length,
    JSON.stringify(visible)
  );
  assert(
    !(await page.$(
      ".my-dice-tray-enabled, .my-dice-tray, .my-cursor-toggle, .my-soundboard, #my-action-hud, #my-party-glance, .my-level-dropdown, .my-hide-macro-hotbar"
    )),
    "unexpected module UI"
  );
}

async function checkPersonalOptions(gm, player) {
  await openSettings(player);
  assert(!(await player.$(`${tab} input`)), "player sees world switches");
  assert(!(await player.$(`${tab} [data-key="${MODULE_ID}.bribeBox"]`)), "player sees a world-only menu");
  const hotbarKey = `hideMacroHotbar-${await player.evaluate(() => game.userId)}`;
  for (const [menu, key] of [
    ["safety", "safetySignalSound"],
    ["actionHudCategories", "actionHudEnabled"],
    ["levels", "showLevels"],
    ["hotbar", hotbarKey]
  ]) {
    await player.locator(`${tab} [data-key="${MODULE_ID}.${menu}"]`).click();
    const form = 'form[id^="my-"]';
    await player.waitForSelector(form, { visible: true });
    assert(!(await player.$(`${form} [name="xCard"]`)), "player sees world tools");
    await player.locator(`${form} input[name="${key}"]`).click();
    await player.locator(`${form} button[type=submit]`).click();
    await player.waitForSelector(form, { hidden: true });
  }
  await expectSettings(player, {
    safetySignalSound: false,
    actionHudEnabled: false,
    showLevels: false,
    [hotbarKey]: true
  });
  await expectSettings(gm, { safetySignalSound: true, actionHudEnabled: true, showLevels: true });
  await player.evaluate(() => game.settings.sheet.close());
  assert(!(await player.$(".my-hide-macro-hotbar")), "player bypassed the world switch");
  await save(gm, { hotbarEnabled: true });
  await player.waitForSelector(".my-hide-macro-hotbar");
  assert(!(await gm.$(".my-hide-macro-hotbar")), "player hid the GM's hotbar");
}

async function checkEnabled(page) {
  await page.waitForSelector('[data-control="safety"]', { visible: true });
  await expectSettings(page, { safetyEnabled: true, xCard: false });
}

await run(async () => {
  assert(
    ["install", "restart", "current", "upgrade", "later"].includes(stage),
    "Choose install, restart, current, upgrade or later"
  );
  const gm = await joinGamemaster("en");
  const version = await gm.evaluate((id) => game.modules.get(id).version, MODULE_ID);
  console.log(`Testing ${stage} with module ${version}`);
  if (stage === "current") {
    await check("0.10.25 keeps its default-on switches implicit", async () => {
      assert(version === "0.10.25", "start the current release before the update");
      const empty = await gm.evaluate(
        (id) => !game.settings.storage.get("world").some((s) => s.key.startsWith(`${id}.`)),
        MODULE_ID
      );
      assert(empty, "use a clean test world");
      await save(gm, legacy);
      await expectSettings(gm, {
        ...legacy,
        actionHudEnabled: true,
        partyGlanceEnabled: true,
        soundboardEnabled: true,
        bribeBoxEnabled: true,
        signals: true
      });
    });
    return;
  }
  await waitFor(gm, (id) => game.settings.get(id, "settingsSchema") === 1, MODULE_ID);
  const player = await join(PLAYER_NAME, "", "en");
  if (stage === "install") {
    await check("first activation leaves a new world quiet for both users", async () => {
      await checkFresh(gm);
      await checkFresh(player);
      assert(!browserErrors.length, browserErrors.join("\n"));
    });
    await check("a GM saves a world option, then enables Safety Tools for both users", async () => {
      await openSettings(gm);
      await gm.locator(`${tab} [data-key="${MODULE_ID}.safety"]`).click();
      await gm.locator("#my-safety-config [name=xCard]").click();
      await gm.locator("#my-safety-config [type=submit]").click();
      await gm.waitForSelector("#my-safety-config", { hidden: true });
      await gm.locator(`${tab} [name="${MODULE_ID}.safetyEnabled"]`).click();
      await gm.locator("#settings-config button[type=submit]").click();
      for (const page of [gm, player]) await checkEnabled(page);
    });
    await check("player preferences stay personal", () => checkPersonalOptions(gm, player));
    await check("disabling, enabling and reloading preserve the configuration", async () => {
      await save(gm, { safetyEnabled: false });
      await player.waitForSelector('[data-control="safety"]', { hidden: true });
      await save(gm, { safetyEnabled: true });
      for (const page of [gm, player]) {
        await page.reload({ waitUntil: "domcontentloaded" });
        await waitFor(page, () => globalThis.game?.ready && globalThis.canvas?.ready);
        await checkEnabled(page);
      }
      await expectSettings(player, { safetySignalSound: false, actionHudEnabled: false, showLevels: false });
      assert(await player.$(".my-hide-macro-hotbar"), "player lost the hotbar preference");
    });
  } else if (stage === "restart") {
    await check("the GM and a player on a new device still see the configured feature", async () => {
      for (const page of [gm, player]) await checkEnabled(page);
    });
  } else {
    await check("the update preserves explicit settings and former defaults", async () => {
      for (const page of [gm, player]) {
        await expectSettings(page, stage === "upgrade" ? upgraded : { ...upgraded, ...changes });
        await page.waitForSelector(".my-dice-tray");
        await page.waitForSelector('[data-control="quests"]');
        assert(!!(await page.$('[data-control="safety"]')) === (stage === "upgrade"), "wrong Safety Tools state");
      }
    });
    if (stage === "upgrade") await save(gm, changes);
  }
});
