/**
 * Parse pack size and format unit price (₹/L or ₹/100g).
 * Multi-packs such as "250 ml x 8" or "2 x 200 ml" count the full quantity.
 */

function multiplierFrom(text) {
  const s = String(text || "").toLowerCase();
  let m = s.match(/(\d+(?:\.\d+)?)\s*(?:ml|l|ltr|g|kg|gm)s?\s*[x×]\s*(\d+)\b/);
  if (m) return Number(m[2]);
  m = s.match(/\b(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:ml|l|ltr|g|kg|gm)/);
  if (m) return Number(m[1]);
  m = s.match(/\bpack of\s*(\d+)\b/);
  if (m) return Number(m[1]);
  return 1;
}

export function parseSize(text) {
  const s = String(text || "").toLowerCase().replace(/,/g, "");
  if (!s.trim()) return null;
  const mult = Math.max(1, multiplierFrom(s) || 1);

  let m = s.match(/(\d+(?:\.\d+)?)\s*(ml|millilitre|milliliter)s?\b/);
  if (m) {
    const ml = Number(m[1]) * mult;
    return { kind: "volume", liters: ml / 1000, label: `${ml} ml` };
  }

  m = s.match(/(\d+(?:\.\d+)?)\s*(l|ltr|liter|litre|liters|litres)\b/);
  if (m) {
    const liters = Number(m[1]) * mult;
    return { kind: "volume", liters, label: `${liters} L` };
  }

  m = s.match(/(\d+(?:\.\d+)?)\s*(kg|kgs|kilogram|kilograms)\b/);
  if (m) {
    const grams = Number(m[1]) * 1000 * mult;
    return { kind: "weight", grams, label: `${grams} g` };
  }

  m = s.match(/(\d+(?:\.\d+)?)\s*(g|gm|gms|gram|grams)\b/);
  if (m) {
    const grams = Number(m[1]) * mult;
    return { kind: "weight", grams, label: `${grams} g` };
  }

  return null;
}

export function parseProductSize(product) {
  return parseSize(product?.quantity) || parseSize(product?.name) || null;
}

export function unitPriceNumber(product) {
  const price = Number(product?.price);
  if (!Number.isFinite(price) || price <= 0) return null;
  const size = parseProductSize(product);
  if (!size) return null;
  if (size.kind === "volume" && size.liters > 0) return price / size.liters;
  if (size.kind === "weight" && size.grams > 0) return (price / size.grams) * 100;
  return null;
}

/** @returns {string|null} e.g. "₹48/L" or "₹12/100g" */
export function formatUnitPrice(product) {
  const n = unitPriceNumber(product);
  if (n == null || !Number.isFinite(n) || n <= 0) return null;
  const size = parseProductSize(product);
  if (size?.kind === "volume") return `₹${Math.round(n)}/L`;
  if (size?.kind === "weight") return `₹${Math.round(n)}/100g`;
  return null;
}

export function sizeKey(product) {
  const size = parseProductSize(product);
  if (!size) return "";
  if (size.kind === "volume") return `v:${Math.round(size.liters * 1000)}`;
  if (size.kind === "weight") return `w:${Math.round(size.grams)}`;
  return "";
}
