import { MODULE_ID, MONEY_ICON, t, isActiveGMSelf, isTradeableItem, itemQty } from "../const.mjs";
import { send } from "../socket.mjs";
import { takeItems, giveItems, postLog } from "../transfer.mjs";
import { isMerchant, isItemCost, haggleAllowed, isStall } from "./common.mjs";
import { computeQuote, basketSignature } from "./quote.mjs";
import { pcPlacement, pcActive } from "./pc-bridge.mjs";
import { premierUuid } from "./premier.mjs";
import { getProgress } from "./common.mjs";
import { onOrderPickup } from "./orders.mjs";
import { POKEDOLLAR, walletBalance, walletUpdateData, currencyInfo } from "../economy/currency.mjs";
import { HOST_ID } from "../../../../scripts/merged/shared.mjs";

const delKey = (path, key) => {
  const F = foundry.data.operators?.ForcedDeletion;
  return F ? { [`${path}.${key}`]: new F() } : { [`${path}.-=${key}`]: null };
};

const HISTORY_MAX = 200;

let queue = Promise.resolve();

const deals = new Map();
const dealKey = (m, a) => `${m}|${a}`;

export function shopGmHandle(msg) {
  if (!isActiveGMSelf()) return;
  if (msg.type === "haggleRequest") return onHaggleRequest(msg);
  if (msg.type === "orderPickup") return void (queue = queue.then(() => onOrderPickup(msg)).catch(e => console.error(e)));
  if (msg.type !== "shopTransaction") return;
  queue = queue.then(() => transact(msg)).catch(err => {
    console.error("pokerole-market | Einkauf fehlgeschlagen", err);
    send({ type: "shopResult", requestId: msg.requestId, userId: msg.userId, ok: false, key: "Shop.Error.Failed", data: {} });
  });
}

async function resolve(msg) {
  const user = game.users.get(msg.userId);
  const merchant = await fromUuid(msg.merchantUuid);
  const actor = await fromUuid(msg.actorUuid);
  if (!isMerchant(merchant)) return { error: "Shop.Error.NoMerchant" };
  if (!merchant.system.open) return { error: "Shop.Error.Closed" };
  if (!user || actor?.type !== "trainer" || !actor.testUserPermission(user, "OWNER")) return { error: "Shop.Error.NoActor" };
  return { user, merchant, actor };
}

async function onHaggleRequest(msg) {
  const reply = (data) => send({ type: "haggleResult", requestId: msg.requestId, userId: msg.userId, ...data });
  const { user, merchant, actor, error } = await resolve(msg);
  if (error) return reply({ ok: false, key: error });
  if (!haggleAllowed(merchant)) return reply({ ok: false, key: "Shop.Haggle.NotAllowed" });

  const basket = basketFrom(msg);
  const quote = await computeQuote(merchant, actor, user, basket);
  const esc = foundry.utils.escapeHTML;
  const max = merchant.system.haggleMax ?? 15;
  const lines = [
    ...quote.buyLines.map(l => `<li>${l.qty}× ${esc(l.offer.name)} <span>${l.offer.cost ? `${esc(l.offer.cost.name)}` : `−${l.total}`}</span></li>`),
    ...quote.sellLines.map(l => `<li>${l.qty}× ${esc(l.name)} <span>+${l.total}</span></li>`)
  ].join("");

  const content = `
    <div class="pokerole-haggle-dialog">
      <p>${t("Shop.Haggle.GMText", { user: esc(user.name), actor: esc(actor.name), merchant: esc(merchant.name) })}</p>
      <ul class="haggle-basket">${lines}</ul>
      <p class="haggle-sums">${t("Shop.Haggle.GMSums", { buy: quote.buySum, sell: quote.sellSum, tier: quote.tierDiscount })}</p>
      ${msg.note ? `<blockquote>${esc(msg.note)}</blockquote>` : ""}
      <div class="form-group">
        <label>${t("Shop.Haggle.Percent")}</label>
        <input type="number" name="percent" value="0" step="1" min="-100" max="100" autofocus>
      </div>
      <p class="hint">${t("Shop.Haggle.GMHint", { max })}</p>
    </div>`;

  const DialogV2 = foundry.applications.api.DialogV2;
  const percent = await DialogV2.wait({
    window: { title: t("Shop.Haggle.GMTitle"), icon: "fas fa-scale-balanced" },
    content,
    buttons: [
      { action: "grant", label: t("Shop.Haggle.Grant"), icon: "fas fa-check", default: true,
        callback: (event, button) => Math.max(-100, Math.min(100, Math.round(Number(button.form.elements.percent.value) || 0))) },
      { action: "deny", label: t("Shop.Haggle.Deny"), icon: "fas fa-xmark", callback: () => 0 }
    ],
    rejectClose: false
  }) ?? 0;

  const signature = basketSignature(basket);
  if (percent) deals.set(dealKey(merchant.uuid, actor.uuid), { percent, signature });
  else deals.delete(dealKey(merchant.uuid, actor.uuid));
  reply({ ok: true, percent, signature, merchantUuid: merchant.uuid });
}

