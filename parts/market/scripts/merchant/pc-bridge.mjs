import { partHandleById } from "../../../../scripts/merged/shared.mjs";
const pcApi = () => {
  const mod = partHandleById("pokerole-pc");
  return mod?.active ? mod.api ?? null : null;
};

export const pcActive = () => !!pcApi()?.findPlacement;

export function pcFreeSlots(user) {
  const api = pcApi();
  return api?.freeSlots ? api.freeSlots(user) : Infinity;
}

export function pcPlacement(user) {
  return pcApi()?.findPlacement?.(user, { preferParty: true }) ?? null;
}
