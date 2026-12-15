const PATCHED = Symbol.for("pokerole.sheetTabs.patched");
const registry = [];

export function getPokeroleSheetClass() {
  if (fallbackClass) return fallbackClass;
  for (const type of ["trainer", "pokemon"]) {
    const entry = CONFIG.Actor.sheetClasses?.[type]?.["pokerole.PokeroleActorSheet"];
    if (entry?.cls) return entry.cls;
  }
  return null;
}

export function getPokeroleSheetClasses() {
  const base = getPokeroleSheetClass();
  const found = new Set(base ? [base] : []);
  for (const type of ["trainer", "pokemon"]) {
    for (const entry of Object.values(CONFIG.Actor.sheetClasses?.[type] ?? {})) {
      const c = entry?.cls;
      if (!c) continue;
      if (base ? (c === base || c.prototype instanceof base) : String(entry.id ?? "").startsWith("pokerole.")) found.add(c);
    }
  }
  return [...found];
}

const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function patchClass(cls, cfg, isBase) {
  if (!own(cls, PATCHED)) cls[PATCHED] = new Set();
  if (cls[PATCHED].has(cfg.id)) return false;
  cls[PATCHED].add(cfg.id);

  const show = sheet => { try { return !!cfg.visible(sheet); } catch (e) { console.error(e); return false; } };
  const partDef = { template: cfg.template, scrollable: [""] };
  const proto = cls.prototype;
  const wrap = name => isBase || own(proto, name);

  if (cls.PARTS && !cls.PARTS[cfg.id]) cls.PARTS[cfg.id] = { ...partDef };

  if (wrap("_getTabs")) {
    const orig = proto._getTabs;
    proto._getTabs = function (...args) {
      const tabs = orig.apply(this, args) ?? {};
      if (!show(this)) { delete tabs[cfg.id]; return tabs; }
      const active = this.tabGroups?.primary === cfg.id;
      const tab = {
        id: cfg.id, group: "primary", icon: cfg.icon,
        label: game.i18n.localize(cfg.label),
        active, cssClass: active ? "active" : ""
      };
      if (!("biography" in tabs) || cfg.id in tabs) { tabs[cfg.id] = tab; return tabs; }
      const out = {};
      for (const [k, v] of Object.entries(tabs)) {
        if (k === "biography") out[cfg.id] = tab;
        out[k] = v;
      }
      return out;
    };
  }

  if (wrap("_configureRenderParts")) {
    const orig = proto._configureRenderParts;
    proto._configureRenderParts = function (options) {
      const parts = orig.call(this, options);
      if (!show(this)) delete parts[cfg.id];
      else parts[cfg.id] ??= { ...partDef };
      return parts;
    };
  }

  if (wrap("_preparePartContext")) {
    const orig = proto._preparePartContext;
    const marker = `__prepared_${cfg.id}`;
    proto._preparePartContext = async function (partId, context, options) {
      context = await orig.call(this, partId, context, options);
      if (partId === cfg.id && !context[marker]) {
        context[marker] = true;
        context.tab = this._getTabs()[cfg.id] ?? context.tab;
        Object.assign(context, await cfg.prepare(this, context));
      }
      return context;
    };
  }

  if (wrap("_prepareContext")) {
    const orig = proto._prepareContext;
    proto._prepareContext = async function (options) {
      if (this.tabGroups?.primary === cfg.id && !show(this)) this.tabGroups.primary = "attributes";
      return orig.call(this, options);
    };
  }

  if (cfg.onPatch) cfg.onPatch(cls);
  return true;
}

function applyAll(cfg) {
  const base = getPokeroleSheetClass();
  const classes = getPokeroleSheetClasses();
  let n = 0;
  for (const cls of classes) if (patchClass(cls, cfg, cls === base || !base)) n++;
  return { classes, n };
}

export function addSheetTab(cfg) {
  registry.push(cfg);
  if (cfg.actions) bindActions(cfg);
  if (cfg.onRender) Hooks.on("renderActorSheetV2", (app, element) => {
    const root = element instanceof HTMLElement ? element : element?.[0];
    const section = root?.querySelector(`section[data-tab="${cfg.id}"]`);
    if (section) cfg.onRender(app, section);
  });
  const { n } = applyAll(cfg);
  return n > 0;
}

function bindActions(cfg) {
  const attr = cfg.actionAttr ?? "pbadgeAction";
  const selector = `[data-${attr.replace(/[A-Z]/g, c => "-" + c.toLowerCase())}]`;
  Hooks.on("renderActorSheetV2", (app, element) => {
    const root = element instanceof HTMLElement ? element : element?.[0];
    const section = root?.querySelector(`section[data-tab="${cfg.id}"]`);
    if (!section || section.dataset.actionsBound) return;
    section.dataset.actionsBound = "1";
    section.addEventListener("click", async event => {
      const target = event.target.closest(selector);
      if (!target || !section.contains(target)) return;
      const handler = cfg.actions[target.dataset[attr]];
      if (!handler) return;
      event.preventDefault();
      event.stopPropagation();
      try { await handler.call(app, event, target); }
      catch (err) { console.error(`${cfg.id} |`, err); ui.notifications.error(err.message); }
    });
  });
}

let fallbackClass = null;
async function loadFallbackClass() {
  if (getPokeroleSheetClass()) return;
  try {
    const mod = await import(foundry.utils.getRoute("systems/pokerole/module/sheets/actor-sheet.mjs"));
    fallbackClass = mod.PokeroleActorSheet ?? null;
  } catch (err) { console.warn("Pokérole | Bogenklasse konnte nicht geladen werden", err); }
}

Hooks.once("ready", async () => {
  await loadFallbackClass();
  for (const cfg of registry) {
    const { classes, n } = applyAll(cfg);
    if (!classes.length) {
      console.warn(`${cfg.id} | Pokérole-Charakterbogen nicht gefunden, Reiter wird nicht hinzugefügt.`);
      continue;
    }
    if (n) console.log(`${cfg.id} | Reiter in ${n} weitere Bogenklasse(n) eingehängt:`, classes.map(c => c.name));
    for (const app of foundry.applications.instances.values()) {
      if (app.rendered && classes.some(c => app instanceof c)) app.render();
    }
  }
});
