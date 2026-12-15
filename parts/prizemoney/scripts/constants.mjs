import { HOST_ID, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("prizemoney");
export const MODULE_ID = "pokerole-prizemoney";
export const SOCKET = `module.${HOST_ID}`;
export const APP_ID = "pokerole-prizemoney-app";
export const RULES_KEY = "rules2";
export const FALLBACK_IMG = "icons/svg/mystery-man.svg";

export const RANKS = ["starter", "rookie", "standard", "advanced", "expert", "ace", "master", "champion"];

export const DEFAULT_RULES = {
  baseDice: 3,
  threshold: 4,
  successValue: 100,
  rankBase: {
    starter: 300, rookie: 600, standard: 900, advanced: 1200,
    expert: 1500, ace: 1800, master: 2100, champion: 2400
  },
  modifiers: [
    { id: "noDamage", labelDe: "Kein Schaden genommen",      labelEn: "No damage taken",           dice: 1, successes: 0, percent: 0 },
    { id: "noKOs",    labelDe: "Kein Pokémon K.O. gegangen", labelEn: "No Pokémon fainted",        dice: 1, successes: 0, percent: 0 },
    { id: "quick",    labelDe: "Schneller Sieg",             labelEn: "Quick victory",             dice: 1, successes: 0, percent: 0 },
    { id: "strong",   labelDe: "Starker Trainer besiegt",    labelEn: "Defeated a strong trainer", dice: 2, successes: 0, percent: 0 },
    { id: "flawless", labelDe: "Makelloser Sieg",            labelEn: "Flawless victory",          dice: 1, successes: 1, percent: 0 },
    { id: "underdog", labelDe: "Sieg als Außenseiter",       labelEn: "Underdog victory",          dice: 1, successes: 1, percent: 0 },
    { id: "gym",      labelDe: "Arenaleiter besiegt",        labelEn: "Defeated a Gym Leader",     dice: 0, successes: 0, percent: 25 }
  ]
};

export function getSetting(key) {
  return __settings.get(key);
}

const int = (v, fallback = 0) => Number.isFinite(Number(v)) && v !== "" && v !== null ? Math.trunc(Number(v)) : fallback;

export function normalizeModifier(m = {}) {
  return {
    id: m.id || foundry.utils.randomID(),
    labelDe: String(m.labelDe ?? "").trim(),
    labelEn: String(m.labelEn ?? "").trim(),
    dice: int(m.dice),
    successes: int(m.successes),
    percent: Number(m.percent) || 0
  };
}

export function getRules() {
  const s = __settings.get(RULES_KEY) ?? {};
  const D = DEFAULT_RULES;
  return {
    baseDice: Math.max(0, int(s.baseDice, D.baseDice)),
    threshold: Math.min(6, Math.max(1, int(s.threshold, D.threshold))),
    successValue: Math.max(0, int(s.successValue, D.successValue)),
    rankBase: { ...D.rankBase, ...(s.rankBase ?? {}) },
    modifiers: (Array.isArray(s.modifiers) ? s.modifiers : D.modifiers).map(normalizeModifier)
  };
}

export function isGerman() {
  return (game.i18n.lang ?? "en").toLowerCase().startsWith("de");
}

export function modLabel(m) {
  return isGerman() ? (m.labelDe || m.labelEn || "?") : (m.labelEn || m.labelDe || "?");
}

export function modEffect(m) {
  const parts = [];
  if (m.dice) parts.push(game.i18n.format(Math.abs(m.dice) === 1 ? "PRPM.Effect.Die" : "PRPM.Effect.Dice", { n: signed(m.dice) }));
  if (m.successes) parts.push(game.i18n.format(Math.abs(m.successes) === 1 ? "PRPM.Effect.Success" : "PRPM.Effect.Successes", { n: signed(m.successes) }));
  if (m.percent) parts.push(fmtPercent(m.percent));
  return parts.join(" · ") || "—";
}

export function rankLabel(rank) {
  if (!rank) return "";
  const key = `POKEROLE.Rank${rank.charAt(0).toUpperCase()}${rank.slice(1)}`;
  return game.i18n.has(key) ? game.i18n.localize(key) : rank;
}

export function safeImg(src) {
  if (!src || /\.(webm|mp4|ogg|ogv|m4v)(\?.*)?$/i.test(src)) return FALLBACK_IMG;
  return src;
}

export function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function signed(n) {
  return `${n >= 0 ? "+" : "−"}${fmtNum(Math.abs(n))}`;
}

export function fmtNum(n) {
  return Number(n ?? 0).toLocaleString(game.i18n.lang);
}

export function fmtMoney(n) {
  return `${fmtNum(n)} ${game.i18n.localize("PRPM.CurrencyShort")}`;
}

export function fmtPercent(p) {
  return `${signed(p)} %`;
}

export function diceFormula(n) {
  return game.i18n.format("PRPM.DiceFormula", { n, f: 6 });
}

const DIE_FACES = ["", "one", "two", "three", "four", "five", "six"];

export function diceHTML(results, threshold) {
  return (results ?? []).map(r => {
    const face = DIE_FACES[r] ?? "";
    const icon = face ? `<i class="fa-solid fa-dice-${face}"></i>` : `<b>${r}</b>`;
    return `<span class="prpm-die${r >= threshold ? " is-success" : ""}" data-tooltip="${r}">${icon}</span>`;
  }).join("");
}

export function computePrize({ base, successes, successValue, percent, flat, distribution, count }) {
  const bonus = Math.max(0, successes) * successValue;
  const subtotal = base + bonus;
  const total = Math.max(0, Math.round(subtotal * (1 + percent / 100)) + flat);
  let each = total;
  let remainder = 0;
  if (distribution === "split") {
    each = count > 0 ? Math.floor(total / count) : 0;
    remainder = count > 0 ? total - each * count : 0;
  }
  return { bonus, subtotal, total, each, remainder };
}
