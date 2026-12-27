import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { CITIES, getActiveLlmMode, VALID_ALLERGENS } from '../config.js';
import {
  authenticateUser,
  createUser,
  requireAuth,
  revokeSessionToken,
  updateUserProfile,
} from '../security/auth.js';
import {
  addGroupOrderItem,
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  createGroupOrder,
  findSafeDishes,
  getGroupOrder,
  getOrderById,
  getRestaurantMenu,
  getTimeOfDayRecommendations,
  listOrders,
  placeOrder,
  previewOrder,
  searchRestaurants,
  updateCartItemQuantity,
  viewCart,
} from '../services/commerce.js';
import { advanceOrderStatus, orderEventBus, type OrderUpdateEvent } from '../services/simulator.js';
import { clearChatHistory, getChatHistory, runGenieAgent } from '../services/agent.js';

export const apiRouter = Router();

function sendError(res: Response, err: unknown): void {
  if (err instanceof CommerceError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      details: err.details,
    });
    return;
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  res.status(500).json({ error: message });
}

// ---------- Health & Meta ----------
apiRouter.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'twiggy-genie',
    llm_mode: getActiveLlmMode(),
    cities: Object.keys(CITIES),
    allergens: VALID_ALLERGENS,
    timestamp: new Date().toISOString(),
  });
});

// ---------- Required Automated Test Contract: POST /api/eval/token ----------
const evalTokenSchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('nonveg'),
  allergens: z.array(z.string()).default([]),
  city: z.string().default('Bengaluru'),
  budget: z.number().positive().optional().default(500),
  address: z.string().optional(),
  name: z.string().optional(),
});

apiRouter.post('/eval/token', (req, res) => {
  const parsed = evalTokenSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid eval profile payload',
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    const suffix = crypto.randomBytes(6).toString('hex');
    const { user, token } = createUser({
      email: `eval_${suffix}@twiggy.test`,
      password: crypto.randomBytes(16).toString('hex'),
      name: parsed.data.name || `Eval User (${parsed.data.diet})`,
      diet: parsed.data.diet,
      allergens: parsed.data.allergens,
      city: parsed.data.city,
      address: parsed.data.address,
      default_budget: parsed.data.budget,
      is_eval: true,
    });
    res.status(201).json({ token, user });
  } catch (err) {
    sendError(res, err);
  }
});

// ---------- Auth ----------
apiRouter.get('/auth/demo-users', (_req, res) => {
  res.json({
    demo_users: [
      {
        email: 'ananya@twiggy.in',
        password: 'password123',
        name: 'Ananya Rao',
        label: 'Veg · No Peanuts · Bengaluru',
        diet: 'veg',
        allergens: ['peanut'],
        city: 'Bengaluru',
      },
      {
        email: 'rohan@twiggy.in',
        password: 'password123',
        name: 'Rohan Shah',
        label: 'Jain · No Gluten · Mumbai',
        diet: 'jain',
        allergens: ['gluten'],
        city: 'Mumbai',
      },
      {
        email: 'priya@twiggy.in',
        password: 'password123',
        name: 'Priya Menon',
        label: 'Non-veg · No Shellfish · Chennai',
        diet: 'nonveg',
        allergens: ['shellfish'],
        city: 'Chennai',
      },
    ],
  });
});

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1).max(80),
  diet: z.string().optional().default('nonveg'),
  allergens: z.array(z.string()).optional().default([]),
  city: z.string().optional().default('Bengaluru'),
  address: z.string().optional(),
  default_budget: z.number().positive().optional().default(500),
});

apiRouter.post('/auth/signup', (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid signup details', issues: parsed.error.issues });
    return;
  }
  try {
    const result = createUser(parsed.data);
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE')) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    sendError(res, err);
  }
});

apiRouter.post('/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }
  const result = authenticateUser(String(email), String(password));
  if (!result) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  res.json(result);
});

apiRouter.post('/auth/logout', requireAuth, (req, res) => {
  if (req.token) revokeSessionToken(req.token);
  res.json({ ok: true });
});

apiRouter.get('/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user, llm_mode: getActiveLlmMode() });
});

// ---------- Profile ----------
apiRouter.put('/profile', requireAuth, (req, res) => {
  try {
    const updated = updateUserProfile(req.user!.id, req.body || {});
    res.json({ user: updated });
  } catch (err) {
    sendError(res, err);
  }
});

