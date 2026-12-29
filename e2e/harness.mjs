// Shared by the e2e tests: log in to a running Foundry world in separate browser contexts and report checks.
import puppeteer from "puppeteer-core";

export const MODULE_ID = "foundry-my-modules";
export const browserErrors = [];
export const PLAYER_NAME = "My Modules Player";
const FOUNDRY_URL = (process.env.FOUNDRY_URL ?? "http://localhost:30000").replace(/\/+$/, "");
const TEST_WORLD = process.env.FOUNDRY_WORLD ?? "mcp-test";
const GM_NAME = process.env.FOUNDRY_USER ?? "Gamemaster";
const GM_PASSWORD = process.env.FOUNDRY_PASSWORD ?? "";
const CHROME_PATH = process.env.CHROME_PATH ?? "/usr/bin/chromium";

let failed = false;
let restoreFeatures;

export async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    failed = true;
    console.log(`FAIL ${name}: ${error.stack ?? error.message}`);
    throw error;
  }
}

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export const waitFor = (page, fn, ...args) => page.waitForFunction(fn, { timeout: 30000 }, ...args);

const status = await fetch(`${FOUNDRY_URL}/api/status`).then((r) => r.json());
if (status.world !== TEST_WORLD) {
  console.log(`INCONCLUSIVE the active world is "${status.world}", not "${TEST_WORLD}"`);
  process.exit(2);
}

const browser = await puppeteer.launch({
  executablePath: CHROME_PATH,
  headless: true,
  args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
});

export async function join(name, password = "", language) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.on("pageerror", (error) => {
    browserErrors.push(error.message);
    if (!error.message.includes("could not be found to register")) console.error(`[${name}] ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto(`${FOUNDRY_URL}/join`, { waitUntil: "domcontentloaded" });
  if (language) await page.evaluate((lang) => localStorage.setItem("core.language", JSON.stringify(lang)), language);
  await page.waitForSelector('select[name="userId"] option[value]:not([value=""])', { timeout: 30000 });
  const joined = await page.evaluate(
    async (name, password) => {
      const option = [...document.querySelectorAll('select[name="userId"] option')].find(
        (o) => o.textContent.trim() === name
      );
      if (!option) return { ok: false, body: `no user "${name}"` };
      const response = await fetch("/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "join", userId: option.value, password })
      });
      return { ok: response.ok, body: await response.text() };
    },
    name,
    password
  );
  assert(joined.ok, `join as ${name} failed: ${joined.body}`);
  await page.goto(`${FOUNDRY_URL}/game`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () => globalThis.game?.ready === true && globalThis.canvas?.ready === true && !canvas.loading,
    {
      timeout: 180000
    }
  );
  await page.evaluate(() => game.constructor.getWorldStatus(game.socket));
  await dismissHardwareWarning(page);
  return page;
}

export async function dismissHardwareWarning(page) {
  await page.evaluate(() => {
    const warning = game.i18n.localize("ERROR.NoHardwareAcceleration");
    for (const notice of document.querySelectorAll("#notifications .permanent.warning p")) {
      if (notice.textContent === warning) notice.click();
    }
  });
}

export async function prepareWorld(language) {
  const gm = await join(GM_NAME, GM_PASSWORD, language);
  const reload = await gm.evaluate(
    async (moduleId, playerName) => {
      if (!game.users.getName(playerName)) await User.create({ name: playerName, role: CONST.USER_ROLES.PLAYER });
      if (game.modules.get(moduleId)?.active) return false;
      const config = game.settings.get("core", "moduleConfiguration");
      await game.settings.set("core", "moduleConfiguration", { ...config, [moduleId]: true });
      return true;
    },
    MODULE_ID,
    PLAYER_NAME
  );
  return { gm, reload };
}

export async function joinGamemaster(language, features = []) {
  let { gm, reload } = await prepareWorld(language);
  await check("the module is enabled and the test player exists", async () => {
    if (reload) {
      await gm.browserContext().close();
      gm = await join(GM_NAME, GM_PASSWORD, language);
    }
    assert(await gm.evaluate((id) => game.modules.get(id)?.active, MODULE_ID), "module is not active after enabling");
  });
  if (features.length) {
    await waitFor(gm, (id) => game.settings.get(id, "settingsSchema") > 0, MODULE_ID);
    const disabled = await gm.evaluate(
      (id, keys) => keys.filter((key) => !game.settings.get(id, key)),
      MODULE_ID,
      features
    );
    const toggle = (enabled) =>
      gm.evaluate(
        async (id, keys, value) => {
          for (const key of keys) await game.settings.set(id, key, value);
          return keys.some((key) => game.settings.settings.get(`${id}.${key}`).requiresReload);
        },
        MODULE_ID,
        disabled,
        enabled
      );
    restoreFeatures = () => toggle(false);
    if (await toggle(true)) {
      await gm.reload({ waitUntil: "domcontentloaded" });
      await waitFor(gm, () => globalThis.game?.ready && globalThis.canvas?.ready && !canvas.loading);
    }
  }
  return gm;
}

export async function run(body) {
  try {
    await body();
  } catch (error) {
    if (!failed) console.error(error);
    failed = true;
  } finally {
    try {
      await restoreFeatures?.();
    } finally {
      await browser.close();
    }
  }
  process.exit(failed ? 1 : 0);
}
