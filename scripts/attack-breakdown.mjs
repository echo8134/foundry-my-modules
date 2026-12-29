import { MODULE_ID } from "./constants.mjs";

const label = (key) => game.i18n.localize(`MY_MODULES.AttackBreakdown.${key}`);
const abilities = ["str", "dex", "con", "int", "wis", "cha"];
const sources = new Map([
  ["@prof", "proficiency"],
  ["@weaponMagic", "weapon"],
  ["@ammoMagic", "ammunition"],
  ["@bonus", "bonus"],
  ["@toHit", "bonus"],
  ["@ruleBonus", "rule"],
  ["@situational", "situational"],
  ["@reductions.exhaustion", "exhaustion"]
]);
const knownSources = new Set([...abilities, ...sources.values(), "ability", "other"]);
const pending = new WeakMap();
const dialogs = new WeakMap();

// The dialog and fast-forward paths both pass this options object to D20Roll.fromConfig.
function captureSources(_process, { parts, data, options }) {
  if (!options || !parts?.length) return;
  pending.delete(options);
  const ability = options.ability ?? data?.roll?.ability;
  const rows = [];
  try {
    for (const part of parts) {
      let source = sources.get(part) ?? "other";
      if (part === "@mod") source = abilities.includes(ability) ? ability : "ability";
      // Match the system's " + part" join so a leading minus becomes a subtraction.
      const terms = CONFIG.Dice.BasicRoll.parse(`0 + ${part}`, data);
      if (terms.length < 3 || terms.length % 2 !== 1) return;
      for (let i = 1; i < terms.length; i += 2) {
        rows.push({ source, sign: terms[i].operator, term: terms[i + 1] });
      }
    }
  } catch {
    // An incomplete situational bonus belongs to the system's normal validation.
    return;
  }
  pending.set(options, rows);
}

function attackRows(roll) {
  const expected = pending.get(roll.options);
  const tokens = expected?.map((row) => row.source) ?? roll.options[MODULE_ID]?.attackSources;
  if (!Array.isArray(tokens) || !tokens.length || roll.terms.length !== 1 + tokens.length * 2 || !roll.validD20Roll)
    return;

  const rows = [{ source: "attack", term: roll.d20, sign: "" }];
  for (const [i, source] of tokens.entries()) {
    const sign = roll.terms[2 * i + 1].operator;
    const term = roll.terms[2 * i + 2];
    if (!knownSources.has(source) || !["+", "-"].includes(sign)) return;
    if (!(term instanceof foundry.dice.terms.NumericTerm || term instanceof CONFIG.Dice.BasicDie)) return;
    if (!Number.isFinite(term.number) || (term.faces !== undefined && !Number.isFinite(term.faces))) return;
    if (expected && (expected[i].sign !== sign || expected[i].term.formula !== term.formula)) return;
    rows.push({ source, term, sign });
  }
  return rows;
}

function storeSources(rolls) {
  for (const roll of rolls) {
    const rows = attackRows(roll);
    pending.delete(roll.options);
    if (!rows) continue;
    roll.options[MODULE_ID] ??= {};
    roll.options[MODULE_ID].attackSources = rows.slice(1).map((row) => row.source);
  }
}