async function transact(msg) {
  const fail = (key, data = {}) => send({ type: "shopResult", requestId: msg.requestId, userId: msg.userId, ok: false, key, data });
  const { user, merchant, actor, error } = await resolve(msg);
  if (error) return fail(error);

  const basket = basketFrom(msg);
  const deal = deals.get(dealKey(merchant.uuid, actor.uuid));
  const haggle = deal && haggleAllowed(merchant) && deal.signature === basketSignature(basket) ? deal.percent : 0;
  const quote = await computeQuote(merchant, actor, user, basket, { haggle });
  if (quote.errors.length) return fail(quote.errors[0].key, quote.errors[0].data);
  const sys = merchant.system;

  const itemBuys = quote.buyLines.filter(l => l.offer.kind === "item");
  const originalPrices = itemBuys.map(l => merchant.items.get(l.offer.id)?.getFlag(HOST_ID, "originalPrice"));
  const bought = await takeItems(merchant, itemBuys.map(l => ({ id: l.offer.id, qty: l.qty })),
    { keep: item => !!item.getFlag(HOST_ID, "infinite") });
  bought.forEach((g, i) => { if (originalPrices[i] !== undefined) g.system.price = originalPrices[i]; });
  const sold = await takeItems(actor, quote.sellLines.map(l => ({ id: l.id, qty: l.qty })));
  for (const c of quote.itemCosts) await consumeByName(actor, c.name, c.need);
  await giveItems(actor, bought);
  const premierGiven = quote.premier ? await givePremier(actor, quote.premier.qty) : 0;
  await giveItems(merchant, sold);

  for (const g of quote.gives) await handOver(g.actor, user, merchant);
  const received = [];
  for (const line of quote.buyLines.filter(l => l.offer.kind === "pokemon")) {
    for (let n = 0; n < line.qty; n++) {
      const r = await createPokemonFor(line.offer, user, merchant, actor);
      if (r) received.push(r);
    }
  }

  const walletChanges = { [POKEDOLLAR]: quote.balance };
  for (const c of quote.currencyCosts) walletChanges[c.id] = c.after;
  await actor.update(walletUpdateData(walletChanges));

  const newOrders = quote.orderLines.map(l => {
    const item = merchant.items.get(l.offer.id);
    const snapshot = item?.toObject() ?? null;
    if (snapshot) {
      delete snapshot._id;
      delete snapshot.sort;
      delete snapshot.folder;
      if (snapshot.flags?.[HOST_ID]) delete snapshot.flags[HOST_ID];
      snapshot.system.quantity = l.qty;
    }
    return {
      id: foundry.utils.randomID(), created: Date.now(),
      actorId: actor.id, actorName: actor.name, userId: user.id,
      key: l.key, name: l.offer.name, img: l.offer.img, qty: l.qty, currency: l.currency,
      total: l.total, paid: l.now, dueAt: l.dueAt, status: "open", item: snapshot
    };
  });

  const update = {};
  if (!quote.stall && !sys.unlimitedMoney) update["system.money"] = (sys.money ?? 0) + quote.tillChange;
  const monLines = quote.buyLines.filter(l => l.offer.kind === "pokemon");
  if (monLines.length) {
    const list = foundry.utils.deepClone(sys.pokemon ?? []);
    for (const l of monLines) {
      const entry = list.find(p => p.id === l.offer.id);
      if (entry && !entry.infinite) entry.qty = Math.max(0, (Number(entry.qty) || 0) - l.qty);
    }
    update["system.pokemon"] = list;
  }
  for (const l of [...quote.buyLines, ...quote.orderLines]) {
    const path = `system.purchases.${actor.id}.${l.key}`;
    update[path] = (update[path] ?? (Number(foundry.utils.getProperty(merchant, path)) || 0)) + l.qty;
  }
  if (!quote.stall) {
    const repPath = `system.reputation.${actor.id}`;
    if (quote.moneyCost) update[`${repPath}.spent`] = (Number(sys.reputation?.[actor.id]?.spent) || 0) + quote.moneyCost;
    if (quote.newDebt || quote.repay) {
      const debt = quote.rep.debt + quote.newDebt - quote.repay;
      update[`${repPath}.debt`] = debt;
      if (debt <= 0) update[`${repPath}.debtDue`] = 0;
      else if (!quote.rep.debt && sys.creditTerm > 0) update[`${repPath}.debtDue`] = getProgress() + sys.creditTerm;
    }
  }
  if (newOrders.length) update["system.orders"] = [...(sys.orders ?? []), ...newOrders];
  const entry = historyEntry(user, actor, quote, received, premierGiven);
  update["system.history"] = [...(sys.history ?? []), entry].slice(-HISTORY_MAX);
  await merchant.update(update);
  deals.delete(dealKey(merchant.uuid, actor.uuid));

  if (quote.stall) await payStallOwner(merchant, actor, quote);

  await logTransaction(merchant, actor, quote, received, premierGiven);
  send({
    type: "shopResult", requestId: msg.requestId, userId: msg.userId, ok: true, key: "Shop.Done",
    data: { balance: quote.balance },
    pokemon: received.map(r => ({ name: r.actor.name, where: r.where })),
    premier: premierGiven ? { qty: premierGiven, name: quote.premier.name } : null,
    orders: newOrders.map(o => ({ name: o.name, qty: o.qty }))
  });
}

