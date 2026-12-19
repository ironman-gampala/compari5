"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { buildMatchGroups, collectBrands } from "../lib/match.js";
import { rankMatchGroups } from "../lib/compare.js";
import {
  dedupeProducts,
  filterProductsByQuery,
  inferProductCategory,
  rankProducts,
} from "../lib/relevance.js";
import {
  forgetRecentBasket,
  loadRecentBaskets,
  rememberRecentBasket,
  splitSearchTerms,
} from "../lib/lists.js";

const PLATFORMS = [
  { id: "blinkit", label: "Blinkit", logo: "/logos/blinkit.png" },
  { id: "instamart", label: "Instamart", logo: "/logos/instamart.png" },
  { id: "zepto", label: "Zepto", logo: "/logos/zepto.png" },
  { id: "bigbasket", label: "BigBasket", logo: "/logos/bigbasket.png" },
  { id: "minutes", label: "Flipkart Minutes", logo: "/logos/minutes.png" },
];

const PLATFORM_IDS = PLATFORMS.map((p) => p.id);
const PAGE_SIZE = 8;

const LOC_KEY = "compari5.location";
const LIST_KEY = "compari5.list";
const HISTORY_KEY = "compari5.priceHistory";

const SORT_OPTIONS = [
  { id: "match", label: "Relevance" },
  { id: "price_asc", label: "Pack price: low to high" },
  { id: "price_desc", label: "Pack price: high to low" },
  { id: "save_desc", label: "Biggest MRP save" },
  { id: "name_asc", label: "Name A to Z" },
];

function formatTime(ts) {
  if (!ts) return "not yet";
  try {
    return new Date(ts).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "recently";
  }
}

function platformLabel(id) {
  return PLATFORMS.find((p) => p.id === id)?.label || id;
}

function openProduct(url, name, platform) {
  if (url) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  const q = encodeURIComponent(name || "");
  const fallback = {
    blinkit: `https://blinkit.com/s/?q=${q}`,
    instamart: `https://www.swiggy.com/instamart/search?custom_back=true&query=${q}`,
    zepto: `https://www.zepto.com/search?query=${q}`,
    bigbasket: `https://www.bigbasket.com/ps/?q=${q}`,
    minutes: `https://www.flipkart.com/search?q=${q}&marketplace=HYPERLOCAL`,
  };
  window.open(fallback[platform], "_blank", "noopener,noreferrer");
}

function friendlyPlatformError(message) {
  const msg = String(message || "");
  if (/RESIDENTIAL_PROXY_URL|residential proxy|not available on the live cloud/i.test(msg)) {
    return "This store is unavailable on the live site right now. Try again locally.";
  }
  if (/impit|native bindings|Chrome TLS/i.test(msg)) {
    return "Blinkit could not load on this server. Other stores should still work.";
  }
  if (/Blinkit blocked|auth_key failed/i.test(msg)) {
    return "Blinkit blocked this request. Try again in a moment.";
  }
  if (/not signed in|not connected|Sign in|session expired|MCP 401|phone OTP/i.test(msg)) {
    return msg;
  }
  if (/Flipkart Minutes|Minutes returned|Minutes needs|Minutes is not/i.test(msg)) {
    return msg.length > 180 ? `${msg.slice(0, 177)}...` : msg;
  }
  if (/BigBasket is blocking|Akamai 403|BigBasket blocked/i.test(msg)) {
    return "BigBasket is blocking product search from this network right now.";
  }
  if (/Chrome is not installed|puppeteer-core is missing/i.test(msg)) {
    return "Zepto guest search needs Chrome on this machine, or sign in with Zepto OTP.";
  }
  if (msg.length > 160) return `${msg.slice(0, 157)}...`;
  return msg;
}

function saveAmount(prod) {
  if (prod.mrp && prod.price != null && prod.mrp > prod.price) {
    return prod.mrp - prod.price;
  }
  return 0;
}

function applySortFilter(products, sortBy, filters, query = "") {
  let list = Array.isArray(products) ? [...products] : [];
  list = dedupeProducts(filterProductsByQuery(list, query));

  if (filters.inStock) {
    list = list.filter(
      (p) => p.availableQuantity == null || Number(p.availableQuantity) > 0
    );
  }
  if (filters.hasDiscount) {
    list = list.filter((p) => saveAmount(p) > 0);
  }
  if (filters.maxPrice !== "" && Number.isFinite(Number(filters.maxPrice))) {
    const max = Number(filters.maxPrice);
    list = list.filter((p) => p.price != null && p.price <= max);
  }
  if (filters.brands?.length) {
    const wanted = new Set(filters.brands.map((b) => b.toLowerCase()));
    list = list.filter((p) =>
      wanted.has(String(p.brand || "").toLowerCase())
    );
  }

  if (sortBy === "match") {
    return rankProducts(list, query);
  }

  list.sort((a, b) => {
    if (sortBy === "price_desc") return (b.price ?? 0) - (a.price ?? 0);
    if (sortBy === "save_desc") return saveAmount(b) - saveAmount(a);
    if (sortBy === "name_asc") {
      return String(a.name || "").localeCompare(String(b.name || ""));
    }
    return (a.price ?? Infinity) - (b.price ?? Infinity);
  });

  return list;
}

function filterPlatformResults(results, sortBy, filters, query = "") {
  if (!results) return null;
  const out = {};
  for (const p of PLATFORMS) {
    const block = results[p.id] || { products: [], error: null };
    out[p.id] = {
      ...block,
      products: applySortFilter(block.products || [], sortBy, filters, query),
    };
  }
  return out;
}

