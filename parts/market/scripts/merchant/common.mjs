import { MODULE_ID, t, isTradeableItem, itemQty, stripHtml } from "../const.mjs";
import { validCurrency } from "../economy/currency.mjs";
import { eventModifier } from "./events.mjs";
import { HOST_ID, partSettings } from "../../../../scripts/merged/shared.mjs";
const __settings = partSettings("market");

export const MERCHANT_TYPE = `${HOST_ID}.merchant`;
export const isMerchant = (actor) => actor?.type === MERCHANT_TYPE;

const FALLBACK_RANKS = ["none", "starter", "rookie", "standard", "advanced", "expert", "ace", "master", "champion"];
export const ranks = () => CONFIG.POKEROLE?.ranks ?? FALLBACK_RANKS;
export const rankIndex = (rank) => Math.max(0, ranks().indexOf(rank ?? "none"));
export function rankLabel(rank) {
  if (!rank || rank === "none") return t("Merchant.AnyRank");
  return game.i18n.localize(`POKEROLE.Rank${rank[0].toUpperCase()}${rank.slice(1)}`);
}
export const rankOptions = (selected) => ranks().map(r => ({ value: r, label: rankLabel(r), selected: r === selected }));

export const getProgress = () => Number(__settings.get("storyProgress")) || 0;
export const milestoneNames = () => __settings.get("milestones") ?? {};
export function milestoneLabel(n) {
  const name = milestoneNames()[n];
  return name ? `${n} · ${name}` : String(n);
}

function normalizeCost(cost) {
  if (!cost?.name) return null;
  if (cost.type === "pokemon") {
    return { type: "pokemon", name: cost.name, img: cost.img, dexId: Number(cost.dexId) || 0, species: cost.species ?? "", qty: 1 };
  }
  return { type: "item", name: cost.name, img: cost.img, qty: Math.max(1, Math.floor(Number(cost.qty) || 1)) };
}

function normalize(base, data) {
  return {
    ...base,
    infinite: !!data.infinite,
    hidden: !!data.hidden,
    minRank: data.minRank || "none",
    minProgress: Math.max(0, Math.floor(Number(data.minProgress) || 0)),
    minTier: data.minTier || "",
    limit: Math.max(0, Math.floor(Number(data.limit) || 0)),
    cost: normalizeCost(data.cost),
    currency: validCurrency(data.currency),
    restockTo: Math.max(0, Math.floor(Number(data.restockTo) || 0)),
    pool: !!data.pool,
    orderOnly: !!data.orderOnly,
    deliveryDelay: Math.max(1, Math.floor(Number(data.deliveryDelay) || 1))
  };
}

export function getOffers(merchant) {
  const items = merchant.items.contents.filter(isTradeableItem).map(i => normalize({
    kind: "item", key: `item:${i.id}`, id: i.id, name: i.name, img: i.img, pocket: pocketOf(i),
    price: Math.max(0, Number(i.system.price) || 0), qty: itemQty(i),
    description: stripHtml(i.system.description)
  }, i.flags?.[HOST_ID] ?? {}));

  const pokemon = (merchant.system.pokemon ?? []).map(p => normalize({
    kind: "pokemon", key: `pokemon:${p.id}`, id: p.id, uuid: p.uuid, name: p.name, img: p.img,
    price: Math.max(0, Number(p.price) || 0), qty: Math.max(0, Math.floor(Number(p.qty) || 0)),
    description: p.species ?? ""
  }, p));

  const specials = new Set(merchant.system.specials ?? []);
  const all = [...items, ...pokemon];
  for (const o of all) {
    o.special = o.pool && specials.has(o.key);
    if (o.cost) { o.currency = ""; o.orderOnly = false; }
    if (o.kind === "pokemon") o.orderOnly = false;
  }
  return all;
}

export const isStall = (merchant) => !!merchant?.system?.stallOwner;

export const findOffer = (merchant, key) => getOffers(merchant).find(o => o.key === key);

