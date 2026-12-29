import {
  assert,
  browserErrors,
  check,
  join,
  joinGamemaster,
  MODULE_ID,
  PLAYER_NAME,
  prepareWorld,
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
  feedbackBoxEnabled: false,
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
  attackBreakdownEnabled: false,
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
    visible.switches === 19 &&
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

async function checkFirstLoad() {
  const { gm, reload } = await prepareWorld("en");
  assert(reload, "start with a new world and the module inactive");
  if (stage === "import") {
    await gm.evaluate(
      (id) => Scene.create({ name: "Imported scene", flags: { [id]: { defaultName: "Day" } } }),
      MODULE_ID
    );
  }
  await gm.browserContext().close();
  if (stage === "player-first") {
    const player = await join(PLAYER_NAME, "", "en");
    await expectSettings(player, { settingsSchema: 0 });
    await openSettings(player);
    await player.locator(`${tab} [data-key="${MODULE_ID}.drunkenness"]`).click();
    await player.locator("#my-drunkenness-config [name=showAlcoholHud]").click();
    await player.locator("#my-drunkenness-config [type=submit]").click();
    await player.waitForSelector("#my-drunkenness-config", { hidden: true });
    await expectSettings(player, { showAlcoholHud: true });
    await player.browserContext().close();
  }
  const firstGM = await joinGamemaster("en");
  await waitForMigration(firstGM);
  await checkFresh(firstGM);
}

async function pauseMigration(before = "bribeBoxEnabled") {
  const { gm, reload } = await prepareWorld("en");
  assert(reload, "start with a new world and the module inactive");
  const secondName = "Second GM";
  await gm.evaluate(
    async (id, name) => {
      await User.create({ _id: "0000000000000001", name, role: CONST.USER_ROLES.GAMEMASTER }, { keepId: true });
      game.settings.register(id, "questFolder", { scope: "world", type: String });
      await game.settings.set(id, "questFolder", "Old Quests");
    },
    MODULE_ID,
    secondName
  );

  await gm.evaluateOnNewDocument((key) => {
    window.addEventListener("FoundryFrameworkLoaded", () => {
      Hooks.once("setup", () => {
        const Setting = getDocumentClass("Setting");
        const create = Setting.createDocuments;
        Setting.createDocuments = async function (data, options) {
          if (data.some((s) => s.key === key)) {
            Setting.createDocuments = create;
            await new Promise((resolve) => (window.resumeMigration = resolve));
          }
          return create.call(this, data, options);
        };
      });
    });
  }, `${MODULE_ID}.${before}`);
  await gm.reload({ waitUntil: "domcontentloaded" });
  await waitFor(gm, () => !!window.resumeMigration);
  const second = await join(secondName, "", "en");
  await waitFor(gm, () => !game.user.isActiveGM);
  assert(await second.evaluate(() => game.user.isActiveGM), "the second GM did not become active");
  await expectSettings(second, { settingsSchema: 0 });
  return { gm, second, firstId: await gm.evaluate(() => game.userId) };
}

const waitForMigration = (page) => waitFor(page, (id) => game.settings.get(id, "settingsSchema") === 1, MODULE_ID);

async function migrationRecords(page) {
  const records = await page.evaluate(
    (id) =>
      game.settings.storage
        .get("world")
        .filter((s) => s.user === null && s.key.startsWith(`${id}.`))
        .map((s) => [s.key, s._stats.lastModifiedBy]),
    MODULE_ID
  );
  const writers = new Map(records);
  assert(writers.size === records.length, "duplicate world settings");
  return writers;
}

async function checkTwoGMs() {
  const { gm, second, firstId } = await pauseMigration();
  await gm.evaluate(() => window.resumeMigration());
  await waitForMigration(second);
  await second.reload({ waitUntil: "domcontentloaded" });
  await waitFor(second, () => globalThis.game?.ready);
  const records = await migrationRecords(second);
  assert(
    [...records.values()].every((writer) => writer === firstId),
    "the second GM also wrote settings"
  );
  await expectSettings(second, { settingsSchema: 1, questFolder: "Old Quests", partyGlanceEnabled: true });
}

async function checkTakeover() {
  const { gm, second, firstId } = await pauseMigration("soundboardEnabled");
  await expectSettings(second, { bribeBoxEnabled: true, settingsSchema: 0 });
  if (stage === "writer-reload") {
    await gm.reload({ waitUntil: "domcontentloaded" });
    await waitFor(gm, () => globalThis.game?.ready);
  } else await gm.browserContext().close();
  await waitForMigration(second);
  const records = await migrationRecords(second);
  const secondId = await second.evaluate(() => game.userId);
  assert(records.get(`${MODULE_ID}.bribeBoxEnabled`) === firstId, "overwrote the first GM's switch");
  assert(records.get(`${MODULE_ID}.settingsSchema`) === secondId, "the connected GM did not finish");
  await expectSettings(second, { soundboardEnabled: true, levelsEnabled: true, partyGlanceEnabled: true });
}

async function checkPendingSave() {
  const { gm, second } = await pauseMigration();
  await openSettings(second);
  const field = (key) => `${tab} [name="${MODULE_ID}.${key}"]`;
  const levels = await second.$eval(field("levelsEnabled"), (input) => input.checked);
  await second.locator(field("soundboardEnabled")).click();
  await second.locator("#settings-config button[type=submit]").click();
  await second.waitForSelector("#settings-config", { hidden: true });
  await expectSettings(second, { settingsSchema: 0 });
  await gm.evaluate(() => window.resumeMigration());
  await waitForMigration(second);
  await expectSettings(second, { levelsEnabled: true, partyGlanceEnabled: true, soundboardEnabled: false });
  assert(levels, "the form showed a pending default-on feature as off");
  await migrationRecords(second);
}

async function checkPendingRender() {
  const { gm, second } = await pauseMigration();
  await second.evaluate(() => {
    const sheet = game.settings.sheet;
    const prepare = sheet._prepareContext;
    sheet._prepareContext = async function (...args) {
      this._prepareContext = prepare;
      const context = await prepare.apply(this, args);
      await new Promise((resolve) => (window.finishRender = resolve));
      return context;
    };
  });
  const opening = openSettings(second);
  await waitFor(second, () => !!window.finishRender);
  await gm.evaluate(() => window.resumeMigration());
  await waitForMigration(second);
  await second.evaluate(() => window.finishRender());
  await opening;
  await expectSettings(second, { levelsEnabled: true });
  const levels = await second.$eval(`${tab} [name="${MODULE_ID}.levelsEnabled"]`, (input) => input.checked);
  assert(levels, "the form shows Levels as off after migration completed during render");
}

await run(async () => {
  if (stage === "import") return check("imported scene flags leave all switches off", checkFirstLoad);
  if (stage === "player-first")
    return check("a player preference before the first GM load leaves all switches off", checkFirstLoad);
  if (stage === "two-gms")
    return check("a GM handoff during the first write keeps one writer and one document per key", checkTwoGMs);
  if (stage === "writer-left" || stage === "writer-reload")
    return check(`the connected GM finishes without reloading (${stage})`, checkTakeover);
  if (stage === "pending-save")
    return check("saving settings during migration preserves untouched defaults and the GM's edit", checkPendingSave);
  if (stage === "pending-render")
    return check("switches reflect the migration that finished while the form opened", checkPendingRender);
  assert(
    ["install", "restart", "current", "upgrade", "later"].includes(stage),
    "Choose a settings migration stage from docs/settings-migration.md"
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
  await waitForMigration(gm);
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
      await expectSettings(player, { showLevels: false, actionHudEnabled: true, safetySignalSound: true });
      await expectSettings(gm, { showLevels: true });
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
