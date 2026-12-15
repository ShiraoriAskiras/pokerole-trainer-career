import {
  MONEY_ICON, t, isActiveGMSelf, isTradeableItem, itemQty, actorMoney, stripHtml
} from "./const.mjs";
import { send } from "./socket.mjs";
import { takeItems, giveItems, postLog } from "./transfer.mjs";

const pendingInvites = new Map();
const trades = new Map();

export function gmHandle(msg) {
  if (!isActiveGMSelf()) return;
  switch (msg.type) {
    case "invite": return pendingInvites.set(msg.tradeId, msg);
    case "inviteAnswer": return onInviteAnswer(msg);
    case "offer": return onOffer(msg);
    case "ready": return onReady(msg);
    case "cancel": return onCancel(msg);
  }
}

export function gmOnUserConnected(user, connected) {
  if (connected || !isActiveGMSelf()) return;
  for (const trade of [...trades.values()]) {
    if (trade.sides.some(s => s.userId === user.id)) closeTrade(trade, "disconnected", { name: user.name });
  }
}

function broadcastState(trade) {
  for (const side of trade.sides) {
    const actor = fromUuidSync(side.actorUuid);
    side.available = actorMoney(actor);
  }
  send({ type: "state", trade: foundry.utils.deepClone(trade) });
}

function closeTrade(trade, reason, data = {}) {
  trades.delete(trade.id);
  send({ type: "closed", tradeId: trade.id, userIds: trade.sides.map(s => s.userId), reason, data });
}

function notice(userIds, key, data = {}) {
  send({ type: "notice", userIds, key, data });
}

function getTradeAndSide(msg) {
  const trade = trades.get(msg.tradeId);
  if (!trade) {
    send({ type: "closed", tradeId: msg.tradeId, userIds: [msg.userId], reason: "unknown", data: {} });
    return [];
  }
  const side = trade.sides.find(s => s.userId === msg.userId);
  return side ? [trade, side] : [];
}

function makeSide(userId, actor) {
  return {
    userId,
    userName: game.users.get(userId)?.name ?? "?",
    actorUuid: actor.uuid,
    actorName: actor.name,
    actorImg: actor.img,
    items: [],
    money: 0,
    available: actorMoney(actor),
    ready: false
  };
}

async function onInviteAnswer(msg) {
  const invite = pendingInvites.get(msg.tradeId);
  if (!invite) return;
  pendingInvites.delete(msg.tradeId);
  const userIds = [invite.fromUser, invite.toUser];

  if (!msg.accepted) {
    return send({ type: "closed", tradeId: msg.tradeId, userIds, reason: "declined",
      data: { name: game.users.get(invite.toUser)?.name ?? "?" } });
  }

  const fromUser = game.users.get(invite.fromUser);
  const toUser = game.users.get(invite.toUser);
  const fromActor = await fromUuid(invite.fromActor);
  const toActor = await fromUuid(msg.actorUuid);

  const valid = fromUser?.active && toUser?.active && fromActor && toActor
    && fromActor !== toActor
    && fromActor.testUserPermission(fromUser, "OWNER")
    && toActor.testUserPermission(toUser, "OWNER");
  if (!valid) {
    return send({ type: "closed", tradeId: msg.tradeId, userIds, reason: "invalid", data: {} });
  }

  const trade = {
    id: msg.tradeId,
    rev: 1,
    executing: false,
    sides: [makeSide(invite.fromUser, fromActor), makeSide(invite.toUser, toActor)]
  };
  trades.set(trade.id, trade);
  broadcastState(trade);
}