export function basketFrom(msg) {
  return {
    buy: msg.buy ?? [], order: msg.order ?? [], sell: msg.sell ?? [],
    useCredit: !!msg.useCredit, repay: Math.max(0, Math.floor(Number(msg.repay) || 0))
  };
}

async function payStallOwner(stall, buyer, quote) {
  const owner = game.actors.get(stall.system.stallOwner);
  if (!owner) return;
  const earned = quote.moneyCost;
  if (earned) await owner.update({ "system.money": walletBalance(owner, POKEDOLLAR) + earned });
  const lines = quote.buyLines.map(l => ({ name: l.offer.name, qty: l.qty, total: l.total }));
  const ownerUsers = game.users.filter(u => !u.isGM && owner.testUserPermission(u, "OWNER")).map(u => u.id);
  send({ type: "stallSold", userIds: ownerUsers, stallName: stall.name, buyer: buyer.name, earned, lines });
  const esc = foundry.utils.escapeHTML;
  await ChatMessage.create({
    content: `<div class="pokerole-market-log"><h3><i class="fas fa-shop"></i> ${t("Stall.SoldTitle", { stall: esc(stall.name) })}</h3>
      <ul>${lines.map(l => `<li>${l.qty}× ${esc(l.name)} <span class="price">${l.total}</span></li>`).join("")}</ul>
      <p class="total">${t("Stall.SoldTo", { buyer: esc(buyer.name), earned })}</p></div>`,
    speaker: { alias: t("Chat.Speaker") },
    whisper: [...ownerUsers, ...game.users.filter(u => u.isGM).map(u => u.id)]
  });
}

