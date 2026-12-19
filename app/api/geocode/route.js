import { NextResponse } from "next/server";
import { withPostalCode } from "@/lib/postal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getGoogleKey() {
  return (
    process.env.GOOGLE_MAPS_API_KEY ||
    process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
    ""
  ).trim();
}

async function googlePlacesSuggestOnly(query, key) {
  const autoRes = await fetch(
    "https://places.googleapis.com/v1/places:autocomplete",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask":
          "suggestions.placePrediction.placeId,suggestions.placePrediction.text,suggestions.placePrediction.structuredFormat",
      },
      body: JSON.stringify({
        input: query,
        includedRegionCodes: ["in"],
        languageCode: "en",
      }),
      cache: "no-store",
    }
  );

  const autoData = await autoRes.json();
  if (!autoRes.ok) {
    const msg =
      autoData?.error?.message ||
      autoData?.error_message ||
      JSON.stringify(autoData).slice(0, 200);
    throw new Error(`Places Autocomplete failed: ${msg}`);
  }

  return (autoData.suggestions || [])
    .map((s) => s.placePrediction)
    .filter(Boolean)
    .slice(0, 6)
    .map((s) => {
      const placeId = (s.placeId || "").replace(/^places\//, "");
      const main = s.structuredFormat?.mainText?.text;
      const secondary = s.structuredFormat?.secondaryText?.text;
      const label =
        s.text?.text || [main, secondary].filter(Boolean).join(", ") || query;
      return {
        label,
        mainText: main || label,
        secondaryText: secondary || "",
        placeId,
        lat: null,
        lng: null,
        source: "google-suggest",
      };
    })
    .filter((p) => p.placeId);
}

async function googlePlaceById(placeId, key) {
  const id = String(placeId || "").replace(/^places\//, "");
  const detRes = await fetch(
    `https://places.googleapis.com/v1/places/${encodeURIComponent(id)}`,
    {
      headers: {
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask":
          "id,displayName,formattedAddress,location,addressComponents",
      },
      cache: "no-store",
    }
  );
  const det = await detRes.json();
  if (!detRes.ok || !det?.location) {
    throw new Error(det?.error?.message || "Place details failed");
  }
  const parts = parseAddressComponents(det.addressComponents);
  return withPostalCode({
    label: det.formattedAddress || det.displayName?.text || id,
    lat: Number(det.location.latitude),
    lng: Number(det.location.longitude),
    placeId: id,
    source: "google",
    ...parts,
  });
}

async function googlePlacesNewSearch(query, key) {
  const autoRes = await fetch(
    "https://places.googleapis.com/v1/places:autocomplete",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask":
          "suggestions.placePrediction.placeId,suggestions.placePrediction.text,suggestions.placePrediction.structuredFormat",
      },
      body: JSON.stringify({
        input: query,
        includedRegionCodes: ["in"],
        languageCode: "en",
      }),
      cache: "no-store",
    }
  );

  const autoData = await autoRes.json();
  if (!autoRes.ok) {
    const msg =
      autoData?.error?.message ||
      autoData?.error_message ||
      JSON.stringify(autoData).slice(0, 200);
    throw new Error(`Places Autocomplete failed: ${msg}`);
  }

  const suggestions = (autoData.suggestions || [])
    .map((s) => s.placePrediction)
    .filter(Boolean)
    .slice(0, 6);

  if (!suggestions.length) {
    return googleGeocode(query, key);
  }

  const places = await Promise.all(
    suggestions.map(async (s) => {
      const placeId = s.placeId;
      if (!placeId) return null;
      const id = placeId.replace(/^places\//, "");
      const detRes = await fetch(
        `https://places.googleapis.com/v1/places/${encodeURIComponent(id)}`,
        {
          headers: {
            "X-Goog-Api-Key": key,
            "X-Goog-FieldMask":
              "id,displayName,formattedAddress,location,addressComponents",
          },
          cache: "no-store",
        }
      );
      const det = await detRes.json();
      if (!detRes.ok || !det?.location) {
        // Fall back to text only via geocode of prediction text
        const text =
          s.text?.text ||
          [
            s.structuredFormat?.mainText?.text,
            s.structuredFormat?.secondaryText?.text,
          ]
            .filter(Boolean)
            .join(", ");
        if (!text) return null;
        const geo = await googleGeocode(text, key);
        return geo[0]
          ? withPostalCode({ ...geo[0], label: text, placeId: id })
          : null;
      }
      const parts = parseAddressComponents(det.addressComponents);
      return withPostalCode({
        label:
          det.formattedAddress ||
          det.displayName?.text ||
          s.text?.text ||
          query,
        lat: Number(det.location.latitude),
        lng: Number(det.location.longitude),
        placeId: id,
        source: "google",
        ...parts,
      });
    })
  );

  return places.filter(Boolean);
}

