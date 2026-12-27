import type {
  Cart,
  CartItem,
  ChatMessage,
  DishSummary,
  OrderPreviewData,
  RestaurantSummary,
  ToolCallTrace,
} from "./types";

export interface MenuCardGroup {
  restaurant: RestaurantSummary;
  dishes: DishSummary[];
}

export interface PreviewCardItem {
  key: string;
  preview: OrderPreviewData;
  messageIndex: number;
  orderPlacedAfter: boolean;
}

export interface MessageCardsBundle {
  menus: MenuCardGroup[];
  restaurants: RestaurantSummary[];
  previews: PreviewCardItem[];
  orderIds: string[];
}

export function extractToolErrorCode(result?: Record<string, unknown>): string | null {
  if (!result) return null;
  if (typeof result.error === "string" && result.error.length > 0) {
    return result.error;
  }
  if (result.error && typeof result.error === "object") {
    const code = (result.error as Record<string, unknown>).code;
    return typeof code === "string" ? code : "BLOCKED";
  }
  return null;
}

export function summarizeToolCall(trace: ToolCallTrace): string {
  const res = trace.result || {};
  const args = trace.arguments || {};

  if (trace.status === "running") {
    switch (trace.name) {
      case "search_restaurants":
        return "Searching restaurants...";
      case "get_menu":
        return "Loading menu...";
      case "add_to_cart":
        return "Updating cart...";
      case "view_cart":
        return "Checking cart...";
      case "preview_order":
        return "Preparing order preview...";
      case "place_order":
        return "Placing order...";
      case "track_order":
        return "Checking order status...";
      case "cancel_order":
        return "Cancelling order...";
      default:
        return `Running ${trace.name}...`;
    }
  }

  if (trace.status === "blocked") {
    const code = extractToolErrorCode(res) || "BLOCKED";
    if (code === "HIGH_VALUE_CONFIRMATION_REQUIRED") {
      return "High-value check (>₹2,000) — second confirmation required";
    }
    return `Blocked: ${code}`;
  }

  switch (trace.name) {
    case "search_restaurants": {
      const restaurants = Array.isArray(res.restaurants) ? res.restaurants : [];
      const count = Number(res.count ?? restaurants.length);
      return `Found ${count} restaurant${count === 1 ? "" : "s"}`;
    }
    case "get_menu": {
      const dishes = Array.isArray(res.dishes) ? res.dishes : [];
      const count = Number(res.count ?? dishes.length);
      const rest = res.restaurant as Record<string, unknown> | undefined;
      const restName = typeof rest?.name === "string" ? rest.name : null;
      return `Loaded ${count} dish${count === 1 ? "" : "es"}${restName ? ` from ${restName}` : ""}`;
    }
    case "add_to_cart": {
      const mode = String(args.mode || "add");
      const reqQty = Number(args.quantity ?? 1);
      const dishId = String(args.dish_id || "");
      const items = Array.isArray(res.items) ? (res.items as CartItem[]) : [];
      if (mode === "set" && reqQty === 0) {
        return "Removed item from cart";
      }
      const matched = items.find((it) => it.dish_id === dishId);
      if (matched) {
        const verb = mode === "set" ? "Updated" : "Added";
        const displayQty = mode === "set" ? matched.quantity : reqQty;
        return `${verb} ${displayQty}× ${matched.name}`;
      }
      return `Cart updated (${items.length} item${items.length === 1 ? "" : "s"})`;
    }
    case "view_cart": {
      const items = Array.isArray(res.items) ? res.items : [];
      const total = Number(res.total_amount ?? 0);
      return items.length === 0
        ? "Cart is empty"
        : `Cart: ${items.length} item${items.length === 1 ? "" : "s"} • ₹${total}`;
    }
    case "preview_order": {
      const total = Number(res.total_amount ?? 0);
      const eta = Number(res.eta_minutes ?? 0);
      return `Preview ready • ₹${total} (${eta} min ETA)`;
    }
    case "place_order": {
      const oid = typeof res.order_id === "string" ? res.order_id.slice(0, 8) : "";
      return oid ? `Order placed • #${oid}` : "Order placed";
    }
    case "track_order": {
      const status = typeof res.status === "string" ? res.status : "LIVE";
      return `Order status: ${status}`;
    }
    case "cancel_order":
      return "Order cancelled";
    default:
      return `${trace.name} completed`;
  }
}

