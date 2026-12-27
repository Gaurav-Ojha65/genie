export type DietType = "veg" | "jain" | "eggetarian" | "nonveg";

export type NavTab = "chat" | "explore" | "orders";

export type InspectorTab = "trace" | "guardrails";

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  price_band: number;
  open_hours: string;
  is_open: boolean;
  eta_range_minutes?: {
    min: number;
    max: number;
  };
}

export interface DishSummary {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes?: number;
  is_safe?: boolean;
  safety_issues?: string[];
}

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface UserProfile {
  id: string;
  email: string | null;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  budget: number;
  created_at: string;
}

export interface AuthResponse {
  token: string;
  user: UserProfile;
}

export interface CartItem {
  dish_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface Cart {
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total_amount: number;
  eta_minutes: number;
  user_budget: number;
  exceeds_budget: boolean;
  budget_warning?: string | null;
  requires_high_value_confirm: boolean;
}

export interface OrderPreviewData {
  confirmation_id: string;
  confirmation_stage: 1 | 2;
  restaurant_id: string;
  restaurant_name: string | null;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total_amount: number;
  delivery_address: string;
  eta_minutes: number;
  user_budget: number;
  exceeds_budget: boolean;
  budget_warning?: string | null;
  requires_high_value_confirm: boolean;
  cart_fingerprint?: string;
  expires_at?: string;
}

export interface OrderRecord {
  order_id: string;
  id: string;
  restaurant_id: string;
  restaurant_name: string | null;
  items: CartItem[];
  total_amount: number;
  delivery_address: string;
  eta_minutes: number;
  status: OrderStatus;
  cancellable: boolean;
  created_at: string;
  updated_at: string;
}

export interface ToolCallTrace {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  result?: Record<string, unknown>;
  status: "running" | "success" | "blocked";
}

export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  latency_ms: number;
  retry_wait_ms?: number;
  net_latency_ms?: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolCallTrace[];
  orderId?: string;
  isStreaming?: boolean;
  usage?: ChatUsage;
  error?: string;
  errorCode?: string;
}

export interface SuggestionChip {
  label: string;
  prompt: string;
  tag?: string;
}

export const SUPPORTED_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export const COMMON_ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
] as const;

export const DIET_OPTIONS: { value: DietType; label: string }[] = [
  { value: "veg", label: "Veg" },
  { value: "jain", label: "Jain" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "nonveg", label: "Non-Veg" },
];