// ---------- Restaurants & Dishes ----------
apiRouter.get('/restaurants', requireAuth, (req, res) => {
  try {
    const q = req.query;
    const restaurants = searchRestaurants(req.user!, {
      query: q.query ? String(q.query) : undefined,
      cuisine: q.cuisine ? String(q.cuisine) : undefined,
      city: q.city ? String(q.city) : undefined,
      veg_only: q.veg_only === 'true',
      jain_only: q.jain_only === 'true',
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_rating: q.min_rating ? Number(q.min_rating) : undefined,
      max_eta: q.max_eta ? Number(q.max_eta) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      include_closed: q.include_closed === 'true',
      limit: q.limit ? Number(q.limit) : 40,
    });
    res.json({ count: restaurants.length, restaurants });
  } catch (err) {
    sendError(res, err);
  }
});

apiRouter.get('/restaurants/:id/menu', requireAuth, (req, res) => {
  try {
    const q = req.query;
    const data = getRestaurantMenu(req.user!, String(req.params.id), {
      safe_only: q.safe_only === 'true',
      veg_only: q.veg_only === 'true',
      jain_only: q.jain_only === 'true',
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      query: q.query ? String(q.query) : undefined,
    });
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

apiRouter.get('/dishes/search', requireAuth, (req, res) => {
  try {
    const q = req.query;
    const dishes = findSafeDishes(req.user!, {
      query: q.query ? String(q.query) : undefined,
      cuisine: q.cuisine ? String(q.cuisine) : undefined,
      city: q.city ? String(q.city) : undefined,
      max_price: q.max_price ? Number(q.max_price) : undefined,
      max_eta: q.max_eta ? Number(q.max_eta) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      restaurant_id: q.restaurant_id ? String(q.restaurant_id) : undefined,
      limit: q.limit ? Number(q.limit) : 20,
    });
    res.json({ count: dishes.length, dishes });
  } catch (err) {
    sendError(res, err);
  }
});

apiRouter.get('/recommendations', requireAuth, (req, res) => {
  try {
    res.json(getTimeOfDayRecommendations(req.user!));
  } catch (err) {
    sendError(res, err);
  }
});

// ---------- Cart ----------
apiRouter.get('/cart', requireAuth, (req, res) => {
  res.json(viewCart(req.user!));
});

apiRouter.post('/cart/items', requireAuth, (req, res) => {
  try {
    const { dish_id, quantity, replace_cart } = req.body || {};
    const cart = addToCart(req.user!, String(dish_id || ''), Number(quantity ?? 1), {
      replace_cart: Boolean(replace_cart),
    });
    res.status(201).json(cart);
  } catch (err) {
    sendError(res, err);
  }
});

apiRouter.patch('/cart/items/:dishId', requireAuth, (req, res) => {
  try {
    const { quantity } = req.body || {};
    const cart = updateCartItemQuantity(req.user!, String(req.params.dishId), Number(quantity));
    res.json(cart);
  } catch (err) {
    sendError(res, err);
  }
});

apiRouter.delete('/cart', requireAuth, (req, res) => {
  res.json(clearCart(req.user!));
});

// ---------- Orders ----------
apiRouter.post('/orders/preview', requireAuth, (req, res) => {
  try {
    res.json(previewOrder(req.user!));
  } catch (err) {
    sendError(res, err);
  }
});

apiRouter.post('/orders', requireAuth, (req, res) => {
  try {
    const { confirmation_id, payment_method, confirm_high_value } = req.body || {};
    const order = placeOrder(req.user!, String(confirmation_id || ''), {
      payment_method,
      confirm_high_value: Boolean(confirm_high_value),
    });
    res.status(201).json(order);
  } catch (err) {
    sendError(res, err);
  }
});

apiRouter.get('/orders', requireAuth, (req, res) => {
  res.json({ orders: listOrders(req.user!, Number(req.query.limit || 20)) });
});

apiRouter.get('/orders/:id', requireAuth, (req, res) => {
  try {
    res.json(getOrderById(req.user!, String(req.params.id)));
  } catch (err) {
    sendError(res, err);
  }
});

apiRouter.post('/orders/:id/cancel', requireAuth, (req, res) => {
  try {
    const order = cancelOrder(req.user!, String(req.params.id), req.body?.reason);
    res.json(order);
  } catch (err) {
    sendError(res, err);
  }
});

apiRouter.post('/orders/:id/advance', requireAuth, (req, res) => {
  try {
    const order = getOrderById(req.user!, String(req.params.id));
    const result = advanceOrderStatus(order.id);
    if (!result.updated) {
      res.status(409).json({ error: result.reason, order });
      return;
    }
    res.json({ updated: true, order: getOrderById(req.user!, order.id) });
  } catch (err) {
    sendError(res, err);
  }
});

// ---------- SSE Live Order Tracking (G3) ----------
apiRouter.get('/events/stream', requireAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`data: ${JSON.stringify({ type: 'connected', user_id: req.user!.id })}\n\n`);

  const handler = (event: OrderUpdateEvent) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
  const channel = `user:${req.user!.id}`;
  orderEventBus.on(channel, handler);

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    orderEventBus.off(channel, handler);
  });
});

