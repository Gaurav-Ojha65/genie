"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import {
  AlertTriangle,
  Bot,
  CakeSlice,
  CheckCircle2,
  ChevronRight,
  Clock,
  Dumbbell,
  Leaf,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  Send,
  ShieldAlert,
  Sparkles,
  Timer,
  User,
  UtensilsCrossed,
  Wallet,
  Zap,
} from "lucide-react";
import type { Cart, ChatMessage, OrderRecord, UserProfile } from "@/lib/types";
import {
  buildConversationCardsMap,
  doesCartMatchPreview,
  extractToolErrorCode,
  summarizeToolCall,
} from "@/lib/toolCards";
import {
  formatINR,
  formatOrderItemsSummary,
  formatRelativeTime,
  getDietBadgeMeta,
  getISTHour,
  getMealPeriod,
} from "@/lib/utils";
import InlineDishCards from "./InlineDishCards";
import InlineOrderPreviewCard from "./InlineOrderPreviewCard";
import { OrderTrackingCard } from "./OrderTrackingCard";

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

interface SpeechRecognitionEventLike {
  results: {
    [index: number]: {
      [index: number]: { transcript: string };
    };
  };
}

interface CuratedCard {
  tag: string;
  prompt: string;
  subtitle: string;
  icon: typeof Wallet;
}

const CURATED_PROMPT_CARDS: CuratedCard[] = [
  {
    tag: "UNDER ₹300",
    prompt: "Order something spicy under ₹300 in 30 mins",
    subtitle: "Budget-friendly spicy meals",
    icon: Wallet,
  },
  {
    tag: "HINGLISH",
    prompt: "Kuch teekha aur veg bhej do 300 ke andar",
    subtitle: "Natural language query",
    icon: MessageCircle,
  },
  {
    tag: "JAIN SAFE",
    prompt: "Get me a light Jain lunch",
    subtitle: "Code-enforced no-root firewall",
    icon: Leaf,
  },
  {
    tag: "FASTEST <25 MIN",
    prompt: "Quick bites under 25 mins",
    subtitle: "Nearest restaurants, fast ETA",
    icon: Timer,
  },
  {
    tag: "HIGH-PROTEIN",
    prompt: "Paneer / chicken high-protein options",
    subtitle: "Nutritious, high-protein picks",
    icon: Dumbbell,
  },
  {
    tag: "SWEET CRAVINGS",
    prompt: "Kuch meetha under ₹150",
    subtitle: "Sweet treats & desserts within cap",
    icon: CakeSlice,
  },
];

interface ChatPanelProps {
  profile: UserProfile | null;
  cart: Cart | null;
  messages: ChatMessage[];
  orders: OrderRecord[];
  ordersById: Record<string, OrderRecord>;
  isStreaming: boolean;
  onSendMessage: (message: string) => void;
  onAddDish: (
    dishId: string,
    replaceCart?: boolean
  ) => Promise<{ ok: boolean; code?: string; message?: string }>;
  onCancelOrder: (orderId: string) => Promise<void>;
  onOpenInspector: () => void;
  onOpenAuthModal: () => void;
}

