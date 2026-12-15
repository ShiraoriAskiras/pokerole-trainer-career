import { HOST_ID, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("market");
export const MODULE_ID = "pokerole-market";
export const SOCKET = `module.${HOST_ID}`;
export const MONEY_ICON = "systems/pokerole/images/icons/money.png";

export function t(key, data) {
  const full = `POKEROLE_MARKET.${key}`;
  return data ? game.i18n.format(full, data) : game.i18n.localize(full);
}

export const isEnabled = () => __settings.get("enabled");
export const hasActiveGM = () => !!game.users.activeGM;
export const isActiveGMSelf = () => game.users.activeGM?.isSelf ?? false;

export const isTradeableItem = (item) => item?.type === "item";

export function itemQty(item) {
  const raw = item?.system?.quantity;
  if (raw === null || raw === undefined || raw === "") return 1;
  const q = Math.floor(Number(raw));
  return Number.isFinite(q) ? Math.max(0, q) : 1;
}

export function actorMoney(actor) {
  const m = Math.floor(Number(actor?.system?.money));
  return Number.isFinite(m) ? Math.max(0, m) : 0;
}

export function candidateActors(user = game.user) {
  const trainers = game.actors.filter(a => a.type === "trainer" && a.testUserPermission(user, "OWNER"));
  return user.isGM ? trainers.filter(a => !a.hasPlayerOwner) : trainers;
}

export function stripHtml(html, max = 300) {
  const div = document.createElement("div");
  div.innerHTML = html ?? "";
  const text = (div.textContent ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
