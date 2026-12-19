#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadBasketByName,
  normalizeBasketName,
  saveBasket,
} from "../lib/basket-store.js";

const dir = mkdtempSync(join(tmpdir(), "compari5-baskets-"));
process.env.COMPARI5_BASKET_DIR = dir;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

try {
  assert.equal(normalizeBasketName("  Weekly oats  "), "Weekly oats");
  assert.equal(normalizeBasketName("weekly oats"), "weekly oats");

  const first = await saveBasket({
    name: "Weekly oats",
    location: { lat: 12.91, lng: 77.64, label: "HSR Layout" },
    items: [
      {
        key: "zepto:1",
        platform: "zepto",
        id: "1",
        name: "Disano Rolled Oats",
        price: 166,
        qty: 1,
        query: "oats",
      },
    ],
  });
  assert.equal(first.name, "Weekly oats");

  let duplicateError = "";
  try {
    await saveBasket({
      name: "weekly oats",
      location: { lat: 12.91, lng: 77.64, label: "HSR Layout" },
      items: first.items,
    });
  } catch (err) {
    duplicateError = err.message;
  }
  assert.match(duplicateError, /already saved/i);

  const loaded = await loadBasketByName("WEEKLY OATS");
  assert.equal(loaded.name, "Weekly oats");
  assert.equal(loaded.items[0].id, "1");
  assert.equal(loaded.location.label, "HSR Layout");

  const missing = await loadBasketByName("missing basket");
  assert.equal(missing, null);

  console.log("Basket store checks passed.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
