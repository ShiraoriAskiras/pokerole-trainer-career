import { MODULE_ID, t, isActiveGMSelf, isTradeableItem, itemQty } from "../const.mjs";
import { send } from "../socket.mjs";
import { takeItems, giveItems } from "../transfer.mjs";
import { MERCHANT_TYPE, isMerchant } from "../merchant/common.mjs";
import { HOST_ID } from "../../../../scripts/merged/shared.mjs";

export const isStallOf = (stall, trainer) => isMerchant(stall) && !!trainer && stall.system.stallOwner === trainer.id;
export const stallFor = (trainer) => game.actors.find(a => isStallOf(a, trainer)) ?? null;
export const allStalls = () => game.actors.filter(a => isMerchant(a) && a.system.stallOwner);

async function stallFolder() {
  const existing = game.folders.find(f => f.type === "Actor" && f.getFlag(HOST_ID, "stalls"));
  if (existing) return existing;
  return Folder.implementation.create({ name: t("Stall.Folder"), type: "Actor", color: "#2f9e5b", flags: { [HOST_ID]: { stalls: true } } });
}

const STALL_OPS = new Set(["stallCreate", "stallAdd", "stallPrice", "stallWithdraw", "stallSettings"]);

export function stallGmHandle(msg) {
  if (!STALL_OPS.has(msg.type) || !isActiveGMSelf()) return;
  const reply = (ok, key, data = {}) => send({ type: "stallResult", requestId: msg.requestId, userId: msg.userId, ok, key, data });
  handle(msg, reply).catch(err => {
    console.error("pokerole-market | Marktstand", err);
    reply(false, "Stall.Error.Failed");
  });
}

async function handle(msg, reply) {
  const user = game.users.get(msg.userId);
  const trainer = await fromUuid(msg.actorUuid);
  if (!user || trainer?.type !== "trainer" || !trainer.testUserPermission(user, "OWNER")) return reply(false, "Shop.Error.NoActor");

  if (msg.type === "stallCreate") {
    if (stallFor(trainer)) return reply(true, "Stall.Exists");
    const folder = await stallFolder();
    await Actor.implementation.create({
      name: t("Stall.DefaultName", { name: trainer.name }), type: MERCHANT_TYPE, img: trainer.img, folder: folder?.id,
      ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED },
      system: {
        stallOwner: trainer.id, open: true, buysFromPlayers: false, unlimitedMoney: true, haggle: false,
        premierBonus: false, restockOnProgress: false, specialsCount: 0, tiers: [], spendPerPoint: 0, orderDeposit: 100
      }
    });
    return reply(true, "Stall.Created");
  }

  const stall = stallFor(trainer);
  if (!stall) return reply(false, "Stall.Error.NoStall");

  if (msg.type === "stallSettings") {
    const update = {};
    if (typeof msg.open === "boolean") update["system.open"] = msg.open;
    if (typeof msg.greeting === "string") update["system.greeting"] = msg.greeting.slice(0, 200);
    if (typeof msg.name === "string" && msg.name.trim()) update.name = msg.name.trim().slice(0, 60);
    await stall.update(update);
    return reply(true, "Stall.Saved");
  }

  if (msg.type === "stallAdd") {
    const item = trainer.items.get(msg.itemId);
    const qty = Math.floor(Number(msg.qty) || 0);
    const price = Math.max(0, Math.floor(Number(msg.price) || 0));
    if (!isTradeableItem(item) || qty <= 0 || itemQty(item) < qty) return reply(false, "Shop.Error.NotOwned", { item: item?.name ?? "?" });
    const originalPrice = Math.max(0, Number(item.system.price) || 0);
    const [gift] = await takeItems(trainer, [{ id: item.id, qty }]);
    const stack = stall.items.find(i => i.type === gift.type && i.name === gift.name);
    if (stack) await stack.update({ "system.quantity": itemQty(stack) + qty, "system.price": price });
    else {
      gift.system.price = price;
      foundry.utils.setProperty(gift, `flags.${HOST_ID}`, { infinite: false, originalPrice });
      await stall.createEmbeddedDocuments("Item", [gift]);
    }
    return reply(true, "Stall.Added", { item: gift.name, qty, price });
  }

  const offer = stall.items.get(msg.offerId);
  if (!isTradeableItem(offer)) return reply(false, "Stall.Error.Gone");

  if (msg.type === "stallPrice") {
    await offer.update({ "system.price": Math.max(0, Math.floor(Number(msg.price) || 0)) });
    return reply(true, "Stall.Saved");
  }

  if (msg.type === "stallWithdraw") {
    const qty = Math.min(itemQty(offer), Math.max(1, Math.floor(Number(msg.qty) || itemQty(offer))));
    const originalPrice = offer.getFlag(HOST_ID, "originalPrice");
    const gifts = await takeItems(stall, [{ id: offer.id, qty }]);
    if (originalPrice !== undefined) for (const g of gifts) g.system.price = originalPrice;
    await giveItems(trainer, gifts);
    return reply(true, "Stall.Withdrawn", { item: offer.name, qty });
  }
}
