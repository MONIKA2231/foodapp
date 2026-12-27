import type {
  CartSummary,
  ChatMessage,
  DemoUser,
  Dish,
  GroupOrder,
  Order,
  OrderPreview,
  Restaurant,
  ToolCallTrace,
  UserProfile,
} from './types';

const TOKEN_KEY = 'twiggy_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || `Request failed (${res.status})`) as Error & {
      code?: string;
      status?: number;
      details?: Record<string, unknown>;
    };
    err.code = json.code;
    err.status = res.status;
    err.details = json.details;
    throw err;
  }
  return json as T;
}

export const api = {
  demoUsers: () => apiFetch<{ demo_users: DemoUser[] }>('/api/auth/demo-users'),
  me: () =>
    apiFetch<{ user: UserProfile; llm_mode: { provider: string; model: string } }>('/api/auth/me'),
  login: (email: string, password: string) =>
    apiFetch<{ user: UserProfile; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  signup: (payload: {
    email: string;
    password: string;
    name: string;
    diet: string;
    allergens: string[];
    city: string;
    address?: string;
    default_budget: number;
  }) =>
    apiFetch<{ user: UserProfile; token: string }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  updateProfile: (updates: Partial<UserProfile>) =>
    apiFetch<{ user: UserProfile }>('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(updates),
    }),

  restaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && v !== 'all') sp.set(k, String(v));
    }
    return apiFetch<{ count: number; restaurants: Restaurant[] }>(`/api/restaurants?${sp}`);
  },
  menu: (restaurantId: string, safeOnly = false) =>
    apiFetch<{ restaurant: Restaurant; dishes: Dish[]; filtered_out_count: number }>(
      `/api/restaurants/${restaurantId}/menu?safe_only=${safeOnly}`
    ),
  recommendations: () =>
    apiFetch<{ period: string; headline: string; usual_order: Order | null; suggestions: Dish[] }>(
      '/api/recommendations'
    ),

  cart: () => apiFetch<CartSummary>('/api/cart'),
  addToCart: (dishId: string, quantity = 1, replaceCart = false) =>
    apiFetch<CartSummary>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ dish_id: dishId, quantity, replace_cart: replaceCart }),
    }),
  updateCartItem: (dishId: string, quantity: number) =>
    apiFetch<CartSummary>(`/api/cart/items/${dishId}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),
  clearCart: () => apiFetch<CartSummary>('/api/cart', { method: 'DELETE' }),

  previewOrder: () => apiFetch<OrderPreview>('/api/orders/preview', { method: 'POST' }),
  placeOrder: (confirmationId: string, confirmHighValue = false) =>
    apiFetch<Order>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id: confirmationId, confirm_high_value: confirmHighValue }),
    }),
  orders: () => apiFetch<{ orders: Order[] }>('/api/orders'),
  cancelOrder: (orderId: string) =>
    apiFetch<Order>(`/api/orders/${orderId}/cancel`, { method: 'POST' }),
  advanceOrder: (orderId: string) =>
    apiFetch<{ updated: boolean; order: Order }>(`/api/orders/${orderId}/advance`, {
      method: 'POST',
    }),

  chatHistory: () =>
    apiFetch<{ messages: ChatMessage[]; llm_mode: { provider: string; model: string } }>(
      '/api/chat/history'
    ),
  clearChat: () => apiFetch<{ ok: boolean }>('/api/chat/history', { method: 'DELETE' }),

  createGroup: () => apiFetch<GroupOrder>('/api/groups', { method: 'POST' }),
  getGroup: (code: string) => apiFetch<GroupOrder>(`/api/groups/${code}`),
  addGroupItem: (code: string, participantName: string, dishId: string, quantity = 1) =>
    apiFetch<GroupOrder>(`/api/groups/${code}/items`, {
      method: 'POST',
      body: JSON.stringify({ participant_name: participantName, dish_id: dishId, quantity }),
    }),
  importGroup: (code: string) =>
    apiFetch<{ cart: CartSummary; skipped: string[] }>(`/api/groups/${code}/import`, {
      method: 'POST',
    }),
};

export async function streamGenieChat(
  message: string,
  handlers: {
    onTrace: (trace: ToolCallTrace) => void;
    onToken: (chunk: string) => void;
    onDone: (payload: {
      reply: string;
      traces: ToolCallTrace[];
      meta: ChatMessage['meta'];
      cart: CartSummary;
    }) => void;
    onError: (err: string) => void;
  }
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message }),
  });

  if (!res.ok || !res.body) {
    const json = await res.json().catch(() => ({}));
    handlers.onError(json.error || `Stream failed (${res.status})`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let currentEvent = 'message';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';

    for (const part of parts) {
      let dataLine = '';
      for (const line of part.split('\n')) {
        if (line.startsWith('event:')) currentEvent = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      try {
        const parsed = JSON.parse(dataLine);
        if (currentEvent === 'trace') handlers.onTrace(parsed);
        else if (currentEvent === 'token') handlers.onToken(parsed.chunk || '');
        else if (currentEvent === 'done') handlers.onDone(parsed);
        else if (currentEvent === 'error') handlers.onError(parsed.error || 'Agent error');
      } catch {
        // ignore malformed chunk
      }
      currentEvent = 'message';
    }
  }
}
