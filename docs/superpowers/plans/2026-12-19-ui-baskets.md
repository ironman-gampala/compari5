# UI fixes and named baskets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Unclip Add/Open, show delivery time in store headers, hide signed-in labels, and add globally unique named baskets with SKU price refresh.

**Architecture:** UI changes stay in `app/page.js` and `app/globals.css`. Basket names and persistence live in `lib/basket-store.js` with `/api/baskets` routes. The browser keeps only a recent-name list.

**Tech Stack:** Next.js 15, existing search APIs, optional Supabase REST, local `.data/baskets.json` fallback.

## Global Constraints

- Store headers show delivery time, not `from ₹/100g`.
- Add and Open must be fully visible.
- Remove `Lowest added total`.
- Hide signed-in labels after login.
- Basket names unique for everyone, case-insensitive.
- Open refreshes exact saved SKU prices.

---

### Task 1: Layout regression for clipped Add buttons

**Files:**
- Modify: `scripts/ui-layout-check.mjs`

- [ ] Add an assertion that every `.links button` sits fully inside its `.product` at 1400/1100/760/390.
- [ ] Run `npm run test:ui-layout` and confirm it fails on the current 168px cards.

### Task 2: UI fixes

**Files:**
- Modify: `app/page.js`
- Modify: `app/globals.css`

- [ ] Replace header unit price with store ETA.
- [ ] Increase tile height so Add/Open fit.
- [ ] Remove lowest-added-total line.
- [ ] Hide signed-in labels; show Sign in only when needed.
- [ ] Re-run layout check until it passes.

### Task 3: Unique basket store and APIs

**Files:**
- Create: `lib/basket-names.js`
- Create: `lib/basket-store.js`
- Create: `app/api/baskets/route.js`
- Create: `scripts/basket-store-check.mjs`
- Create: `supabase/baskets.sql`

- [ ] Write `scripts/basket-store-check.mjs` for trim, case-insensitive uniqueness, and load-by-name.
- [ ] Implement store + GET/POST `/api/baskets`.
- [ ] Run the basket check until it passes.

### Task 4: Save, recent list, open, and SKU refresh

**Files:**
- Modify: `app/page.js`
- Modify: `lib/lists.js`

- [ ] Save through `/api/baskets` and record the name locally.
- [ ] Open by recent name or typed name, restore location, refresh matching SKU prices.
- [ ] Browser-check the oats results UI and a save/open cycle.
