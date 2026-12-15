import { t, isActiveGMSelf } from "../const.mjs";
import { send } from "../socket.mjs";
import { giveItems, postLog } from "../transfer.mjs";
import { isMerchant, getProgress } from "./common.mjs";
import { POKEDOLLAR, walletBalance, walletUpdateData, currencyInfo } from "../economy/currency.mjs";

const rest = (o) => Math.max(0, (Number(o.total) || 0) - (Number(o.paid) || 0));
const notify = (userId, key, data) => userId && send({ type: "notice", userIds: [userId], key, data, level: "info" });

async function setOrders(merchant, mutate) {
  const list = foundry.utils.deepClone(merchant.system.orders ?? []);
  mutate(list);
  await merchant.update({ "system.orders": list });
}

async function hand(order) {
  const actor = game.actors.get(order.actorId);
  if (!actor || !order.item) return false;
  await giveItems(actor, [foundry.utils.deepClone(order.item)]);
  return true;
}

export async function deliverDueOrders(progress = getProgress()) {
  let delivered = 0;
  for (const m of game.actors.filter(isMerchant)) {
    const due = (m.system.orders ?? []).filter(o => o.status === "open" && Number(o.dueAt) <= progress);
    for (const o of due) {
      await deliverOrder(m, o.id);
      delivered++;
    }
  }
  return delivered;
}

export async function deliverOrder(merchant, orderId) {
  const order = (merchant.system.orders ?? []).find(o => o.id === orderId);
  if (!order || !["open", "ready"].includes(order.status)) return;
  if (rest(order) > 0) {
    await setOrders(merchant, list => { list.find(o => o.id === orderId).status = "ready"; });
    notify(order.userId, "Orders.NoticeReady", { name: order.name, merchant: merchant.name, rest: rest(order) });
    return;
  }
  if (!(await hand(order))) return ui.notifications.warn(t("Orders.ActorMissing", { name: order.actorName }));
  await setOrders(merchant, list => { list.find(o => o.id === orderId).status = "done"; });
  notify(order.userId, "Orders.NoticeDelivered", { name: order.name, qty: order.qty, merchant: merchant.name });
  await postLog(`<div class="pokerole-market-log"><h3><i class="fas fa-truck"></i> ${t("Orders.ChatDelivered",
    { actor: foundry.utils.escapeHTML(order.actorName), merchant: foundry.utils.escapeHTML(merchant.name) })}</h3>
    <ul><li><img src="${order.img}" width="20" height="20"> ${order.qty}× ${foundry.utils.escapeHTML(order.name)}</li></ul></div>`,
    { gmOnly: merchant.system.blackMarket });
}

export async function cancelOrder(merchant, orderId) {
  const order = (merchant.system.orders ?? []).find(o => o.id === orderId);
  if (!order || !["open", "ready"].includes(order.status)) return;
  const actor = game.actors.get(order.actorId);
  const cur = order.currency || POKEDOLLAR;
  if (actor && order.paid) await actor.update(walletUpdateData({ [cur]: walletBalance(actor, cur) + Number(order.paid) }));
  await setOrders(merchant, list => { list.find(o => o.id === orderId).status = "cancelled"; });
  notify(order.userId, "Orders.NoticeCancelled", { name: order.name, merchant: merchant.name, paid: order.paid });
}

export async function onOrderPickup(msg) {
  if (!isActiveGMSelf()) return;
  const reply = (ok, key, data = {}) => send({ type: "orderResult", requestId: msg.requestId, userId: msg.userId, ok, key, data });
  const user = game.users.get(msg.userId);
  const merchant = await fromUuid(msg.merchantUuid);
  const order = merchant?.system.orders?.find(o => o.id === msg.orderId);
  const actor = order ? game.actors.get(order.actorId) : null;
  if (!isMerchant(merchant) || !order || order.status !== "ready") return reply(false, "Orders.Gone");
  if (!user || !actor?.testUserPermission(user, "OWNER")) return reply(false, "Shop.Error.NoActor");

  const cur = order.currency || POKEDOLLAR;
  const due = rest(order);
  const have = walletBalance(actor, cur);
  if (have < due) return reply(false, "Orders.NotEnough", { missing: due - have, currency: currencyInfo(cur).name });

  await actor.update(walletUpdateData({ [cur]: have - due }));
  await hand(order);
  const update = {};
  if (!cur && !merchant.system.unlimitedMoney) update["system.money"] = (merchant.system.money ?? 0) + due;
  if (!cur) update[`system.reputation.${actor.id}.spent`] = (Number(merchant.system.reputation?.[actor.id]?.spent) || 0) + due;
  const list = foundry.utils.deepClone(merchant.system.orders);
  Object.assign(list.find(o => o.id === order.id), { status: "done", paid: order.total });
  update["system.orders"] = list;
  await merchant.update(update);
  reply(true, "Orders.PickedUp", { name: order.name, qty: order.qty });
}
