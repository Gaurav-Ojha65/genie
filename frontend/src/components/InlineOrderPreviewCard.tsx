"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MapPin,
  ReceiptText,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { OrderPreviewData } from "@/lib/types";
import { formatAllergenLabel, formatINR } from "@/lib/utils";

/**
 * Exact confirmation phrases verified against _EXACT_CONFIRMATIONS and
 * is_explicit_confirmation() in backend/app/agent/genie.py.
 */
export const STAGE1_CONFIRM_MESSAGE = "confirm order";
export const STAGE2_CONFIRM_MESSAGE = "yes, confirm";

interface InlineOrderPreviewCardProps {
  preview: OrderPreviewData;
  isSuperseded: boolean;
  cartMismatch: boolean;
  isStreaming: boolean;
  onConfirm: (confirmText: string) => void;
}

export default function InlineOrderPreviewCard({
  preview,
  isSuperseded,
  cartMismatch,
  isStreaming,
  onConfirm,
}: InlineOrderPreviewCardProps) {
  const isStage2 = preview.confirmation_stage === 2;
  const isHighValue = preview.requires_high_value_confirm || isStage2;
  const isActionDisabled = isSuperseded || cartMismatch || isStreaming;

  const confirmPhrase = isStage2
    ? STAGE2_CONFIRM_MESSAGE
    : STAGE1_CONFIRM_MESSAGE;

  return (
    <div
      className={`order-ticket relative overflow-hidden rounded-xl border bg-white ${
        isSuperseded || cartMismatch
          ? "border-[#DEE0E9] opacity-75"
          : isStage2
            ? "border-[#1F2A7A]/50 shadow-sm"
            : "border-[#DEE0E9] shadow-sm"
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 ticket-heading border-b border-dashed border-[#B7BACB] bg-[#FFF3D1] px-5 py-4">
        <div className="flex items-center gap-2 min-w-0">
          <ReceiptText className="h-4 w-4 shrink-0 text-[#1F2A7A]" />
          <div className="min-w-0">
            <p className="truncate text-lg font-bold text-[#1F2A7A]">
              {preview.restaurant_name || "Order Preview"}
            </p>
            <p className="text-[11px] text-slate-500">
              {isStage2
                ? `Second confirmation • #${preview.confirmation_id.slice(0, 8)}`
                : "Kitchen order ticket"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-[#DEE0E9] bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700">
            <Clock className="h-3 w-3 text-[#1F2A7A]" />
            {preview.eta_minutes} min
          </span>
          {isSuperseded ? (
            <span className="rounded-full border border-[#DEE0E9] bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
              Superseded
            </span>
          ) : cartMismatch ? (
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              Cart changed
            </span>
          ) : isStage2 ? (
            <span className="rounded-full border border-[#1F2A7A]/30 bg-[#FFF3D1] px-2 py-0.5 text-[10px] font-semibold text-[#1F2A7A]">
              Extra Confirm
            </span>
          ) : null}
        </div>
      </div>

      <div className="space-y-4 p-5 text-sm">
        {/* Itemized list */}
        <div className="space-y-1.5">
          {preview.items.map((item) => (
            <div
              key={item.dish_id}
              className="flex items-start justify-between gap-2 text-slate-700"
            >
              <div className="min-w-0">
                <p className="font-medium text-slate-900">
                  {item.quantity}× {item.name}
                </p>
                {item.allergens.length > 0 && (
                  <p className="text-[10px] text-slate-500">
                    Allergens: {item.allergens.map(formatAllergenLabel).join(", ")}
                  </p>
                )}
              </div>
              <span className="shrink-0 font-semibold text-slate-900">
                {formatINR(item.line_total)}
              </span>
            </div>
          ))}
        </div>

        {/* Cost breakdown */}
        <div className="space-y-1 border-t border-dashed border-[#B7BACB] pt-3 text-slate-600">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span className="font-medium text-slate-800">
              {formatINR(preview.subtotal)}
            </span>
          </div>
          <div className="flex justify-between">
            <span>Delivery fee</span>
            {preview.delivery_fee === 0 ? (
              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200">
                FREE
              </span>
            ) : (
              <span className="font-medium text-slate-800">
                {formatINR(preview.delivery_fee)}
              </span>
            )}
          </div>
          <div className="flex justify-between border-t border-dashed border-[#B7BACB] pt-2 text-xl font-bold text-[#1F2A7A]">
            <span>Grand total</span>
            <span>{formatINR(preview.total_amount)}</span>
          </div>
        </div>

        {/* Delivery Address */}
        {preview.delivery_address && (
          <div className="flex items-start gap-1.5 rounded-lg border border-[#DEE0E9] bg-[#F3F4F7] px-2.5 py-2 text-[11px] text-slate-600">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1F2A7A]" />
            <span>Deliver to: {preview.delivery_address}</span>
          </div>
        )}

        {/* Budget warning */}
        {preview.exceeds_budget && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>
              {preview.budget_warning ||
                `Order total (${formatINR(preview.total_amount)}) exceeds your profile budget (${formatINR(preview.user_budget)}).`}
            </span>
          </div>
        )}

        {/* High-value (> ₹2,000) safeguard warning */}
        {isHighValue && (
          <div className="flex items-start gap-2 rounded-lg border border-[#FFB000] bg-[#FFF3D1] px-3 py-3 text-sm text-[#171B36]">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#A64716]" />
            <span>
              {isStage2
                ? "Orders over ₹2,000 require a second confirmation. Tap below to confirm and place your order."
                : "Orders over ₹2,000 require two confirmations. After this first confirmation, Genie will ask you to confirm once more before placing the order."}
            </span>
          </div>
        )}

        {/* Confirm CTA */}
        <div>
          <button
            type="button"
            disabled={isActionDisabled}
            onClick={() => onConfirm(confirmPhrase)}
            className={`flex w-full items-center justify-center gap-1.5 rounded-xl px-4 py-3 text-sm font-semibold transition ${
              isSuperseded || cartMismatch
                ? "cursor-not-allowed border border-[#DEE0E9] bg-[#F3F4F7] text-slate-500"
                : "bg-[#1F2A7A] text-white hover:bg-[#151E60] disabled:cursor-not-allowed disabled:opacity-50"
            }`}
          >
            {isSuperseded ? (
              "Superseded"
            ) : cartMismatch ? (
              "Cart changed — review order again"
            ) : isStage2 ? (
              <>
                <ShieldCheck className="h-4 w-4" />
                Confirm high-value order (&gt;₹2,000)
              </>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4" />
                Confirm order
              </>
            )}
          </button>

          {!isSuperseded && !cartMismatch && (
            <p className="mt-1 text-center text-[10px] text-slate-500">
              Sends &ldquo;{confirmPhrase}&rdquo; in chat for server confirmation
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
