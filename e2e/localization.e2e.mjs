import { assert, check, join, joinGamemaster, MODULE_ID, PLAYER_NAME, run } from "./harness.mjs";

await run(async () => {
  const gm = await joinGamemaster("de", ["diceTrayEnabled"]);
  for (const [language, name, die, advantage, disadvantage] of [
    ["de", "Würfelleiste", "W20", "VT", "NT"],
    ["en", "Dice tray", "d20", "ADV", "DIS"]
  ]) {
    await check(`the ${language} player sees local dice labels and a working roll formula`, async () => {
      const player = await join(PLAYER_NAME, "", language);
      try {
        await player.evaluate(async () => {
          await game.user.sheet.close({ animate: false });
          ui.sidebar.expand();
          ui.sidebar.changeTab("chat", "primary");
        });
        const tray = ".my-dice-tray";
        await player.waitForSelector(tray, { visible: true });
        const labels = await player.$eval(tray, (el) => ({
          name: el.getAttribute("aria-label"),
          die: el.querySelector("[data-faces='20'] span").textContent,
          tooltip: el.querySelector("[data-faces='20']").title,
          modes: Array.from(el.querySelectorAll("[data-mode]"), (mode) => mode.textContent)
        }));
        assert(
          labels.name === name && labels.die === die && labels.tooltip.startsWith(`${die}:`),
          JSON.stringify(labels)
        );
        assert(labels.modes.join("/") === `${advantage}/${disadvantage}`, JSON.stringify(labels));
        await player.locator(`${tray} [data-faces='20']`).click();
        assert((await player.$eval("#chat-message .ProseMirror", (el) => el.textContent)) === "/r 1d20", "roll syntax");
      } finally {
        await player.browserContext().close();
      }
    });
  }

  await check("German settings pair every switch with its description and optional Configure button", async () => {
    await gm.bringToFront();
    await gm.evaluate(() => game.settings.sheet.render({ force: true }));
    await gm.locator(`#settings-config nav [data-tab="${MODULE_ID}"]`).click();
    const tab = `#settings-config .tab[data-tab="${MODULE_ID}"]`;
    const rows = await gm.$$eval(`${tab} .form-group`, (groups) =>
      groups.map((row) => {
        const field = row.querySelector("input");
        if (field && field.type === "checkbox" && row.querySelector(".hint")?.textContent.trim()) return field.name;
        const button = row.querySelector("button");
        return button?.textContent.includes("konfigurieren") ? button.dataset.key : row.textContent;
      })
    );
    const expected = [
      "actionHudWorldEnabled",
      "actionHudCategories",
      "partyGlanceEnabled",
      "partyGlance",
      "woundStagesEnabled",
      "woundStages",
      "bribeBoxEnabled",
      "bribeBox",
      "soundboardEnabled",
      "soundboard",
      "safetyEnabled",
      "safety",
      "drunkenness",
      "drunkenness",
      "deathSavesEnabled",
      "deathSaves",
      "namesEnabled",
      "names",
      "questLogEnabled",
      "questLog",
      "levelsEnabled",
      "levels",
      "hotbarEnabled",
      "hotbar",
      "diceTrayEnabled",
      "cursorsEnabled",
      "tilesEnabled",
      "harvestingEnabled",
      "attackBreakdownEnabled",
      "healerKitEnabled",
      "feedbackBoxEnabled"
    ];
    assert(rows.join() === expected.map((key) => `${MODULE_ID}.${key}`).join(), JSON.stringify(rows));
    assert(!(await gm.$eval(tab, (el) => el.textContent.includes("MY_MODULES."))), "untranslated setting");
  });

  await check("all German menus show their options and discard edits on Cancel", async () => {
    const menus = {
      actionHudCategories: [
        "actionHudEnabled",
        "actionHudAlwaysShowCharacter",
        "actionHudShowEffects",
        "actionHudDetachHotbar",
        "actionHudDesign",
        "attacks",
        "rolls",
        "deathSaves"
      ],
      partyGlance: ["count", "trigger", "distance", "slots.0.stat"],
      woundStages: ["min0", "label0"],
      bribeBox: ["bribeAnnouncements"],
      soundboard: ["soundboardPlaylist"],
      safety: ["signals", "xCard", "linesVeils", "openDoor", "safetySignalSound"],
      drunkenness: ["hangover", "showAlcoholHud"],
      deathSaves: ["showDeathSaveCounters", "privateDeathSaves"],
      names: ["tokenNameFormat", "friendlyHoverNames"],
      questLog: ["questFolder", "questLogDesign"],
      levels: ["showLevels", "fullLevelList", "levelDropdown", "variantStyle"],
      hotbar: [`hideMacroHotbar-${await gm.evaluate(() => game.user.id)}`]
    };
    const form = 'form[id^="my-"]';
    for (const [key, options] of Object.entries(menus)) {
      await gm.$eval(`#settings-config [data-key="${MODULE_ID}.${key}"]`, (button) => button.click());
      await gm.waitForSelector(`${form} footer`, { visible: true });
      const { fields, text } = await gm.$eval(form, (el) => ({
        fields: [...el.elements].map((input) => input.name),
        text: el.textContent
      }));
      for (const field of options) assert(fields.includes(field), `${key} missing ${field}`);
      for (const label of ["Änderungen speichern", "Zurücksetzen", "Abbrechen"])
        assert(text.includes(label), `${key} missing ${label}`);
      assert(!text.includes("MY_MODULES."), `untranslated option in ${key}`);
      if (key === "actionHudCategories") {
        for (const label of ["Angriffe", "Sichtbare Aktionskategorien", "Holz und Pergament", "Foundry-Menüs"])
          assert(text.includes(label), label);
      }
      const setting = key === "partyGlance" || key === "woundStages" ? key : options[0];
      const read = () => gm.evaluate((id, k) => JSON.stringify(game.settings.get(id, k)), MODULE_ID, setting);
      const before = await read();
      await gm.$eval(form, (el) => {
        const field = el.querySelector('input[type="checkbox"],input[type="text"]');
        if (field.type === "checkbox") field.click();
        else field.value = "Discard";
      });
      await gm.$eval(`${form} footer [data-action=close]`, (button) => button.click());
      await gm.waitForSelector(form, { hidden: true });
      assert((await read()) === before, `cancel saved a change in ${key}`);
    }
  });
});
