import { mkdirSync, readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import {
  assertBasketName,
  basketNameKey,
  normalizeBasketName,
} from "./basket-names.js";

export { normalizeBasketName };

function basketDir() {
  return process.env.COMPARI5_BASKET_DIR || join(process.cwd(), ".data");
}

function localPath() {
  return join(basketDir(), "baskets.json");
}

function supabaseEnabled() {
  return Boolean(
    process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

function netlifyBlobsEnabled() {
  if (process.env.COMPARI5_BASKET_DIR) return false;
  return Boolean(
    process.env.NETLIFY ||
      process.env.NETLIFY_BLOBS_CONTEXT ||
      process.env.USE_NETLIFY_BLOBS === "1"
  );
}

function readLocal() {
  const path = localPath();
  try {
    if (!existsSync(path)) return [];
    const raw = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeLocal(rows) {
  mkdirSync(basketDir(), { recursive: true });
  writeFileSync(localPath(), JSON.stringify(rows, null, 2));
}

async function getBasketBlobStore() {
  const { getStore } = await import("@netlify/blobs");
  return getStore("compari5-baskets");
}

async function readRows() {
  if (netlifyBlobsEnabled()) {
    try {
      const store = await getBasketBlobStore();
      const data = await store.get("baskets", { type: "json" });
      if (Array.isArray(data)) return data;
    } catch {
      // fall through to local files
    }
  }
  return readLocal();
}

async function writeRows(rows) {
  if (netlifyBlobsEnabled()) {
    try {
      const store = await getBasketBlobStore();
      await store.setJSON("baskets", rows);
      return;
    } catch {
      // fall through to local files
    }
  }
  writeLocal(rows);
}

function cleanLocation(location) {
  if (!location || location.lat == null || location.lng == null) return null;
  return {
    lat: Number(location.lat),
    lng: Number(location.lng),
    label: location.label || "",
    city: location.city || "",
    postalCode: location.postalCode || "",
    locality: location.locality || "",
  };
}

function cleanItems(items) {
  if (!Array.isArray(items) || !items.length) {
    throw new Error("Add at least one product before saving a basket.");
  }
  return items.map((item) => ({
    key: String(item.key || `${item.platform}:${item.id}`),
    platform: String(item.platform || ""),
    id: String(item.id || ""),
    name: String(item.name || ""),
    quantity: item.quantity || "",
    price: Number(item.price),
    mrp: item.mrp == null ? null : Number(item.mrp),
    url: item.url || "",
    image: item.image || "",
    eta: item.eta || "",
    query: item.query || item.name || "",
    qty: Math.max(1, Number(item.qty) || 1),
  }));
}

function toRecord({ name, location, items }) {
  const normalized = assertBasketName(name);
  return {
    id: `basket_${Date.now().toString(36)}`,
    name: normalized,
    nameKey: basketNameKey(normalized),
    savedAt: Date.now(),
    location: cleanLocation(location),
    items: cleanItems(items),
  };
}

async function supabaseFetch(path, options = {}) {
  const url = `${process.env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${path}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { res, body };
}

function fromSupabase(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    nameKey: row.name_key,
    savedAt: row.saved_at ? Date.parse(row.saved_at) : Date.now(),
    location: row.location || null,
    items: Array.isArray(row.items) ? row.items : [],
  };
}

export async function saveBasket(input) {
  const record = toRecord(input);

  if (supabaseEnabled()) {
    const existing = await loadBasketByName(record.name);
    if (existing) {
      throw new Error(`“${record.name}” is already saved. Pick another name.`);
    }
    const { res, body } = await supabaseFetch("compari5_baskets", {
      method: "POST",
      body: JSON.stringify({
        name: record.name,
        name_key: record.nameKey,
        location: record.location,
        items: record.items,
      }),
    });
    if (res.status === 409) {
      throw new Error(`“${record.name}” is already saved. Pick another name.`);
    }
    if (!res.ok) {
      throw new Error("Could not save this basket right now.");
    }
    return fromSupabase(Array.isArray(body) ? body[0] : body) || record;
  }

  const rows = await readRows();
  if (rows.some((row) => row.nameKey === record.nameKey)) {
    throw new Error(`“${record.name}” is already saved. Pick another name.`);
  }
  await writeRows([record, ...rows]);
  return record;
}

export async function loadBasketByName(name) {
  const key = basketNameKey(name);
  if (!key) return null;

  if (supabaseEnabled()) {
    const { res, body } = await supabaseFetch(
      `compari5_baskets?name_key=eq.${encodeURIComponent(key)}&select=*`,
      { method: "GET" }
    );
    if (!res.ok) {
      throw new Error("Could not open this basket right now.");
    }
    return fromSupabase(Array.isArray(body) ? body[0] : null);
  }

  const rows = await readRows();
  return rows.find((row) => row.nameKey === key) || null;
}
