import { EventEmitter } from 'node:events';
import { getDb } from '../db.js';
import { CONFIG } from '../config.js';
import type { OrderStatus } from '../types.js';

export const ORDER_LIFECYCLE: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

const STATUS_NOTES: Record<OrderStatus, string> = {
  PLACED: 'Order placed and sent to the restaurant.',
  ACCEPTED: 'Restaurant accepted your order.',
  PREPARING: 'Chef is freshly preparing your dishes.',
  OUT_FOR_DELIVERY: 'Delivery partner picked up your order and is on the way.',
  DELIVERED: 'Order delivered! Enjoy your meal.',
  CANCELLED: 'Order was cancelled.',
};

export interface OrderUpdateEvent {
  type: 'order_update';
  order_id: string;
  user_id: string;
  status: OrderStatus;
  restaurant_name: string;
  note: string;
  eta_minutes: number;
  timestamp: string;
}

export const orderEventBus = new EventEmitter();
orderEventBus.setMaxListeners(100);

let simulatorTimer: NodeJS.Timeout | null = null;

export function emitOrderUpdate(event: OrderUpdateEvent): void {
  orderEventBus.emit(`user:${event.user_id}`, event);
  orderEventBus.emit(`order:${event.order_id}`, event);
}

export function getNextOrderStatus(current: OrderStatus): OrderStatus | null {
  const idx = ORDER_LIFECYCLE.indexOf(current);
  if (idx === -1 || idx >= ORDER_LIFECYCLE.length - 1) return null;
  return ORDER_LIFECYCLE[idx + 1];
}

export function advanceOrderStatus(
  orderId: string,
  customNote?: string
): { updated: boolean; status?: OrderStatus; reason?: string } {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT id, user_id, restaurant_name, status, eta_minutes FROM orders WHERE id = ?'
    )
    .get(orderId) as unknown as
    | {
        id: string;
        user_id: string;
        restaurant_name: string;
        status: OrderStatus;
        eta_minutes: number;
      }
    | undefined;

  if (!row) return { updated: false, reason: 'Order not found' };
  const next = getNextOrderStatus(row.status);
  if (!next) {
    return { updated: false, reason: `Order is already in terminal state: ${row.status}` };
  }

  const now = new Date().toISOString();
  const note = customNote || STATUS_NOTES[next];
  const remainingEta =
    next === 'DELIVERED'
      ? 0
      : next === 'OUT_FOR_DELIVERY'
        ? Math.max(4, Math.round(row.eta_minutes * 0.35))
        : next === 'PREPARING'
          ? Math.max(10, Math.round(row.eta_minutes * 0.7))
          : row.eta_minutes;

  db.prepare('UPDATE orders SET status = ?, eta_minutes = ?, updated_at = ? WHERE id = ?').run(
    next,
    remainingEta,
    now,
    row.id
  );
  db.prepare(
    'INSERT INTO order_events (order_id, status, note, timestamp) VALUES (?, ?, ?, ?)'
  ).run(row.id, next, note, now);

  emitOrderUpdate({
    type: 'order_update',
    order_id: row.id,
    user_id: row.user_id,
    status: next,
    restaurant_name: row.restaurant_name,
    note,
    eta_minutes: remainingEta,
    timestamp: now,
  });

  return { updated: true, status: next };
}

export function startOrderSimulator(intervalMs = CONFIG.orderSimIntervalMs): void {
  if (simulatorTimer) return;
  if (intervalMs <= 0) return;
  simulatorTimer = setInterval(() => {
    try {
      const db = getDb();
      const cutoff = new Date(Date.now() - intervalMs * 0.85).toISOString();
      const activeOrders = db
        .prepare(
          `SELECT id FROM orders
           WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')
             AND updated_at <= ?
           LIMIT 25`
        )
        .all(cutoff) as unknown as Array<{ id: string }>;

      for (const order of activeOrders) {
        advanceOrderStatus(order.id);
      }
    } catch (err) {
      console.error('Order simulator tick failed:', err);
    }
  }, Math.max(3000, Math.round(intervalMs / 2)));
  simulatorTimer.unref();
}

export function stopOrderSimulator(): void {
  if (simulatorTimer) {
    clearInterval(simulatorTimer);
    simulatorTimer = null;
  }
}