function historyEntry(user, actor, quote, received, premierGiven = 0) {
  const costText = (o, qty) => o.cost ? `${isItemCost(o) ? o.cost.qty * qty + "× " : ""}${o.cost.name}` : null;
  return {
    id: foundry.utils.randomID(),
    time: Date.now(),
    userId: user.id, userName: user.name,
    actorId: actor.id, actorName: actor.name,
    buy: quote.buyLines.map(l => ({ name: l.offer.name, img: l.offer.img, qty: l.qty, total: l.total, cost: costText(l.offer, l.qty), gave: l.give?.name ?? null,
      currency: l.currency ? currencyInfo(l.currency) : null })),
    order: quote.orderLines.map(l => ({ name: l.offer.name, img: l.offer.img, qty: l.qty, total: l.total, paid: l.now,
      currency: l.currency ? currencyInfo(l.currency) : null })),
    repay: quote.repay, newDebt: quote.newDebt,
    sell: quote.sellLines.map(l => ({ name: l.name, img: l.img, qty: l.qty, total: l.total })),
    net: quote.net,
    tierDiscount: quote.tierDiscount,
    haggle: quote.haggle,
    received: received.map(r => r.actor.name),
    premier: premierGiven ? { qty: premierGiven, name: quote.premier.name, img: quote.premier.img } : null
  };
}

async function givePremier(actor, qty) {
  const uuid = premierUuid();
  const source = uuid ? await fromUuid(uuid).catch(() => null) : null;
  if (!isTradeableItem(source)) {
    ui.notifications.warn(t("Shop.Premier.Missing", { uuid }));
    return 0;
  }
  const obj = source.toObject();
  delete obj._id;
  delete obj.folder;
  delete obj.sort;
  if (obj.flags?.[HOST_ID]) delete obj.flags[HOST_ID];
  if (source.pack) foundry.utils.setProperty(obj, "_stats.compendiumSource", source.uuid);
  else foundry.utils.setProperty(obj, "_stats.duplicateSource", source.uuid);
  obj.system.quantity = qty;
  await giveItems(actor, [obj]);
  return qty;
}