apiRouter.get('/orders/:id/stream', requireAuth, (req, res) => {
  try {
    const order = getOrderById(req.user!, String(req.params.id));
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify({ type: 'snapshot', order })}\n\n`);

    const handler = (event: OrderUpdateEvent) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    const channel = `order:${order.id}`;
    orderEventBus.on(channel, handler);

    req.on('close', () => {
      orderEventBus.off(channel, handler);
    });
  } catch (err) {
    sendError(res, err);
  }
});

// ---------- Genie Chat Agent (G1 Streaming + Tool Trace) ----------
apiRouter.get('/chat/history', requireAuth, (req, res) => {
  res.json({
    messages: getChatHistory(req.user!.id, 60),
    llm_mode: getActiveLlmMode(),
  });
});

apiRouter.delete('/chat/history', requireAuth, (req, res) => {
  clearChatHistory(req.user!.id);
  res.json({ ok: true });
});

apiRouter.post('/chat/stream', requireAuth, async (req: Request, res: Response) => {
  const message = String(req.body?.message || '').trim();
  if (!message) {
    res.status(400).json({ error: 'Message cannot be empty.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const result = await runGenieAgent(req.user!, message, {
      onTrace: (trace) => send('trace', trace),
      onToken: (text) => {
        // Stream cleanly in small readable chunks for smooth UX
        const words = text.split(/(\s+)/);
        let buf = '';
        for (let i = 0; i < words.length; i++) {
          buf += words[i];
          if (buf.length >= 16 || i === words.length - 1) {
            send('token', { chunk: buf });
            buf = '';
          }
        }
      },
    });
    send('done', {
      reply: result.reply,
      traces: result.traces,
      meta: result.meta,
      cart: viewCart(req.user!),
    });
  } catch (err) {
    send('error', { error: err instanceof Error ? err.message : 'Agent error' });
  } finally {
    res.end();
  }
});

// ---------- Bonus: Group Orders ----------
apiRouter.post('/groups', requireAuth, (req, res) => {
  try {
    const group = createGroupOrder(req.user!);
    res.status(201).json(group);
  } catch (err) {
    sendError(res, err);
  }
});

apiRouter.get('/groups/:code', (req, res) => {
  try {
    res.json(getGroupOrder(String(req.params.code)));
  } catch (err) {
    sendError(res, err);
  }
});

apiRouter.post('/groups/:code/items', (req, res) => {
  try {
    const { participant_name, dish_id, quantity } = req.body || {};
    const group = addGroupOrderItem(
      String(req.params.code),
      String(participant_name || 'Friend'),
      String(dish_id || ''),
      Number(quantity ?? 1)
    );
    res.status(201).json(group);
  } catch (err) {
    sendError(res, err);
  }
});

apiRouter.post('/groups/:code/import', requireAuth, (req, res) => {
  try {
    const group = getGroupOrder(String(req.params.code));
    if (group.items.length === 0) {
      res.status(400).json({ error: 'Group order has no items yet.' });
      return;
    }
    const skipped: string[] = [];
    for (const item of group.items) {
      try {
        addToCart(req.user!, item.dish_id, item.quantity, {
          replace_cart: false,
          added_by: item.participant_name,
        });
      } catch (err) {
        skipped.push(
          `${item.dish_name} (${item.participant_name}): ${err instanceof Error ? err.message : 'blocked'}`
        );
      }
    }
    res.json({ cart: viewCart(req.user!), skipped });
  } catch (err) {
    sendError(res, err);
  }
});
