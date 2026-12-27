import React, { useCallback, useEffect, useState } from 'react';
import {
  Sparkles,
  Store,
  Package,
  Users,
  ShieldCheck,
  ShoppingBag,
  X,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken, streamGenieChat } from './api';
import type {
  CartSummary,
  ChatMessage,
  Dish,
  Order,
  OrderPreview,
  ToolCallTrace,
  UserProfile,
} from './types';
import { AuthModal } from './components/AuthModal';
import { ProfileDrawer } from './components/ProfileDrawer';
import { ChatPanel } from './components/ChatPanel';
import { CartPanel } from './components/CartPanel';
import { ExploreView } from './components/ExploreView';
import { OrdersView } from './components/OrdersView';
import { GroupOrderModal } from './components/GroupOrderModal';

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [tab, setTab] = useState<'genie' | 'explore' | 'orders'>('genie');
  const [llmMode, setLlmMode] = useState({ provider: 'local', model: 'local-mcp-planner-v1' });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [recommendations, setRecommendations] = useState<{
    period: string;
    headline: string;
    usual_order: Order | null;
    suggestions: Dish[];
  } | null>(null);
  const [sending, setSending] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showGroup, setShowGroup] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast((t) => (t === text ? null : t)), 3500);
  }, []);

  const refreshAll = useCallback(async () => {
    const [c, o, r, h] = await Promise.all([
      api.cart(),
      api.orders(),
      api.recommendations(),
      api.chatHistory(),
    ]);
    setCart(c);
    setOrders(o.orders);
    setRecommendations(r);
    setMessages(h.messages);
    setLlmMode(h.llm_mode);
  }, []);

  useEffect(() => {
    if (!getStoredToken()) {
      setAuthChecked(true);
      return;
    }
    api
      .me()
      .then((res) => {
        setUser(res.user);
        setLlmMode(res.llm_mode);
      })
      .catch(() => setStoredToken(null))
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!user) return;
    refreshAll().catch(() => {});

    // SSE Live order status updates pushed into chat & orders (G3)
    const token = getStoredToken();
    if (!token) return;
    const es = new EventSource(`/api/events/stream?token=${encodeURIComponent(token)}`);
    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === 'order_update') {
          showToast(`${data.order_id}: ${String(data.status).replace(/_/g, ' ')}`);
          api.orders().then((o) => setOrders(o.orders)).catch(() => {});
        }
      } catch {
        // ignore ping
      }
    };
    return () => es.close();
  }, [user, refreshAll, showToast]);

  const handleSend = async (text: string) => {
    if (!user || sending) return;
    setTab('genie');
    setSending(true);

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
    };
    const asstId = `a_${Date.now()}`;
    const placeholder: ChatMessage = {
      id: asstId,
      role: 'assistant',
      content: '',
      traces: [],
      streaming: true,
    };

    setMessages((prev) => [...prev, userMsg, placeholder]);

    let collectedTraces: ToolCallTrace[] = [];

    await streamGenieChat(text, {
      onTrace: (trace) => {
        collectedTraces = [...collectedTraces, trace];
        setMessages((prev) =>
          prev.map((m) => (m.id === asstId ? { ...m, traces: collectedTraces } : m))
        );
      },
      onToken: (chunk) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === asstId ? { ...m, content: m.content + chunk } : m))
        );
      },
      onDone: (payload) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === asstId
              ? {
                  ...m,
                  content: payload.reply,
                  traces: payload.traces,
                  meta: payload.meta,
                  streaming: false,
                }
              : m
          )
        );
        setCart(payload.cart);
        if (payload.meta?.order) {
          api.orders().then((o) => setOrders(o.orders)).catch(() => {});
        }
      },
      onError: (err) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === asstId ? { ...m, content: `Error: ${err}`, streaming: false } : m
          )
        );
      },
    });

    setSending(false);
  };

  const handleAddDish = async (dishId: string) => {
    try {
      const updated = await api.addToCart(dishId, 1, false);
      setCart(updated);
      showToast('Added to cart!');
    } catch (e: unknown) {
      const err = e as Error & { code?: string };
      if (err.code === 'MULTI_RESTAURANT_CART') {
        if (confirm('Your cart has items from another restaurant. Replace cart?')) {
          const updated = await api.addToCart(dishId, 1, true);
          setCart(updated);
          showToast('Cart replaced & item added!');
        }
      } else {
        showToast(err.message);
      }
    }
  };

  const handleUpdateQty = async (dishId: string, qty: number) => {
    try {
      const updated = await api.updateCartItem(dishId, qty);
      setCart(updated);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Update failed');
    }
  };

  const handleClearCart = async () => {
    const updated = await api.clearCart();
    setCart(updated);
  };

  const handlePreviewFromCart = async () => {
    setTab('genie');
    setMobileCartOpen(false);
    await handleSend('preview order');
  };

  const handleConfirmPreview = async (preview: OrderPreview) => {
    const msg = preview.requires_high_value_confirm
      ? 'yes, confirm high value'
      : 'yes';
    await handleSend(msg);
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      await api.cancelOrder(orderId);
      const o = await api.orders();
      setOrders(o.orders);
      showToast(`Order ${orderId} cancelled.`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Cancel failed');
    }
  };

  const handleAdvanceOrder = async (orderId: string) => {
    try {
      await api.advanceOrder(orderId);
      const o = await api.orders();
      setOrders(o.orders);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not advance');
    }
  };

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setStoredToken(null);
    setUser(null);
    setShowProfile(false);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FFFDFB] text-sm text-stone-400">
        Loading Twiggy Genie…
      </div>
    );
  }

  if (!user) {
    return <AuthModal onSuccess={(u) => setUser(u)} />;
  }

  const liveOrder =
    orders.find((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED') || null;

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[#FFFDFB]">
      {/* Top navigation bar */}
      <header className="h-14 px-4 border-b border-stone-200 bg-white flex items-center justify-between gap-3 shrink-0 z-20">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#FC8019] to-[#EA580C] flex items-center justify-center text-white font-black text-base shadow-sm">
              T
            </div>
            <div className="leading-tight hidden sm:block">
              <div className="font-extrabold text-sm tracking-tight text-stone-900">
                Twiggy <span className="text-[#FC8019]">Genie</span>
              </div>
              <div className="text-[10px] text-stone-400 font-medium">{user.city}</div>
            </div>
          </div>

          <nav className="flex items-center gap-1 p-1 rounded-xl bg-stone-100">
            {[
              { id: 'genie', label: 'Genie', icon: Sparkles },
              { id: 'explore', label: 'Explore', icon: Store },
              { id: 'orders', label: `Orders${liveOrder ? ' •' : ''}`, icon: Package },
            ].map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setTab(id as typeof tab)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                  tab === id ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowGroup(true)}
            className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-stone-200 hover:bg-stone-50 text-xs font-semibold text-stone-700"
          >
            <Users className="w-3.5 h-3.5 text-[#FC8019]" /> Group Order
          </button>

          <button
            onClick={() => setShowProfile(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold hover:bg-emerald-100 transition"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span className="capitalize">{user.diet}</span>
            {user.allergens.length > 0 && (
              <span className="hidden sm:inline text-emerald-700">
                · -{user.allergens.length} allergen{user.allergens.length > 1 ? 's' : ''}
              </span>
            )}
          </button>

          <button
            onClick={() => setMobileCartOpen(true)}
            className="lg:hidden relative p-2 rounded-xl bg-orange-50 text-[#EA580C]"
          >
            <ShoppingBag className="w-4 h-4" />
            {cart && cart.item_count > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#EA580C] text-white text-[10px] font-bold flex items-center justify-center">
                {cart.item_count}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Main workspace split */}
      <div className="flex-1 flex overflow-hidden">
        <main className="flex-1 overflow-hidden">
          {tab === 'genie' && (
            <ChatPanel
              user={user}
              messages={messages}
              llmMode={llmMode}
              recommendations={recommendations}
              sending={sending}
              onSend={handleSend}
              onClearChat={async () => {
                await api.clearChat();
                setMessages([]);
              }}
              onAddDish={handleAddDish}
              onConfirmPreview={handleConfirmPreview}
              liveOrder={liveOrder}
            />
          )}
          {tab === 'explore' && <ExploreView user={user} onAddDish={handleAddDish} />}
          {tab === 'orders' && (
            <OrdersView
              orders={orders}
              onCancel={handleCancelOrder}
              onAdvance={handleAdvanceOrder}
            />
          )}
        </main>

        {/* Desktop live cart sidebar */}
        <div className="hidden lg:block w-80 xl:w-96 shrink-0 h-full">
          <CartPanel
            cart={cart}
            onUpdateQty={handleUpdateQty}
            onClear={handleClearCart}
            onPreview={handlePreviewFromCart}
            busy={sending}
          />
        </div>
      </div>

      {/* Mobile cart drawer */}
      {mobileCartOpen && (
        <div className="fixed inset-0 z-50 lg:hidden bg-black/30 flex justify-end">
          <div className="w-80 max-w-[90vw] h-full relative">
            <button
              onClick={() => setMobileCartOpen(false)}
              className="absolute top-3 right-3 z-10 p-1.5 rounded-lg bg-stone-100"
            >
              <X className="w-4 h-4" />
            </button>
            <CartPanel
              cart={cart}
              onUpdateQty={handleUpdateQty}
              onClear={handleClearCart}
              onPreview={handlePreviewFromCart}
              busy={sending}
            />
          </div>
        </div>
      )}

      {showProfile && (
        <ProfileDrawer
          user={user}
          onClose={() => setShowProfile(false)}
          onUpdated={(u) => {
            setUser(u);
            refreshAll().catch(() => {});
          }}
          onLogout={handleLogout}
        />
      )}

      {showGroup && (
        <GroupOrderModal
          onClose={() => setShowGroup(false)}
          onImported={() => api.cart().then(setCart).catch(() => {})}
        />
      )}

      {/* Toast notifications */}
      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full bg-stone-900 text-white text-xs font-semibold shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
