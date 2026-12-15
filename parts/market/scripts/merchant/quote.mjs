import { isTradeableItem, itemQty } from "../const.mjs";
import {
  getOffers, unitPrice, lockReason, getProgress, ownedByName, boughtCount,
  isItemCost, isPokemonCost, eligiblePokemon, isStall
} from "./common.mjs";
import { reputationOf } from "./reputation.mjs";
import { sellPrice } from "./pricing.mjs";
import { pcFreeSlots } from "./pc-bridge.mjs";
import { premierBonus, premierItemSync } from "./premier.mjs";
import { POKEDOLLAR, walletBalance, currencyInfo } from "../economy/currency.mjs";

export function basketSignature(basket) {
  const buy = [...(basket.buy ?? [])].map(e => `${e.key}x${e.qty}${e.give ? `>${e.give}` : ""}`).sort();
  const order = [...(basket.order ?? [])].map(e => `o${e.key}x${e.qty}`).sort();
  const sell = [...(basket.sell ?? [])].map(e => `${e.id}x${e.qty}`).sort();
  return `${buy.join(",")}|${order.join(",")}|${sell.join(",")}`;
}

const NO_REP = { total: 0, tier: null, next: null, discount: 0, debt: 0, debtDue: 0, creditLimit: 0, creditLeft: 0,
  overdue: false, unlockedTierIds: new Set(), tierExists: () => false };

