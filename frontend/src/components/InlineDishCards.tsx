"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Flame,
  Plus,
  RefreshCw,
  ShieldAlert,
  Star,
  Store,
  UtensilsCrossed,
} from "lucide-react";
import type { Cart, DishSummary, RestaurantSummary } from "@/lib/types";
import type { MenuCardGroup } from "@/lib/toolCards";
import { formatAllergenLabel, formatINR } from "@/lib/utils";

interface AddActionResult {
  ok: boolean;
  code?: string;
  message?: string;
}

interface InlineDishCardsProps {
  menus: MenuCardGroup[];
  restaurants: RestaurantSummary[];
  cart: Cart | null;
  onAddDish: (dishId: string, replaceCart?: boolean) => Promise<AddActionResult>;
  onInspectMenu: (restaurant: RestaurantSummary) => void;
}

function VegDietSymbol({ vegType }: { vegType: "veg" | "egg" | "nonveg" }) {
  const styles =
    vegType === "veg"
      ? { box: "border-green-600 bg-white", dot: "bg-green-600", title: "Vegetarian" }
      : vegType === "egg"
        ? { box: "border-amber-600 bg-white", dot: "bg-amber-600", title: "Contains Egg" }
        : { box: "border-rose-600 bg-white", dot: "bg-rose-600", title: "Non-Vegetarian" };

  return (
    <span
      title={styles.title}
      aria-label={styles.title}
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border ${styles.box}`}
    >
      <span className={`h-2 w-2 rounded-full ${styles.dot}`} />
    </span>
  );
}

function SpiceDots({ level }: { level: number }) {
  const clamped = Math.max(0, Math.min(5, Math.round(level)));
  if (clamped === 0) return null;
  return (
    <span
      className="inline-flex items-center gap-0.5 text-[11px] text-slate-600"
      title={`Spice level ${clamped}/5`}
    >
      <Flame className="h-3 w-3 text-[#1F2A7A]" />
      <span className="inline-flex gap-0.5">
        {[1, 2, 3, 4, 5].map((idx) => (
          <span
            key={idx}
            className={`h-1.5 w-1.5 rounded-full ${
              idx <= clamped ? "bg-[#1F2A7A]" : "bg-[#DEE0E9]"
            }`}
          />
        ))}
      </span>
    </span>
  );
}

export default function InlineDishCards({
  menus,
  restaurants,
  cart,
  onAddDish,
  onInspectMenu,
}: InlineDishCardsProps) {
  const [busyDishId, setBusyDishId] = useState<string | null>(null);
  const [dishError, setDishError] = useState<{
    dishId: string;
    dishName: string;
    code?: string;
    message: string;
  } | null>(null);
  const [justAddedId, setJustAddedId] = useState<string | null>(null);

  if (menus.length === 0 && restaurants.length === 0) {
    return null;
  }

  const cartQtyByDishId = new Map<string, number>();
  for (const item of cart?.items || []) {
    cartQtyByDishId.set(item.dish_id, item.quantity);
  }

  const handleAdd = async (dish: DishSummary, replaceCart = false) => {
    setBusyDishId(dish.id);
    setDishError(null);
    try {
      const result = await onAddDish(dish.id, replaceCart);
      if (!result.ok) {
        setDishError({
          dishId: dish.id,
          dishName: dish.name,
          code: result.code,
          message: result.message || "Could not add dish to cart.",
        });
      } else {
        setJustAddedId(dish.id);
        setTimeout(() => {
          setJustAddedId((curr) => (curr === dish.id ? null : curr));
        }, 1200);
      }
    } finally {
      setBusyDishId(null);
    }
  };

  return (
    <div className="space-y-3">
      {/* Compact Restaurant Cards (when search_restaurants ran without get_menu in this turn) */}
      {menus.length === 0 && restaurants.length > 0 && (
        <div className="rounded-xl border border-[#DEE0E9] bg-[#F3F4F7] p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Store className="h-3.5 w-3.5 text-[#1F2A7A]" />
              Matching restaurants
            </span>
            <span className="text-[11px] text-slate-500">
              {restaurants.length} shown
            </span>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {restaurants.map((r) => (
              <div
                key={r.id}
                className={`flex flex-col justify-between rounded-lg border border-[#DEE0E9] bg-white p-2.5 ${
                  !r.is_open ? "opacity-65" : ""
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="truncate text-lg font-bold text-[#1F2A7A]">
                        {r.name}
                      </h4>
                      <p className="truncate text-[11px] text-slate-500">
                        {r.cuisine} • {"₹".repeat(Math.max(1, Math.min(4, r.price_band)))}
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[#FFF3D1] px-1.5 py-0.5 text-[11px] font-semibold text-[#1F2A7A]">
                      <Star className="h-3 w-3 fill-[#1F2A7A] text-[#1F2A7A]" />
                      {r.rating.toFixed(1)}
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                    {r.eta_range_minutes && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3 text-slate-400" />
                        {r.eta_range_minutes.min}–{r.eta_range_minutes.max} min
                      </span>
                    )}
                    <span
                      className={`rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${
                        r.is_open
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : "border-rose-200 bg-rose-50 text-rose-700"
                      }`}
                    >
                      {r.is_open ? "Open" : "Closed"}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onInspectMenu(r)}
                  disabled={!r.is_open}
                  className="mt-2.5 w-full rounded-lg border border-[#DEE0E9] bg-[#F3F4F7] px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 transition hover:border-[#1F2A7A] hover:bg-[#FFF3D1] hover:text-[#1F2A7A] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {r.is_open ? "View menu" : "Currently closed"}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Menu & Dish Cards */}
      {menus.map((group) => {
        const { restaurant, dishes } = group;
        const visibleDishes = dishes.slice(0, 12);
        const hiddenCount = Math.max(0, dishes.length - visibleDishes.length);
        const errorBelongsToGroup =
          dishError && dishes.some((d) => d.id === dishError.dishId);

        return (
          <div
            key={restaurant.id}
            className="menu-ticket overflow-hidden rounded-xl border border-[#DEE0E9] bg-white"
          >
            {/* Restaurant strip header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dashed border-[#B7BACB] bg-[#FFF3D1] px-4 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <UtensilsCrossed className="h-3.5 w-3.5 shrink-0 text-[#1F2A7A]" />
                  <span className="truncate text-lg font-bold text-[#1F2A7A]">
                    {restaurant.name}
                  </span>
                  <span
                    className={`rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${
                      restaurant.is_open
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : "border-rose-200 bg-rose-50 text-rose-700"
                    }`}
                  >
                    {restaurant.is_open ? "Open" : "Closed"}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-slate-500">
                  {restaurant.cuisine} • ★ {restaurant.rating.toFixed(1)} • {restaurant.open_hours}
                </p>
              </div>
            </div>

            {/* Inline guardrail error banner from direct REST Add */}
            {errorBelongsToGroup && dishError && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800">
                <div className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <div>
                    <span className="font-semibold">
                      {dishError.code ? `${dishError.code}: ` : ""}
                    </span>
                    <span>{dishError.message}</span>
                  </div>
                </div>
                {dishError.code === "DIFFERENT_RESTAURANT" && (
                  <button
                    type="button"
                    disabled={busyDishId === dishError.dishId}
                    onClick={() => {
                      const target = dishes.find((d) => d.id === dishError.dishId);
                      if (target) handleAdd(target, true);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1F2A7A] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[#151E60] disabled:opacity-50"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Replace cart
                  </button>
                )}
              </div>
            )}

            {/* Dish rows */}
            <div className="divide-y divide-[#DEE0E9]">
              {visibleDishes.map((dish) => {
                const issues = dish.safety_issues || [];
                const isUnsafe = dish.is_safe === false || issues.length > 0;
                const canAdd = restaurant.is_open && !isUnsafe;
                const inCartQty = cartQtyByDishId.get(dish.id) || 0;
                const isBusy = busyDishId === dish.id;
                const wasAdded = justAddedId === dish.id;

                return (
                  <div
                    key={dish.id}
                    className={`flex items-start justify-between gap-3 px-4 py-3 ${
                      !canAdd ? "bg-[#F3F4F7] opacity-70" : "bg-white"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <VegDietSymbol vegType={dish.veg_type} />
                        <span className="text-sm font-semibold text-slate-900">
                          {dish.name}
                        </span>
                        {dish.jain_friendly && (
                          <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                            Jain
                          </span>
                        )}
                        {inCartQty > 0 && (
                          <span className="rounded-full bg-[#FFF3D1] px-1.5 py-0.5 text-[10px] font-semibold text-[#1F2A7A] border border-[#1F2A7A]/25">
                            In cart ×{inCartQty}
                          </span>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[11px] text-slate-600">
                        <span className="font-semibold text-slate-900">
                          {formatINR(dish.price)}
                        </span>
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <Clock className="h-3 w-3 text-slate-400" />
                          {dish.eta_minutes ? `${dish.eta_minutes} min` : `${dish.prep_minutes}m prep`}
                        </span>
                        <span className="inline-flex items-center gap-0.5 text-slate-500">
                          <Star className="h-3 w-3 fill-[#1F2A7A] text-[#1F2A7A]" />
                          {dish.rating.toFixed(1)}
                        </span>
                        <SpiceDots level={dish.spice_level} />
                      </div>

                      {/* Allergen pills */}
                      {dish.allergens.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          {dish.allergens.map((al) => (
                            <span
                              key={al}
                              className="rounded border border-[#DEE0E9] bg-[#F3F4F7] px-1.5 py-0.5 text-[10px] font-medium text-slate-600"
                            >
                              {formatAllergenLabel(al)}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Safety / closed badges */}
                      {(issues.length > 0 || !restaurant.is_open) && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          {!restaurant.is_open && (
                            <span className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                              <AlertTriangle className="h-2.5 w-2.5" />
                              RESTAURANT_CLOSED
                            </span>
                          )}
                          {issues.map((issue) => (
                            <span
                              key={issue}
                              className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700"
                            >
                              <ShieldAlert className="h-2.5 w-2.5" />
                              {issue}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Direct REST Add CTA */}
                    <div className="shrink-0 pt-0.5">
                      {canAdd ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleAdd(dish, false)}
                          className="inline-flex min-w-[86px] items-center justify-center gap-1 rounded-lg bg-[#1F2A7A] px-3 py-2 text-sm font-semibold text-white transition hover:bg-[#151E60] disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {isBusy ? (
                            "Adding..."
                          ) : wasAdded ? (
                            <>
                              <Check className="h-3.5 w-3.5" />
                              Added
                            </>
                          ) : (
                            <>
                              <Plus className="h-3.5 w-3.5" />
                              Add
                            </>
                          )}
                        </button>
                      ) : (
                        <span className="inline-flex rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-700">
                          {!restaurant.is_open ? "Closed" : "Unsafe"}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {hiddenCount > 0 && (
              <div className="border-t border-[#DEE0E9] bg-[#F3F4F7] px-3.5 py-1.5 text-[11px] text-slate-500">
                Showing {visibleDishes.length} of {dishes.length} menu items
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
