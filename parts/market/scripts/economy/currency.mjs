import { MODULE_ID, MONEY_ICON, actorMoney } from "../const.mjs";
import { HOST_ID, partSettings } from "../../../../scripts/merged/shared.mjs";
const __settings = partSettings("market");

export const POKEDOLLAR = "";

export function getCurrencies() {
  const list = __settings.get("currencies");
  return Array.isArray(list) ? list.filter(c => c?.id && c?.name) : [];
}

export const findCurrency = (id) => id ? getCurrencies().find(c => c.id === id) ?? null : null;

export const validCurrency = (id) => (id && findCurrency(id) ? id : POKEDOLLAR);

export function currencyLabel(id) {
  return findCurrency(id)?.name ?? game.i18n.localize("POKEROLE_MARKET.Currency.Pokedollar");
}

export function currencyIcon(id) {
  return findCurrency(id)?.icon || (id ? "icons/svg/coins.svg" : MONEY_ICON);
}

export const currencyInfo = (id) => ({ id: validCurrency(id), name: currencyLabel(id), icon: currencyIcon(id) });

export function walletBalance(actor, id) {
  if (!actor) return 0;
  if (!validCurrency(id)) return actorMoney(actor);
  const v = Math.floor(Number(actor.getFlag(HOST_ID, `wallet.${id}`)) || 0);
  return Math.max(0, v);
}

export function walletUpdateData(changes) {
  const data = {};
  for (const [id, value] of Object.entries(changes)) {
    const v = Math.max(0, Math.floor(Number(value) || 0));
    if (!id) data["system.money"] = v;
    else data[`flags.${HOST_ID}.wallet.${id}`] = v;
  }
  return data;
}

export function allBalances(actor) {
  return [{ id: POKEDOLLAR }, ...getCurrencies()].map(c => ({
    ...currencyInfo(c.id), value: walletBalance(actor, c.id)
  }));
}

export function currencyOptions(selected = "") {
  const sel = validCurrency(selected);
  return [{ id: POKEDOLLAR }, ...getCurrencies()].map(c => ({
    value: c.id, label: currencyLabel(c.id), selected: c.id === sel
  }));
}