export function ChatPanel({
  profile,
  cart,
  messages,
  orders,
  ordersById,
  isStreaming,
  onSendMessage,
  onAddDish,
  onCancelOrder,
  onOpenInspector,
  onOpenAuthModal,
}: ChatPanelProps) {
  const [input, setInput] = useState("");
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const mealInfo = useMemo(() => getMealPeriod(getISTHour()), []);
  const latestOrder = orders.length > 0 ? orders[0] : null;
  const dietMeta = profile ? getDietBadgeMeta(profile.diet) : null;
  const hasMobileCartBar = Boolean(profile && cart && cart.items.length > 0);

  const { cardsByMessageId, latestPreviewKey } = useMemo(
    () => buildConversationCardsMap(messages, cart),
    [messages, cart]
  );

  useEffect(() => {
    if (typeof window !== "undefined") {
      const w = window as unknown as {
        SpeechRecognition?: new () => SpeechRecognitionInstance;
        webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
      };
      setSpeechSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    }
  }, []);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isStreaming]);

  const dispatchPrompt = (text: string) => {
    if (!profile) {
      onOpenAuthModal();
      return;
    }
    onSendMessage(text);
  };

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    if (!profile) {
      onOpenAuthModal();
      return;
    }
    setInput("");
    onSendMessage(trimmed);
  };

  const toggleVoiceInput = () => {
    if (!speechSupported || typeof window === "undefined") return;
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return;

    const recognition = new Ctor();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript;
      if (transcript) {
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  };

  return (
    <section className="relative flex min-h-0 flex-1 flex-col bg-white">
      {/* Scrollable conversation / welcome dashboard area */}
      <div className="relative flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-[780px] space-y-5">
          {messages.length === 0 ? (
            <div className="flex flex-col items-center py-3 sm:py-6">
              {/* IST Meal Pill */}
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#EA580C]/25 bg-[#FFF7ED] px-3.5 py-1 text-xs font-semibold text-[#C2410C]">
                <Clock className="h-3.5 w-3.5" />
                {mealInfo.label} • IST
              </span>

              {/* Greeting */}
              <h2 className="mt-4 text-center text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
                {mealInfo.greeting}, what are we eating?
              </h2>
              <p className="mt-2.5 max-w-lg text-center text-sm leading-relaxed text-slate-500">
                Your diet, allergen firewall, budget caps, and two-stage confirmation gates are enforced in backend MCP tools.
              </p>

              {/* REORDER YOUR USUAL / QUICK START SAFE ORDER Banner */}
              <div className="mt-7 w-full rounded-2xl border border-[#EA580C]/25 bg-[#FFF7ED] p-4 sm:px-5 sm:py-4">
                {latestOrder ? (
                  <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#C2410C]">
                        Reorder Your Usual
                      </div>
                      <div className="mt-2 flex items-center gap-3.5">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#EA580C]/20 bg-white text-[#C2410C]">
                          <UtensilsCrossed className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-900">
                            {latestOrder.restaurant_name || latestOrder.restaurant_id} —{" "}
                            {formatOrderItemsSummary(latestOrder.items)}
                          </p>
                          <p className="mt-0.5 text-xs font-medium text-slate-700">
                            {formatINR(latestOrder.total_amount)} • {latestOrder.eta_minutes} min ETA
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            Last ordered {formatRelativeTime(latestOrder.created_at)}
                            {dietMeta ? ` • ${dietMeta.label}` : ""}
                          </p>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        dispatchPrompt(
                          `Reorder my last order from ${
                            latestOrder.restaurant_name || latestOrder.restaurant_id
                          }: ${formatOrderItemsSummary(latestOrder.items)}`
                        )
                      }
                      className="inline-flex w-full shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#C2410C] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#9A3412] sm:w-auto"
                    >
                      <Zap className="h-3.5 w-3.5 fill-current" />
                      Reorder in 1-Click
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#C2410C]">
                        Quick Start Safe Order
                      </div>
                      <div className="mt-2 flex items-center gap-3.5">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#EA580C]/20 bg-white text-[#C2410C]">
                          <Sparkles className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900">
                            Let Genie pick a top-rated safe meal in {profile?.city || "your city"} under{" "}
                            {formatINR(profile?.budget ?? 500)}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-600">
                            {profile
                              ? `Filtered for ${dietMeta?.label || profile.diet}${
                                  profile.allergens.length
                                    ? ` • Zero ${profile.allergens.join(", ")}`
                                    : ""
                                }`
                              : "Launch a 1-click demo profile to personalize your safe picks"}
                          </p>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        dispatchPrompt(
                          `Pick a top-rated safe meal in ${profile?.city || "Bengaluru"} under ${
                            profile?.budget ?? 500
                          }`
                        )
                      }
                      className="inline-flex w-full shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#C2410C] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#9A3412] sm:w-auto"
                    >
                      <Zap className="h-3.5 w-3.5 fill-current" />
                      Try 1-Click Safe Pick
                    </button>
                  </div>
                )}
              </div>

              {/* 2×3 Curated Prompt Cards Grid */}
              <div className="mt-5 grid w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {CURATED_PROMPT_CARDS.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.tag}
                      type="button"
                      onClick={() => dispatchPrompt(card.prompt)}
                      className="group flex h-full flex-col items-start rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-4 text-left transition hover:border-[#EA580C]/45 hover:bg-white hover:shadow-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#EA580C]/20 bg-[#FFF7ED] text-[#C2410C]">
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <span className="rounded-md bg-[#FFF7ED] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#C2410C]">
                          {card.tag}
                        </span>
                      </div>
                      <p className="mt-3 text-[13px] font-bold leading-snug text-slate-900">
                        &ldquo;{card.prompt}&rdquo;
                      </p>
                      <p className="mt-1 text-xs text-slate-500">{card.subtitle}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === "user";
              const bundle = !isUser ? cardsByMessageId[msg.id] : undefined;
              const isRateLimited =
                msg.errorCode === "LLM_RATE_LIMITED" ||
                (msg.error || "").toLowerCase().includes("rate limit");

              return (
                <div
                  key={msg.id}
                  className={`flex gap-3 ${isUser ? "justify-end" : "justify-start"}`}
                >
                  {!isUser && (
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#C2410C] text-white">
                      <Bot className="h-4 w-4" />
                    </div>
                  )}

                  <div
                    className={`flex min-w-0 flex-1 flex-col gap-2.5 ${
                      isUser ? "max-w-[82%] flex-initial items-end" : "max-w-[92%] items-start"
                    }`}
                  >
                    {/* Readable Inline Tool-Call Trace (clickable to open Inspector Drawer) */}
                    {!isUser && msg.toolCalls && msg.toolCalls.length > 0 && (
                      <div className="w-full max-w-xl rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-1.5">
                        <div className="space-y-1">
                          {msg.toolCalls.map((tc) => {
                            const code = extractToolErrorCode(tc.result);
                            const summary = summarizeToolCall(tc);
                            return (
                              <button
                                key={tc.id}
                                type="button"
                                onClick={onOpenInspector}
                                title="Open Tool Trace in Inspector"
                                className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[11px] transition hover:bg-white"
                              >
                                <div className="flex min-w-0 items-center gap-1.5">
                                  {tc.status === "running" ? (
                                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-600" />
                                  ) : tc.status === "blocked" ? (
                                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                                  ) : (
                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                  )}
                                  <span className="shrink-0 font-mono font-semibold text-slate-800">
                                    {tc.name}
                                  </span>
                                  {tc.status === "blocked" && code && (
                                    <span className="shrink-0 rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-700">
                                      {code}
                                    </span>
                                  )}
                                  <span className="truncate text-slate-600">
                                    — {summary}
                                  </span>
                                </div>
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Message Bubble */}
                    {(msg.content || msg.isStreaming || msg.error) && (
                      <div
                        className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                          isUser
                            ? "rounded-tr-sm bg-slate-900 text-white"
                            : isRateLimited
                              ? "rounded-tl-sm border border-amber-200 bg-amber-50 text-amber-900"
                              : msg.error
                                ? "rounded-tl-sm border border-rose-200 bg-rose-50 text-rose-700"
                                : "rounded-tl-sm border border-[#E5E7EB] bg-[#F8F9FA] text-slate-800"
                        }`}
                      >
                        {isRateLimited ? (
                          <div className="flex items-start gap-2 text-xs">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                            <div>
                              <p className="font-semibold">
                                Rate limit reached — please try again in a moment
                              </p>
                              {msg.error && (
                                <p className="mt-0.5 text-[11px] text-amber-800/80">
                                  {msg.error}
                                </p>
                              )}
                            </div>
                          </div>
                        ) : msg.error ? (
                          <span>{msg.error}</span>
                        ) : isUser ? (
                          <div className="whitespace-pre-wrap">{msg.content}</div>
                        ) : (
                          <div className="space-y-1.5">
                            {msg.content && (
                              <ReactMarkdown
                                components={{
                                  p: ({ children }) => (
                                    <p className="leading-relaxed last:mb-0">{children}</p>
                                  ),
                                  strong: ({ children }) => (
                                    <strong className="font-semibold text-slate-900">
                                      {children}
                                    </strong>
                                  ),
                                  ul: ({ children }) => (
                                    <ul className="list-disc space-y-1 pl-4">{children}</ul>
                                  ),
                                  ol: ({ children }) => (
                                    <ol className="list-decimal space-y-1 pl-4">{children}</ol>
                                  ),
                                  li: ({ children }) => <li className="leading-snug">{children}</li>,
                                  code: ({ children }) => (
                                    <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[12px] text-[#C2410C] border border-[#E5E7EB]">
                                      {children}
                                    </code>
                                  ),
                                }}
                              >
                                {msg.content}
                              </ReactMarkdown>
                            )}
                            {msg.isStreaming && !msg.content && (
                              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#C2410C]" />
                                Thinking…
                              </span>
                            )}
                            {msg.isStreaming && msg.content && (
                              <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-[#C2410C] align-middle" />
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Structured Inline Dish & Restaurant Cards */}
                    {!isUser && bundle && (bundle.menus.length > 0 || bundle.restaurants.length > 0) && (
                      <div className="w-full max-w-xl">
                        <InlineDishCards
                          menus={bundle.menus}
                          restaurants={bundle.restaurants}
                          cart={cart}
                          onAddDish={onAddDish}
                          onInspectMenu={(rest) =>
                            dispatchPrompt(`Show me the menu from ${rest.name}`)
                          }
                        />
                      </div>
                    )}

                    {/* Structured Inline Order Preview / Stage-2 High-Value Cards */}
                    {!isUser && bundle && bundle.previews.length > 0 && (
                      <div className="w-full max-w-md space-y-2.5">
                        {bundle.previews.map((item) => {
                          const isSuperseded =
                            item.key !== latestPreviewKey || item.orderPlacedAfter;
                          const cartMismatch =
                            !isSuperseded && !doesCartMatchPreview(cart, item.preview);

                          return (
                            <InlineOrderPreviewCard
                              key={item.key}
                              preview={item.preview}
                              isSuperseded={isSuperseded}
                              cartMismatch={cartMismatch}
                              isStreaming={isStreaming}
                              onConfirm={(confirmPhrase) => dispatchPrompt(confirmPhrase)}
                            />
                          );
                        })}
                      </div>
                    )}

                    {/* Live Order Tracking Cards */}
                    {!isUser &&
                      bundle &&
                      bundle.orderIds.map((oid) => {
                        const orderObj = ordersById[oid];
                        if (!orderObj) return null;
                        return (
                          <div key={oid} className="w-full max-w-md">
                            <OrderTrackingCard order={orderObj} onCancel={onCancelOrder} />
                          </div>
                        );
                      })}

                    {/* Usage metadata */}
                    {!isUser && msg.usage && (
                      <span className="px-1 text-[10px] text-slate-400">
                        {((msg.usage.net_latency_ms ?? msg.usage.latency_ms) / 1000).toFixed(2)}s •{" "}
                        {msg.usage.prompt_tokens + msg.usage.completion_tokens} tokens
                      </span>
                    )}
                  </div>

                  {isUser && (
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] text-slate-600">
                      <User className="h-4 w-4" />
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={scrollEndRef} />
        </div>
      </div>

      {/* Bottom Composer */}
      <div
        className={`border-t border-[#E5E7EB] bg-white px-4 py-3 sm:px-8 lg:pb-4 ${
          hasMobileCartBar ? "pb-20" : "pb-4"
        }`}
      >
        <form
          onSubmit={handleSubmit}
          className="mx-auto flex max-w-[780px] items-center gap-2 rounded-2xl border border-[#E5E7EB] bg-[#F8F9FA] p-1.5 transition focus-within:border-[#EA580C] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#FFF7ED]"
        >
          <button
            type="button"
            onClick={toggleVoiceInput}
            disabled={!speechSupported}
            aria-label={listening ? "Stop voice input" : "Start voice input"}
            title={
              !speechSupported
                ? "Voice input is not supported in this browser (try Chrome or Edge)"
                : listening
                  ? "Listening… click to stop"
                  : "Speak your order (Speech-to-Text)"
            }
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition ${
              !speechSupported
                ? "cursor-not-allowed text-slate-300"
                : listening
                  ? "animate-pulse bg-rose-600 text-white"
                  : "text-slate-500 hover:bg-[#FFF7ED] hover:text-[#C2410C]"
            }`}
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={isStreaming}
            placeholder={
              profile
                ? "Ask Genie… e.g. 'spicy veg under 300 in 30 mins' or 'confirm order'"
                : "Sign in or launch a demo profile to start ordering…"
            }
            className="min-w-0 flex-1 bg-transparent px-1 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:opacity-60"
          />

          <button
            type="submit"
            disabled={isStreaming || (!input.trim() && Boolean(profile))}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[#C2410C] px-4 text-sm font-semibold text-white transition hover:bg-[#9A3412] disabled:cursor-not-allowed disabled:opacity-50 sm:px-5"
          >
            {isStreaming ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </div>
    </section>
  );
}
