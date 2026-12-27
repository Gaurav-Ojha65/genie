"use client";

import {
  Compass,
  MapPin,
  MessageSquare,
  ReceiptText,
  ShieldAlert,
  Sparkles,
  Terminal,
  UserCircle2,
  Volume2,
  VolumeX,
  Wallet,
} from "lucide-react";
import type { NavTab, UserProfile } from "@/lib/types";
import { formatAllergenLabel, formatINR, getDietBadgeMeta } from "@/lib/utils";

interface TopBarProps {
  profile: UserProfile | null;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeOrderCount: number;
  toolCallCount: number;
  onOpenInspector: () => void;
  ttsEnabled: boolean;
  onToggleTts: () => void;
  onOpenAuthModal: () => void;
}

const NAV_TABS: { id: NavTab; label: string; icon: typeof MessageSquare }[] = [
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "explore", label: "Explore", icon: Compass },
  { id: "orders", label: "Orders", icon: ReceiptText },
];

export function TopBar({
  profile,
  activeTab,
  onSelectTab,
  activeOrderCount,
  toolCallCount,
  onOpenInspector,
  ttsEnabled,
  onToggleTts,
  onOpenAuthModal,
}: TopBarProps) {
  const dietMeta = profile ? getDietBadgeMeta(profile.diet) : null;

  return (
    <header className="sticky top-0 z-30 border-b border-[#E5E7EB] bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between gap-2 px-3 sm:gap-3 sm:px-5">
        {/* Brand */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#C2410C] text-white shadow-sm">
            <Sparkles className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-base font-bold tracking-tight text-slate-900 sm:text-lg">
                Twiggy Genie
              </h1>
              <span className="hidden rounded-full border border-[#EA580C]/25 bg-[#FFF7ED] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#C2410C] xl:inline-flex">
                MCP Copilot
              </span>
            </div>
            <p className="hidden text-[11px] text-slate-500 xl:block">
              Guardrail-first AI food ordering
            </p>
          </div>
        </div>

        {/* Center Segmented Switcher (Desktop/Tablet) */}
        <nav
          aria-label="Primary sections"
          className="hidden items-center gap-1 rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-1 md:flex"
        >
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? "bg-white text-[#C2410C] shadow-xs border border-[#E5E7EB]"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                {tab.id === "orders" && activeOrderCount > 0 && (
                  <span className="rounded-full bg-[#C2410C] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                    {activeOrderCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Inspector Drawer Trigger */}
          <button
            type="button"
            onClick={onOpenInspector}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-[#F8F9FA] px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-[#EA580C]/40 hover:bg-[#FFF7ED] hover:text-[#C2410C]"
            title="Inspect live MCP tool calls and backend guardrails"
          >
            <Terminal className="h-3.5 w-3.5 text-[#EA580C]" />
            <span className="hidden sm:inline">Inspector</span>
            {toolCallCount > 0 && (
              <span className="rounded-full bg-[#FFF7ED] px-1.5 py-0.5 text-[10px] font-bold text-[#C2410C] border border-[#EA580C]/25">
                {toolCallCount}
              </span>
            )}
          </button>

          {/* Active Profile Pill */}
          <button
            type="button"
            onClick={onOpenAuthModal}
            className="flex max-w-[44vw] items-center gap-2 rounded-full border border-[#E5E7EB] bg-[#F8F9FA] px-2.5 py-1.5 text-left text-xs transition hover:border-[#EA580C]/40 hover:bg-[#FFF7ED] sm:max-w-none sm:px-3"
            title="Click to switch account, launch a demo profile, or edit preferences"
          >
            {profile && dietMeta ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="inline-flex items-center gap-1 truncate font-semibold text-slate-800">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-[#EA580C]" />
                  <span className="truncate">{profile.city}</span>
                </span>
                <span className="hidden text-slate-300 sm:inline">•</span>
                <span
                  className={`hidden items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold sm:inline-flex ${dietMeta.className}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${dietMeta.dotColor}`} />
                  {dietMeta.label}
                </span>
                {profile.allergens.length > 0 && (
                  <span className="hidden items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 2xl:inline-flex">
                    <ShieldAlert className="h-3 w-3" />
                    No {profile.allergens.map(formatAllergenLabel).join(", ")}
                  </span>
                )}
                <span className="hidden items-center gap-1 font-medium text-slate-700 lg:inline-flex">
                  <Wallet className="h-3.5 w-3.5 text-slate-500" />
                  {formatINR(profile.budget)}
                </span>
              </div>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                <UserCircle2 className="h-4 w-4 text-[#C2410C]" />
                <span className="hidden sm:inline">Sign in / Demo</span>
                <span className="sm:hidden">Sign in</span>
              </span>
            )}
          </button>

          {/* Voice TTS Toggle */}
          <button
            type="button"
            onClick={onToggleTts}
            aria-label={ttsEnabled ? "Disable voice responses" : "Enable voice responses"}
            title={ttsEnabled ? "Read-aloud voice enabled" : "Enable read-aloud voice"}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition ${
              ttsEnabled
                ? "border-[#EA580C]/40 bg-[#FFF7ED] text-[#C2410C]"
                : "border-[#E5E7EB] bg-[#F8F9FA] text-slate-600 hover:bg-white hover:text-slate-900"
            }`}
          >
            {ttsEnabled ? (
              <Volume2 className="h-4 w-4" />
            ) : (
              <VolumeX className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile Segmented Switcher */}
      <div className="border-t border-[#E5E7EB] bg-[#F8F9FA] px-3 py-1.5 md:hidden">
        <nav aria-label="Mobile sections" className="grid grid-cols-3 gap-1">
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                  active
                    ? "border border-[#E5E7EB] bg-white text-[#C2410C] shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                {tab.id === "orders" && activeOrderCount > 0 && (
                  <span className="rounded-full bg-[#C2410C] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                    {activeOrderCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