async function onOffer(msg) {
  const [trade, side] = getTradeAndSide(msg);
  if (!trade || trade.executing) return;
  const actor = await fromUuid(side.actorUuid);
  if (!actor) return closeTrade(trade, "invalid");

  const merged = new Map();
  for (const entry of msg.items ?? []) {
    const item = actor.items.get(entry.id);
    if (!isTradeableItem(item)) continue;
    const max = itemQty(item);
    if (max < 1) continue;
    const prev = merged.get(item.id)?.qty ?? 0;
    const qty = Math.min(max, Math.max(1, Math.floor(Number(entry.qty) || 1)) + prev);
    merged.set(item.id, {
      id: item.id, name: item.name, img: item.img, qty, max,
      description: stripHtml(item.system.description)
    });
  }
  side.items = [...merged.values()];
  side.money = Math.min(actorMoney(actor), Math.max(0, Math.floor(Number(msg.money) || 0)));

  trade.rev += 1;
  for (const s of trade.sides) s.ready = false;
  trade.lastChangedBy = side.userId;
  broadcastState(trade);
}

async function onReady(msg) {
  const [trade, side] = getTradeAndSide(msg);
  if (!trade || trade.executing) return;

  if (msg.rev !== trade.rev) return broadcastState(trade);

  const isEmpty = trade.sides.every(s => !s.items.length && !s.money);
  if (msg.ready && isEmpty) return;

  side.ready = !!msg.ready;
  trade.lastChangedBy = null;
  if (trade.sides.every(s => s.ready)) return execute(trade);
  broadcastState(trade);
}

function onCancel(msg) {
  const [trade, side] = getTradeAndSide(msg);
  if (!trade) return;
  closeTrade(trade, "cancelled", { name: side.userName });
}

async function execute(trade) {
  trade.executing = true;
  broadcastState(trade);

  const [a, b] = trade.sides;
  const actorA = await fromUuid(a.actorUuid);
  const actorB = await fromUuid(b.actorUuid);

  const problem = validate(a, actorA) ?? validate(b, actorB);
  if (problem) {
    trade.executing = false;
    trade.rev += 1;
    for (const s of trade.sides) s.ready = false;
    notice(trade.sides.map(s => s.userId), problem.key, problem.data);
    return broadcastState(trade);
  }

  try {
    const giftsToB = await takeItems(actorA, a.items);
    const giftsToA = await takeItems(actorB, b.items);

    await giveItems(actorB, giftsToB);
    await giveItems(actorA, giftsToA);

    const moneyA = actorMoney(actorA), moneyB = actorMoney(actorB);
    if (a.money || b.money) {
      await actorA.update({ "system.money": moneyA - a.money + b.money });
      await actorB.update({ "system.money": moneyB - b.money + a.money });
    }
  } catch (err) {
    console.error("pokerole-market | Ausführung fehlgeschlagen", err);
    return closeTrade(trade, "failed");
  }

  await postChatLog(trade);
  closeTrade(trade, "done");
}

function validate(side, actor) {
  if (!actor) return { key: "Notice.ActorMissing", data: { name: side.actorName } };
  if (side.money > actorMoney(actor)) return { key: "Notice.NotEnoughMoney", data: { name: side.actorName } };
  for (const entry of side.items) {
    const item = actor.items.get(entry.id);
    if (!isTradeableItem(item) || itemQty(item) < entry.qty) {
      return { key: "Notice.ItemMissing", data: { name: side.actorName, item: entry.name } };
    }
  }
  return null;
}

async function postChatLog(trade) {
  const describe = (side) => {
    const parts = side.items.map(i => `<li><img src="${i.img}" width="20" height="20"> ${i.qty}× ${foundry.utils.escapeHTML(i.name)}</li>`);
    if (side.money) parts.push(`<li><img src="${MONEY_ICON}" width="20" height="20"> ${side.money}</li>`);
    if (!parts.length) parts.push(`<li class="nothing">${t("Chat.Nothing")}</li>`);
    return `<div class="side"><strong>${foundry.utils.escapeHTML(side.actorName)}</strong> ${t("Chat.Gives")}<ul>${parts.join("")}</ul></div>`;
  };

  const [a, b] = trade.sides;
  const content = `<div class="pokerole-market-log">
    <h3><i class="fas fa-right-left"></i> ${t("Chat.Title")}</h3>
    ${describe(a)}${describe(b)}
  </div>`;

  await postLog(content);
}