function buildPreviewFromToolResult(res: Record<string, unknown>): OrderPreviewData | null {
  if (res.ok !== true || typeof res.confirmation_id !== "string") return null;
  const stage = Number(res.confirmation_stage) === 2 ? 2 : 1;
  return {
    confirmation_id: res.confirmation_id,
    confirmation_stage: stage,
    restaurant_id: String(res.restaurant_id || ""),
    restaurant_name: typeof res.restaurant_name === "string" ? res.restaurant_name : null,
    items: Array.isArray(res.items) ? (res.items as CartItem[]) : [],
    subtotal: Number(res.subtotal ?? 0),
    delivery_fee: Number(res.delivery_fee ?? 0),
    total_amount: Number(res.total_amount ?? 0),
    delivery_address: String(res.delivery_address || ""),
    eta_minutes: Number(res.eta_minutes ?? 0),
    user_budget: Number(res.user_budget ?? 0),
    exceeds_budget: Boolean(res.exceeds_budget),
    budget_warning: typeof res.budget_warning === "string" ? res.budget_warning : null,
    requires_high_value_confirm: Boolean(res.requires_high_value_confirm),
    cart_fingerprint: typeof res.cart_fingerprint === "string" ? res.cart_fingerprint : undefined,
    expires_at: typeof res.expires_at === "string" ? res.expires_at : undefined,
  };
}

function buildStage2PreviewFallback(
  res: Record<string, unknown>,
  priorPreview: OrderPreviewData | null,
  currentCart: Cart | null
): OrderPreviewData | null {
  const errObj = res.error;
  if (!errObj || typeof errObj !== "object") return null;
  const err = errObj as Record<string, unknown>;
  if (err.code !== "HIGH_VALUE_CONFIRMATION_REQUIRED") return null;
  const details = (err.details as Record<string, unknown> | undefined) || {};
  const stage2Id =
    typeof details.high_value_confirmation_id === "string"
      ? details.high_value_confirmation_id
      : "";
  if (!stage2Id) return null;

  if (priorPreview) {
    return {
      ...priorPreview,
      confirmation_id: stage2Id,
      confirmation_stage: 2,
      total_amount: Number(details.total_amount ?? priorPreview.total_amount),
      requires_high_value_confirm: true,
      expires_at: typeof details.expires_at === "string" ? details.expires_at : priorPreview.expires_at,
    };
  }

  if (currentCart && currentCart.items.length > 0) {
    return {
      confirmation_id: stage2Id,
      confirmation_stage: 2,
      restaurant_id: currentCart.restaurant_id || "",
      restaurant_name: currentCart.restaurant_name,
      items: currentCart.items,
      subtotal: currentCart.subtotal,
      delivery_fee: currentCart.delivery_fee,
      total_amount: Number(details.total_amount ?? currentCart.total_amount),
      delivery_address: "Your saved delivery address",
      eta_minutes: currentCart.eta_minutes,
      user_budget: currentCart.user_budget,
      exceeds_budget: currentCart.exceeds_budget,
      budget_warning: currentCart.budget_warning,
      requires_high_value_confirm: true,
      expires_at: typeof details.expires_at === "string" ? details.expires_at : undefined,
    };
  }

  return null;
}

/**
 * Derive inline menu, restaurant, preview, and order-tracking cards per message index across the conversation,
 * preserving Stage-1/Stage-2 lineage and marking whether an order was subsequently placed.
 */
