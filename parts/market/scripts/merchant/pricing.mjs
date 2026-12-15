import { isTradeableItem } from "../const.mjs";

const byUuid = new Map();
let packIndex = null;
let building = null;

const priceOf = (doc) => Math.max(0, Number(doc?.system?.price) || 0);
const key = (name) => String(name ?? "").trim().toLowerCase();

function worldPrice(name) {
  const k = key(name);
  const match = game.items.find(i => isTradeableItem(i) && key(i.name) === k);
  return match ? priceOf(match) : null;
}

async function buildPackIndex() {
  const map = new Map();
  const packs = game.packs.filter(p => p.documentName === "Item")
    .sort((a, b) => (b.metadata.packageName === "pokerole") - (a.metadata.packageName === "pokerole"));
  for (const pack of packs) {
    try {
      const index = await pack.getIndex({ fields: ["system.price"] });
      for (const e of index) {
        if (e.type !== "item") continue;
        const k = key(e.name);
        if (!map.has(k)) map.set(k, priceOf(e));
      }
    } catch (err) {  }
  }
  packIndex = map;
}

async function linkedPrice(item) {
  const sources = [item._stats?.duplicateSource, item._stats?.compendiumSource, item.flags?.core?.sourceId].filter(Boolean);
  for (const src of sources) {
    if (!byUuid.has(src)) {
      const doc = await fromUuid(src).catch(() => null);
      byUuid.set(src, doc?.type === "item" ? priceOf(doc) : null);
    }
    const p = byUuid.get(src);
    if (p !== null && p !== undefined) return p;
  }
  return null;
}

export async function referencePrice(item) {
  const world = worldPrice(item.name);
  if (world !== null) return world;
  const linked = await linkedPrice(item);
  if (linked !== null) return linked;
  if (!packIndex) await (building ??= buildPackIndex());
  return packIndex.get(key(item.name)) ?? 0;
}

export async function sellPrice(merchant, item) {
  const ref = await referencePrice(item);
  return Math.max(0, Math.floor(ref * (merchant.system.buyFactor ?? 0.25)));
}

export function resetPriceCache() {
  byUuid.clear();
}
