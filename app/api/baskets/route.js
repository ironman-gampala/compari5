import { NextResponse } from "next/server";
import { loadBasketByName, saveBasket } from "@/lib/basket-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  const name = request.nextUrl.searchParams.get("name") || "";
  if (!name.trim()) {
    return NextResponse.json({ error: "name required" }, { status: 400 });
  }
  try {
    const basket = await loadBasketByName(name);
    if (!basket) {
      return NextResponse.json({ error: "Basket not found" }, { status: 404 });
    }
    return NextResponse.json(basket);
  } catch (err) {
    return NextResponse.json(
      { error: err.message || "Could not open this basket." },
      { status: 500 }
    );
  }
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid basket" }, { status: 400 });
  }
  try {
    const basket = await saveBasket(body || {});
    return NextResponse.json(basket);
  } catch (err) {
    const message = err.message || "Could not save this basket.";
    const status = /already saved/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
