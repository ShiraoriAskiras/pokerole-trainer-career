import { MODULE_ID, isTradeableItem, itemQty } from "../const.mjs";
import { isMerchant, getOffers, getProgress } from "./common.mjs";
import { HOST_ID } from "../../../../scripts/merged/shared.mjs";

export async function restockMerchant(merchant, progress = getProgress()) {
  const itemUpdates = [];
  for (const item of merchant.items.contents.filter(isTradeableItem)) {
    const f = item.flags?.[HOST_ID] ?? {};
    const target = Math.floor(Number(f.restockTo) || 0);
    if (f.infinite || target <= 0 || itemQty(item) >= target) continue;
    itemUpdates.push({ _id: item.id, "system.quantity": target });
  }
  if (itemUpdates.length) await merchant.updateEmbeddedDocuments("Item", itemUpdates);

  const update = {};
  const pokemon = foundry.utils.deepClone(merchant.system.pokemon ?? []);
  let monChanged = false;
  for (const p of pokemon) {
    const target = Math.floor(Number(p.restockTo) || 0);
    if (!p.infinite && target > 0 && (Number(p.qty) || 0) < target) { p.qty = target; monChanged = true; }
  }
  if (monChanged) update["system.pokemon"] = pokemon;
  update["system.specials"] = drawSpecials(merchant, progress);
  await merchant.update(update);
  return itemUpdates.length + (monChanged ? 1 : 0);
}

export function drawSpecials(merchant, progress = getProgress()) {
  const pool = getOffers(merchant).filter(o => o.pool && !o.hidden && o.minProgress <= progress).map(o => o.key);
  const n = Math.max(0, Math.floor(Number(merchant.system.specialsCount) || 0));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n);
}

export async function restockAll({ onlyAuto = false, progress = getProgress() } = {}) {
  let count = 0;
  for (const m of game.actors.filter(isMerchant)) {
    if (m.system.stallOwner) continue;
    if (onlyAuto && !m.system.restockOnProgress) continue;
    await restockMerchant(m, progress);
    count++;
  }
  return count;
}
