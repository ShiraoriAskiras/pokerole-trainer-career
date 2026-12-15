import { MODULE_ID } from "../const.mjs";
import { HOST_ID, partSettings } from "../../../../scripts/merged/shared.mjs";
const __settings = partSettings("market");

export function getEvents() {
  const list = __settings.get("events");
  return Array.isArray(list) ? list : [];
}

export const isEventActive = (ev, progress) =>
  ev?.active !== false && (ev.endsAt === null || ev.endsAt === undefined || progress < Number(ev.endsAt));

export function eventsFor(merchant, progress) {
  const sys = merchant?.system ?? {};
  return getEvents().filter(ev => {
    if (!isEventActive(ev, progress)) return false;
    if (ev.merchants?.length) return ev.merchants.includes(merchant.id);
    return !sys.blackMarket && !sys.stallOwner;
  });
}

export function eventModifier(merchant, offer, progress) {
  if (offer.cost) return 0;
  let pct = 0;
  for (const ev of eventsFor(merchant, progress)) {
    if (offer.kind === "pokemon") { if (ev.includePokemon) pct += Number(ev.change) || 0; continue; }
    if (!ev.pockets?.length || ev.pockets.includes(offer.pocket)) pct += Number(ev.change) || 0;
  }
  return Math.max(-100, pct);
}
