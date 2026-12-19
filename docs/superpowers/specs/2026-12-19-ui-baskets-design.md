# Compari5 UI fixes and named baskets

**Date:** 2026-12-19  
**Status:** Approved

## Goal

Fix the remaining results/basket UI issues, then let people save uniquely named baskets, reopen them by name, and refresh the exact saved product prices.

## UI

1. Store headers show delivery time next to the logo when any product in that column has an ETA. Unit price stays on the product card only.
2. Product tiles stay aligned across stores. Each tile is tall enough that Add and Open are fully visible at desktop and phone widths.
3. Remove the basket line `Lowest added total: …`.
4. Hide Swiggy/Zepto signed-in labels after login. Show Sign in only when a store still needs it.

## Baskets

- Save requires a trimmed name. Names are unique for everyone, case-insensitive.
- Persist name, delivery area, and exact products in a new basket store. Prefer Supabase when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set.
- This device keeps a recent-name list.
- Open by picking a recent name or typing any saved name.
- Opening restores the saved delivery area and exact SKUs, then refreshes those SKU prices. Missing SKUs keep the last price and are marked unavailable.
- No basket accounts. Anyone who knows the unique name can open it.

## Non-goals

- User accounts
- Re-searching substitute products on open
- Deploying to Netlify unless asked
