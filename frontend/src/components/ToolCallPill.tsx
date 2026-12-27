"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import type { ToolCallTrace } from "@/lib/types";
import { extractToolErrorCode } from "@/lib/toolCards";

interface ToolCallPillProps {
  trace: ToolCallTrace;
}

export function ToolCallPill({ trace }: ToolCallPillProps) {
  const [expanded, setExpanded] = useState(false);

  const errorCode = extractToolErrorCode(trace.result);

  const pillStyles =
    trace.status === "running"
      ? "border-amber-200 bg-amber-50 text-amber-800"
      : trace.status === "blocked"
        ? "border-rose-200 bg-rose-50 text-rose-700"
        : "border-emerald-200 bg-emerald-50 text-emerald-700";

  return (
    <div className="w-full max-w-full">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition hover:opacity-90 ${pillStyles}`}
      >
        {trace.status === "running" ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
        ) : trace.status === "blocked" ? (
          <ShieldAlert className="h-3 w-3 shrink-0" />
        ) : (
          <CheckCircle2 className="h-3 w-3 shrink-0" />
        )}
        <Wrench className="h-2.5 w-2.5 shrink-0 opacity-70" />
        <span className="truncate font-mono">{trace.name}</span>
        {errorCode && (
          <span className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-800">
            {errorCode}
          </span>
        )}
        {expanded ? (
          <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 opacity-70" />
        )}
      </button>

      {expanded && (
        <div className="mt-1.5 overflow-hidden rounded-xl border border-[#DEE0E9] bg-white p-2.5 text-[11px]">
          <div className="mb-1.5 font-semibold uppercase tracking-wide text-slate-500">
            Arguments
          </div>
          <pre className="max-h-36 overflow-auto rounded-lg bg-slate-900 p-2 font-mono text-[10px] text-slate-100">
            {JSON.stringify(trace.arguments, null, 2)}
          </pre>

          {trace.result !== undefined && (
            <>
              <div className="mb-1.5 mt-2.5 font-semibold uppercase tracking-wide text-slate-500">
                Result
              </div>
              <pre className="max-h-48 overflow-auto rounded-lg bg-slate-900 p-2 font-mono text-[10px] text-slate-100">
                {JSON.stringify(trace.result, null, 2)}
              </pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}
