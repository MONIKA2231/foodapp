import React from 'react';
import { FastForward, XCircle, Package, CheckCircle2 } from 'lucide-react';
import type { Order, OrderStatus } from '../types';

const STEPS: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

interface Props {
  orders: Order[];
  onCancel: (orderId: string) => void;
  onAdvance: (orderId: string) => void;
}

export const OrdersView: React.FC<Props> = ({ orders, onCancel, onAdvance }) => {
  if (orders.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-stone-400 p-8 text-center">
        <Package className="w-10 h-10 mb-3 text-stone-300" />
        <p className="font-semibold text-stone-600">No orders yet</p>
        <p className="text-xs mt-1">Place your first order via Genie or Explore.</p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-extrabold text-lg text-stone-900">Your Orders</h2>
        <span className="text-xs text-stone-500">Live auto-simulator active (SSE)</span>
      </div>

      {orders.map((order) => {
        const isCancelled = order.status === 'CANCELLED';
        const isDelivered = order.status === 'DELIVERED';
        const canCancel = order.status === 'PLACED' || order.status === 'ACCEPTED';
        const activeIdx = STEPS.indexOf(order.status);

        return (
          <div
            key={order.id}
            className="p-5 rounded-2xl bg-white border border-stone-200 shadow-xs space-y-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-xs text-stone-500">{order.id}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      isCancelled
                        ? 'bg-rose-100 text-rose-700'
                        : isDelivered
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-orange-100 text-[#EA580C]'
                    }`}
                  >
                    {order.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <h3 className="font-bold text-base text-stone-900 mt-0.5">
                  {order.restaurant_name}
                </h3>
                <p className="text-xs text-stone-500">{order.delivery_address}</p>
              </div>
              <div className="text-right">
                <div className="font-extrabold text-base text-stone-900">₹{order.total}</div>
                {order.eta_minutes > 0 && !isCancelled && (
                  <div className="text-xs font-semibold text-[#EA580C]">
                    ETA ~{order.eta_minutes} min
                  </div>
                )}
              </div>
            </div>

            {/* Lifecycle progress bar */}
            {!isCancelled && (
              <div className="grid grid-cols-5 gap-1.5">
                {STEPS.map((step, i) => {
                  const done = i <= activeIdx;
                  return (
                    <div key={step} className="space-y-1">
                      <div
                        className={`h-1.5 rounded-full transition-all ${
                          done ? 'bg-[#FC8019]' : 'bg-stone-200'
                        }`}
                      />
                      <div
                        className={`text-[9px] font-semibold truncate ${
                          done ? 'text-stone-800' : 'text-stone-400'
                        }`}
                      >
                        {step.replace(/_/g, ' ')}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Items */}
            <div className="text-xs text-stone-600 bg-stone-50 rounded-xl p-3 space-y-1">
              {order.items.map((item, idx) => (
                <div key={idx} className="flex justify-between">
                  <span>
                    {item.quantity}× {item.dish_name}
                  </span>
                  <span className="font-semibold text-stone-800">₹{item.line_total}</span>
                </div>
              ))}
            </div>

            {/* Simulator & cancel controls */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="text-[11px] text-stone-400 flex items-center gap-1">
                {isDelivered && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                {order.events[order.events.length - 1]?.note}
              </div>
              <div className="flex gap-2 shrink-0">
                {!isDelivered && !isCancelled && (
                  <button
                    onClick={() => onAdvance(order.id)}
                    className="px-3 py-1.5 rounded-lg border border-orange-200 bg-orange-50 hover:bg-orange-100 text-[#EA580C] text-xs font-semibold flex items-center gap-1"
                  >
                    <FastForward className="w-3.5 h-3.5" /> Simulate Next
                  </button>
                )}
                {canCancel && (
                  <button
                    onClick={() => onCancel(order.id)}
                    className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold flex items-center gap-1"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Cancel
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};