export function buildConversationCardsMap(
  messages: ChatMessage[],
  currentCart: Cart | null
): {
  cardsByMessageId: Record<string, MessageCardsBundle>;
  latestPreviewKey: string | null;
} {
  const cardsByMessageId: Record<string, MessageCardsBundle> = {};
  let lastPreview: OrderPreviewData | null = null;
  let latestPreviewKey: string | null = null;
  const allPreviews: PreviewCardItem[] = [];

  messages.forEach((msg, msgIdx) => {
    if (msg.role !== "assistant") return;
    const toolCalls = msg.toolCalls || [];

    const menuMap = new Map<string, MenuCardGroup>();
    const restaurantMap = new Map<string, RestaurantSummary>();
    const previews: PreviewCardItem[] = [];
    const orderIds: string[] = [];

    for (const tc of toolCalls) {
      const res = tc.result;
      if (!res) continue;

      if (tc.name === "get_menu" && res.ok === true && res.restaurant && Array.isArray(res.dishes)) {
        const rest = res.restaurant as RestaurantSummary;
        menuMap.set(rest.id, {
          restaurant: rest,
          dishes: res.dishes as DishSummary[],
        });
      } else if (tc.name === "search_restaurants" && res.ok === true && Array.isArray(res.restaurants)) {
        for (const rest of res.restaurants as RestaurantSummary[]) {
          restaurantMap.set(rest.id, rest);
        }
      } else if (tc.name === "preview_order" && res.ok === true) {
        const parsedPreview = buildPreviewFromToolResult(res);
        if (parsedPreview) {
          lastPreview = parsedPreview;
          const key = `${msg.id}:${tc.id}:s${parsedPreview.confirmation_stage}`;
          const item: PreviewCardItem = {
            key,
            preview: parsedPreview,
            messageIndex: msgIdx,
            orderPlacedAfter: false,
          };
          previews.push(item);
          allPreviews.push(item);
          latestPreviewKey = key;
        }
      } else if (tc.name === "place_order") {
        if (res.ok === true && typeof res.order_id === "string") {
          if (!orderIds.includes(res.order_id)) orderIds.push(res.order_id);
          for (const p of allPreviews) {
            p.orderPlacedAfter = true;
          }
          lastPreview = null;
        } else {
          const stage2Preview = buildStage2PreviewFallback(res, lastPreview, currentCart);
          if (stage2Preview) {
            lastPreview = stage2Preview;
            const key = `${msg.id}:${tc.id}:s2`;
            const item: PreviewCardItem = {
              key,
              preview: stage2Preview,
              messageIndex: msgIdx,
              orderPlacedAfter: false,
            };
            previews.push(item);
            allPreviews.push(item);
            latestPreviewKey = key;
          }
        }
      } else if (tc.name === "track_order" && res.ok === true && typeof res.order_id === "string") {
        if (!orderIds.includes(res.order_id)) orderIds.push(res.order_id);
      }
    }

    if (msg.orderId && !orderIds.includes(msg.orderId)) {
      orderIds.push(msg.orderId);
    }

    const menus = Array.from(menuMap.values());
    const restaurants =
      menus.length === 0 ? Array.from(restaurantMap.values()).slice(0, 6) : [];

    cardsByMessageId[msg.id] = {
      menus,
      restaurants,
      previews,
      orderIds,
    };
  });

  return { cardsByMessageId, latestPreviewKey };
}

/** Return true when the live Cart matches the preview's restaurant, total, and sorted dish quantities. */
export function doesCartMatchPreview(cart: Cart | null, preview: OrderPreviewData): boolean {
  if (!cart || cart.items.length === 0) return false;
  if ((cart.restaurant_id || "") !== (preview.restaurant_id || "")) return false;
  if (cart.total_amount !== preview.total_amount) return false;

  const normalizeItems = (items: CartItem[]) =>
    items
      .map((it) => `${it.dish_id}:${it.quantity}`)
      .sort()
      .join("|");

  return normalizeItems(cart.items) === normalizeItems(preview.items);
}
