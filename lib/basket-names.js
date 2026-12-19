const MAX_NAME = 60;

export function normalizeBasketName(name) {
  return String(name || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, MAX_NAME);
}

export function basketNameKey(name) {
  return normalizeBasketName(name).toLowerCase();
}

export function assertBasketName(name) {
  const normalized = normalizeBasketName(name);
  if (normalized.length < 2) {
    throw new Error("Give this basket a name with at least 2 characters.");
  }
  return normalized;
}
