import { MODULE_ID, itemQty } from "./const.mjs";
import { HOST_ID, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("market");

export async function takeItems(actor, entries, { keep = () => false } = {}) {
  const gifts = [];
  const updates = [];
  const deletions = [];
  for (const entry of entries) {
    const item = actor.items.get(entry.id);
    const snapshot = item.toObject();
    delete snapshot._id;
    delete snapshot.sort;
    if (snapshot.flags?.[HOST_ID]) delete snapshot.flags[HOST_ID];
    snapshot.system.quantity = entry.qty;
    gifts.push(snapshot);

    if (keep(item)) continue;
    const rest = itemQty(item) - entry.qty;
    if (rest > 0) updates.push({ _id: item.id, "system.quantity": rest });
    else deletions.push(item.id);
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  if (deletions.length) await actor.deleteEmbeddedDocuments("Item", deletions);
  return gifts;
}

export async function giveItems(actor, gifts) {
  const updates = [];
  const creations = [];
  for (const gift of gifts) {
    const stack = actor.items.find(i => i.type === gift.type && i.name === gift.name);
    const pending = stack && updates.find(u => u._id === stack.id);
    const newStack = !stack && creations.find(c => c.type === gift.type && c.name === gift.name);
    if (pending) pending["system.quantity"] += gift.system.quantity;
    else if (stack) updates.push({ _id: stack.id, "system.quantity": itemQty(stack) + gift.system.quantity });
    else if (newStack) newStack.system.quantity += gift.system.quantity;
    else creations.push(gift);
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  if (creations.length) await actor.createEmbeddedDocuments("Item", creations);
}

export async function postLog(content, { gmOnly = false } = {}) {
  const mode = __settings.get("chatLog");
  if (mode === "none") return;
  const data = { content, speaker: { alias: game.i18n.localize("POKEROLE_MARKET.Chat.Speaker") } };
  if (mode === "gm" || gmOnly) data.whisper = game.users.filter(u => u.isGM).map(u => u.id);
  await ChatMessage.create(data);
}