function storeDeliveryLabel(products) {
  const counts = new Map();
  for (const product of products || []) {
    const raw = String(product?.eta || "").trim();
    if (!raw) continue;
    const label = raw.replace(/\bexpress\b/i, "Express");
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  let best = "";
  let bestCount = 0;
  for (const [label, count] of counts) {
    if (count > bestCount) {
      best = label;
      bestCount = count;
    }
  }
  return best;
}

function needsStoreSignIn(platformId, error) {
  if (platformId !== "instamart" && platformId !== "zepto") return false;
  return /not signed in|not connected|Sign in|session expired|MCP 401|phone OTP/i.test(
    String(error || "")
  );
}

function ProductCard({ prod, platformId, onAdd }) {
  const save = Math.round(saveAmount(prod));
  const store = platformLabel(platformId);
  return (
    <article className="product">
      {prod.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={prod.image} alt={prod.name || ""} />
      ) : (
        <div className="product-ph" />
      )}
      <div className="product-body">
        <div className="name" title={prod.name}>
          {prod.name}
        </div>
        <div className="qty">
          {[prod.brand, prod.quantity, prod.eta].filter(Boolean).join(" · ") ||
            "Pack size not listed"}
        </div>
        <div className="price-row">
          <div className="price-block">
            <span className="price">₹{prod.price}</span>
            {prod.mrp && prod.mrp > prod.price ? (
              <span className="mrp">₹{prod.mrp}</span>
            ) : null}
            {save > 0 ? <span className="save-inline">−₹{save}</span> : null}
          </div>
          <div className="links">
            <button
              className="btn soft small"
              onClick={() => onAdd(prod)}
              aria-label={`Add ${prod.name}${prod.quantity ? ` ${prod.quantity}` : ""} from ${store} for ₹${prod.price}`}
            >
              Add
            </button>
            <button
              className="btn ghost small"
              onClick={() => openProduct(prod.url, prod.name, platformId)}
              aria-label={`View ${prod.name}${prod.quantity ? ` ${prod.quantity}` : ""} on ${store}`}
            >
              Open
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

function PlatformColumns({ filtered, onAdd, loadingMap }) {
  const [shown, setShown] = useState({});

  useEffect(() => {
    setShown({});
  }, [filtered]);

  return (
    <div className="platform-grid">
      {PLATFORMS.map((p) => {
        const block = filtered[p.id] || { products: [], error: null };
        const loading = loadingMap?.[p.id];
        const limit = shown[p.id] || PAGE_SIZE;
        const deliveryLabel = storeDeliveryLabel(block.products);
        return (
          <div className="platform" key={p.id}>
            <div className="platform-head">
              <span className="plat-title">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="plat-logo" src={p.logo} alt="" />
                <span className="plat-name">{p.label}</span>
              </span>
              {loading ? (
                <span className="floor loading">...</span>
              ) : deliveryLabel ? (
                <span className="floor">{deliveryLabel}</span>
              ) : null}
            </div>
            <div className="platform-status">
              {block.error ? (
                <p className="err">
                  {friendlyPlatformError(block.error)}
                  {needsStoreSignIn(p.id, block.error) ? (
                    <>
                      {" "}
                      <a
                        className="auth-link"
                        href={
                          p.id === "instamart"
                            ? "/api/auth/swiggy"
                            : "/api/auth/zepto"
                        }
                      >
                        Sign in
                      </a>
                    </>
                  ) : null}
                </p>
              ) : null}
              {loading && !block.products.length && !block.error ? (
                <p className="empty">Fetching prices...</p>
              ) : null}
              {!loading && !block.error && !block.products.length ? (
                <p className="empty">No products match this search.</p>
              ) : null}
            </div>
            <div className="product-stack">
              {block.products.slice(0, limit).map((prod) => (
                <ProductCard
                  key={`${p.id}-${prod.id}`}
                  prod={prod}
                  platformId={p.id}
                  onAdd={onAdd}
                />
              ))}
            </div>
            {block.products.length > limit ? (
              <button
                type="button"
                className="btn ghost small show-more"
                onClick={() =>
                  setShown((prev) => ({
                    ...prev,
                    [p.id]: (prev[p.id] || PAGE_SIZE) + PAGE_SIZE,
                  }))
                }
              >
                Show more ({block.products.length - limit} left)
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function MatchBoard({ groups, onAdd }) {
  if (!groups?.length) return null;
  return (
    <details className="match-board" open>
      <summary className="match-summary">
        <span className="match-summary-title">Same item, all stores</span>
        <span className="match-summary-sub">
          {groups.length} {groups.length === 1 ? "match" : "matches"} · same
          name and pack size
        </span>
      </summary>
      <p className="match-hint">
        These rows compare the same pack across stores. Tap a price to add.
      </p>
      <div className="match-list">
        {groups.slice(0, 8).map((g) => (
          <div className="match-row" key={g.key}>
            <div className="match-meta">
              <div className="match-title">{g.title}</div>
              {g.quantity ? <div className="qty">{g.quantity}</div> : null}
            </div>
            <div className="match-prices">
              {PLATFORMS.map((p) => {
                const prod = g.items[p.id];
                if (!prod) {
                  return (
                    <div className="match-cell muted" key={p.id}>
                      <span className="match-plat">{p.label}</span>
                      <span>None</span>
                    </div>
                  );
                }
                const isBest = prod.price === g.bestPrice;
                return (
                  <div
                    className={"match-cell" + (isBest ? " best" : "")}
                    key={p.id}
                  >
                    <span className="match-plat">{p.label}</span>
                    <button
                      type="button"
                      className="match-price-btn"
                      onClick={() => onAdd(prod)}
                      aria-label={`Add ${g.title} from ${p.label} for ₹${prod.price}`}
                    >
                      ₹{prod.price}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}

function BrandMultiSelect({ options, selected, onChange }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    function onDoc(e) {
      if (rootRef.current && !rootRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const label = !selected.length
    ? "All brands"
    : selected.length === 1
      ? selected[0]
      : `${selected.length} brands`;

  function toggle(brand) {
    const set = new Set(selected);
    if (set.has(brand)) set.delete(brand);
    else set.add(brand);
    onChange([...set]);
  }

  return (
    <div className="filter-field brand-multi" ref={rootRef}>
      <span id="brand-filter-label">Brand</span>
      <button
        type="button"
        className={"brand-multi-trigger" + (open ? " open" : "")}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-labelledby="brand-filter-label"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="brand-multi-label">{label}</span>
        <span className="brand-multi-caret" aria-hidden>
          ▾
        </span>
      </button>
      {open && (
        <div className="brand-multi-panel" role="listbox" aria-multiselectable>
          {options.length === 0 ? (
            <p className="brand-multi-empty">No brands in results yet</p>
          ) : (
            options.map((b) => (
              <label className="brand-multi-option" key={b}>
                <input
                  type="checkbox"
                  checked={selected.includes(b)}
                  onChange={() => toggle(b)}
                />
                <span className="brand-multi-option-text">{b}</span>
              </label>
            ))
          )}
          {selected.length > 0 && (
            <button
              type="button"
              className="btn ghost small brand-multi-clear"
              onClick={() => onChange([])}
            >
              Clear brands
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function QtyStepper({ value, onChange, label }) {
  return (
    <div className="qty-stepper">
      <button
        type="button"
        className="btn ghost small"
        aria-label={`Decrease ${label}`}
        onClick={() => onChange(Math.max(1, value - 1))}
      >
        −
      </button>
      <span aria-live="polite">{value}</span>
      <button
        type="button"
        className="btn ghost small"
        aria-label={`Increase ${label}`}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </div>
  );
}

export default function Home() {
  const [areaQuery, setAreaQuery] = useState("");
  const [places, setPlaces] = useState([]);
  const [placeIndex, setPlaceIndex] = useState(-1);
  const [location, setLocation] = useState(null);
  const [productQuery, setProductQuery] = useState("");
  const [results, setResults] = useState(null);
  const [multiResults, setMultiResults] = useState(null);
  const [searchProgress, setSearchProgress] = useState("");
  const [loadingGeo, setLoadingGeo] = useState(false);
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [platformLoading, setPlatformLoading] = useState({});
  const [list, setList] = useState([]);
  const [history, setHistory] = useState([]);
  const [recentBaskets, setRecentBaskets] = useState([]);
  const [listName, setListName] = useState("");
  const [openBasketName, setOpenBasketName] = useState("");
  const [openingBasket, setOpeningBasket] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [pinNote, setPinNote] = useState("");
  const [auth, setAuth] = useState({ swiggy: false, zepto: false });
  const [sortBy, setSortBy] = useState("match");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState({
    inStock: false,
    hasDiscount: false,
    brands: [],
    maxPrice: "",
  });
  const areaDebounceRef = useRef(null);
  const suggestSeq = useRef(0);

  function showToast(msg) {
    setToast(msg);
    setTimeout(() => setToast(""), 2400);
  }

  useEffect(() => {
    try {
      const loc = JSON.parse(localStorage.getItem(LOC_KEY) || "null");
      const items = JSON.parse(localStorage.getItem(LIST_KEY) || "[]");
      const hist = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      setRecentBaskets(loadRecentBaskets());
      if (loc) {
        setLocation(loc);
        setAreaQuery(loc.label?.split(",").slice(0, 2).join(",") || "");
      }
      if (Array.isArray(items)) setList(items);
      if (Array.isArray(hist)) setHistory(hist.slice(0, 40));
    } catch {}

    const params = new URLSearchParams(window.location.search);
    const shareId = params.get("b");
    if (shareId) {
      fetch(`/api/share?id=${encodeURIComponent(shareId)}`)
        .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
        .then(({ ok, d }) => {
          if (!ok || !d?.items?.length) {
            setError("That short basket link was not found.");
            return;
          }
          setList(d.items);
          if (d.location?.lat != null && d.location?.lng != null) {
            setLocation(d.location);
            setAreaQuery(
              d.location.label?.split(",").slice(0, 2).join(",") || ""
            );
          }
          showToast("Basket loaded from link");
        })
        .catch(() => setError("Could not load shared basket."))
        .finally(() => window.history.replaceState({}, "", "/"));
    }
    fetch("/api/auth/status")
      .then((r) => r.json())
      .then((d) =>
        setAuth({ swiggy: !!d?.swiggy, zepto: !!d?.zepto })
      )
      .catch(() => {});

    if (params.get("connected")) {
      showToast(
        params.get("connected") === "swiggy"
          ? "Swiggy signed in"
          : "Zepto signed in"
      );
      setAuth((prev) => ({
        ...prev,
        [params.get("connected") === "swiggy" ? "swiggy" : "zepto"]: true,
      }));
      window.history.replaceState({}, "", "/");
    }
    if (params.get("auth_error")) {
      try {
        setError(decodeURIComponent(params.get("auth_error")));
      } catch {
        setError(params.get("auth_error") || "Sign-in failed");
      }
      window.history.replaceState({}, "", "/");
    }
  }, []);

  useEffect(() => {
    if (location) localStorage.setItem(LOC_KEY, JSON.stringify(location));
  }, [location]);

  useEffect(() => {
    localStorage.setItem(LIST_KEY, JSON.stringify(list));
  }, [list]);

  useEffect(() => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 40)));
  }, [history]);


  const brandOptions = useMemo(() => {
    if (multiResults?.length) {
      const merged = {};
      for (const id of PLATFORM_IDS) {
        merged[id] = { products: [], error: null };
      }
      for (const block of multiResults) {
        if (!block.results) continue;
        for (const id of PLATFORM_IDS) {
          merged[id].products.push(...(block.results[id]?.products || []));
        }
      }
      return collectBrands(merged, PLATFORM_IDS);
    }
    return collectBrands(results, PLATFORM_IDS);
  }, [results, multiResults]);

  useEffect(() => {
    if (!filters.brands?.length) return;
    const allowed = new Set(brandOptions.map((b) => b.toLowerCase()));
    const next = filters.brands.filter((b) => allowed.has(b.toLowerCase()));
    if (next.length !== filters.brands.length) {
      setFilters((f) => ({ ...f, brands: next }));
    }
  }, [brandOptions, filters.brands]);

  async function suggestAreas(query) {
    const q = query.trim();
    if (q.length < 2) {
      setPlaces([]);
      return;
    }
    const seq = ++suggestSeq.current;
    setLoadingGeo(true);
    try {
      const res = await fetch(
        `/api/geocode?mode=suggest&q=${encodeURIComponent(q)}`
      );
      const data = await res.json();
      if (seq !== suggestSeq.current) return;
      if (!res.ok) throw new Error(data.error || "Could not find that area");
      setPlaces(data.places || []);
      setPlaceIndex(-1);
      if (!data.places?.length && data.warning) setError(data.warning);
    } catch (e) {
      if (seq === suggestSeq.current) setError(e.message);
    } finally {
      if (seq === suggestSeq.current) setLoadingGeo(false);
    }
  }

  function onAreaInput(value) {
    setAreaQuery(value);
    setError("");
    if (areaDebounceRef.current) clearTimeout(areaDebounceRef.current);
    areaDebounceRef.current = setTimeout(() => suggestAreas(value), 280);
  }

  async function pickPlace(place) {
    setPlaces([]);
    setPlaceIndex(-1);
    setError("");
    if (place.lat != null && place.lng != null) {
      setLocation(place);
      setAreaQuery(place.label.split(",").slice(0, 2).join(","));
      showToast("Delivery area set");
      return;
    }
    if (!place.placeId) return;
    setLoadingGeo(true);
    try {
      const res = await fetch(
        `/api/geocode?placeId=${encodeURIComponent(place.placeId)}`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not resolve address");
      const full = data.places?.[0];
      if (!full) throw new Error("Could not resolve address");
      setLocation(full);
      setAreaQuery(full.label.split(",").slice(0, 2).join(","));
      showToast("Delivery area set");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoadingGeo(false);
    }
  }

  function useMyLocation() {
    if (!navigator.geolocation) {
      setError("This browser cannot share your location.");
      return;
    }
    setLoadingGeo(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await fetch(
            `/api/geocode?mode=reverse&lat=${pos.coords.latitude}&lng=${pos.coords.longitude}`
          );
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Could not resolve location");
          const full = data.places?.[0];
          if (!full) throw new Error("Could not resolve location");
          setLocation(full);
          setAreaQuery(full.label.split(",").slice(0, 2).join(","));
          showToast("Delivery area set from your location");
        } catch (e) {
          setError(e.message);
        } finally {
          setLoadingGeo(false);
        }
      },
      () => {
        setLoadingGeo(false);
        setError("Location permission was denied. Type an area instead.");
      }
    );
  }

  function onAreaKey(e) {
    if (!places.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setPlaceIndex((i) => (i + 1) % places.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setPlaceIndex((i) => (i <= 0 ? places.length - 1 : i - 1));
    } else if (e.key === "Enter" && placeIndex >= 0) {
      e.preventDefault();
      pickPlace(places[placeIndex]);
    } else if (e.key === "Escape") {
      setPlaces([]);
      setPlaceIndex(-1);
    }
  }

  function recordHistory(query, platformResults) {
    const stamp = Date.now();
    const entries = [];
    for (const p of PLATFORMS) {
      const products = applySortFilter(
        platformResults?.[p.id]?.products || [],
        "match",
        { inStock: false, hasDiscount: false, brands: [], maxPrice: "" },
        query
      );
      const priced = products.filter((x) => x.price != null);
      if (!priced.length) continue;
      const best = priced[0];
      entries.push({
        ts: stamp,
        query,
        platform: p.id,
        price: best.price,
        name: best.name,
      });
    }
    if (!entries.length) return;
    setHistory((prev) => [...entries, ...prev].slice(0, 40));
  }

  async function fetchSearch(q, platform) {
    const params = new URLSearchParams({
      q,
      lat: String(location.lat),
      lng: String(location.lng),
      label: location.label || "",
      platform,
    });
    if (location.city) params.set("city", location.city);
    if (location.postalCode) params.set("postalCode", location.postalCode);
    if (location.locality) params.set("locality", location.locality);

    const res = await fetch(`/api/search?${params}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Search failed");
    return data;
  }

  async function searchOneTermProgressive(term) {
    const empty = Object.fromEntries(
      PLATFORM_IDS.map((id) => [id, { products: [], error: null, meta: null }])
    );
    const merged = { ...empty };
    setResults(empty);
    setPlatformLoading(
      Object.fromEntries(PLATFORM_IDS.map((id) => [id, true]))
    );

    await Promise.all(
      PLATFORM_IDS.map(async (platform) => {
        try {
          const data = await fetchSearch(term, platform);
          const block = data.results?.[platform] || {
            products: [],
            error: null,
            meta: null,
          };
          merged[platform] = block;
          setResults((prev) => ({
            ...(prev || empty),
            [platform]: block,
          }));
          if (block.meta?.addressCreated) {
            setPinNote(
              "Instamart saved a delivery pin for this area so prices can load."
            );
          }
        } catch (e) {
          const block = {
            products: [],
            error: e.message || "Search failed",
            meta: null,
          };
          merged[platform] = block;
          setResults((prev) => ({
            ...(prev || empty),
            [platform]: block,
          }));
        } finally {
          setPlatformLoading((prev) => ({ ...prev, [platform]: false }));
        }
      })
    );

    recordHistory(term, merged);
  }

  async function search(forcedQuery) {
    const raw = (forcedQuery ?? productQuery).trim();
    if (!location) {
      setError("Choose a delivery area first.");
      return;
    }
    const terms = splitSearchTerms(raw);
    if (!terms.length) {
      setError("Enter at least two characters to search.");
      return;
    }
    setProductQuery(terms.join(", "));
    setError("");
    setPinNote("");
    setLoadingSearch(true);
    setMultiResults(null);
    setSearchProgress("");

    try {
      if (terms.length === 1) {
        setSearchProgress(`Comparing "${terms[0]}" across stores...`);
        await searchOneTermProgressive(terms[0]);
      } else {
        const collected = [];
        for (let i = 0; i < terms.length; i++) {
          const term = terms[i];
          setSearchProgress(`Item ${i + 1}/${terms.length}: ${term}...`);
          try {
            const parts = await Promise.all(
              PLATFORM_IDS.map(async (platform) => {
                try {
                  const data = await fetchSearch(term, platform);
                  return [platform, data.results?.[platform]];
                } catch (e) {
                  return [
                    platform,
                    {
                      products: [],
                      error: e.message || "Search failed",
                      meta: null,
                    },
                  ];
                }
              })
            );
            const resultsObj = Object.fromEntries(parts);
            collected.push({ query: term, results: resultsObj, error: null });
            recordHistory(term, resultsObj);
            setMultiResults([...collected]);
          } catch (e) {
            collected.push({
              query: term,
              results: null,
              error: e.message || "Search failed",
            });
            setMultiResults([...collected]);
          }
        }
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoadingSearch(false);
      setSearchProgress("");
      setPlatformLoading({});
    }
  }

  function addItem(product, query = productQuery) {
    setList((prev) => {
      const key = `${product.platform}:${product.id}`;
      const existing = prev.find((x) => x.key === key);
      if (existing) {
        return prev.map((x) =>
          x.key === key ? { ...x, qty: x.qty + 1 } : x
        );
      }
      return [
        ...prev,
        {
          key,
          platform: product.platform,
          id: product.id,
          name: product.name,
          quantity: product.quantity,
          price: product.price,
          mrp: product.mrp,
          url: product.url,
          image: product.image,
          eta: product.eta,
          query: query || product.name,
          qty: 1,
        },
      ];
    });
    showToast("Added to basket");
  }

  function buildBestBasket() {
    if (!list.length) return;
    const byQuery = new Map();
    for (const item of list) {
      const q = (item.query || item.name).toLowerCase();
      const existing = byQuery.get(q);
      const unit = item.price * item.qty;
      if (!existing || unit < existing.price * existing.qty) {
        byQuery.set(q, { ...item, key: `${item.platform}:${item.id}:best` });
      }
    }
    setList(Array.from(byQuery.values()));
    showToast("Kept lowest-priced picks");
  }

  function updateQty(key, qty) {
    const n = Math.max(1, Number(qty) || 1);
    setList((prev) => prev.map((x) => (x.key === key ? { ...x, qty: n } : x)));
  }

  function removeItem(key) {
    setList((prev) => prev.filter((x) => x.key !== key));
  }

  function clearBasket() {
    if (!list.length) return;
    if (!window.confirm("Clear every item from this basket?")) return;
    setList([]);
    showToast("Basket cleared");
  }

  function clearFilters() {
    setSortBy("match");
    setFilters({
      inStock: false,
      hasDiscount: false,
      brands: [],
      maxPrice: "",
    });
  }

  const filtersActive =
    filters.inStock ||
    filters.hasDiscount ||
    (filters.brands?.length || 0) > 0 ||
    filters.maxPrice !== "" ||
    sortBy !== "match";

  async function shareBasketText() {
    if (!list.length) return;
    const lines = [
      "Compari5 basket",
      location ? `Area: ${location.label.split(",").slice(0, 2).join(",")}` : "",
      "",
      ...list.map(
        (i) =>
          `• ${i.name} ×${i.qty} · ${platformLabel(i.platform)} · ₹${Math.round(i.price * i.qty)}`
      ),
      "",
      ...PLATFORMS.map((p) => {
        const total = list
          .filter((i) => i.platform === p.id)
          .reduce((s, i) => s + i.price * i.qty, 0);
        return `${p.label}: ${total ? `₹${Math.round(total)}` : "no items"}`;
      }),
      "",
      "Delivery fees not included.",
    ].filter(Boolean);

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      showToast("Basket text copied");
    } catch {
      setError("Could not copy the basket.");
    }
  }

  async function shareBasketLink() {
    if (!list.length) return;
    try {
      const res = await fetch("/api/share", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ location, items: list }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Share failed");
      const url = `${window.location.origin}/?b=${data.id}`;
      await navigator.clipboard.writeText(url);
      showToast("Short link copied");
    } catch (e) {
      setError(e.message || "Could not copy share link.");
    }
  }

  async function refreshBasketSkus(items, loc) {
    if (!loc?.lat || !loc?.lng) return items;
    const groups = new Map();
    for (const item of items) {
      const query = String(item.query || item.name || "").trim();
      if (query.length < 2 || !item.platform) continue;
      const key = `${item.platform}::${query.toLowerCase()}`;
      if (!groups.has(key)) {
        groups.set(key, { platform: item.platform, query });
      }
    }

    const found = new Map();
    await Promise.all(
      [...groups.values()].map(async ({ platform, query }) => {
        const params = new URLSearchParams({
          q: query,
          lat: String(loc.lat),
          lng: String(loc.lng),
          label: loc.label || "",
          platform,
        });
        if (loc.city) params.set("city", loc.city);
        if (loc.postalCode) params.set("postalCode", loc.postalCode);
        if (loc.locality) params.set("locality", loc.locality);
        try {
          const res = await fetch(`/api/search?${params}`);
          const data = await res.json();
          const products = data.results?.[platform]?.products || [];
          for (const product of products) {
            found.set(`${platform}:${product.id}`, product);
          }
        } catch {
          // Keep the last saved price when a store refresh fails.
        }
      })
    );

    return items.map((item) => {
      const fresh = found.get(`${item.platform}:${item.id}`);
      if (!fresh) return { ...item, unavailable: true };
      return {
        ...item,
        price: fresh.price,
        mrp: fresh.mrp,
        eta: fresh.eta,
        unavailable: false,
      };
    });
  }

  async function handleSaveList() {
    if (!list.length) return;
    const name = listName.trim();
    if (name.length < 2) {
      setError("Give this basket a name with at least 2 characters.");
      return;
    }
    try {
      const res = await fetch("/api/baskets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, items: list, location }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save this basket.");
      setRecentBaskets((prev) => rememberRecentBasket(prev, data.name));
      setListName("");
      showToast(`Saved “${data.name}”`);
    } catch (e) {
      setError(e.message || "Could not save this basket.");
    }
  }

  async function openBasketByName(name) {
    const trimmed = String(name || "").trim();
    if (trimmed.length < 2) {
      setError("Enter a saved basket name.");
      return;
    }
    if (list.length && !window.confirm("Replace your current basket?")) return;
    setOpeningBasket(true);
    setError("");
    try {
      const res = await fetch(`/api/baskets?name=${encodeURIComponent(trimmed)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Basket not found");
      const loc = data.location?.lat != null ? data.location : location;
      if (data.location?.lat != null) {
        setLocation(data.location);
        setAreaQuery(
          data.location.label?.split(",").slice(0, 2).join(",") || ""
        );
      }
      setList(data.items || []);
      const refreshed = await refreshBasketSkus(data.items || [], loc);
      setList(refreshed);
      setRecentBaskets((prev) => rememberRecentBasket(prev, data.name));
      setOpenBasketName("");
      showToast(`Opened “${data.name}” with fresh prices`);
    } catch (e) {
      setError(e.message || "Could not open that basket.");
    } finally {
      setOpeningBasket(false);
    }
  }

  function handleDeleteList(name) {
    setRecentBaskets((prev) => forgetRecentBasket(prev, name));
    showToast("Removed from recent baskets");
  }

  const totals = useMemo(() => {
    const t = {
      blinkit: 0,
      instamart: 0,
      zepto: 0,
      bigbasket: 0,
      minutes: 0,
    };
    const counts = {
      blinkit: 0,
      instamart: 0,
      zepto: 0,
      bigbasket: 0,
      minutes: 0,
    };
    let listMrp = 0;
    let listOffer = 0;
    for (const item of list) {
      t[item.platform] += item.price * item.qty;
      counts[item.platform] += item.qty;
      listOffer += item.price * item.qty;
      listMrp += (item.mrp || item.price) * item.qty;
    }
    const withItems = PLATFORMS.filter((p) => counts[p.id] > 0);
    let winner = null;
    if (withItems.length) {
      winner = withItems.reduce((best, p) =>
        t[p.id] < t[best.id] ? p : best
      ).id;
    }
    const priced = withItems.map((p) => t[p.id]);
    const savingsVsWorst =
      priced.length > 1 ? Math.max(...priced) - Math.min(...priced) : 0;
    const discountVsMrp = Math.max(0, listMrp - listOffer);
    return { t, counts, winner, savingsVsWorst, discountVsMrp, listOffer };
  }, [list]);

  const filteredResults = useMemo(
    () =>
      filterPlatformResults(results, sortBy, filters, productQuery.trim()),
    [results, sortBy, filters, productQuery]
  );

  const singleMatchGroups = useMemo(() => {
    if (!filteredResults) return [];
    const all = PLATFORMS.flatMap((p) => filteredResults[p.id]?.products || []);
    return rankMatchGroups(buildMatchGroups(all, PLATFORM_IDS), productQuery.trim());
  }, [filteredResults, productQuery]);

  const filteredMulti = useMemo(() => {
    if (!multiResults) return null;
    return multiResults.map((block) => {
      const filtered = filterPlatformResults(
        block.results,
        sortBy,
        filters,
        block.query
      );
      const all = filtered
        ? PLATFORMS.flatMap((p) => filtered[p.id]?.products || [])
        : [];
      const groups = rankMatchGroups(
        buildMatchGroups(all, PLATFORM_IDS),
        block.query
      );
      return {
        ...block,
        filtered,
        groups,
        category: inferProductCategory(block.query),
      };
    });
  }, [multiResults, sortBy, filters]);

  const activeCategory = useMemo(
    () =>
      filteredMulti?.length ? "" : inferProductCategory(productQuery.trim()),
    [filteredMulti, productQuery]
  );

  const hasAnyResults = !!(filteredResults || filteredMulti?.length);

  const queryHistory = useMemo(() => {
    const q = productQuery.trim().toLowerCase().split(",")[0]?.trim();
    if (!q) return [];
    return history.filter((h) => h.query.toLowerCase() === q).slice(0, 6);
  }, [history, productQuery]);

  const recentQueries = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const h of history) {
      const q = String(h.query || "").trim();
      if (!q || seen.has(q.toLowerCase())) continue;
      seen.add(q.toLowerCase());
      out.push(q);
      if (out.length >= 6) break;
    }
    return out;
  }, [history]);

  const compareHint = !location
    ? "Set a delivery area first."
    : productQuery.trim().length < 2
      ? "Type at least 2 characters to compare."
      : "";

  const emptyCopy = !location
    ? "Choose a delivery area, then search for a product."
    : "Search for a product to compare live prices.";

  return (
    <main className="app" id="main">
      <a className="skip-link" href="#search-products">
        Skip to search
      </a>
      <header className="hero">
        <p className="eyebrow">India quick commerce</p>
        <h1 className="brand">
          Compari<span>5</span>
        </h1>
        <p className="tagline">
          Live prices from Blinkit, Instamart, Zepto, BigBasket, and Flipkart
          Minutes. Pick an area, search one item or a whole list, and compare
          pack prices.
        </p>
      </header>

      <section className="panel control-panel">
        <div className="control-grid">
          <div className="field address-field">
            <label htmlFor="delivery-area">Delivery area</label>
            <div className="input-shell">
              <input
                id="delivery-area"
                value={areaQuery}
                onChange={(e) => onAreaInput(e.target.value)}
                onKeyDown={onAreaKey}
                onFocus={() => {
                  if (areaQuery.trim().length >= 2 && !places.length) {
                    suggestAreas(areaQuery);
                  }
                }}
                placeholder="Type an address or neighbourhood"
                autoComplete="off"
                aria-autocomplete="list"
                aria-controls="area-suggestions"
              />
              {loadingGeo ? (
                <span className="input-shell-status" aria-hidden>
                  ...
                </span>
              ) : null}
              {!!places.length && (
                <div
                  className="suggestions address-suggestions"
                  role="listbox"
                  id="area-suggestions"
                >
                  {places.map((p, i) => (
                    <button
                      key={`${p.placeId || p.lat}-${p.label}`}
                      className={
                        "suggestion" + (i === placeIndex ? " active" : "")
                      }
                      type="button"
                      role="option"
                      aria-selected={i === placeIndex}
                      onClick={() => pickPlace(p)}
                    >
                      <strong>{p.mainText || p.label.split(",")[0]}</strong>
                      <span>
                        {p.secondaryText ||
                          p.label.split(",").slice(1).join(",").trim()}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="field-meta field-meta-row">
              {location ? (
                <div className="chip location-chip">
                  <span className="chip-dot" />
                  Near {location.label.split(",").slice(0, 2).join(",")}
                </div>
              ) : (
                <p className="field-hint">Pick a suggestion to set your pin.</p>
              )}
              <button
                type="button"
                className="btn ghost small"
                onClick={useMyLocation}
              >
                Use my location
              </button>
            </div>
          </div>

          <div className="field search-field">
            <label htmlFor="search-products">Search products</label>
            <form
              className="input-shell with-action"
              onSubmit={(e) => {
                e.preventDefault();
                search();
              }}
            >
              <input
                id="search-products"
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
                placeholder="amul milk, or milk, bread, eggs"
              />
              <button
                className="btn"
                type="submit"
                disabled={loadingSearch || productQuery.length < 2 || !location}
              >
                {loadingSearch ? "Comparing..." : "Compare"}
              </button>
            </form>
            <div className="field-meta">
              <p className="field-hint">
                {compareHint || "Use commas to compare several items in one go."}
              </p>
            </div>
          </div>
        </div>

        {!!recentQueries.length && (
          <div className="recent-queries" aria-label="Recent searches">
            {recentQueries.map((q) => (
              <button
                key={q}
                type="button"
                className="query-chip"
                onClick={() => {
                  setProductQuery(q);
                  search(q);
                }}
              >
                {q}
              </button>
            ))}
          </div>
        )}

        {!auth.swiggy || !auth.zepto ? (
          <div className="auth-row" aria-label="Store sign-in">
            {!auth.swiggy ? (
              <a className="auth-link" href="/api/auth/swiggy">
                Sign in Swiggy
              </a>
            ) : null}
            {!auth.zepto ? (
              <a className="auth-link" href="/api/auth/zepto">
                Sign in Zepto
              </a>
            ) : null}
          </div>
        ) : null}

        {pinNote && (
          <div className="note">
            <span>{pinNote}</span>
            <button className="btn ghost small" onClick={() => setPinNote("")}>
              Dismiss
            </button>
          </div>
        )}

        {error && (
          <div className="alert" role="alert">
            {error}
          </div>
        )}
        {searchProgress && (
          <div className="progress-note" aria-live="polite">
            <span className="progress-pulse" />
            {searchProgress}
          </div>
        )}
      </section>

      <div className="layout">
        <section className="results-section">
          <div className="section-head">
            <div>
              <h2 className="section-title">Results</h2>
              <p className="section-sub">
                Delivery fees are not included.
              </p>
            </div>
          </div>

          {hasAnyResults && (
            <>
              <button
                type="button"
                className="btn ghost small filters-toggle"
                onClick={() => setFiltersOpen((v) => !v)}
                aria-expanded={filtersOpen}
              >
                {filtersOpen ? "Hide filters" : "Filters and sort"}
              </button>
              <div
                className={
                  "filters-bar" + (filtersOpen ? " open" : " collapsed")
                }
              >
                <label className="filter-field">
                  <span>Sort</span>
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value)}
                  >
                    {SORT_OPTIONS.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <BrandMultiSelect
                  options={brandOptions}
                  selected={filters.brands || []}
                  onChange={(brands) => setFilters((f) => ({ ...f, brands }))}
                />
                <label className="filter-field filter-max">
                  <span>Max ₹</span>
                  <input
                    type="number"
                    min={1}
                    placeholder="Any"
                    value={filters.maxPrice}
                    onChange={(e) =>
                      setFilters((f) => ({ ...f, maxPrice: e.target.value }))
                    }
                  />
                </label>
                <div className="filter-toggles">
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={filters.hasDiscount}
                      onChange={(e) =>
                        setFilters((f) => ({
                          ...f,
                          hasDiscount: e.target.checked,
                        }))
                      }
                    />
                    On offer
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={filters.inStock}
                      onChange={(e) =>
                        setFilters((f) => ({ ...f, inStock: e.target.checked }))
                      }
                    />
                    In stock
                  </label>
                </div>
                {filtersActive && (
                  <button className="btn ghost small" onClick={clearFilters}>
                    Reset
                  </button>
                )}
              </div>
            </>
          )}

          {hasAnyResults && activeCategory ? (
            <div className="category-strip">
              <span className="category-chip">Showing {activeCategory}</span>
              <span className="category-note">
                Close mismatches are hidden so the comparison stays on the item
                you searched.
              </span>
            </div>
          ) : null}

          {!hasAnyResults && !loadingSearch && (
            <div className="empty-panel">
              <p className="empty">{emptyCopy}</p>
            </div>
          )}
          {loadingSearch && !hasAnyResults && (
            <div className="empty-panel">
              <p className="empty">{searchProgress || "Loading prices..."}</p>
            </div>
          )}

          {filteredResults && (
            <>
              <MatchBoard
                groups={singleMatchGroups}
                onAdd={(prod) => addItem(prod, productQuery)}
              />
              <PlatformColumns
                filtered={filteredResults}
                loadingMap={platformLoading}
                onAdd={(prod) => addItem(prod, productQuery)}
              />
            </>
          )}

          {filteredMulti?.map((block) => (
            <div className="multi-block" key={block.query}>
              <div className="multi-head">
                <h3 className="multi-title">{block.query}</h3>
              </div>
              {block.error && (
                <p className="err">{friendlyPlatformError(block.error)}</p>
              )}
              {block.filtered && (
                <>
                  <MatchBoard
                    groups={block.groups}
                    onAdd={(prod) => addItem(prod, block.query)}
                  />
                  <PlatformColumns
                    filtered={block.filtered}
                    onAdd={(prod) => addItem(prod, block.query)}
                  />
                </>
              )}
            </div>
          ))}

          {!!queryHistory.length && (
            <div className="history">
              <h4>Recent prices</h4>
              <ul>
                {queryHistory.map((h, i) => (
                  <li key={`${h.ts}-${h.platform}-${i}`}>
                    {formatTime(h.ts)} · {platformLabel(h.platform)} · ₹
                    {h.price} · {h.name}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <aside className="list-panel" id="basket-jump">
          <div className="section-head">
            <div>
              <h2 className="section-title">Basket</h2>
              <p className="section-sub">
                Totals use the items you added from each store.
              </p>
            </div>
          </div>

          {!list.length && (
            <p className="empty">
              Add products from results. They will show here under each store.
            </p>
          )}

          {!!list.length && (
            <>
              <div className="basket-table-wrap desktop-basket">
                <table className="basket-table">
                  <thead>
                    <tr>
                      {PLATFORMS.map((p) => (
                        <th
                          key={p.id}
                          className={
                            totals.winner === p.id ? "col-cheapest" : ""
                          }
                        >
                          <span className="basket-th">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img className="plat-logo" src={p.logo} alt="" />
                            {p.label}
                            {totals.winner === p.id ? (
                              <span className="th-tag">Lowest</span>
                            ) : null}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      {PLATFORMS.map((p) => {
                        const items = list.filter((i) => i.platform === p.id);
                        return (
                          <td
                            key={p.id}
                            className={
                              totals.winner === p.id ? "col-cheapest" : ""
                            }
                          >
                            {!items.length ? (
                              <p className="empty tiny">No items</p>
                            ) : (
                              <ul className="basket-col-items">
                                {items.map((item) => (
                                  <li key={item.key}>
                                    <div className="list-name">{item.name}</div>
                                    <div className="qty">
                                      ₹{item.price}
                                      {item.quantity
                                        ? ` · ${item.quantity}`
                                        : ""}
                                      {item.unavailable ? " · Unavailable" : ""}
                                    </div>
                                    <div className="controls">
                                      <QtyStepper
                                        value={item.qty}
                                        label={item.name}
                                        onChange={(n) => updateQty(item.key, n)}
                                      />
                                      <button
                                        className="btn ghost small"
                                        onClick={() => removeItem(item.key)}
                                      >
                                        Remove
                                      </button>
                                    </div>
                                  </li>
                                ))}
                              </ul>
                            )}
                            <div className="basket-col-total">
                              {totals.counts[p.id]
                                ? `₹${Math.round(totals.t[p.id])}`
                                : "None"}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="basket-mobile">
                {PLATFORMS.filter((p) => totals.counts[p.id] > 0).map((p) => (
                  <section
                    className={
                      "basket-store" +
                      (totals.winner === p.id ? " col-cheapest" : "")
                    }
                    key={p.id}
                  >
                    <header>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img className="plat-logo" src={p.logo} alt="" />
                      <strong>{p.label}</strong>
                      <span>₹{Math.round(totals.t[p.id])}</span>
                    </header>
                    <ul className="basket-col-items">
                      {list
                        .filter((i) => i.platform === p.id)
                        .map((item) => (
                          <li key={item.key}>
                            <div className="list-name">{item.name}</div>
                            <div className="qty">
                              ₹{item.price}
                              {item.quantity ? ` · ${item.quantity}` : ""}
                              {item.unavailable ? " · Unavailable" : ""}
                            </div>
                            <div className="controls">
                              <QtyStepper
                                value={item.qty}
                                label={item.name}
                                onChange={(n) => updateQty(item.key, n)}
                              />
                              <button
                                className="btn ghost small"
                                onClick={() => removeItem(item.key)}
                              >
                                Remove
                              </button>
                            </div>
                          </li>
                        ))}
                    </ul>
                  </section>
                ))}
              </div>

              <div className="basket-actions">
                <button className="btn soft small" onClick={buildBestBasket}>
                  Keep lowest picks
                </button>
                <button className="btn soft small" onClick={shareBasketLink}>
                  Copy short link
                </button>
                <button className="btn ghost small" onClick={shareBasketText}>
                  Copy text
                </button>
                <button className="btn ghost small" onClick={clearBasket}>
                  Clear
                </button>
              </div>
            </>
          )}

          <div className="saved-block">
            <h4>Named baskets</h4>
            <div className="saved-save-row">
              <input
                id="basket-name"
                value={listName}
                onChange={(e) => setListName(e.target.value)}
                placeholder="Name this basket"
                disabled={!list.length}
                aria-label="Name this basket"
              />
              <button
                className="btn soft small"
                onClick={handleSaveList}
                disabled={!list.length}
              >
                Save
              </button>
            </div>
            <div className="saved-save-row">
              <input
                id="open-basket-name"
                value={openBasketName}
                onChange={(e) => setOpenBasketName(e.target.value)}
                placeholder="Open basket by name"
                aria-label="Open basket by name"
              />
              <button
                className="btn ghost small"
                onClick={() => openBasketByName(openBasketName)}
                disabled={openingBasket}
              >
                {openingBasket ? "Opening..." : "Open"}
              </button>
            </div>
            {!recentBaskets.length && (
              <p className="empty tiny">No recent baskets on this device.</p>
            )}
            <ul className="saved-list">
              {recentBaskets.map((l) => (
                <li key={l.name}>
                  <button
                    type="button"
                    className="saved-name"
                    onClick={() => openBasketByName(l.name)}
                  >
                    {l.name}
                    <span>{formatTime(l.savedAt)}</span>
                  </button>
                  <button
                    className="btn ghost small"
                    onClick={() => handleDeleteList(l.name)}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>

      {!!list.length && (
        <a className="basket-fab" href="#basket-jump">
          Basket · {list.length} · ₹{Math.round(totals.listOffer)}
        </a>
      )}
      {toast ? (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      ) : null}
    </main>
  );
}
