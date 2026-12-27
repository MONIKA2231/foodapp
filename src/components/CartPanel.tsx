import React from 'react';
import {
  ShoppingBag,
  Trash2,
  Plus,
  Minus,
  Clock,
  MapPin,
  AlertTriangle,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { CartSummary, VegType } from '../types';

export function DietDot({ vegType, jain }: { vegType: VegType; jain?: boolean }) {
  const color =
    vegType === 'veg'
      ? 'border-emerald-600 bg-emerald-600'
      : vegType === 'egg'
        ? 'border-amber-500 bg-amber-500'
        : 'border-rose-600 bg-rose-600';
  return (
    <span
      title={jain ? 'Jain friendly' : vegType}
      className={`inline-flex items-center justify-center w-3.5 h-3.5 rounded-[3px] border ${color.split(' ')[0]} shrink-0`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${color.split(' ')[1]}`} />
    </span>
  );
}

interface Props {
  cart: CartSummary | null;
  onUpdateQty: (dishId: string, qty: number) => void;
  onClear: () => void;
  onPreview: () => void;
  busy?: boolean;
}

export const CartPanel: React.FC<Props> = ({ cart, onUpdateQty, onClear, onPreview, busy }) => {
  const isEmpty = !cart || cart.items.length === 0;

  return (
    <aside className="flex flex-col h-full bg-white border-l border-stone-200">
      <div className="px-4 py-3.5 border-b border-stone-200 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ShoppingBag className="w-4 h-4 text-[#FC8019]" />
          <h2 className="font-bold text-sm text-stone-900">Your Cart</h2>
          {!isEmpty && (
            <span className="px-2 py-0.5 rounded-full bg-orange-100 text-[#EA580C] text-[11px] font-bold">
              {cart.item_count}
            </span>
          )}
        </div>
        {!isEmpty && (
          <button
            onClick={onClear}
            className="text-xs text-stone-400 hover:text-rose-600 flex items-center gap-1 transition"
          >
            <Trash2 className="w-3.5 h-3.5" /> Clear
          </button>
        )}
      </div>

      {isEmpty ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-stone-400">
          <div className="w-14 h-14 rounded-2xl bg-orange-50 flex items-center justify-center mb-3">
            <ShoppingBag className="w-6 h-6 text-[#FC8019]/70" />
          </div>
          <p className="text-sm font-semibold text-stone-600">Your cart is empty</p>
          <p className="text-xs text-stone-400 mt-1 max-w-[200px]">
            Ask Genie to find something delicious or browse Explore to add items.
          </p>
        </div>
      ) : (
        <>
          {/* Restaurant header */}
          <div className="px-4 py-3 bg-orange-50/50 border-b border-orange-100/80 space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm text-stone-900 truncate">
                {cart.restaurant_name}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                <ShieldCheck className="w-3 h-3" /> Safe
              </span>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-stone-500">
              {cart.eta_minutes !== null && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-[#FC8019]" /> ~{cart.eta_minutes} min
                </span>
              )}
              <span className="inline-flex items-center gap-1 truncate">
                <MapPin className="w-3 h-3 text-stone-400 shrink-0" /> {cart.city}
              </span>
            </div>
          </div>

          {/* Items */}
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
            {cart.items.map((item) => (
              <div
                key={item.dish_id}
                className="flex items-start justify-between gap-2 pb-3 border-b border-stone-100 last:border-0"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <div className="mt-1">
                    <DietDot vegType={item.veg_type} jain={item.jain_friendly} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-stone-900 leading-snug">
                      {item.dish_name}
                    </div>
                    <div className="text-[11px] text-stone-500 mt-0.5">
                      ₹{item.unit_price} · Spice {item.spice_level}/5
                      {item.jain_friendly && (
                        <span className="ml-1.5 text-amber-700 font-medium">Jain</span>
                      )}
                    </div>
                    {item.added_by && (
                      <div className="text-[10px] text-indigo-600 font-medium mt-0.5">
                        Added by {item.added_by}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  <div className="flex items-center rounded-lg border border-stone-200 bg-white overflow-hidden">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onUpdateQty(item.dish_id, item.quantity - 1)}
                      className="px-1.5 py-1 hover:bg-stone-100 text-stone-600"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="px-2 text-xs font-bold text-stone-900">{item.quantity}</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)}
                      className="px-1.5 py-1 hover:bg-stone-100 text-[#FC8019]"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                  <span className="text-xs font-bold text-stone-800">₹{item.line_total}</span>
                </div>
              </div>
            ))}

            {/* Warnings */}
            {cart.warnings.map((w, i) => (
              <div
                key={i}
                className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2 text-[11px] text-amber-900"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>

          {/* Bill summary & CTA */}
          <div className="p-4 border-t border-stone-200 bg-stone-50/70 space-y-2.5">
            <div className="space-y-1 text-xs">
              <div className="flex justify-between text-stone-600">
                <span>Item subtotal</span>
                <span>₹{cart.subtotal}</span>
              </div>
              <div className="flex justify-between text-stone-600">
                <span>GST (5%)</span>
                <span>₹{cart.taxes}</span>
              </div>
              <div className="flex justify-between text-stone-600">
                <span>Delivery fee</span>
                <span className={cart.delivery_fee === 0 ? 'text-emerald-600 font-semibold' : ''}>
                  {cart.delivery_fee === 0 ? 'FREE' : `₹${cart.delivery_fee}`}
                </span>
              </div>
              <div className="flex justify-between font-bold text-sm text-stone-900 pt-1.5 border-t border-stone-200">
                <span>To Pay</span>
                <span>₹{cart.total}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={busy || cart.restaurant_is_open === false}
              onClick={onPreview}
              className="w-full py-2.5 rounded-xl bg-[#FC8019] hover:bg-[#EA580C] disabled:bg-stone-300 text-white font-bold text-xs shadow-sm transition flex items-center justify-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {cart.requires_high_value_confirm
                ? 'Preview Order (Extra Confirm > ₹2k)'
                : 'Preview & Confirm Order'}
            </button>
          </div>
        </>
      )}
    </aside>
  );
};