async function consumeByName(actor, name, qty) {
  let rest = qty;
  const updates = [];
  const deletions = [];
  for (const item of actor.items.contents.filter(i => isTradeableItem(i) && i.name === name)) {
    if (rest <= 0) break;
    const have = itemQty(item);
    const take = Math.min(have, rest);
    rest -= take;
    if (have - take > 0) updates.push({ _id: item.id, "system.quantity": have - take });
    else deletions.push(item.id);
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  if (deletions.length) await actor.deleteEmbeddedDocuments("Item", deletions);
}

async function tradeFolder() {
  const existing = game.folders.find(f => f.type === "Actor" && f.getFlag(HOST_ID, "tradedIn"));
  if (existing) return existing;
  return Folder.implementation.create({
    name: t("Merchant.TradedFolder"), type: "Actor", color: "#6d28d9",
    flags: { [HOST_ID]: { tradedIn: true } }
  });
}

async function handOver(pokemon, user, merchant) {
  const folder = await tradeFolder();
  await pokemon.update({
    ...delKey(`ownership`, user.id),
    "ownership.default": CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE,
    ...delKey(`flags.pokerole-collection`, 'storage'),
    [`flags.${HOST_ID}.tradedTo`]: merchant.uuid,
    folder: folder?.id ?? null
  });
  await removeFromSystemTeams(pokemon);
  Hooks.callAll(`${MODULE_ID}.pokemonTradedIn`, pokemon, user, merchant);
}

const SYSTEM_TEAM_MAX = 6;
const hasSystemTeam = (trainer) => Array.isArray(trainer?.system?.team);

async function removeFromSystemTeams(pokemon) {
  for (const trainer of game.actors.filter(a => a.type === "trainer" && hasSystemTeam(a))) {
    if (!trainer.system.team.includes(pokemon.uuid)) continue;
    await trainer.update({ "system.team": trainer.system.team.filter(u => u !== pokemon.uuid) });
  }
}

async function addToSystemTeam(trainer, pokemon) {
  if (!hasSystemTeam(trainer)) return false;
  const team = trainer.system.team;
  if (team.includes(pokemon.uuid) || team.length >= SYSTEM_TEAM_MAX) return false;
  await trainer.update({ "system.team": [...team, pokemon.uuid] });
  return true;
}

async function createPokemonFor(offer, user, merchant, trainer) {
  const source = await fromUuid(offer.uuid);
  if (!source) {
    ui.notifications.error(t("Shop.Error.PokemonSource", { name: offer.name }));
    return null;
  }
  const data = source.toObject();
  delete data._id;
  delete data.folder;
  delete data.sort;
  data.ownership = { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE, [user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER };
  foundry.utils.setProperty(data, "prototypeToken.actorLink", true);
  foundry.utils.setProperty(data, `flags.${HOST_ID}.purchasedFrom`, merchant.uuid);

  const place = pcPlacement(user);
  if (place) {
    foundry.utils.setProperty(data, "flags.pokerole-collection.storage", place.storage);
    if (place.folder) data.folder = place.folder;
  }
  const actor = await Actor.implementation.create(data);

  let where = place?.label ?? null;
  const wantsTeam = place ? place.storage?.location === "party" : !pcActive();
  if (actor && wantsTeam && await addToSystemTeam(trainer, actor) && !place) where = t("Shop.PlacedInTeam");

  Hooks.callAll(`${MODULE_ID}.pokemonPurchased`, actor, user, merchant);
  return { actor, where };
}

async function logTransaction(merchant, actor, quote, received, premierGiven = 0) {
  const esc = foundry.utils.escapeHTML;
  const li = (img, text, right = "") => `<li><img src="${img}" width="20" height="20"> ${text}${right !== "" ? ` <span class="price">${right}</span>` : ""}</li>`;
  let html = `<div class="pokerole-market-log">
    <h3><i class="fas fa-store"></i> ${t("Shop.Chat.Title", { actor: esc(actor.name), merchant: esc(merchant.name) })}</h3>`;
  if (quote.buyLines.length) {
    html += `<div class="side"><strong>${t("Shop.Chat.Bought")}</strong><ul>${quote.buyLines.map(l => li(l.offer.img, `${l.qty}× ${esc(l.offer.name)}`,
      l.offer.cost ? (isItemCost(l.offer) ? `${l.offer.cost.qty * l.qty}× ${esc(l.offer.cost.name)}` : `⇄ ${esc(l.give?.name ?? l.offer.cost.name)}`)
        : `${l.total}${l.currency ? ` <img src="${currencyInfo(l.currency).icon}" width="14" height="14">` : ""}`)).join("")}</ul></div>`;
  }
  if (quote.orderLines.length) {
    html += `<div class="side"><strong>${t("Shop.Chat.Ordered")}</strong><ul>${quote.orderLines.map(l => li(l.offer.img,
      `${l.qty}× ${esc(l.offer.name)}`, t("Shop.Chat.OrderDue", { paid: l.now, total: l.total }))).join("")}</ul></div>`;
  }
  if (quote.sellLines.length) {
    html += `<div class="side"><strong>${t("Shop.Chat.Sold")}</strong><ul>${quote.sellLines.map(l => li(l.img, `${l.qty}× ${esc(l.name)}`, l.total)).join("")}</ul></div>`;
  }
  if (quote.itemCosts.length) {
    html += `<div class="side"><strong>${t("Shop.Chat.PaidWith")}</strong><ul>${quote.itemCosts.map(c => li(c.img, `${c.need}× ${esc(c.name)}`)).join("")}</ul></div>`;
  }
  if (premierGiven) {
    html += `<div class="side"><strong>${t("Shop.Chat.Bonus")}</strong><ul>${li(quote.premier.img, `${premierGiven}× ${esc(quote.premier.name)}`, t("Shop.Premier.Free"))}</ul></div>`;
  }
  const extras = [];
  if (quote.tierDiscount) extras.push(t("Shop.Chat.TierDiscount", { n: quote.tierDiscount }));
  if (quote.haggle) extras.push(t("Shop.Chat.Haggle", { n: quote.haggle }));
  for (const c of quote.currencyCosts) extras.push(`−${c.need} ${esc(c.name)}`);
  if (quote.newDebt) extras.push(t("Shop.Chat.OnCredit", { n: quote.newDebt }));
  if (quote.repay) extras.push(t("Shop.Chat.Repaid", { n: quote.repay }));
  if (extras.length) html += `<p class="extras">${extras.join(" · ")}</p>`;
  html += `<p class="total"><img src="${MONEY_ICON}" width="18" height="18"> ${t("Shop.Chat.Net")}: <strong>${quote.net > 0 ? "+" : ""}${quote.net}</strong></p></div>`;
  await postLog(html, { gmOnly: merchant.system.blackMarket || isStall(merchant) });
}