async function googleGeocode(query, key) {
  const url =
    "https://maps.googleapis.com/maps/api/geocode/json?" +
    new URLSearchParams({
      address: query,
      components: "country:IN",
      language: "en",
      region: "in",
      key,
    });

  const res = await fetch(url, { cache: "no-store" });
  const data = await res.json();

  if (data.status === "REQUEST_DENIED") {
    throw new Error(
      data.error_message ||
        "Geocoding API denied. Enable Geocoding API for this key."
    );
  }
  if (data.status === "OVER_QUERY_LIMIT") {
    throw new Error("Google Maps quota exceeded. Try again later.");
  }

  return Promise.all(
    (data.results || []).slice(0, 6).map((r) => {
      const parts = parseGeocodeComponents(r.address_components);
      return withPostalCode({
        label: r.formatted_address,
        lat: Number(r.geometry.location.lat),
        lng: Number(r.geometry.location.lng),
        placeId: r.place_id,
        source: "google",
        ...parts,
      });
    })
  );
}

function parseAddressComponents(components) {
  if (!Array.isArray(components)) return {};
  const get = (...types) => {
    const row = components.find((c) =>
      (c.types || []).some((t) => types.includes(t))
    );
    return row?.longText || row?.shortText || "";
  };
  return {
    locality:
      get("sublocality_level_1", "sublocality", "neighborhood") ||
      get("locality"),
    city: get("locality", "administrative_area_level_2"),
    state: get("administrative_area_level_1"),
    postalCode: get("postal_code") || extractPinFromComponents(components),
  };
}

function extractPinFromComponents(components) {
  if (!Array.isArray(components)) return "";
  for (const c of components) {
    const text = c.longText || c.shortText || c.long_name || c.short_name || "";
    const m = String(text).match(/\b([1-9]\d{5})\b/);
    if (m) return m[1];
  }
  return "";
}

function parseGeocodeComponents(components) {
  if (!Array.isArray(components)) return {};
  const get = (...types) => {
    const row = components.find((c) =>
      (c.types || []).some((t) => types.includes(t))
    );
    return row?.long_name || row?.short_name || "";
  };
  return {
    locality:
      get("sublocality_level_1", "sublocality", "neighborhood") ||
      get("locality"),
    city: get("locality", "administrative_area_level_2"),
    state: get("administrative_area_level_1"),
    postalCode: get("postal_code") || extractPinFromComponents(components),
  };
}

async function nominatimSearch(q) {
  const url =
    "https://nominatim.openstreetmap.org/search?" +
    new URLSearchParams({
      q: `${q}, India`,
      format: "json",
      addressdetails: "1",
      limit: "6",
      countrycodes: "in",
    });

  const res = await fetch(url, {
    headers: {
      "User-Agent": "Compari5/1.0 (personal price compare)",
      Accept: "application/json",
    },
    cache: "no-store",
  });
  if (!res.ok) return [];
  const data = await res.json();
  return Promise.all(
    (data || []).map((p) =>
      withPostalCode({
        label: p.display_name,
        lat: Number(p.lat),
        lng: Number(p.lon),
        postalCode: p.address?.postcode || "",
        city: p.address?.city || p.address?.town || p.address?.state_district || "",
        locality: p.address?.suburb || p.address?.neighbourhood || "",
        source: "nominatim",
      })
    )
  );
}

