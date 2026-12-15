const HAS = (o) => o && typeof o === "object" && Object.keys(o).length > 0;

function flagUpdate(src, host, CFG) {
  const flags = src?.flags ?? {};
  const out = {};
  for (const p of Object.values(CFG.parts)) {
    const old = flags[p.old];
    if (!HAS(old)) continue;
    for (const [k, v] of Object.entries(old)) {
      const nk = p.flags?.[k] ?? k;
      if (flags[host]?.[nk] !== undefined) continue;
      out[`flags.${host}.${nk}`] = v;
    }
  }
  return out;
}

function pathUpdate(src, CFG, host) {
  const out = {};
  const fix = (s) => {
    if (typeof s !== "string") return s;
    let r = s;
    for (const p of Object.values(CFG.parts)) {
      r = r.split(`modules/${p.old}/`).join(`modules/${host}/parts/${p.short}/`);
      for (const q of ['"', "'", "`"]) {
        r = r.split(`game.modules.get(${q}${p.old}${q})?.api`).join(`game.modules.get(${q}${host}${q})?.api?.${p.short}`);
        r = r.split(`game.modules.get(${q}${p.old}${q}).api`).join(`game.modules.get(${q}${host}${q}).api.${p.short}`);
      }
    }
    return r;
  };
  for (const path of ["img", "command", "texture.src", "prototypeToken.texture.src", "src"]) {
    const v = foundry.utils.getProperty(src, path);
    const f = fix(v);
    if (f !== v) out[path] = f;
  }
  return out;
}

async function updateAll(cls, docs, host, CFG, count, parent, opts) {
  const updates = [];
  for (const d of docs) {
    const s = d._source ?? d;
    const u = { ...flagUpdate(s, host, CFG), ...pathUpdate(s, CFG, host) };
    if (Object.keys(u).length) updates.push({ _id: d.id, ...u });
  }
  for (let i = 0; i < updates.length; i += 100) {
    await cls.updateDocuments(updates.slice(i, i + 100), { ...opts, parent, render: false, diff: false });
  }
  count.n += updates.length;
}

export async function runMigration(host, CFG) {
  const done = game.settings.get(host, "mergeMigrations") ?? {};
  if (done[CFG.id]) return null;
  const count = { n: 0 };
  const opts = { [host]: { migration: true } };
  const C = (name) => CONFIG[name]?.documentClass;

  const top = [
    ["Actor", game.actors], ["Item", game.items], ["JournalEntry", game.journal], ["Scene", game.scenes],
    ["Combat", game.combats], ["ChatMessage", game.messages], ["User", game.users], ["Folder", game.folders],
    ["Macro", game.macros], ["RollTable", game.tables], ["Playlist", game.playlists], ["Cards", game.cards]
  ];
  for (const [name, coll] of top) if (coll && C(name)) await updateAll(C(name), coll.contents, host, CFG, count, undefined, opts);

  const embedded = [
    [game.actors, "items", "Item"], [game.actors, "effects", "ActiveEffect"], [game.items, "effects", "ActiveEffect"],
    [game.journal, "pages", "JournalEntryPage"], [game.scenes, "tokens", "Token"], [game.combats, "combatants", "Combatant"]
  ];
  for (const [coll, field, name] of embedded) {
    for (const parent of coll ?? []) {
      const docs = parent[field]?.contents ?? [];
      if (docs.length && C(name)) await updateAll(C(name), docs, host, CFG, count, parent, opts);
    }
  }

  for (const scene of game.scenes ?? []) {
    for (const t of scene.tokens) {
      if (t.actorLink || !t.actor) continue;
      const u = flagUpdate(t.delta?._source ?? {}, host, CFG);
      if (Object.keys(u).length) { await t.actor.update(u, opts); count.n++; }
      for (const it of t.delta?.items ?? []) {
        const iu = { ...flagUpdate(it._source ?? it, host, CFG), ...pathUpdate(it._source ?? it, CFG, host) };
        const item = t.actor.items.get(it.id);
        if (item && Object.keys(iu).length) { await item.update(iu, opts); count.n++; }
      }
    }
  }

  let settings = 0;
  const world = game.settings.storage.get("world");
  for (const p of Object.values(CFG.parts)) {
    for (const s of world?.contents ?? world ?? []) {
      const key = s.key ?? "";
      if (!key.startsWith(`${p.old}.`)) continue;
      const oldKey = key.slice(p.old.length + 1);
      const newKey = p.settings?.[oldKey] ?? oldKey;
      const reg = game.settings.settings.get(`${host}.${newKey}`);
      if (!reg || reg.scope !== "world") continue;
      let value = s.value;
      try { value = typeof value === "string" ? JSON.parse(value) : value; } catch {  }
      try { await game.settings.set(host, newKey, value); settings++; } catch (err) { console.warn(`${host} | Einstellung ${key}`, err); }
    }
  }

  let types = 0;
  for (const [from, to] of Object.entries(CFG.types ?? {})) {
    for (const id of game.actors.invalidDocumentIds ?? []) {
      const actor = game.actors.getInvalid?.(id);
      const src = actor?._source;
      if (!src || src.type !== from) continue;
      try {
        await actor.update({ type: to, system: src.system ?? {} }, { ...opts, recursive: false, diff: false });
        types++;
      } catch (err) {
        console.warn(`${host} | Typ von ${src.name} nicht umstellbar`, err);
        ui.notifications.warn(`${src.name}: ${from} → ${to} – bitte neu anlegen.`, { permanent: true });
      }
    }
  }
  count.n += types;

  await game.settings.set(host, "mergeMigrations", { ...done, [CFG.id]: true });
  return { documents: count.n, settings };
}

export function runClientMigration(host, CFG) {
  const marker = `${host}.mergeClient.${CFG.id}`;
  if (localStorage.getItem(marker)) return;
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
  for (const p of Object.values(CFG.parts)) {
    for (const key of keys) {
      if (!key?.startsWith(`${p.old}.`)) continue;
      const oldKey = key.slice(p.old.length + 1);
      const nk = p.settings?.[oldKey] ?? oldKey;
      const newKey = `${host}.${nk}`;
      if (localStorage.getItem(newKey) !== null) continue;
      const raw = localStorage.getItem(key);
      const reg = game.settings.settings.get(newKey);
      if (reg?.scope === "client") {
        let value = raw;
        try { value = JSON.parse(raw); } catch {  }
        game.settings.set(host, nk, value).catch(() => localStorage.setItem(newKey, raw));
      } else localStorage.setItem(newKey, raw);
    }
  }
  try {
    const kb = foundry.utils.deepClone(game.settings.get("core", "keybindings") ?? {});
    let changed = false;
    for (const p of Object.values(CFG.parts)) {
      for (const [k, v] of Object.entries(kb)) {
        if (!k.startsWith(`${p.old}.`)) continue;
        const action = k.slice(p.old.length + 1);
        const nk = `${host}.${p.keybindings?.[action] ?? action}`;
        if (!(nk in kb)) { kb[nk] = v; changed = true; }
      }
    }
    if (changed) game.settings.set("core", "keybindings", kb);
  } catch {  }
  localStorage.setItem(marker, "1");
}
