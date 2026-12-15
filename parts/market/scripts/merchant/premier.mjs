import { MODULE_ID } from "../const.mjs";
import { HOST_ID, partSettings } from "../../../../scripts/merged/shared.mjs";
const __settings = partSettings("market");

export const PREMIER_STEP = 10;

export const premierUuid = () => String(__settings.get("premierBallUuid") ?? "").trim();

export function premierItemSync() {
  const uuid = premierUuid();
  if (!uuid) return null;
  try { return fromUuidSync(uuid) ?? null; } catch { return null; }
}

export const premierActive = (merchant) => !!merchant?.system?.premierBonus && !!premierUuid();

export function premierBonus(merchant, buyLines) {
  if (!premierActive(merchant)) return 0;
  const premierName = (premierItemSync()?.name ?? "").trim().toLowerCase();
  let bonus = 0;
  for (const l of buyLines) {
    const o = l.offer;
    if (o.kind !== "item" || o.cost || o.currency || o.pocket !== "pokeball") continue;
    if (premierName && o.name.trim().toLowerCase() === premierName) continue;
    bonus += Math.floor(l.qty / PREMIER_STEP);
  }
  return bonus;
}
