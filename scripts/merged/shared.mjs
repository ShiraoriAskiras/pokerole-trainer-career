import { runMigration, runClientMigration } from "./migrate.mjs";
import { offerDisable, oldActive } from "./gate.mjs";
import { groupSettings } from "./settings-groups.mjs";
import { GROUPS } from "./groups.mjs";

export const HOST_ID = "pokerole-trainer-career";
const CFG = {
  "id": "pokerole-trainer-career-merge-1",
  "primary": "market",
  "parts": {
    "market": {
      "old": "pokerole-market",
      "short": "market",
      "settings": {},
      "keybindings": {},
      "flags": {}
    },
    "badges": {
      "old": "pokerole-badges",
      "short": "badges",
      "settings": {
        "enabled": "badges_enabled"
      },
      "keybindings": {},
      "flags": {}
    },
    "prizemoney": {
      "old": "pokerole-prizemoney",
      "short": "prizemoney",
      "settings": {},
      "keybindings": {},
      "flags": {}
    }
  },
  "alias": {
    "pokerole-combat": {
      "host": "pokerole-combat-flow",
      "short": "combat",
      "primary": true
    },
    "pokerole-wille": {
      "host": "pokerole-combat-flow",
      "short": "wille",
      "primary": false
    },
    "pokerole-vs-screen": {
      "host": "pokerole-combat-flow",
      "short": "vsScreen",
      "primary": false
    },
    "pokerole-pc": {
      "host": "pokerole-collection",
      "short": "pc",
      "primary": true
    },
    "pokerole-pokedex": {
      "host": "pokerole-collection",
      "short": "pokedex",
      "primary": false
    },
    "pokerole-catch": {
      "host": "pokerole-collection",
      "short": "catch",
      "primary": false
    },
    "pokerole-trade": {
      "host": "pokerole-collection",
      "short": "trade",
      "primary": false
    },
    "pokerole-market": {
      "host": "pokerole-trainer-career",
      "short": "market",
      "primary": true
    },
    "pokerole-badges": {
      "host": "pokerole-trainer-career",
      "short": "badges",
      "primary": false
    },
    "pokerole-prizemoney": {
      "host": "pokerole-trainer-career",
      "short": "prizemoney",
      "primary": false
    },
    "pokerole-evolution": {
      "host": "pokerole-progression",
      "short": "evolution",
      "primary": true
    },
    "pokerole-training": {
      "host": "pokerole-progression",
      "short": "training",
      "primary": false
    },
    "pokerole-attackendex": {
      "host": "pokerole-movedex",
      "short": "attackendex",
      "primary": true
    },
    "pokerole-wild": {
      "host": "pokerole-movedex",
      "short": "wild",
      "primary": false
    }
  },
  "types": {
    "pokerole-market.merchant": "pokerole-trainer-career.merchant"
  },
  "fallback": {
    "Intro": "{title} replaces these modules that are still active:",
    "Question": "Turn them off and reload now? Saved data and settings are carried over automatically afterwards. The old data is kept.",
    "StillActive": "{title}: the old single modules are still active – effects apply twice. Please turn them off in Manage Modules.",
    "PlayerWarn": "{title}: the GM still has to turn off the old single modules.",
    "Migrated": "{title}: data carried over ({docs} documents, {settings} settings).",
    "Failed": "{title}: carrying over the data failed – details in the console (F12). The old data is unchanged."
  }
};
const SUBS = {};
const SETTING_PART = {};

export function partHandle(short) {
  const base = {
    get api() { return SUBS[short]; },
    set api(v) { SUBS[short] = v; attach(short, v); },
    get active() { return !!game.modules.get(HOST_ID)?.active; },
    get id() { return HOST_ID; }
  };
  return new Proxy(base, { get: (t, p) => (p in t ? t[p] : game.modules.get(HOST_ID)?.[p]) });
}
export function partHandleById(oldId) {
  const a = CFG.alias[oldId];
  if (!a) return game.modules.get(oldId);
  if (a.host === HOST_ID) return partHandle(a.short);
  return new Proxy({}, {
    get: (t, p) => {
      const m = game.modules.get(a.host);
      if (p === "active") return !!m?.active;
      if (p === "api") return a.primary ? m?.api : m?.api?.[a.short];
      if (p === "id") return a.host;
      return m?.[p];
    }
  });
}
function attach(short, v) {
  const mod = game.modules?.get(HOST_ID);
  const api = mod?.api;
  if (!api || typeof api !== "object") return;
  api[short] = v;
  if (short === CFG.primary && v && typeof v === "object") {
    for (const [k, f] of Object.entries(v)) if (!(k in api) || api[k] === undefined) api[k] = f;
  }
}

