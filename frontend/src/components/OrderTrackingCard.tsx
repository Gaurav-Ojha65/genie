"use client";

import { useState } from "react";
import {
  Bike,
  Check,
  ChefHat,
  Clock,
  Loader2,
  PackageCheck,
  ReceiptText,
  XCircle,
} from "lucide-react";
import type { OrderRecord, OrderStatus } from "@/lib/types";
import { formatINR, getOrderStatusMeta } from "@/lib/utils";

const STEPS: {
  status: OrderStatus;
  label: string;
  compactLabel: string;
  icon: typeof ReceiptText;
}[] = [
  { status: "PLACED", label: "Placed", compactLabel: "Placed", icon: ReceiptText },
  { status: "ACCEPTED", label: "Accepted", compactLabel: "Accepted", icon: Check },
  { status: "PREPARING", label: "Preparing", compactLabel: "Prep", icon: ChefHat },
  { status: "OUT_FOR_DELIVERY", label: "On the way", compactLabel: "En route", icon: Bike },
  { status: "DELIVERED", label: "Delivered", compactLabel: "Delivered", icon: PackageCheck },
];

interface OrderTrackingCardProps {
  order: OrderRecord;
  onCancel: (orderId: string) => Promise<void>;
  compact?: boolean;
}

export function OrderTrackingCard({
  order,
  onCancel,
  compact = false,
}: OrderTrackingCardProps) {
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const meta = getOrderStatusMeta(order.status);
  const isCancelled = order.status === "CANCELLED";
  const currentStepIndex = STEPS.findIndex((s) => s.status === order.status);
  const canCancel =
    !isCancelled &&
    order.status !== "OUT_FOR_DELIVERY" &&
    order.status !== "DELIVERED" &&
    (order.cancellable ?? (order.status === "PLACED" || order.status === "ACCEPTED"));

  const handleCancel = async () => {
    setCancelling(true);
    setCancelError(null);
    try {
      await onCancel(order.order_id);
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : "Could not cancel order");
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div
      className={`rounded-xl border bg-white ${
        isCancelled ? "border-[#E5E7EB]" : "border-[#EA580C]/30 shadow-xs"
      } ${compact ? "p-3" : "p-4"}`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-bold text-slate-900">
              {order.restaurant_name || order.restaurant_id}
            </span>
            <span
              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}
            >
              {meta.label}
            </span>
          </div>
          <p className="mt-0.5 font-mono text-[10px] text-slate-400">
            Order #{order.order_id.slice(0, 8)}
          </p>
        </div>

        <div className="shrink-0 text-right">
          <div className="text-sm font-bold text-slate-900">
            {formatINR(order.total_amount)}
          </div>
          {!isCancelled && order.status !== "DELIVERED" && (
            <div className="inline-flex items-center gap-1 text-[11px] text-slate-500">
              <Clock className="h-3 w-3 text-[#EA580C]" />
              {order.eta_minutes} min ETA
            </div>
          )}
        </div>
      </div>

      {/* Stepper */}
      {isCancelled ? (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#F8F9FA] px-3 py-2 text-xs font-medium text-slate-600">
          <XCircle className="h-4 w-4 text-slate-500" />
          This order was cancelled.
        </div>
      ) : (
        <div className="mt-4">
          <div className="relative flex items-center justify-between">
            {/* Connector track */}
            <div className="absolute left-3 right-3 top-3.5 h-0.5 bg-[#E5E7EB]" />
            <div
              className="absolute left-3 top-3.5 h-0.5 bg-[#C2410C] transition-all duration-500"
              style={{
                width:
                  currentStepIndex <= 0
                    ? "0%"
                    : `calc(${(currentStepIndex / (STEPS.length - 1)) * 100}% - 12px)`,
              }}
            />
            {STEPS.map((step, idx) => {
              const Icon = step.icon;
              const done = idx < currentStepIndex;
              const active = idx === currentStepIndex;
              return (
                <div key={step.status} className="relative z-10 flex flex-col items-center gap-1.5">
                  <div
                    className={`flex h-7 w-7 items-center justify-center rounded-full border text-xs transition-all duration-300 ${
                      active
                        ? "border-[#C2410C] bg-[#C2410C] text-white ring-4 ring-[#FFF7ED]"
                        : done
                          ? "border-[#EA580C] bg-[#EA580C] text-white"
                          : "border-[#E5E7EB] bg-white text-slate-400"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                  <span
                    className={`text-center text-[10px] font-medium leading-tight ${
                      active
                        ? "font-semibold text-[#C2410C]"
                        : done
                          ? "text-slate-800"
                          : "text-slate-400"
                    }`}
                  >
                    {compact ? step.compactLabel : step.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Items preview & address */}
      {!compact && order.items.length > 0 && (
        <div className="mt-3 rounded-lg border border-[#E5E7EB] bg-[#F8F9FA] px-3 py-2 text-xs text-slate-600">
          {order.items.map((item) => (
            <div key={item.dish_id} className="flex justify-between py-0.5">
              <span>
                {item.quantity}× {item.name}
              </span>
              <span className="font-medium text-slate-800">
                {formatINR(item.line_total)}
              </span>
            </div>
          ))}
          <div className="mt-1.5 border-t border-[#E5E7EB] pt-1.5 text-[11px] text-slate-500">
            Deliver to: {order.delivery_address}
          </div>
        </div>
      )}

      {cancelError && (
        <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700">
          {cancelError}
        </div>
      )}

      {canCancel && (
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            disabled={cancelling}
            onClick={handleCancel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-60"
          >
            {cancelling ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <XCircle className="h-3.5 w-3.5" />
            )}
            Cancel Order
          </button>
        </div>
      )}
    </div>
  );
}