function element(tag, className, text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function dieResults(term, isAttack) {
  const info = element("span", "my-attack-results");
  if (!isAttack || term.results.length === 1) info.append(term.expression);
  if (term.results.length > 1) {
    for (const result of term.results) {
      if (info.hasChildNodes()) info.append(" · ");
      const kept = result.active && !result.discarded;
      const value = element(kept ? "span" : "s", "", result.result);
      value.title = label(kept ? "kept" : "discarded");
      info.append(value);
    }
  }
  return info;
}

function breakdown(rows, total) {
  const chat = total !== undefined;
  const list = element("div", "my-attack-breakdown");
  for (const { source, term, sign } of rows) {
    const row = element("div", "my-attack-row");
    if (sign === "-") row.classList.add("my-attack-penalty");
    row.append(element("span", "my-attack-source", term.flavor || label(source)));
    if (chat && term.results) row.append(dieResults(term, !sign));
    const value = chat ? term.total : term.expression;
    row.append(element("strong", "my-attack-value", (sign === "-" ? "−" : sign) + value));
    list.append(row);
  }
  if (chat) {
    const sum = element("div", "my-attack-row my-attack-total");
    sum.append(label("total"), element("strong", "my-attack-value", total));
    list.append(sum);
  }
  return list;
}

function renderDialog(app, html) {
  const lines = html.querySelectorAll(".formulas .formula-line");
  if (!lines.length || lines.length !== app.rolls.length || html.querySelector(".my-attack-details")) return;
  const rolls = app.rolls.map(attackRows);
  if (rolls.some((rows) => !rows)) return;
  const expanded = dialogs.get(app) ?? new Set();
  dialogs.set(app, expanded);
  const dice = [];
  for (const [index, line] of lines.entries()) {
    const rows = rolls[index];
    const details = element("details", "my-attack-details");
    const summary = element("summary", "formula-line");
    summary.dataset.keyboardFocus = "true";
    const formula = app.rolls[index].terms.map((term) => term.expression).join("");
    summary.append(element("span", "formula", formula), element("span", "my-attack-toggle", label("details")));
    const list = breakdown(rows);
    details.append(summary, list);
    details.open = expanded.has(index);
    details.addEventListener("toggle", () => {
      if (details.open) expanded.add(index);
      else expanded.delete(index);
      if (details.isConnected) app.setPosition({ height: "auto" });
    });
    line.replaceWith(details);
    rows.forEach(({ term }, i) => {
      if (term.faces) dice.push({ term, details, row: list.children[i] });
    });
  }
  attachDice(html, dice);
}

function attachDice(html, dice) {
  // The dialog groups large pools by denomination and shows individual dice otherwise.
  const indicators = html.querySelectorAll(".rolls .dice > li");
  if (!indicators.length) return;
  const count = dice.reduce((n, { term }) => n + term.number, 0);
  const individual = count === indicators.length ? dice.flatMap((die) => Array(die.term.number).fill(die)) : null;
  for (const [i, indicator] of indicators.entries()) {
    const face = indicator.querySelector(".label")?.textContent.replace(/^\d+/, "");
    const matches = individual ? [individual[i]] : dice.filter(({ term }) => term.denomination === face);
    if (!matches.length || matches[0]?.term.denomination !== face) return;
    const button = element("button", "unbutton my-attack-die");
    button.type = "button";
    button.setAttribute("aria-label", `${indicator.textContent.trim()} · ${label("details")}`);
    button.append(...indicator.childNodes);
    indicator.append(button);
    button.addEventListener("click", () => {
      for (const { row } of dice) row.classList.remove("my-attack-selected");
      for (const { row } of matches) row.classList.add("my-attack-selected");
      for (const { details } of matches) details.open = true;
      matches[0].row.scrollIntoView({ block: "nearest" });
    });
  }
}

function renderChat(message, container) {
  if (message.type !== "attack" || !message.isContentVisible) return;
  const popovers = container.querySelectorAll(".icon-row > button.dice-roll + .roll-breakdown[popover]");
  if (popovers.length !== message.rolls.length) return;
  for (const [i, popover] of popovers.entries()) {
    if (popover.previousElementSibling.matches(":disabled, .secret-roll, [hidden]") || popover.closest("[hidden]"))
      continue;
    const native = popover.querySelector(":scope > .dice-tooltip-collapser");
    const roll = message.rolls[i];
    if (!native || !Number.isFinite(roll.total)) continue;
    const rows = attackRows(roll);
    if (!rows) continue;
    const total = rows.reduce((sum, { term, sign }) => sum + (sign === "-" ? -term.total : term.total), 0);
    if (total !== roll.total) continue;
    native.replaceWith(breakdown(rows, roll.total));
  }
}

export function setupAttackBreakdown() {
  Hooks.on("dnd5e.postBuildAttackRollConfig", captureSources);
  Hooks.on("dnd5e.postAttackRollConfiguration", storeSources);
  Hooks.on("renderAttackRollConfigurationDialog", renderDialog);
  Hooks.on("dnd5e.renderChatMessage", renderChat);
}
