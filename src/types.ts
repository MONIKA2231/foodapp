export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  default_budget: number;
  created_at: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  sanitized_description: string;
  security_flags: string[];
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  travel_minutes: number;
  eta_minutes: number;
  avg_price: number;
  min_price: number;
  safe_dish_count: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  restaurant_name?: string;
  restaurant_city?: string;
  cuisine?: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes?: number;
  diet_allowed?: boolean;
  allergen_safe?: boolean;
  blocked_reasons?: string[];
}

export interface CartItem {
  id: number;
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  dish_name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  prep_minutes: number;
  quantity: number;
  line_total: number;
  added_by: string | null;
}

export interface CartSummary {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open: boolean | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  taxes: number;
  delivery_fee: number;
  total: number;
  distance_km: number | null;
  prep_minutes: number | null;
  travel_minutes: number | null;
  eta_minutes: number | null;
  delivery_address: string;
  city: string;
  requires_high_value_confirm: boolean;
  over_default_budget: boolean;
  default_budget: number;
  warnings: string[];
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  cart: CartSummary;
  requires_high_value_confirm: boolean;
  high_value_threshold: number;
  message: string;
}

export interface Order {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  subtotal: number;
  taxes: number;
  delivery_fee: number;
  total: number;
  delivery_address: string;
  city: string;
  eta_minutes: number;
  payment_method: string;
  items: Array<{
    dish_id: string;
    dish_name: string;
    veg_type: VegType;
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    unit_price: number;
    quantity: number;
    line_total: number;
    added_by?: string | null;
  }>;
  events: Array<{
    status: OrderStatus;
    note: string;
    timestamp: string;
  }>;
  created_at: string;
  updated_at: string;
}

export interface ToolCallTrace {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result_summary: string;
  ok: boolean;
  guardrail_triggered?: boolean;
  duration_ms: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  traces?: ToolCallTrace[];
  meta?: {
    preview?: OrderPreview | null;
    order?: Order | null;
    cart?: CartSummary;
    dishes?: Dish[];
    asked_clarification?: boolean;
    refused_for_safety?: boolean;
    requires_high_value_confirm?: boolean;
    provider?: string;
    model?: string;
    latency_ms?: number;
    security_alerts?: string[];
  };
  created_at?: string;
  streaming?: boolean;
}

export interface DemoUser {
  email: string;
  password: string;
  name: string;
  label: string;
  diet: Diet;
  allergens: string[];
  city: string;
}

export interface GroupOrder {
  code: string;
  host_user_id: string;
  host_name: string;
  city: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  status: 'OPEN' | 'ORDERED' | 'CLOSED';
  items: Array<{
    id: number;
    participant_name: string;
    dish_id: string;
    dish_name: string;
    veg_type: VegType;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  total: number;
}