export async function GET(request) {
  const sp = request.nextUrl.searchParams;
  const placeId = sp.get("placeId")?.trim();
  const mode = sp.get("mode")?.trim() || "";
  const q = sp.get("q")?.trim();
  const key = getGoogleKey();

  if (mode === "reverse") {
    const lat = Number(sp.get("lat"));
    const lng = Number(sp.get("lng"));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return NextResponse.json({ error: "lat/lng required" }, { status: 400 });
    }
    try {
      if (key) {
        const url =
          "https://maps.googleapis.com/maps/api/geocode/json?" +
          new URLSearchParams({
            latlng: `${lat},${lng}`,
            language: "en",
            region: "in",
            key,
          });
        const res = await fetch(url, { cache: "no-store" });
        const data = await res.json();
        const first = data.results?.[0];
        if (first) {
          const parts = parseGeocodeComponents(first.address_components);
          const place = await withPostalCode({
            label: first.formatted_address,
            lat,
            lng,
            placeId: first.place_id,
            source: "google-reverse",
            ...parts,
          });
          return NextResponse.json({ places: [place], provider: "google-reverse" });
        }
      }
      return NextResponse.json({
        places: [
          {
            label: "Current location",
            lat,
            lng,
            source: "browser",
          },
        ],
        provider: "browser",
      });
    } catch (err) {
      return NextResponse.json(
        { error: err?.message || "Could not resolve current location" },
        { status: 502 }
      );
    }
  }

  if (placeId) {
    if (!key) {
      return NextResponse.json(
        { error: "GOOGLE_MAPS_API_KEY required for place details" },
        { status: 400 }
      );
    }
    try {
      const place = await googlePlaceById(placeId, key);
      return NextResponse.json({ places: [place], provider: "google" });
    } catch (err) {
      return NextResponse.json(
        { error: err?.message || "Place details failed" },
        { status: 502 }
      );
    }
  }

  if (!q || q.length < 2) {
    return NextResponse.json({ error: "q required" }, { status: 400 });
  }

  try {
    if (key && mode === "suggest") {
      try {
        const places = await googlePlacesSuggestOnly(q, key);
        if (places.length) {
          return NextResponse.json({ places, provider: "google-suggest" });
        }
      } catch {
        // fall through to full search
      }
    }

    if (key) {
      let places = [];
      let used = "google";
      try {
        places = await googlePlacesNewSearch(q, key);
      } catch (placesErr) {
        // Places (New) may be off; Geocoding alone is often enough for areas
        places = await googleGeocode(q, key);
        used = "google-geocode";
        if (!places.length) {
          throw placesErr;
        }
      }

      if (places?.length) {
        return NextResponse.json({ places, provider: used });
      }
      return NextResponse.json({
        places: [],
        provider: used,
        warning: "No Google results for that area. Try a clearer locality name.",
      });
    }

    const places = await nominatimSearch(q);
    return NextResponse.json({
      places,
      provider: "nominatim",
      warning:
        "Using OpenStreetMap. Add GOOGLE_MAPS_API_KEY in .env.local for Google search.",
    });
  } catch (err) {
    try {
      const places = await nominatimSearch(q);
      return NextResponse.json({
        places,
        provider: "nominatim",
        warning: err?.message || "Google Maps error. Fell back to OpenStreetMap.",
      });
    } catch {
      return NextResponse.json(
        { error: err?.message || "Geocode failed" },
        { status: 502 }
      );
    }
  }
}
