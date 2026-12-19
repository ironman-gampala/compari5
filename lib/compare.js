import { matchScore } from "./relevance.js";
import { unitPriceNumber } from "./units.js";

export function rankMatchGroups(groups, query) {
  return [...(groups || [])].sort((a, b) => {
    const scoreDiff =
      matchScore({ name: b.title, quantity: b.quantity }, query) -
      matchScore({ name: a.title, quantity: a.quantity }, query);
    if (scoreDiff) return scoreDiff;
    return (
      b.platformCount - a.platformCount ||
      (a.bestPrice ?? Infinity) - (b.bestPrice ?? Infinity)
    );
  });
}

export function cheapestByPrice(products) {
  let best = null;
  for (const p of products || []) {
    if (p?.price == null) continue;
    if (!best || p.price < best.price) best = p;
  }
  return best;
}

export function cheapestByUnit(products) {
  let best = null;
  let bestUnit = Infinity;
  for (const p of products || []) {
    const unit = unitPriceNumber(p);
    if (unit == null) continue;
    if (unit < bestUnit) {
      bestUnit = unit;
      best = p;
    }
  }
  return best;
}

export function insightFromMatches(groups, platforms) {
  const group = groups?.[0];
  if (!group?.items) return null;
  const offers = [];
  for (const p of platforms) {
    const prod = group.items[p.id];
    if (!prod || prod.price == null) continue;
    offers.push({ id: p.id, label: p.label, floor: prod.price, product: prod });
  }
  if (!offers.length) return null;
  offers.sort((a, b) => a.floor - b.floor);
  const best = offers[0];
  const next = offers[1];
  return {
    mode: "match",
    title: group.title,
    quantity: group.quantity,
    best,
    saves: next ? next.floor - best.floor : 0,
    nextLabel: next?.label || "",
  };
}

export function insightFromUnitPrice(filtered, platforms) {
  const floors = [];
  for (const p of platforms) {
    const prod = cheapestByUnit(filtered?.[p.id]?.products || []);
    if (!prod) continue;
    floors.push({
      id: p.id,
      label: p.label,
      floor: prod.price,
      unit: unitPriceNumber(prod),
      product: prod,
    });
  }
  if (!floors.length) return null;
  floors.sort((a, b) => a.unit - b.unit);
  const best = floors[0];
  const next = floors[1];
  return {
    mode: "unit",
    title: best.product?.name || "",
    quantity: best.product?.quantity || "",
    best,
    saves: next ? next.unit - best.unit : 0,
    nextLabel: next?.label || "",
  };
}

export function pickLowestToAdd(filtered, groups, platforms) {
  const insight = insightFromMatches(groups, platforms);
  if (insight?.best?.product) return insight.best.product;
  const all = platforms.flatMap((p) => filtered?.[p.id]?.products || []);
  return cheapestByUnit(all) || cheapestByPrice(all);
}