export function offerPrice(merchant, offer) {
  if (offer.cost) return 0;
  const factor = isStall(merchant) ? 1 : (merchant.system.priceFactor ?? 1);
  return Math.max(0, Math.round(offer.price * factor));
}

export function unitPrice(merchant, offer, { tierDiscount = 0, progress = getProgress() } = {}) {
  const base = offerPrice(merchant, offer);
  if (!base || isStall(merchant)) return { base, unit: base, eventPct: 0, specialPct: 0 };
  const eventPct = eventModifier(merchant, offer, progress);
  const specialPct = offer.special ? Math.max(0, Number(merchant.system.specialDiscount) || 0) : 0;
  const unit = Math.max(0, Math.round(base * (1 + eventPct / 100) * (1 - specialPct / 100) * (1 - tierDiscount / 100)));
  return { base, unit, eventPct, specialPct };
}

export function lockReason(offer, buyer, progress = getProgress(), rep = null) {
  if (offer.hidden) return "hidden";
  if (offer.pool && !offer.special) return "pool";
  if (offer.minProgress > progress) return "progress";
  if (rankIndex(buyer?.system?.rank) < rankIndex(offer.minRank)) return "rank";
  if (rep && offer.minTier && !rep.unlockedTierIds.has(offer.minTier) && rep.tierExists(offer.minTier)) return "tier";
  return null;
}

export function boughtCount(merchant, actor, key) {
  return Number(merchant.system.purchases?.[actor?.id]?.[key]) || 0;
}

export function matchesSpecies(actor, cost) {
  if (actor?.type !== "pokemon" || cost?.type !== "pokemon") return false;
  const dex = Number(actor.system.pokedexId) || 0;
  if (cost.dexId && dex) return dex === cost.dexId;
  const norm = s => String(s ?? "").trim().toLowerCase();
  const want = norm(cost.species || cost.name);
  return [actor.system.species, actor.name].some(v => norm(v) === want);
}

export function eligiblePokemon(user, cost) {
  if (!user) return [];
  return game.actors.filter(a => a.type === "pokemon" && !a.isToken
    && a.testUserPermission(user, "OWNER") && !user.isGM && matchesSpecies(a, cost));
}

export const stockLeft = (offer) => offer.infinite ? Infinity : offer.qty;

export const isItemCost = (offer) => offer.cost?.type === "item";
export const isPokemonCost = (offer) => offer.cost?.type === "pokemon";

export function ownedByName(actor, name) {
  return (actor?.items.contents ?? [])
    .filter(i => isTradeableItem(i) && i.name === name)
    .reduce((sum, i) => sum + itemQty(i), 0);
}

export const haggleAllowed = (merchant) =>
  !!__settings.get("haggleEnabled") && !!merchant?.system?.haggle;

const FALLBACK_POCKETS = ["item", "medicine", "pokeball", "ingredient", "berry", "pokedex",
  "heldItem", "battle", "medals", "keyItem", "miscItem"];

export const pocketOf = (item) => item?.system?.pocket || "miscItem";

function pocketOrder() {
  const keys = Object.keys(CONFIG.POKEROLE?.itemCategory ?? {});
  return keys.length ? keys : FALLBACK_POCKETS;
}

export function pocketLabel(key) {
  const own = `POKEROLE_MARKET.Pocket.${key}`;
  if (game.i18n.has(own)) return game.i18n.localize(own);
  return game.i18n.localize(CONFIG.POKEROLE?.itemCategory?.[key] ?? key);
}

export function groupByPocket(rows) {
  const order = pocketOrder();
  const rank = (k) => { const i = order.indexOf(k); return i === -1 ? order.length : i; };
  const groups = new Map();
  for (const row of rows) {
    const key = row.pocket || "miscItem";
    if (!groups.has(key)) groups.set(key, { key, label: pocketLabel(key), rows: [] });
    groups.get(key).rows.push(row);
  }
  for (const g of groups.values()) g.rows.sort((a, b) => a.name.localeCompare(b.name));
  return [...groups.values()].sort((a, b) => rank(a.key) - rank(b.key) || a.label.localeCompare(b.label));
}
