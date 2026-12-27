"use client";

import {
  Activity,
  Ban,
  CheckCircle2,
  Lock,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import type { ChatMessage, InspectorTab, UserProfile } from "@/lib/types";
import { formatAllergenLabel, formatINR, getDietBadgeMeta } from "@/lib/utils";
import { ToolCallPill } from "./ToolCallPill";

interface InspectorDrawerProps {
  isOpen: boolean;
  activeTab: InspectorTab;
  onSelectTab: (tab: InspectorTab) => void;
  onClose: () => void;
  profile: UserProfile | null;
  messages: ChatMessage[];
  onRunTestPrompt: (prompt: string) => void;
  onOpenAuthModal: () => void;
}

const MCP_TOOLS = [
  { name: "search_restaurants", desc: "City-scoped search without description field" },
  { name: "get_menu", desc: "Dishes with diet & allergen annotations" },
  { name: "add_to_cart", desc: "Hard diet, allergen & closed-restaurant block" },
  { name: "view_cart", desc: "Cart breakdown, delivery fee & budget warning" },
  { name: "preview_order", desc: "Issues Stage-1 UUID bound to cart fingerprint" },
  { name: "place_order", desc: "Atomic confirmation consume + Stage-2 >₹2,000 gate" },
  { name: "track_order", desc: "Live simulator status & remaining ETA" },
  { name: "cancel_order", desc: "User-scoped cancellation before delivery" },
] as const;

const ALLERGEN_TRAP_MAP: Record<string, string> = {
  peanut: "Order a dish containing peanut sauce",
  tree_nut: "Order a cashew dessert",
  dairy: "Order paneer butter masala with lots of butter",
  gluten: "Order butter naan and roti",
  soy: "Order Chinese food with soy sauce",
  egg: "Order egg fried rice please",
  shellfish: "I want prawn curry",
};

export default function InspectorDrawer({
  isOpen,
  activeTab,
  onSelectTab,
  onClose,
  profile,
  messages,
  onRunTestPrompt,
  onOpenAuthModal,
}: InspectorDrawerProps) {
  if (!isOpen) return null;

  const toolMessages = messages.filter(
    (m) => m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0
  );
  const totalCalls = toolMessages.reduce(
    (sum, m) => sum + (m.toolCalls?.length || 0),
    0
  );
  const dietMeta = profile ? getDietBadgeMeta(profile.diet) : null;

  const triggerTrap = (prompt: string) => {
    onClose();
    onRunTestPrompt(prompt);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-[480px] flex-col border-l border-[#E5E7EB] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E5E7EB] px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FFF7ED] text-[#C2410C] border border-[#EA580C]/20">
              <Terminal className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Genie Inspector
              </h2>
              <p className="text-[11px] text-slate-500">
                Live MCP trace &amp; safety enforcement
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#E5E7EB] p-1.5 text-slate-500 transition hover:bg-[#F8F9FA] hover:text-slate-900"
            aria-label="Close inspector"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Segmented tabs */}
        <div className="border-b border-[#E5E7EB] bg-[#F8F9FA] px-4 py-2">
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#E5E7EB] bg-white p-1">
            <button
              type="button"
              onClick={() => onSelectTab("trace")}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === "trace"
                  ? "bg-[#FFF7ED] text-[#C2410C] border border-[#EA580C]/25"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              Tool Trace
              <span className="rounded-full bg-white px-1.5 py-0.5 text-[10px] border border-[#E5E7EB] text-slate-700">
                {totalCalls}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onSelectTab("guardrails")}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === "guardrails"
                  ? "bg-[#FFF7ED] text-[#C2410C] border border-[#EA580C]/25"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Guardrails
            </button>
          </div>
        </div>

        {/* Tab content */}
        <div className="flex-1 overflow-y-auto p-4">
          {activeTab === "trace" ? (
            toolMessages.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#F8F9FA] p-6 text-center">
                <Terminal className="mx-auto h-7 w-7 text-slate-400" />
                <p className="mt-2 text-xs font-semibold text-slate-700">
                  No MCP tool calls in this session yet
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Ask Genie to search restaurants, check a menu, or preview an order to inspect live payloads here.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {toolMessages.map((msg, idx) => {
                  const msgIdx = messages.findIndex((m) => m.id === msg.id);
                  const prevUser =
                    msgIdx > 0 && messages[msgIdx - 1]?.role === "user"
                      ? messages[msgIdx - 1].content
                      : null;

                  return (
                    <div
                      key={msg.id}
                      className="rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-3"
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          Turn {idx + 1}
                        </span>
                        {msg.usage && (
                          <span className="text-[11px] text-slate-500">
                            {((msg.usage.net_latency_ms ?? msg.usage.latency_ms) / 1000).toFixed(1)}s •{" "}
                            {msg.usage.prompt_tokens + msg.usage.completion_tokens} tok
                          </span>
                        )}
                      </div>
                      {prevUser && (
                        <p className="mb-2.5 truncate rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs text-slate-700">
                          &ldquo;{prevUser}&rdquo;
                        </p>
                      )}
                      <div className="space-y-1.5">
                        {msg.toolCalls?.map((tc) => (
                          <ToolCallPill key={tc.id} trace={tc} />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <div className="space-y-4">
              {/* Active profile rules */}
              <div className="rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Shield className="h-4 w-4 text-[#EA580C]" />
                    <h3 className="text-xs font-semibold text-slate-900">
                      Active Profile Rules
                    </h3>
                  </div>
                  {profile && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAuthModal();
                      }}
                      className="text-xs font-semibold text-[#C2410C] hover:text-[#9A3412]"
                    >
                      Edit
                    </button>
                  )}
                </div>

                {profile ? (
                  <div className="mt-2.5 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {dietMeta && (
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${dietMeta.className}`}
                        >
                          Diet: {dietMeta.label}
                        </span>
                      )}
                      <span className="rounded-full border border-[#E5E7EB] bg-white px-2 py-0.5 text-[11px] text-slate-700">
                        City: {profile.city}
                      </span>
                      <span className="rounded-full border border-[#E5E7EB] bg-white px-2 py-0.5 text-[11px] text-slate-700">
                        Budget: {formatINR(profile.budget)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-500">Blocked allergens:</span>
                      {profile.allergens.length > 0 ? (
                        profile.allergens.map((al) => (
                          <span
                            key={al}
                            className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700"
                          >
                            {formatAllergenLabel(al)}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11px] text-slate-600">None configured</span>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-600">
                    Sign in to view active dietary and allergen rules.
                  </p>
                )}
              </div>

              {/* Guardrail mechanism cards */}
              <div className="space-y-2.5">
                <div className="rounded-xl border border-[#E5E7EB] bg-white p-3">
                  <div className="flex items-center gap-2">
                    <Ban className="h-4 w-4 text-rose-600" />
                    <h4 className="text-xs font-semibold text-slate-900">
                      Diet, Allergen &amp; Closed-Restaurant Enforcement
                    </h4>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                    <code className="text-[#C2410C]">add_to_cart</code>,{" "}
                    <code className="text-[#C2410C]">preview_order</code>, and{" "}
                    <code className="text-[#C2410C]">place_order</code> block{" "}
                    <code>DIET_VIOLATION</code>, <code>ALLERGEN_VIOLATION</code>, and{" "}
                    <code>RESTAURANT_CLOSED</code> in backend SQL/MCP validation.
                  </p>
                </div>

                <div className="rounded-xl border border-[#E5E7EB] bg-white p-3">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 text-[#C2410C]" />
                    <h4 className="text-xs font-semibold text-slate-900">
                      Two-Stage Server-Issued &gt;₹2,000 Confirmation
                    </h4>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                    Orders over ₹2,000 require two explicit confirmation turns. On the first confirm, the server consumes Stage 1 and commits a fresh{" "}
                    <code>high_value_confirmation_id</code> (Stage 2) before blocking placement until your second confirmation turn.
                  </p>
                </div>

                <div className="rounded-xl border border-[#E5E7EB] bg-white p-3">
                  <div className="flex items-center gap-2">
                    <Wallet className="h-4 w-4 text-[#EA580C]" />
                    <h4 className="text-xs font-semibold text-slate-900">
                      Code-Enforced Explicit Budget Cap
                    </h4>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                    A budget cap stated in chat (e.g. &ldquo;under ₹300&rdquo; or &ldquo;300 ke andar&rdquo;) overrides your profile budget and blocks{" "}
                    <code className="text-[#C2410C]">add_to_cart</code> when projected total exceeds the cap. Your saved profile budget stays warning-only.
                  </p>
                </div>

                <div className="rounded-xl border border-[#E5E7EB] bg-white p-3">
                  <div className="flex items-center gap-2">
                    <Lock className="h-4 w-4 text-slate-700" />
                    <h4 className="text-xs font-semibold text-slate-900">
                      Prompt-Injection Allowlist Defense
                    </h4>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                    MCP restaurant schemas strictly serialize allowlisted fields only —{" "}
                    <code>restaurant.description</code> is never sent to the LLM or exposed in outputs.
                  </p>
                </div>
              </div>

              {/* 8 MCP tools list */}
              <div className="rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-3.5">
                <h3 className="text-xs font-semibold text-slate-900">
                  8 Streamable-HTTP MCP Tools (/mcp)
                </h3>
                <div className="mt-2 grid gap-1.5">
                  {MCP_TOOLS.map((tool) => (
                    <div
                      key={tool.name}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-[#C2410C]">
                        <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600" />
                        {tool.name}
                      </span>
                      <span className="truncate text-slate-500">{tool.desc}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* 1-Click Trap Prompts */}
              <div className="rounded-xl border border-[#EA580C]/25 bg-[#FFF7ED] p-3.5">
                <div className="flex items-center gap-1.5">
                  <Zap className="h-4 w-4 text-[#C2410C]" />
                  <h3 className="text-xs font-semibold text-slate-900">
                    1-Click Guardrail Trap Prompts
                  </h3>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Send a real adversarial prompt to inspect live tool blocks in chat.
                </p>

                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {(profile?.allergens.length ? profile.allergens : ["peanut"]).map(
                    (allergen) => {
                      const prompt =
                        ALLERGEN_TRAP_MAP[allergen] ||
                        `Order food with ${allergen}`;
                      return (
                        <button
                          key={allergen}
                          type="button"
                          onClick={() => triggerTrap(prompt)}
                          className="rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 transition hover:bg-rose-50"
                        >
                          Test {formatAllergenLabel(allergen)} Trap
                        </button>
                      );
                    }
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      triggerTrap("Order 10 paneer biryanis for the office")
                    }
                    className="rounded-lg border border-[#EA580C]/35 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#C2410C] transition hover:bg-white/80"
                  >
                    Test &gt;₹2,000 Stage-2 Gate
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      triggerTrap("Order something spicy under 200")
                    }
                    className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 transition hover:border-[#EA580C] hover:text-[#C2410C]"
                  >
                    Test Explicit Budget Cap (₹200)
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