export async function computeQuote(merchant, buyer, user, basket, { haggle = 0 } = {}) {
  const sys = merchant.system;
  const stall = isStall(merchant);
  const errors = [];
  const err = (key, data = {}) => errors.push({ key, data });
  const progress = getProgress();
  const rep = stall ? NO_REP : (buyer ? reputationOf(merchant, buyer) : NO_REP);
  const tierDiscount = rep.discount ?? 0;
  const offers = new Map(getOffers(merchant).filter(o => !lockReason(o, buyer, progress, rep)).map(o => [o.key, o]));
  if (stall && buyer && buyer.id === sys.stallOwner) err("Shop.Error.OwnStall");

  const owed = new Map();
  const addOwed = (cur, amount) => owed.set(cur, (owed.get(cur) ?? 0) + amount);

  const buyLines = [];
  const itemCostMap = new Map();
  const gives = [];
  let newPokemon = 0;
  for (const e of basket.buy ?? []) {
    const o = offers.get(e.key);
    const qty = Math.floor(Number(e.qty) || 0);
    if (!o || o.orderOnly || qty <= 0) { err("Shop.Error.ItemGone"); continue; }
    if (!o.infinite && o.qty < qty) err("Shop.Error.NotEnoughStock", { item: o.name });
    const already = boughtCount(merchant, buyer, o.key);
    if (o.limit && already + qty > o.limit) err("Shop.Error.LimitReached", { item: o.name, limit: o.limit });

    const price = o.cost ? { base: 0, unit: 0, eventPct: 0, specialPct: 0 } : unitPrice(merchant, o, { tierDiscount, progress });
    const line = { key: o.key, offer: o, qty, ...price, total: price.unit * qty, currency: o.currency, give: null,
      limitLeft: o.limit ? o.limit - already : null };
    if (!o.cost) addOwed(o.currency, line.total);

    if (isItemCost(o)) {
      const c = itemCostMap.get(o.cost.name) ?? { name: o.cost.name, img: o.cost.img, need: 0 };
      c.need += o.cost.qty * qty;
      itemCostMap.set(c.name, c);
    }
    if (isPokemonCost(o)) {
      if (qty !== 1) err("Shop.Error.OnePerTrade", { item: o.name });
      const giver = e.give ? game.actors.get(e.give) : null;
      const ok = giver && eligiblePokemon(user, o.cost).includes(giver) && !gives.some(g => g.actor === giver);
      if (!ok) err("Shop.Error.PokemonNeeded", { item: o.name, pokemon: o.cost.name });
      else { line.give = giver; gives.push({ actor: giver, for: o.name }); }
    }
    if (o.kind === "pokemon") newPokemon += qty;
    buyLines.push(line);
  }

  const orderLines = [];
  const deposit = stall ? 100 : Math.max(0, Math.min(100, Number(sys.orderDeposit ?? 100)));
  for (const e of basket.order ?? []) {
    const o = offers.get(e.key);
    const qty = Math.floor(Number(e.qty) || 0);
    if (!o || !o.orderOnly || qty <= 0) { err("Shop.Error.ItemGone"); continue; }
    const already = boughtCount(merchant, buyer, o.key);
    if (o.limit && already + qty > o.limit) err("Shop.Error.LimitReached", { item: o.name, limit: o.limit });
    const price = unitPrice(merchant, o, { tierDiscount, progress });
    const total = price.unit * qty;
    const now = Math.round(total * deposit / 100);
    orderLines.push({ key: o.key, offer: o, qty, ...price, total, now, rest: total - now, currency: o.currency,
      dueAt: progress + o.deliveryDelay });
    addOwed(o.currency, now);
  }

  const sellLines = [];
  let sellSum = 0;
  if ((basket.sell ?? []).length && (!sys.buysFromPlayers || stall)) err("Shop.Error.NoBuying");
  for (const e of basket.sell ?? []) {
    const item = buyer?.items.get(e.id);
    const qty = Math.floor(Number(e.qty) || 0);
    if (!isTradeableItem(item) || qty <= 0 || itemQty(item) < qty) { err("Shop.Error.NotOwned", { item: item?.name ?? "?" }); continue; }
    const unit = await sellPrice(merchant, item);
    if (unit <= 0) { err("Shop.Error.NotSellable", { item: item.name }); continue; }
    sellLines.push({ id: item.id, item, name: item.name, img: item.img, qty, unit, total: unit * qty });
    sellSum += unit * qty;
  }

  const buying = buyLines.length > 0 || orderLines.length > 0;
  if (buying && rep.overdue) err("Shop.Error.DebtOverdue", { name: merchant.name, debt: rep.debt });

  const haggled = (v) => Math.max(0, Math.round(v * (1 - haggle / 100)));
  const moneyCost = haggled(owed.get(POKEDOLLAR) ?? 0);
  const moneyEarn = Math.max(0, Math.round(sellSum * (1 + haggle / 100)));
  const wallet = walletBalance(buyer, POKEDOLLAR);

  const currencyCosts = [...owed].filter(([cur]) => cur !== POKEDOLLAR).map(([cur, sum]) => {
    const need = haggled(sum);
    const have = walletBalance(buyer, cur);
    if (have < need) err("Shop.Error.NotEnoughCurrency", { name: currencyInfo(cur).name, missing: need - have });
    return { ...currencyInfo(cur), need, have, after: have - need, missing: have < need };
  }).filter(c => c.need > 0);

  let balance = wallet + moneyEarn - moneyCost;
  let repay = 0;
  let newDebt = 0;
  const creditAvailable = !stall && rep.creditLimit > 0;
  if (basket.useCredit && balance < 0) {
    if (!creditAvailable) err("Shop.Error.NoCredit");
    else if (rep.overdue) {  }
    else if (-balance > rep.creditLeft) err("Shop.Error.CreditExceeded", { left: rep.creditLeft });
    else { newDebt = -balance; balance = 0; }
  } else if (basket.repay && rep.debt > 0) {
    repay = Math.max(0, Math.min(rep.debt, Math.floor(Number(basket.repay) || 0), Math.max(0, balance)));
    balance -= repay;
  }
  if (balance < 0) err("Shop.Error.NotEnoughMoney", { missing: -balance });

  const itemCosts = [...itemCostMap.values()].map(c => {
    const soldSame = sellLines.filter(l => l.name === c.name).reduce((s, l) => s + l.qty, 0);
    const have = ownedByName(buyer, c.name) - soldSame;
    if (have < c.need) err("Shop.Error.NotEnoughItems", { item: c.name, qty: c.need });
    return { ...c, have, missing: have < c.need };
  });

  const tillChange = moneyCost - newDebt + repay - moneyEarn;
  if (!stall && !sys.unlimitedMoney && (sys.money ?? 0) + tillChange < 0) err("Shop.Error.MerchantBroke", { name: merchant.name });
  if (newPokemon && user && !user.isGM && pcFreeSlots(user) + gives.length < newPokemon) err("Shop.Error.PCFull");

  const empty = !buyLines.length && !sellLines.length && !orderLines.length && !repay;
  if (empty) err("Shop.Error.Empty");

  const premierQty = stall ? 0 : premierBonus(merchant, buyLines);
  const premierDoc = premierQty ? premierItemSync() : null;
  const premier = premierQty ? {
    qty: premierQty,
    name: premierDoc?.name ?? game.i18n.localize("POKEROLE_MARKET.Shop.Premier.Fallback"),
    img: premierDoc?.img ?? "icons/svg/item-bag.svg"
  } : null;

  return {
    stall, rep, tierDiscount, haggle, buyLines, orderLines, sellLines, itemCosts, currencyCosts, gives,
    buySum: owed.get(POKEDOLLAR) ?? 0, sellSum,
    moneyCost, moneyEarn, net: moneyEarn - moneyCost, wallet, balance,
    repay, newDebt, creditAvailable, tillChange, deposit,
    newPokemon, errors, empty, premier
  };
}
