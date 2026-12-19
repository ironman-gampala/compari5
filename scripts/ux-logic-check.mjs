#!/usr/bin/env node
import { parseSize, sizeKey, unitPriceNumber } from "../lib/units.js";
import { matchKey, buildMatchGroups } from "../lib/match.js";
import {
  filterProductsByQuery,
  rankProducts,
  dedupeProducts,
} from "../lib/relevance.js";
import { insightFromMatches, pickLowestToAdd } from "../lib/compare.js";

const failures = [];
function assert(cond, msg) {
  if (!cond) failures.push(msg);
}

const pack = parseSize("250 ml x 8");
assert(pack?.liters === 2, `250 ml x 8 should be 2L, got ${pack?.liters}`);
assert(sizeKey({ quantity: "2 x 200 ml" }) === "v:400", "2 x 200 ml size key");
assert(
  Math.round(unitPriceNumber({ price: 36, quantity: "2 x 200 ml" })) === 90,
  "2 x 200 ml unit price"
);

const zepto = {
  name: "Amul Taaza Toned Fresh Milk | Pouch",
  quantity: "500 ml",
  brand: "Amul",
  platform: "zepto",
  price: 30,
};
const blinkit = {
  name: "Amul Taaza Toned Milk",
  quantity: "500 ml",
  brand: "Amul",
  platform: "blinkit",
  price: 30,
};
assert(
  matchKey(zepto) === matchKey(blinkit),
  `Taaza 500ml keys should match: ${matchKey(zepto)} vs ${matchKey(blinkit)}`
);
assert(
  sizeKey({ quantity: "250 ml x 8" }) !== sizeKey({ quantity: "250 ml" }),
  "8-pack must not match single 250 ml"
);

const groups = buildMatchGroups(
  [
    { ...blinkit, id: "b" },
    { ...zepto, id: "z" },
    {
      id: "bb",
      name: "Amul Slim N Trim Milk",
      quantity: "180 ml",
      brand: "Amul",
      platform: "bigbasket",
      price: 10,
    },
  ],
  ["blinkit", "zepto", "bigbasket"]
);
assert(groups.length === 1, "only Taaza 500ml should group");
const insight = insightFromMatches(groups, [
  { id: "blinkit", label: "Blinkit" },
  { id: "zepto", label: "Zepto" },
  { id: "bigbasket", label: "BigBasket" },
]);
assert(insight?.best?.floor === 30, "winner should be matched pack price");

const filtered = {
  blinkit: { products: [{ ...blinkit, id: "b" }] },
  zepto: { products: [{ ...zepto, id: "z" }] },
  bigbasket: {
    products: [
      {
        id: "bb",
        name: "Amul Slim N Trim Milk",
        quantity: "180 ml",
        brand: "Amul",
        platform: "bigbasket",
        price: 10,
      },
    ],
  },
};
const add = pickLowestToAdd(filtered, groups, [
  { id: "blinkit", label: "Blinkit" },
  { id: "zepto", label: "Zepto" },
  { id: "bigbasket", label: "BigBasket" },
]);
assert(add?.price === 30, "add lowest should use matched item, not ₹10 slim milk");

const ranked = rankProducts(
  filterProductsByQuery(
    [
      { name: "Amul Kool Rose", brand: "Amul", quantity: "200 ml", price: 25 },
      { name: "Amul Taaza Toned Milk", brand: "Amul", quantity: "500 ml", price: 30 },
    ],
    "amul milk"
  ),
  "amul milk"
);
assert(
  ranked.length === 1 && ranked[0]?.name.includes("Taaza"),
  `flavoured kool milk should be hidden for amul milk, got ${ranked.map((p) => p.name).join(", ")}`
);

const deduped = dedupeProducts([
  { platform: "minutes", id: "1", name: "A", quantity: "1", price: 1 },
  { platform: "minutes", id: "1", name: "A", quantity: "1", price: 1 },
]);
assert(deduped.length === 1, "duplicates should drop");

if (failures.length) {
  console.error("UX logic checks FAILED:");
  for (const f of failures) console.error(" -", f);
  process.exit(1);
}
console.log("UX logic checks passed.");