const mapKey = (short, kind) => (k) => CFG.parts[short]?.[kind]?.[k] ?? k;
export function partSettings(short) {
  const m = mapKey(short, "settings");
  return {
    register: (k, d) => { SETTING_PART[m(k)] = short; return game.settings.register(HOST_ID, m(k), d); },
    registerMenu: (k, d) => game.settings.registerMenu(HOST_ID, m(k), d),
    get: (k, ...r) => game.settings.get(HOST_ID, m(k), ...r),
    set: (k, ...r) => game.settings.set(HOST_ID, m(k), ...r)
  };
}
export function partKeybindings(short) {
  const m = mapKey(short, "keybindings");
  return {
    register: (k, d) => game.keybindings.register(HOST_ID, m(k), d),
    get: (k) => game.keybindings.get(HOST_ID, m(k)),
    set: (k, v) => game.keybindings.set(HOST_ID, m(k), v)
  };
}

export function partSocket(short) {
  const ch = `module.${HOST_ID}`;
  return {
    on: (fn) => game.socket.on(ch, (msg, ...r) => {
      if (!msg || typeof msg !== "object" || msg.__part !== short) return;
      const { __part, ...data } = msg;
      return fn(data, ...r);
    }),
    emit: (data, ...r) => game.socket.emit(ch, { ...(data ?? {}), __part: short }, ...r)
  };
}
export const hostOnly = (fn) => (msg, ...r) => (msg && typeof msg === "object" && msg.__part ? undefined : fn(msg, ...r));

Hooks.once("setup", () => Hooks.once("ready", () => {
  try { groupSettings(HOST_ID, GROUPS, (k) => SETTING_PART[k]); }
  catch (err) { console.warn(`${HOST_ID} | Einstellungs-Gruppen`, err); }
}));

Hooks.once("init", () => {
  game.settings.register(HOST_ID, "mergeMigrations", { scope: "world", config: false, type: Object, default: {} });
  const mod = game.modules.get(HOST_ID);
  let base = mod.api;
  Object.defineProperty(mod, "api", {
    configurable: true,
    get: () => base,
    set: (v) => {
      base = v;
      if (v && typeof v === "object") for (const [k, a] of Object.entries(SUBS)) if (!(k in v)) v[k] = a;
    }
  });
  if (!base) base = {};
  for (const [k, a] of Object.entries(SUBS)) attach(k, a);
});

const OLD = Object.values(CFG.parts).map(p => p.old);
const L = (k, d) => {
  const key = `MERGE.${k}`;
  const txt = game.i18n.has?.(key) ? (d ? game.i18n.format(key, d) : game.i18n.localize(key)) : null;
  return txt ?? (CFG.fallback[k] ?? k).replace(/\{(\w+)\}/g, (_, x) => d?.[x] ?? "");
};

Hooks.once("ready", async () => {
  if (await offerDisable(HOST_ID, OLD, L)) return;
  if (oldActive(OLD).length) return;
  try { runClientMigration(HOST_ID, CFG); } catch (err) { console.warn(`${HOST_ID} | client migration`, err); }
  if (!game.user.isActiveGM) return;
  try {
    const r = await runMigration(HOST_ID, CFG);
    if (r && (r.documents || r.settings)) ui.notifications.info(L("Migrated", { title: game.modules.get(HOST_ID)?.title, docs: r.documents, settings: r.settings }));
  } catch (err) {
    console.error(`${HOST_ID} | Datenübernahme fehlgeschlagen`, err);
    ui.notifications.error(L("Failed", { title: game.modules.get(HOST_ID)?.title }), { permanent: true });
  }
});
