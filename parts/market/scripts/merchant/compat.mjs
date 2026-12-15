import { MERCHANT_TYPE } from "./common.mjs";

export function patchSystemActor() {
  const cls = CONFIG.Actor.documentClass;
  const base = foundry.documents.Actor.prototype;
  if (cls === foundry.documents.Actor) return;

  for (const name of ["prepareBaseData", "prepareDerivedData", "getRollData"]) {
    const original = cls.prototype[name];
    if (typeof original !== "function") continue;
    cls.prototype[name] = function (...args) {
      return this.type === MERCHANT_TYPE ? base[name].apply(this, args) : original.apply(this, args);
    };
  }

  for (const name of ["_syncIconEffects", "_doSyncIconEffects"]) {
    const original = cls.prototype[name];
    if (typeof original !== "function") continue;
    cls.prototype[name] = function (...args) {
      return this.type === MERCHANT_TYPE ? undefined : original.apply(this, args);
    };
  }

  const effects = Object.getOwnPropertyDescriptor(cls.prototype, "temporaryEffects")?.get;
  if (effects) {
    Object.defineProperty(cls.prototype, "temporaryEffects", {
      configurable: true,
      get() { return this.type === MERCHANT_TYPE ? [] : effects.call(this); }
    });
  }
}

