"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AuthProfileModal } from "@/components/AuthProfileModal";
import CartPanel from "@/components/CartPanel";
import { ChatPanel } from "@/components/ChatPanel";
import { ExploreRestaurantsView } from "@/components/ExploreRestaurantsView";
import InspectorDrawer from "@/components/InspectorDrawer";
import { OrderHistoryView } from "@/components/OrderHistoryView";
import { TopBar } from "@/components/TopBar";
import {
  ApiError,
  addCartItem,
  cancelOrder,
  clearCart,
  fetchCart,
  fetchOrders,
  fetchProfile,
  removeCartItem,
  streamChatTurn,
  streamOrderStatus,
} from "@/lib/api";
import type {
  Cart,
  ChatMessage,
  InspectorTab,
  NavTab,
  OrderRecord,
  ToolCallTrace,
  UserProfile,
} from "@/lib/types";
import { isToolResultBlocked, speakText, stopSpeaking } from "@/lib/utils";

const TOKEN_STORAGE_KEY = "twiggy_genie_token";

function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export default function HomePage() {
  const [token, setToken] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>("chat");
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("trace");
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<"auth" | "demo" | "edit">("demo");

  const chatAbortRef = useRef<AbortController | null>(null);
  const orderStreamsRef = useRef<Record<string, AbortController>>({});

  const ordersById = orders.reduce<Record<string, OrderRecord>>((acc, o) => {
    acc[o.order_id] = o;
    return acc;
  }, {});

  const activeOrderCount = orders.filter(
    (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
  ).length;

  const toolCallCount = messages.reduce(
    (sum, m) => sum + (m.toolCalls?.length || 0),
    0
  );

  const stopAllOrderStreams = useCallback(() => {
    Object.values(orderStreamsRef.current).forEach((ctrl) => ctrl.abort());
    orderStreamsRef.current = {};
  }, []);

  const upsertOrder = useCallback((updated: OrderRecord) => {
    setOrders((prev) => {
      const idx = prev.findIndex((o) => o.order_id === updated.order_id);
      if (idx === -1) return [updated, ...prev];
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  }, []);

  const startOrderStream = useCallback(
    (authToken: string, orderId: string) => {
      if (orderStreamsRef.current[orderId]) return;
      const controller = new AbortController();
      orderStreamsRef.current[orderId] = controller;

      void streamOrderStatus(
        authToken,
        orderId,
        (orderUpdate) => {
          upsertOrder(orderUpdate);
          if (orderUpdate.status === "DELIVERED" || orderUpdate.status === "CANCELLED") {
            delete orderStreamsRef.current[orderId];
          }
        },
        controller.signal
      )
        .catch(() => {
          // Stream aborted or closed
        })
        .finally(() => {
          if (orderStreamsRef.current[orderId] === controller) {
            delete orderStreamsRef.current[orderId];
          }
        });
    },
    [upsertOrder]
  );

  const hydrateUserData = useCallback(
    async (authToken: string) => {
      const [prof, userCart, userOrders] = await Promise.all([
        fetchProfile(authToken),
        fetchCart(authToken),
        fetchOrders(authToken),
      ]);
      setProfile(prof);
      setCart(userCart);
      setOrders(userOrders.orders);

      const liveOrder = userOrders.orders.find(
        (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
      );
      if (liveOrder) {
        startOrderStream(authToken, liveOrder.order_id);
      }
    },
    [startOrderStream]
  );

  // Restore token from localStorage on initial load.
  useEffect(() => {
    const saved =
      typeof window !== "undefined" ? window.localStorage.getItem(TOKEN_STORAGE_KEY) : null;
    if (!saved) return;

    setToken(saved);
    void hydrateUserData(saved).catch(() => {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
      setToken(null);
      setProfile(null);
      setCart(null);
      setOrders([]);
    });

    return () => {
      chatAbortRef.current?.abort();
      stopAllOrderStreams();
      stopSpeaking();
    };
  }, [hydrateUserData, stopAllOrderStreams]);

  const handleAuthenticated = useCallback(
    (newToken: string, newProfile: UserProfile, resetChat: boolean) => {
      if (resetChat) {
        chatAbortRef.current?.abort();
        stopAllOrderStreams();
        setMessages([]);
        setSessionId(null);
        setActiveTab("chat");
      }

      setToken(newToken);
      setProfile(newProfile);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
      }

      void Promise.all([fetchCart(newToken), fetchOrders(newToken)])
        .then(([userCart, userOrders]) => {
          setCart(userCart);
          setOrders(userOrders.orders);
          const liveOrder = userOrders.orders.find(
            (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
          );
          if (liveOrder) {
            startOrderStream(newToken, liveOrder.order_id);
          }
        })
        .catch(() => {
          // Ignore transient refresh errors
        });
    },
    [startOrderStream, stopAllOrderStreams]
  );

  const handleLogout = useCallback(() => {
    chatAbortRef.current?.abort();
    stopAllOrderStreams();
    stopSpeaking();
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
    setToken(null);
    setProfile(null);
    setCart(null);
    setOrders([]);
    setMessages([]);
    setSessionId(null);
    setActiveTab("chat");
  }, [stopAllOrderStreams]);

  const handleSendMessage = useCallback(
    async (text: string) => {
      if (!token || isStreaming) return;

      const userMsg: ChatMessage = {
        id: makeId(),
        role: "user",
        content: text,
      };
      const assistantId = makeId();
      const assistantMsg: ChatMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        toolCalls: [],
        isStreaming: true,
      };

      setMessages((prev) => [...prev, userMsg, assistantMsg]);
      setIsStreaming(true);

      const controller = new AbortController();
      chatAbortRef.current = controller;

      let accumulatedReply = "";
      let placedOrderId: string | undefined;

      try {
        await streamChatTurn(
          token,
          { session_id: sessionId, message: text },
          {
            onToolCall: ({ name, arguments: args }) => {
              const newTrace: ToolCallTrace = {
                id: makeId(),
                name,
                arguments: args,
                status: "running",
              };
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, toolCalls: [...(m.toolCalls || []), newTrace] }
                    : m
                )
              );
            },
            onToolResult: ({ name, result }) => {
              const blocked = isToolResultBlocked(result);
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantId) return m;
                  const traces = [...(m.toolCalls || [])];
                  for (let i = traces.length - 1; i >= 0; i--) {
                    if (traces[i].name === name && traces[i].status === "running") {
                      traces[i] = {
                        ...traces[i],
                        result,
                        status: blocked ? "blocked" : "success",
                      };
                      break;
                    }
                  }
                  return { ...m, toolCalls: traces };
                })
              );

              if (
                (name === "place_order" || name === "track_order") &&
                result.ok === true &&
                typeof result.order_id === "string"
              ) {
                const record = {
                  ...(result as unknown as OrderRecord),
                  id: String((result as Record<string, unknown>).id || result.order_id),
                };
                if (name === "place_order") {
                  placedOrderId = record.order_id;
                }
                upsertOrder(record);
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantId ? { ...m, orderId: record.order_id } : m
                  )
                );
                if (record.status !== "DELIVERED" && record.status !== "CANCELLED") {
                  startOrderStream(token, record.order_id);
                }
              }
            },
            onToken: (piece) => {
              accumulatedReply += piece;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, content: m.content + piece } : m
                )
              );
            },
            onCartUpdated: (nextCart) => {
              setCart(nextCart);
            },
            onDone: ({ session_id: sid, usage }) => {
              if (sid) setSessionId(sid);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        isStreaming: false,
                        usage,
                        orderId: m.orderId || placedOrderId,
                      }
                    : m
                )
              );
              if (ttsEnabled && accumulatedReply.trim()) {
                speakText(accumulatedReply);
              }
            },
            onError: ({ code, message }) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        isStreaming: false,
                        errorCode: code,
                        error:
                          code === "LLM_RATE_LIMITED"
                            ? message || "Genie is temporarily rate-limited."
                            : message,
                      }
                    : m
                )
              );
            },
          },
          controller.signal
        );
      } catch (err) {
        if ((err as Error)?.name === "AbortError") {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, isStreaming: false } : m))
          );
          return;
        }
        const isApiErr = err instanceof ApiError;
        const isRateLimit =
          isApiErr && (err.status === 429 || err.code === "LLM_RATE_LIMITED");
        const errorMsg = isRateLimit
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to connect to Genie.";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  isStreaming: false,
                  errorCode: isRateLimit
                    ? "LLM_RATE_LIMITED"
                    : isApiErr
                      ? err.code
                      : undefined,
                  error: errorMsg,
                }
              : m
          )
        );
      } finally {
        setIsStreaming(false);
        if (chatAbortRef.current === controller) {
          chatAbortRef.current = null;
        }
      }
    },
    [token, isStreaming, sessionId, ttsEnabled, upsertOrder, startOrderStream]
  );

  const openModal = useCallback(() => {
    setAuthModalTab(profile ? "edit" : "demo");
    setAuthModalOpen(true);
  }, [profile]);

  /** Switch to Genie Chat and fire a prompt (or open auth modal if signed out). */
  const sendPromptInChat = useCallback(
    (prompt: string) => {
      if (!profile || !token) {
        openModal();
        return;
      }
      setActiveTab("chat");
      void handleSendMessage(prompt);
    },
    [profile, token, openModal, handleSendMessage]
  );

  const handleAddDishToCart = useCallback(
    async (
      dishId: string,
      replaceCart = false
    ): Promise<{ ok: boolean; code?: string; message?: string }> => {
      if (!token) {
        openModal();
        return { ok: false, message: "Sign in to add dishes to cart." };
      }
      try {
        const updated = await addCartItem(token, {
          dish_id: dishId,
          quantity: 1,
          replace_cart: replaceCart,
          mode: "add",
        });
        setCart(updated);
        return { ok: true };
      } catch (err) {
        if (err instanceof ApiError) {
          return { ok: false, code: err.code, message: err.message };
        }
        return {
          ok: false,
          message: err instanceof Error ? err.message : "Failed to add dish to cart.",
        };
      }
    },
    [token, openModal]
  );

  const handleUpdateCartQuantity = useCallback(
    async (dishId: string, quantity: number) => {
      if (!token) return;
      const updated = await addCartItem(token, {
        dish_id: dishId,
        quantity: Math.max(0, quantity),
        mode: "set",
      });
      setCart(updated);
    },
    [token]
  );

  const handleRemoveCartItem = useCallback(
    async (dishId: string) => {
      if (!token) return;
      const updated = await removeCartItem(token, dishId);
      setCart(updated);
    },
    [token]
  );

  const handleClearCart = useCallback(async () => {
    if (!token) return;
    const updated = await clearCart(token);
    setCart(updated);
  }, [token]);

  const handleCancelOrder = useCallback(
    async (orderId: string) => {
      if (!token) return;
      const updated = await cancelOrder(token, orderId);
      upsertOrder(updated);
      const ctrl = orderStreamsRef.current[orderId];
      if (ctrl) {
        ctrl.abort();
        delete orderStreamsRef.current[orderId];
      }
    },
    [token, upsertOrder]
  );

  const handleToggleTts = useCallback(() => {
    setTtsEnabled((prev) => {
      if (prev) stopSpeaking();
      return !prev;
    });
  }, []);

  const handleOpenInspector = useCallback((tab: InspectorTab = "trace") => {
    setInspectorTab(tab);
    setInspectorOpen(true);
  }, []);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#F3F4F7] text-slate-900">
      <TopBar
        profile={profile}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        activeOrderCount={activeOrderCount}
        toolCallCount={toolCallCount}
        onOpenInspector={() => handleOpenInspector("trace")}
        ttsEnabled={ttsEnabled}
        onToggleTts={handleToggleTts}
        onOpenAuthModal={openModal}
      />

      <main className="mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 flex-col lg:flex-row lg:gap-5 lg:p-5">
        {activeTab === "chat" && (
          <ChatPanel
            profile={profile}
            cart={cart}
            messages={messages}
            orders={orders}
            ordersById={ordersById}
            isStreaming={isStreaming}
            onSendMessage={(msg) => void handleSendMessage(msg)}
            onAddDish={handleAddDishToCart}
            onCancelOrder={handleCancelOrder}
            onOpenInspector={() => handleOpenInspector("trace")}
            onOpenAuthModal={openModal}
          />
        )}

        {activeTab === "explore" && (
          <ExploreRestaurantsView
            token={token}
            profile={profile}
            onOrderWithGenie={sendPromptInChat}
            onOpenAuthModal={openModal}
          />
        )}

        {activeTab === "orders" && (
          <OrderHistoryView
            profile={profile}
            orders={orders}
            onCancelOrder={handleCancelOrder}
            onReorder={sendPromptInChat}
            onStartChat={() => setActiveTab("chat")}
            onOpenAuthModal={openModal}
          />
        )}

        <CartPanel
          profile={profile}
          cart={cart}
          isStreaming={isStreaming}
          onUpdateQuantity={handleUpdateCartQuantity}
          onRemoveItem={handleRemoveCartItem}
          onClearCart={handleClearCart}
          onReviewOrder={() => {
            if (!cart || cart.items.length === 0) return;
            const summary = cart.items.map((it) => `${it.quantity}x ${it.name}`).join(", ");
            sendPromptInChat(
              `My cart already has ${summary} from ${cart.restaurant_name || "the restaurant"} (total ₹${cart.total_amount}). Please preview my cart as-is for confirmation without adding more items.`
            );
          }}
          onOpenAuthModal={openModal}
        />
      </main>

      <InspectorDrawer
        isOpen={inspectorOpen}
        activeTab={inspectorTab}
        onSelectTab={setInspectorTab}
        onClose={() => setInspectorOpen(false)}
        profile={profile}
        messages={messages}
        onRunTestPrompt={sendPromptInChat}
        onOpenAuthModal={openModal}
      />

      <AuthProfileModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        token={token}
        profile={profile}
        onAuthenticated={handleAuthenticated}
        onLogout={handleLogout}
        initialTab={authModalTab}
      />
    </div>
  );
}
