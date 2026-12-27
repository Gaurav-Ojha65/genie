"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ChevronUp,
  Clock,
  Minus,
  Plus,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react";
import type { Cart, UserProfile } from "@/lib/types";
import { formatAllergenLabel, formatINR, getDietBadgeMeta } from "@/lib/utils";

interface CartPanelProps {
  profile: UserProfile | null;
  cart: Cart | null;
  isStreaming: boolean;
  onUpdateQuantity: (dishId: string, quantity: number) => Promise<void>;
  onRemoveItem: (dishId: string) => Promise<void>;
  onClearCart: () => Promise<void>;
  onReviewOrder: () => void;
  onOpenAuthModal: () => void;
}

export default function CartPanel({
  profile,
  cart,
  isStreaming,
  onUpdateQuantity,
  onRemoveItem,
  onClearCart,
  onReviewOrder,
  onOpenAuthModal,
}: CartPanelProps) {
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [busyDishId, setBusyDishId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  const items = cart?.items || [];
  const itemCount = items.reduce((sum, it) => sum + it.quantity, 0);
  const isEmpty = items.length === 0;
  const isHighValue = Boolean(
    cart && (cart.requires_high_value_confirm || cart.total_amount > 2000)
  );
  const dietMeta = profile ? getDietBadgeMeta(profile.diet) : null;

  const handleQty = async (dishId: string, nextQty: number) => {
    setBusyDishId(dishId);
    try {
      await onUpdateQuantity(dishId, nextQty);
    } finally {
      setBusyDishId(null);
    }
  };

  const handleRemove = async (dishId: string) => {
    setBusyDishId(dishId);
    try {
      await onRemoveItem(dishId);
    } finally {
      setBusyDishId(null);
    }
  };

  const handleClear = async () => {
    setClearing(true);
    try {
      await onClearCart();
    } finally {
      setClearing(false);
    }
  };

  const renderCartBody = (isMobile = false) => {
    if (!profile) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#DEE0E9] bg-[#F3F4F7] text-[#1F2A7A]">
            <ShoppingBag className="h-5 w-5" />
          </div>
          <h3 className="mt-3 text-sm font-semibold text-slate-900">
            Sign in to use cart
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Your diet, allergens, and live cart sync across Genie and Explore.
          </p>
          <button
            type="button"
            onClick={() => {
              if (isMobile) setMobileSheetOpen(false);
              onOpenAuthModal();
            }}
            className="mt-4 rounded-xl bg-[#1F2A7A] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#151E60]"
          >
            Sign in or Demo User
          </button>
        </div>
      );
    }

    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {/* Panel header */}
        <div className="cart-ticket-header flex items-center justify-between border-b border-[#DEE0E9] bg-[#FFF3D1] px-5 py-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ShoppingBag className="h-4 w-4 shrink-0 text-[#1F2A7A]" />
              <h2 className="text-xl font-bold text-[#1F2A7A]">
                Your Cart
              </h2>
              {itemCount > 0 && (
                <span className="rounded-full bg-[#FFB000] px-2.5 py-0.5 text-xs font-semibold text-[#1F2A7A]">
                  {itemCount} item{itemCount === 1 ? "" : "s"}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-500">
              {cart?.restaurant_name || "No restaurant selected"}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {!isEmpty && (
              <button
                type="button"
                disabled={clearing}
                onClick={handleClear}
                className="text-xs font-medium text-rose-600 transition hover:text-rose-700 disabled:opacity-50"
              >
                {clearing ? "Clearing..." : "Clear"}
              </button>
            )}
            {isMobile && (
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                className="rounded-lg border border-[#DEE0E9] p-1 text-slate-500 hover:bg-[#F3F4F7] hover:text-slate-800"
                aria-label="Close cart"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-3">
          {isEmpty ? (
            <div className="rounded-xl border border-dashed border-[#C5C9D8] bg-[#F3F4F7] px-4 py-12 text-center">
              <ShoppingBag className="mx-auto h-10 w-10 text-[#1F2A7A]" />
              <p className="mt-2 text-xs font-semibold text-slate-700">
                Your cart is empty
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Ask Genie for dishes or click Add on any inline menu card.
              </p>
            </div>
          ) : (
            <>
              {cart?.exceeds_budget && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    {cart.budget_warning ||
                      `Total (${formatINR(cart.total_amount)}) exceeds your profile budget (${formatINR(cart.user_budget)}).`}
                  </span>
                </div>
              )}

              {isHighValue && (
                <div className="flex items-start gap-2 rounded-xl border border-[#1F2A7A]/30 bg-[#FFF3D1] px-3 py-2 text-xs text-[#151E60]">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#1F2A7A]" />
                  <span>
                    Orders over ₹2,000 require two explicit confirmations before placement.
                  </span>
                </div>
              )}

              <div className="divide-y divide-[#DEE0E9] rounded-xl border border-[#DEE0E9] bg-white">
                {items.map((item) => {
                  const busy = busyDishId === item.dish_id;
                  const fssaiDot =
                    item.veg_type === "veg"
                      ? "border-green-600 bg-green-600"
                      : item.veg_type === "egg"
                        ? "border-amber-800 bg-amber-800"
                        : "border-rose-600 bg-rose-600";
                  const [boxBorder, dotBg] = fssaiDot.split(" ");

                  return (
                    <div
                      key={item.dish_id}
                      className="flex items-start justify-between gap-2.5 p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[2px] border ${boxBorder}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${dotBg}`} />
                          </span>
                          <span className="truncate text-xs font-semibold text-slate-900">
                            {item.name}
                          </span>
                        </div>

                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {formatINR(item.unit_price)} each
                        </p>

                        {item.allergens.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {item.allergens.map((al) => (
                              <span
                                key={al}
                                className="rounded border border-[#DEE0E9] bg-[#F3F4F7] px-1.5 py-0.5 text-[10px] text-slate-600"
                              >
                                {formatAllergenLabel(al)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <div className="inline-flex items-center rounded-lg border border-[#DEE0E9] bg-[#F3F4F7]">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleQty(item.dish_id, item.quantity - 1)}
                            aria-label={`Decrease ${item.name} quantity`}
                            className="p-1.5 text-slate-600 transition hover:text-[#1F2A7A] disabled:opacity-40"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="min-w-[22px] text-center text-xs font-semibold text-slate-900">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleQty(item.dish_id, item.quantity + 1)}
                            aria-label={`Increase ${item.name} quantity`}
                            className="p-1.5 text-slate-600 transition hover:text-[#1F2A7A] disabled:opacity-40"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900">
                            {formatINR(item.line_total)}
                          </span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRemove(item.dish_id)}
                            aria-label={`Remove ${item.name}`}
                            className="text-slate-400 transition hover:text-rose-600 disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Bottom Summary & Review Order CTA */}
        <div className="cart-total border-t border-dashed border-[#B7BACB] bg-white px-5 py-5 space-y-3">
          {!isEmpty && cart && (
            <>
              <div className="space-y-1 text-xs text-slate-600">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="font-medium text-slate-800">
                    {formatINR(cart.subtotal)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>
                    Delivery fee{" "}
                    <span className="text-[10px] text-slate-400">(free ₹500+)</span>
                  </span>
                  {cart.delivery_fee === 0 ? (
                    <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                      FREE
                    </span>
                  ) : (
                    <span className="font-medium text-slate-800">
                      {formatINR(cart.delivery_fee)}
                    </span>
                  )}
                </div>
                <div className="flex justify-between">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3 text-slate-400" />
                    Estimated ETA
                  </span>
                  <span className="font-medium text-slate-800">
                    {cart.eta_minutes} min
                  </span>
                </div>
                <div className="flex justify-between border-t border-[#DEE0E9] pt-3 text-xl font-bold text-[#1F2A7A]">
                  <span>Total</span>
                  <span>{formatINR(cart.total_amount)}</span>
                </div>
              </div>

              <button
                type="button"
                disabled={isStreaming}
                onClick={() => {
                  if (isMobile) setMobileSheetOpen(false);
                  onReviewOrder();
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1F2A7A] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#151E60] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Receipt className="h-4 w-4" />
                Review order
              </button>
              <p className="text-center text-[10px] text-slate-500">
                Opens an order preview in chat for your confirmation
              </p>
            </>
          )}

          {/* Active safety strip */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[#DEE0E9] pt-2 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1 font-medium">
              <ShieldCheck className="h-3.5 w-3.5 text-[#1F2A7A]" />
              Guardrails active
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {dietMeta && (
                <span
                  className={`rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${dietMeta.className}`}
                >
                  {dietMeta.label}
                </span>
              )}
              <span className="rounded-full border border-[#DEE0E9] bg-white px-1.5 py-0.5 text-[10px] text-slate-600">
                {profile.allergens.length > 0
                  ? `${profile.allergens.length} allergen${profile.allergens.length === 1 ? "" : "s"} blocked`
                  : "0 allergens"}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop Sticky Cart Panel */}
      <aside className="cart-ticket hidden h-full lg:flex lg:w-[350px] xl:w-[370px] lg:shrink-0 lg:flex-col overflow-hidden rounded-2xl border border-[#DEE0E9] bg-white shadow-sm">
        {renderCartBody(false)}
      </aside>

      {/* Mobile Fixed Bottom Checkout Bar */}
      {profile && !isEmpty && cart && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#DEE0E9] bg-[#FFF3D1] px-4 py-2.5 shadow-[0_-4px_16px_rgba(15,23,42,0.08)] lg:hidden">
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900">
                {itemCount} item{itemCount === 1 ? "" : "s"} • {formatINR(cart.total_amount)}
              </p>
              <p className="truncate text-[11px] text-slate-500">
                {cart.restaurant_name || "Active cart"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMobileSheetOpen(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#1F2A7A] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#151E60]"
            >
              View cart
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Mobile Slide-Up Bottom Sheet */}
      {mobileSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end bg-slate-900/45 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileSheetOpen(false)}
        >
          <div
            className="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-3xl border-t border-[#DEE0E9] bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-[#DEE0E9]" />
            {renderCartBody(true)}
          </div>
        </div>
      )}
    </>
  );
}
