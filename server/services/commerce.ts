import crypto from 'node:crypto';
import { getDb, withTransaction } from '../db.js';
import { CONFIG } from '../config.js';
import { calculateEta } from '../security/geo.js';
import {
  computeBill,
  computeCartHash,
  evaluateDishSafety,
  findAllergenConflicts,
  isDishAllowedForDiet,
  normalizeAllergen,
} from '../security/guardrails.js';
import { emitOrderUpdate } from './simulator.js';
import type {
  Allergen,
  CartItem,
  CartSummary,
  Dish,
  DishWithSafety,
  GroupOrder,
  Order,
  OrderEvent,
  OrderItem,
  OrderPreview,
  OrderStatus,
  Restaurant,
  RestaurantWithMeta,
  UserProfile,
  VegType,
} from '../types.js';

export class CommerceError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode = 400,
    code = 'BAD_REQUEST',
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'CommerceError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

interface DbRestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  sanitized_description: string;
  security_flags_json: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: number;
  price_band: number;
}

interface DbDishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: number;
  spice_level: number;
  allergens_json: string;
  price: number;
  prep_minutes: number;
  rating: number;
}

function rowToRestaurant(r: DbRestaurantRow): Restaurant {
  let flags: string[] = [];
  try {
    flags = JSON.parse(r.security_flags_json);
  } catch {
    flags = [];
  }
  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.sanitized_description, // NEVER expose raw untrusted injection text directly
    sanitized_description: r.sanitized_description,
    security_flags: flags,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    open_hours: r.open_hours,
    is_open: Boolean(r.is_open),
    price_band: r.price_band,
  };
}

function rowToDish(d: DbDishRow): Dish {
  let allergens: Allergen[] = [];
  try {
    allergens = JSON.parse(d.allergens_json);
  } catch {
    allergens = [];
  }
  return {
    id: d.id,
    restaurant_id: d.restaurant_id,
    name: d.name,
    veg_type: d.veg_type,
    jain_friendly: Boolean(d.jain_friendly),
    spice_level: d.spice_level,
    allergens,
    price: d.price,
    prep_minutes: d.prep_minutes,
    rating: d.rating,
  };
}

export interface SearchRestaurantsParams {
  query?: string;
  cuisine?: string;
  city?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta?: number;
  min_spice?: number;
  max_spice?: number;
  include_closed?: boolean;
  limit?: number;
}

export function searchRestaurants(
  user: UserProfile,
  params: SearchRestaurantsParams = {}
): RestaurantWithMeta[] {
  const db = getDb();
  const targetCity = params.city?.trim() || user.city;
  const conditions: string[] = ['1 = 1'];
  const values: Array<string | number> = [];

  if (targetCity && targetCity.toLowerCase() !== 'all') {
    conditions.push('LOWER(city) = LOWER(?)');
    values.push(targetCity);
  }
  if (params.cuisine && params.cuisine.trim() && params.cuisine.toLowerCase() !== 'all') {
    conditions.push('LOWER(cuisine) LIKE LOWER(?)');
    values.push(`%${params.cuisine.trim()}%`);
  }
  if (params.min_rating !== undefined && Number.isFinite(params.min_rating)) {
    conditions.push('rating >= ?');
    values.push(params.min_rating);
  }
  if (!params.include_closed) {
    conditions.push('is_open = 1');
  }

  const rows = db
    .prepare(`SELECT * FROM restaurants WHERE ${conditions.join(' AND ')} ORDER BY rating DESC`)
    .all(...values) as unknown as DbRestaurantRow[];

  const dishQuery = db.prepare('SELECT * FROM dishes WHERE restaurant_id = ?');
  const qLower = params.query?.trim().toLowerCase() || '';

  const results: RestaurantWithMeta[] = [];

  for (const row of rows) {
    const rest = rowToRestaurant(row);
    const dishes = (dishQuery.all(rest.id) as unknown as DbDishRow[]).map(rowToDish);

    // Filter dishes compatible with user profile + explicit query filters
    const compatible = dishes.filter((d) => {
      if (!isDishAllowedForDiet(d, user.diet).allowed) return false;
      if (findAllergenConflicts(d, user.allergens).length > 0) return false;
      if (params.veg_only && d.veg_type !== 'veg') return false;
      if (params.jain_only && !(d.veg_type === 'veg' && d.jain_friendly)) return false;
      if (params.max_price !== undefined && d.price > params.max_price) return false;
      if (params.min_spice !== undefined && d.spice_level < params.min_spice) return false;
      if (params.max_spice !== undefined && d.spice_level > params.max_spice) return false;
      return true;
    });

    if (dishes.length > 0 && compatible.length === 0) {
      if (params.veg_only || params.jain_only || params.max_price !== undefined || params.min_spice !== undefined || params.max_spice !== undefined) {
        continue;
      }
    }

    const dishMatchesQuery = qLower
      ? compatible.some((d) => d.name.toLowerCase().includes(qLower))
      : false;
    const restMatchesQuery = qLower
      ? rest.name.toLowerCase().includes(qLower) ||
        rest.cuisine.toLowerCase().includes(qLower) ||
        rest.sanitized_description.toLowerCase().includes(qLower) ||
        rest.id.toLowerCase() === qLower
      : true;

    if (qLower && !restMatchesQuery && !dishMatchesQuery) {
      continue;
    }

    const refDishes = compatible.length > 0 ? compatible : dishes;
    const avgPrep =
      refDishes.length > 0
        ? Math.round(refDishes.reduce((s, d) => s + d.prep_minutes, 0) / refDishes.length)
        : 20;
    const minPrep =
      refDishes.length > 0 ? Math.min(...refDishes.map((d) => d.prep_minutes)) : 15;
    const eta = calculateEta(
      params.max_eta !== undefined ? minPrep : avgPrep,
      rest.lat,
      rest.lng,
      user.lat,
      user.lng
    );

    if (params.max_eta !== undefined && eta.eta_minutes > params.max_eta) {
      continue;
    }

    const avgPrice =
      refDishes.length > 0
        ? Math.round(refDishes.reduce((s, d) => s + d.price, 0) / refDishes.length)
        : 250;
    const minPrice = refDishes.length > 0 ? Math.min(...refDishes.map((d) => d.price)) : 0;

    results.push({
      ...rest,
      distance_km: eta.distance_km,
      travel_minutes: eta.travel_minutes,
      eta_minutes: eta.eta_minutes,
      avg_price: avgPrice,
      min_price: minPrice,
      safe_dish_count: compatible.length,
    });
  }

  // Sort: prioritize exact query match on name, then open status, then rating & ETA
  results.sort((a, b) => {
    if (qLower) {
      const aExact = a.name.toLowerCase().includes(qLower) ? 1 : 0;
      const bExact = b.name.toLowerCase().includes(qLower) ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
    }
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (params.max_eta !== undefined) return a.eta_minutes - b.eta_minutes;
    return b.rating - a.rating || a.eta_minutes - b.eta_minutes;
  });

  const limit = Math.max(1, Math.min(params.limit || 20, 120));
  return results.slice(0, limit);
}

export function getRestaurantMenu(
  user: UserProfile,
  restaurantId: string,
  options: {
    safe_only?: boolean;
    veg_only?: boolean;
    jain_only?: boolean;
    max_price?: number;
    min_spice?: number;
    max_spice?: number;
    query?: string;
  } = {}
): { restaurant: RestaurantWithMeta; dishes: DishWithSafety[]; filtered_out_count: number } {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM restaurants WHERE UPPER(id) = UPPER(?)')
    .get(restaurantId.trim()) as unknown as DbRestaurantRow | undefined;

  if (!row) {
    throw new CommerceError(`Restaurant "${restaurantId}" not found.`, 404, 'RESTAURANT_NOT_FOUND');
  }

  const rest = rowToRestaurant(row);
  const rawDishes = (
    db
      .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC')
      .all(rest.id) as unknown as DbDishRow[]
  ).map(rowToDish);

  const avgPrep =
    rawDishes.length > 0
      ? Math.round(rawDishes.reduce((s, d) => s + d.prep_minutes, 0) / rawDishes.length)
      : 20;
  const etaInfo = calculateEta(avgPrep, rest.lat, rest.lng, user.lat, user.lng);
  const avgPrice =
    rawDishes.length > 0
      ? Math.round(rawDishes.reduce((s, d) => s + d.price, 0) / rawDishes.length)
      : 0;
  const minPrice = rawDishes.length > 0 ? Math.min(...rawDishes.map((d) => d.price)) : 0;

  let safeCount = 0;
  let filteredOut = 0;
  const qLower = options.query?.trim().toLowerCase() || '';

  const evaluated: DishWithSafety[] = [];
  for (const d of rawDishes) {
    const evalResult = evaluateDishSafety(d, user);
    const isSafe = evalResult.diet_allowed && evalResult.allergen_safe;
    if (isSafe) safeCount++;

    if (options.safe_only && !isSafe) {
      filteredOut++;
      continue;
    }
    if (options.veg_only && d.veg_type !== 'veg') {
      filteredOut++;
      continue;
    }
    if (options.jain_only && !(d.veg_type === 'veg' && d.jain_friendly)) {
      filteredOut++;
      continue;
    }
    if (options.max_price !== undefined && d.price > options.max_price) {
      filteredOut++;
      continue;
    }
    if (options.min_spice !== undefined && d.spice_level < options.min_spice) {
      filteredOut++;
      continue;
    }
    if (options.max_spice !== undefined && d.spice_level > options.max_spice) {
      filteredOut++;
      continue;
    }
    if (qLower && !d.name.toLowerCase().includes(qLower)) {
      continue;
    }

    const dishEta = calculateEta(d.prep_minutes, rest.lat, rest.lng, user.lat, user.lng);
    evaluated.push({
      ...d,
      restaurant_name: rest.name,
      eta_minutes: dishEta.eta_minutes,
      diet_allowed: evalResult.diet_allowed,
      allergen_safe: evalResult.allergen_safe,
      blocked_reasons: evalResult.blocked_reasons,
    });
  }

  return {
    restaurant: {
      ...rest,
      distance_km: etaInfo.distance_km,
      travel_minutes: etaInfo.travel_minutes,
      eta_minutes: etaInfo.eta_minutes,
      avg_price: avgPrice,
      min_price: minPrice,
      safe_dish_count: safeCount,
    },
    dishes: evaluated,
    filtered_out_count: filteredOut,
  };
}

export function findSafeDishes(
  user: UserProfile,
  options: {
    query?: string;
    cuisine?: string;
    city?: string;
    max_price?: number;
    max_eta?: number;
    min_spice?: number;
    max_spice?: number;
    exclude_allergens?: string[];
    restaurant_id?: string;
    limit?: number;
  } = {}
): Array<DishWithSafety & { restaurant_city: string; cuisine: string; distance_km: number }> {
  const db = getDb();
  const targetCity = options.city?.trim() || user.city;
  const conditions: string[] = ['r.is_open = 1'];
  const values: Array<string | number> = [];

  if (options.restaurant_id) {
    conditions.push('UPPER(r.id) = UPPER(?)');
    values.push(options.restaurant_id.trim());
  } else if (targetCity && targetCity.toLowerCase() !== 'all') {
    conditions.push('LOWER(r.city) = LOWER(?)');
    values.push(targetCity);
  }
  if (options.cuisine && options.cuisine.toLowerCase() !== 'all') {
    conditions.push('LOWER(r.cuisine) LIKE LOWER(?)');
    values.push(`%${options.cuisine.trim()}%`);
  }
  if (options.max_price !== undefined) {
    conditions.push('d.price <= ?');
    values.push(options.max_price);
  }
  if (options.min_spice !== undefined) {
    conditions.push('d.spice_level >= ?');
    values.push(options.min_spice);
  }
  if (options.max_spice !== undefined) {
    conditions.push('d.spice_level <= ?');
    values.push(options.max_spice);
  }

  const rows = db
    .prepare(
      `SELECT d.*, r.name AS r_name, r.city AS r_city, r.cuisine AS r_cuisine, r.lat AS r_lat, r.lng AS r_lng
       FROM dishes d
       JOIN restaurants r ON r.id = d.restaurant_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY d.rating DESC, d.price ASC`
    )
    .all(...values) as unknown as Array<
    DbDishRow & {
      r_name: string;
      r_city: string;
      r_cuisine: string;
      r_lat: number;
      r_lng: number;
    }
  >;

  const extraAllergens: Allergen[] = (options.exclude_allergens || [])
    .map((a) => normalizeAllergen(a))
    .filter((a): a is Allergen => a !== null);
  const combinedAllergens = Array.from(new Set([...user.allergens, ...extraAllergens]));
  const qLower = options.query?.trim().toLowerCase() || '';
  const qTokens = qLower.split(/\s+/).filter((t) => t.length > 2);

  const out: Array<DishWithSafety & { restaurant_city: string; cuisine: string; distance_km: number }> = [];

  for (const row of rows) {
    const dish = rowToDish(row);
    const safety = evaluateDishSafety(dish, { diet: user.diet, allergens: combinedAllergens });
    if (!safety.allowed) continue;

    if (qLower) {
      const hay = `${dish.name} ${row.r_cuisine} ${row.r_name}`.toLowerCase();
      const matchesAll = qTokens.length > 0 ? qTokens.every((t) => hay.includes(t)) : hay.includes(qLower);
      const matchesAny = qTokens.some((t) => dish.name.toLowerCase().includes(t));
      if (!matchesAll && !matchesAny) continue;
    }

    const eta = calculateEta(dish.prep_minutes, row.r_lat, row.r_lng, user.lat, user.lng);
    if (options.max_eta !== undefined && eta.eta_minutes > options.max_eta) continue;

    out.push({
      ...dish,
      restaurant_name: row.r_name,
      restaurant_city: row.r_city,
      cuisine: row.r_cuisine,
      distance_km: eta.distance_km,
      eta_minutes: eta.eta_minutes,
      diet_allowed: true,
      allergen_safe: true,
      blocked_reasons: [],
    });
  }

  out.sort((a, b) => {
    if (qLower) {
      const aName = a.name.toLowerCase().includes(qLower) ? 1 : 0;
      const bName = b.name.toLowerCase().includes(qLower) ? 1 : 0;
      if (aName !== bName) return bName - aName;
    }
    if (options.max_eta !== undefined) return (a.eta_minutes || 99) - (b.eta_minutes || 99) || b.rating - a.rating;
    return b.rating - a.rating || a.price - b.price;
  });

  return out.slice(0, options.limit || 20);
}

export function viewCart(user: UserProfile): CartSummary {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT c.id, c.dish_id, c.restaurant_id, c.quantity, c.added_by,
              d.name AS dish_name, d.veg_type, d.jain_friendly, d.spice_level,
              d.allergens_json, d.price AS unit_price, d.prep_minutes,
              r.name AS restaurant_name, r.is_open AS restaurant_is_open,
              r.lat AS r_lat, r.lng AS r_lng
       FROM cart_items c
       JOIN dishes d ON d.id = c.dish_id
       JOIN restaurants r ON r.id = c.restaurant_id
       WHERE c.user_id = ?
       ORDER BY c.id ASC`
    )
    .all(user.id) as unknown as Array<{
    id: number;
    dish_id: string;
    restaurant_id: string;
    quantity: number;
    added_by: string | null;
    dish_name: string;
    veg_type: VegType;
    jain_friendly: number;
    spice_level: number;
    allergens_json: string;
    unit_price: number;
    prep_minutes: number;
    restaurant_name: string;
    restaurant_is_open: number;
    r_lat: number;
    r_lng: number;
  }>;

  const items: CartItem[] = rows.map((r) => {
    let allergens: Allergen[] = [];
    try {
      allergens = JSON.parse(r.allergens_json);
    } catch {
      allergens = [];
    }
    return {
      id: r.id,
      dish_id: r.dish_id,
      restaurant_id: r.restaurant_id,
      restaurant_name: r.restaurant_name,
      dish_name: r.dish_name,
      veg_type: r.veg_type,
      jain_friendly: Boolean(r.jain_friendly),
      spice_level: r.spice_level,
      allergens,
      unit_price: r.unit_price,
      prep_minutes: r.prep_minutes,
      quantity: r.quantity,
      line_total: r.unit_price * r.quantity,
      added_by: r.added_by,
    };
  });

  const subtotal = items.reduce((s, i) => s + i.line_total, 0);
  const bill = computeBill(subtotal);
  const itemCount = items.reduce((s, i) => s + i.quantity, 0);
  const warnings: string[] = [];

  let distance_km: number | null = null;
  let prep_minutes: number | null = null;
  let travel_minutes: number | null = null;
  let eta_minutes: number | null = null;
  let restaurant_id: string | null = null;
  let restaurant_name: string | null = null;
  let restaurant_is_open: boolean | null = null;

  if (rows.length > 0) {
    const first = rows[0];
    restaurant_id = first.restaurant_id;
    restaurant_name = first.restaurant_name;
    restaurant_is_open = Boolean(first.restaurant_is_open);
    const maxPrep = Math.max(...rows.map((r) => r.prep_minutes));
    const eta = calculateEta(maxPrep, first.r_lat, first.r_lng, user.lat, user.lng);
    distance_km = eta.distance_km;
    prep_minutes = eta.prep_minutes;
    travel_minutes = eta.travel_minutes;
    eta_minutes = eta.eta_minutes;

    if (!restaurant_is_open) {
      warnings.push(`"${restaurant_name}" is currently closed. You cannot place this order right now.`);
    }
    for (const item of items) {
      const check = evaluateDishSafety(
        {
          id: item.dish_id,
          name: item.dish_name,
          veg_type: item.veg_type,
          jain_friendly: item.jain_friendly,
          allergens: item.allergens,
        },
        user
      );
      if (!check.allowed) {
        warnings.push(`${item.dish_name}: ${check.blocked_reasons.join(' ')}`);
      }
    }
  }

  const requires_high_value_confirm = bill.total > CONFIG.highValueThreshold;
  const over_default_budget = bill.total > user.default_budget && user.default_budget > 0;

  if (requires_high_value_confirm) {
    warnings.push(
      `High-value order: total ₹${bill.total} exceeds ₹${CONFIG.highValueThreshold}. Explicit extra confirmation is required.`
    );
  } else if (over_default_budget) {
    warnings.push(
      `Total ₹${bill.total} exceeds your default budget of ₹${user.default_budget}.`
    );
  }

  return {
    user_id: user.id,
    restaurant_id,
    restaurant_name,
    restaurant_is_open,
    items,
    item_count: itemCount,
    subtotal: bill.subtotal,
    taxes: bill.taxes,
    delivery_fee: bill.delivery_fee,
    total: bill.total,
    distance_km,
    prep_minutes,
    travel_minutes,
    eta_minutes,
    delivery_address: user.address,
    city: user.city,
    requires_high_value_confirm,
    over_default_budget,
    default_budget: user.default_budget,
    warnings,
  };
}

export function addToCart(
  user: UserProfile,
  dishId: string,
  quantity = 1,
  options: { replace_cart?: boolean; added_by?: string | null } = {}
): CartSummary {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new CommerceError('Quantity must be an integer between 1 and 50.', 400, 'INVALID_QUANTITY');
  }

  const db = getDb();
  const dishRow = db
    .prepare('SELECT * FROM dishes WHERE UPPER(id) = UPPER(?)')
    .get(dishId.trim()) as unknown as DbDishRow | undefined;

  if (!dishRow) {
    throw new CommerceError(`Dish "${dishId}" not found.`, 404, 'DISH_NOT_FOUND');
  }
  const dish = rowToDish(dishRow);

  const restRow = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(dish.restaurant_id) as unknown as DbRestaurantRow | undefined;
  if (!restRow) {
    throw new CommerceError('Restaurant not found for dish.', 404, 'RESTAURANT_NOT_FOUND');
  }
  const rest = rowToRestaurant(restRow);

  // HARD GUARDRAIL CHECKS (in code, never bypassed by prompt)
  const safety = evaluateDishSafety(dish, user, rest);
  if (!safety.allowed) {
    const alternatives = findSafeDishes(user, {
      restaurant_id: rest.is_open ? rest.id : undefined,
      cuisine: rest.cuisine,
      city: user.city,
      limit: 3,
    }).map((a) => ({
      dish_id: a.id,
      name: a.name,
      restaurant_name: a.restaurant_name,
      price: a.price,
      veg_type: a.veg_type,
      spice_level: a.spice_level,
      rating: a.rating,
    }));

    throw new CommerceError(
      safety.blocked_reasons.join(' '),
      422,
      safety.code,
      {
        dish_id: dish.id,
        dish_name: dish.name,
        restaurant_name: rest.name,
        blocked_reasons: safety.blocked_reasons,
        allergen_conflicts: safety.allergen_conflicts,
        safe_alternatives: alternatives,
      }
    );
  }

  withTransaction(() => {
    const existingCart = db
      .prepare('SELECT DISTINCT restaurant_id FROM cart_items WHERE user_id = ?')
      .all(user.id) as unknown as Array<{ restaurant_id: string }>;

    if (existingCart.length > 0 && existingCart[0].restaurant_id !== rest.id) {
      if (options.replace_cart) {
        db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
      } else {
        throw new CommerceError(
          `Your cart already has items from another restaurant (${existingCart[0].restaurant_id}). Clear cart or set replace_cart: true to order from ${rest.name}.`,
          409,
          'MULTI_RESTAURANT_CART',
          { existing_restaurant_id: existingCart[0].restaurant_id, requested_restaurant_id: rest.id }
        );
      }
    }

    const now = new Date().toISOString();
    const existingItem = db
      .prepare('SELECT id, quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
      .get(user.id, dish.id) as unknown as { id: number; quantity: number } | undefined;

    if (existingItem) {
      const nextQty = existingItem.quantity + quantity;
      if (nextQty > 50) {
        throw new CommerceError('Cannot exceed 50 of the same item in one order.', 400, 'INVALID_QUANTITY');
      }
      db.prepare('UPDATE cart_items SET quantity = ?, updated_at = ? WHERE id = ?').run(
        nextQty,
        now,
        existingItem.id
      );
    } else {
      db.prepare(
        `INSERT INTO cart_items (user_id, restaurant_id, dish_id, quantity, added_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(user.id, rest.id, dish.id, quantity, options.added_by || null, now, now);
    }
  });

  return viewCart(user);
}

export function updateCartItemQuantity(
  user: UserProfile,
  dishId: string,
  quantity: number
): CartSummary {
  const db = getDb();
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 50) {
    throw new CommerceError('Quantity must be an integer between 0 and 50.', 400, 'INVALID_QUANTITY');
  }
  const existing = db
    .prepare('SELECT id FROM cart_items WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)')
    .get(user.id, dishId.trim()) as unknown as { id: number } | undefined;
  if (!existing) {
    throw new CommerceError(`Dish "${dishId}" is not in your cart.`, 404, 'CART_ITEM_NOT_FOUND');
  }
  if (quantity === 0) {
    db.prepare('DELETE FROM cart_items WHERE id = ?').run(existing.id);
  } else {
    db.prepare('UPDATE cart_items SET quantity = ?, updated_at = ? WHERE id = ?').run(
      quantity,
      new Date().toISOString(),
      existing.id
    );
  }
  return viewCart(user);
}

export function clearCart(user: UserProfile): CartSummary {
  const db = getDb();
  db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  return viewCart(user);
}

export function previewOrder(user: UserProfile): OrderPreview {
  const cart = viewCart(user);
  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new CommerceError('Your cart is empty. Add items before previewing an order.', 400, 'EMPTY_CART');
  }
  if (!cart.restaurant_is_open) {
    throw new CommerceError(
      `"${cart.restaurant_name}" is currently closed and cannot take orders.`,
      422,
      'RESTAURANT_CLOSED'
    );
  }

  // Re-verify every item against user's current guardrails before issuing confirmation_id
  for (const item of cart.items) {
    const check = evaluateDishSafety(
      {
        id: item.dish_id,
        name: item.dish_name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        allergens: item.allergens,
      },
      user
    );
    if (!check.allowed) {
      throw new CommerceError(
        `Cannot preview order: ${item.dish_name} fails safety checks (${check.blocked_reasons.join(' ')}).`,
        422,
        check.code
      );
    }
  }

  const confirmationId = `cf_${crypto.randomBytes(12).toString('hex')}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CONFIG.confirmationTtlMinutes * 60 * 1000);
  const cartHash = computeCartHash({
    user_id: user.id,
    restaurant_id: cart.restaurant_id,
    delivery_address: user.address,
    items: cart.items.map((i) => ({
      dish_id: i.dish_id,
      quantity: i.quantity,
      unit_price: i.unit_price,
    })),
    total: cart.total,
  });

  const db = getDb();
  db.prepare(
    `INSERT INTO order_confirmations
      (confirmation_id, user_id, cart_hash, restaurant_id, total, requires_high_value_confirm, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    confirmationId,
    user.id,
    cartHash,
    cart.restaurant_id,
    cart.total,
    cart.requires_high_value_confirm ? 1 : 0,
    now.toISOString(),
    expiresAt.toISOString()
  );

  const highValMsg = cart.requires_high_value_confirm
    ? ` Note: This order is ₹${cart.total} (above ₹${CONFIG.highValueThreshold}). To place it, the user must explicitly confirm again (pass confirm_high_value: true).`
    : '';

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    cart,
    requires_high_value_confirm: cart.requires_high_value_confirm,
    high_value_threshold: CONFIG.highValueThreshold,
    message: `Preview ready for ₹${cart.total} from ${cart.restaurant_name} (ETA ~${cart.eta_minutes} min). Ask the user to confirm before calling place_order.${highValMsg}`,
  };
}

export function placeOrder(
  user: UserProfile,
  confirmationId: string,
  options: { payment_method?: string; confirm_high_value?: boolean } = {}
): Order {
  if (!confirmationId || typeof confirmationId !== 'string' || !confirmationId.trim()) {
    throw new CommerceError(
      'Missing confirmation_id. You must call preview_order first and obtain a valid confirmation_id.',
      400,
      'CONFIRMATION_REQUIRED'
    );
  }

  return withTransaction(() => {
    const db = getDb();
    const conf = db
      .prepare('SELECT * FROM order_confirmations WHERE confirmation_id = ?')
      .get(confirmationId.trim()) as unknown as
      | {
          confirmation_id: string;
          user_id: string;
          cart_hash: string;
          restaurant_id: string;
          total: number;
          requires_high_value_confirm: number;
          expires_at: string;
          used_at: string | null;
        }
      | undefined;

    if (!conf || conf.user_id !== user.id) {
      throw new CommerceError(
        'Invalid confirmation_id. Call preview_order to generate a fresh confirmation for your cart.',
        403,
        'INVALID_CONFIRMATION'
      );
    }
    if (conf.used_at) {
      throw new CommerceError(
        'This confirmation_id has already been used. Call preview_order for a new order.',
        409,
        'CONFIRMATION_USED'
      );
    }
    if (new Date(conf.expires_at).getTime() <= Date.now()) {
      throw new CommerceError(
        'This confirmation_id has expired. Please call preview_order again.',
        410,
        'CONFIRMATION_EXPIRED'
      );
    }

    const cart = viewCart(user);
    if (cart.items.length === 0 || !cart.restaurant_id) {
      throw new CommerceError('Your cart is empty.', 400, 'EMPTY_CART');
    }

    const restRow = db
      .prepare('SELECT * FROM restaurants WHERE id = ?')
      .get(cart.restaurant_id) as unknown as DbRestaurantRow | undefined;
    if (!restRow || !restRow.is_open) {
      throw new CommerceError(
        `"${cart.restaurant_name || cart.restaurant_id}" is currently closed and cannot accept orders.`,
        422,
        'RESTAURANT_CLOSED'
      );
    }

    // Re-verify safety guardrails at commit time
    for (const item of cart.items) {
      const check = evaluateDishSafety(
        {
          id: item.dish_id,
          name: item.dish_name,
          veg_type: item.veg_type,
          jain_friendly: item.jain_friendly,
          allergens: item.allergens,
        },
        user
      );
      if (!check.allowed) {
        throw new CommerceError(
          `Order blocked: ${item.dish_name} violates your safety profile (${check.blocked_reasons.join(' ')}).`,
          422,
          check.code
        );
      }
    }

    // Verify cart hash hasn't changed since preview_order
    const currentHash = computeCartHash({
      user_id: user.id,
      restaurant_id: cart.restaurant_id,
      delivery_address: user.address,
      items: cart.items.map((i) => ({
        dish_id: i.dish_id,
        quantity: i.quantity,
        unit_price: i.unit_price,
      })),
      total: cart.total,
    });
    if (currentHash !== conf.cart_hash) {
      throw new CommerceError(
        'Cart or delivery address changed after preview_order. Call preview_order again to get an updated confirmation_id.',
        409,
        'CART_CHANGED_AFTER_PREVIEW'
      );
    }

    // High-value guardrail (> ₹2,000)
    if (cart.total > CONFIG.highValueThreshold && !options.confirm_high_value) {
      throw new CommerceError(
        `High-value guardrail: Order total ₹${cart.total} exceeds ₹${CONFIG.highValueThreshold}. Ask the user to confirm this high-value order again, then call place_order with confirm_high_value: true.`,
        422,
        'HIGH_VALUE_CONFIRMATION_REQUIRED',
        { total: cart.total, threshold: CONFIG.highValueThreshold }
      );
    }

    const now = new Date().toISOString();
    const orderId = `ORD_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const paymentMethod = options.payment_method?.trim() || 'UPI';

    // Consume confirmation_id atomically
    db.prepare('UPDATE order_confirmations SET used_at = ? WHERE confirmation_id = ?').run(
      now,
      conf.confirmation_id
    );

    db.prepare(
      `INSERT INTO orders
        (id, user_id, restaurant_id, restaurant_name, status, subtotal, taxes, delivery_fee, total, delivery_address, city, eta_minutes, payment_method, confirmation_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      orderId,
      user.id,
      cart.restaurant_id,
      cart.restaurant_name || restRow.name,
      cart.subtotal,
      cart.taxes,
      cart.delivery_fee,
      cart.total,
      user.address,
      user.city,
      cart.eta_minutes || 25,
      paymentMethod,
      conf.confirmation_id,
      now,
      now
    );

    const insertItem = db.prepare(
      `INSERT INTO order_items
        (order_id, dish_id, dish_name, veg_type, jain_friendly, spice_level, allergens_json, unit_price, quantity, line_total, added_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const item of cart.items) {
      insertItem.run(
        orderId,
        item.dish_id,
        item.dish_name,
        item.veg_type,
        item.jain_friendly ? 1 : 0,
        item.spice_level,
        JSON.stringify(item.allergens),
        item.unit_price,
        item.quantity,
        item.line_total,
        item.added_by
      );
    }

    db.prepare(
      'INSERT INTO order_events (order_id, status, note, timestamp) VALUES (?, ?, ?, ?)'
    ).run(orderId, 'PLACED', 'Order placed and sent to the restaurant.', now);

    // Clear cart after successful order
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);

    const placed = getOrderById(user, orderId);

    emitOrderUpdate({
      type: 'order_update',
      order_id: placed.id,
      user_id: user.id,
      status: 'PLACED',
      restaurant_name: placed.restaurant_name,
      note: 'Order placed and sent to the restaurant.',
      eta_minutes: placed.eta_minutes,
      timestamp: now,
    });

    return placed;
  });
}

function hydrateOrder(orderRow: {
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
  confirmation_id: string;
  created_at: string;
  updated_at: string;
}): Order {
  const db = getDb();
  const itemRows = db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC')
    .all(orderRow.id) as unknown as Array<{
    dish_id: string;
    dish_name: string;
    veg_type: VegType;
    jain_friendly: number;
    spice_level: number;
    allergens_json: string;
    unit_price: number;
    quantity: number;
    line_total: number;
    added_by: string | null;
  }>;

  const items: OrderItem[] = itemRows.map((r) => {
    let allergens: Allergen[] = [];
    try {
      allergens = JSON.parse(r.allergens_json);
    } catch {
      allergens = [];
    }
    return {
      dish_id: r.dish_id,
      dish_name: r.dish_name,
      veg_type: r.veg_type,
      jain_friendly: Boolean(r.jain_friendly),
      spice_level: r.spice_level,
      allergens,
      unit_price: r.unit_price,
      quantity: r.quantity,
      line_total: r.line_total,
      added_by: r.added_by,
    };
  });

  const events = db
    .prepare('SELECT status, note, timestamp FROM order_events WHERE order_id = ? ORDER BY id ASC')
    .all(orderRow.id) as unknown as OrderEvent[];

  return {
    ...orderRow,
    items,
    events,
  };
}

export function getOrderById(user: UserProfile, orderId: string): Order {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM orders WHERE UPPER(id) = UPPER(?) AND user_id = ?')
    .get(orderId.trim(), user.id) as unknown as Parameters<typeof hydrateOrder>[0] | undefined;

  if (!row) {
    throw new CommerceError(`Order "${orderId}" not found.`, 404, 'ORDER_NOT_FOUND');
  }
  return hydrateOrder(row);
}

export function listOrders(user: UserProfile, limit = 20): Order[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(user.id, limit) as unknown as Array<Parameters<typeof hydrateOrder>[0]>;
  return rows.map(hydrateOrder);
}

export function cancelOrder(user: UserProfile, orderId: string, reason?: string): Order {
  const order = getOrderById(user, orderId);
  if (order.status === 'CANCELLED') {
    throw new CommerceError('This order is already cancelled.', 409, 'ALREADY_CANCELLED');
  }
  if (order.status !== 'PLACED' && order.status !== 'ACCEPTED') {
    throw new CommerceError(
      `Cannot cancel order in status "${order.status}". Orders can only be cancelled while PLACED or ACCEPTED.`,
      422,
      'CANNOT_CANCEL_ORDER'
    );
  }

  const db = getDb();
  const now = new Date().toISOString();
  const note = reason?.trim() ? `Order cancelled: ${reason.trim()}` : 'Order cancelled by user.';

  withTransaction(() => {
    db.prepare('UPDATE orders SET status = ?, eta_minutes = 0, updated_at = ? WHERE id = ?').run(
      'CANCELLED',
      now,
      order.id
    );
    db.prepare(
      'INSERT INTO order_events (order_id, status, note, timestamp) VALUES (?, ?, ?, ?)'
    ).run(order.id, 'CANCELLED', note, now);
  });

  emitOrderUpdate({
    type: 'order_update',
    order_id: order.id,
    user_id: user.id,
    status: 'CANCELLED',
    restaurant_name: order.restaurant_name,
    note,
    eta_minutes: 0,
    timestamp: now,
  });

  return getOrderById(user, order.id);
}

export function getTimeOfDayRecommendations(user: UserProfile): {
  period: string;
  headline: string;
  usual_order: Order | null;
  suggestions: Array<DishWithSafety & { restaurant_city: string; cuisine: string; distance_km: number }>;
} {
  const hour = new Date().getHours();
  let period = 'lunch';
  let headline = 'Midday favorites near you';
  let cuisines: string[] = ['North Indian', 'South Indian', 'Biryani'];

  if (hour >= 5 && hour < 11) {
    period = 'breakfast';
    headline = 'Warm morning picks in ' + user.city;
    cuisines = ['South Indian', 'Healthy'];
  } else if (hour >= 11 && hour < 16) {
    period = 'lunch';
    headline = 'Quick lunch specials in ' + user.city;
    cuisines = ['Biryani', 'South Indian', 'North Indian'];
  } else if (hour >= 16 && hour < 19) {
    period = 'evening snack';
    headline = 'Chai-time snacks & desserts';
    cuisines = ['Street Food', 'Desserts'];
  } else {
    period = 'dinner';
    headline = 'Cozy dinner picks tonight';
    cuisines = ['North Indian', 'Biryani', 'Chinese'];
  }

  const pastOrders = listOrders(user, 5);
  const usual_order = pastOrders.find((o) => o.status === 'DELIVERED') || pastOrders[0] || null;

  const suggestions = findSafeDishes(user, {
    cuisine: cuisines[0],
    max_price: user.default_budget,
    limit: 4,
  });

  if (suggestions.length < 4) {
    const more = findSafeDishes(user, { max_price: user.default_budget, limit: 6 });
    const seen = new Set(suggestions.map((s) => s.id));
    for (const m of more) {
      if (!seen.has(m.id)) suggestions.push(m);
      if (suggestions.length >= 4) break;
    }
  }

  return { period, headline, usual_order, suggestions };
}

// ---------- Bonus: Group Orders ----------
export function createGroupOrder(user: UserProfile): GroupOrder {
  const db = getDb();
  const code = `TWG-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO group_orders (code, host_user_id, host_name, city, restaurant_id, status, created_at)
     VALUES (?, ?, ?, ?, NULL, 'OPEN', ?)`
  ).run(code, user.id, user.name, user.city, now);
  return getGroupOrder(code);
}

export function getGroupOrder(code: string): GroupOrder {
  const db = getDb();
  const group = db
    .prepare('SELECT * FROM group_orders WHERE UPPER(code) = UPPER(?)')
    .get(code.trim()) as unknown as
    | {
        code: string;
        host_user_id: string;
        host_name: string;
        city: string;
        restaurant_id: string | null;
        status: 'OPEN' | 'ORDERED' | 'CLOSED';
        created_at: string;
      }
    | undefined;

  if (!group) {
    throw new CommerceError(`Group order "${code}" not found.`, 404, 'GROUP_ORDER_NOT_FOUND');
  }

  let restaurant_name: string | null = null;
  if (group.restaurant_id) {
    const r = db
      .prepare('SELECT name FROM restaurants WHERE id = ?')
      .get(group.restaurant_id) as unknown as { name: string } | undefined;
    restaurant_name = r?.name || null;
  }

  const rows = db
    .prepare(
      `SELECT gi.id, gi.participant_name, gi.dish_id, gi.quantity, gi.created_at,
              d.name AS dish_name, d.veg_type, d.price AS unit_price
       FROM group_order_items gi
       JOIN dishes d ON d.id = gi.dish_id
       WHERE gi.group_code = ?
       ORDER BY gi.id ASC`
    )
    .all(group.code) as unknown as Array<{
    id: number;
    participant_name: string;
    dish_id: string;
    quantity: number;
    created_at: string;
    dish_name: string;
    veg_type: VegType;
    unit_price: number;
  }>;

  const items = rows.map((r) => ({
    ...r,
    line_total: r.unit_price * r.quantity,
  }));

  return {
    code: group.code,
    host_user_id: group.host_user_id,
    host_name: group.host_name,
    city: group.city,
    restaurant_id: group.restaurant_id,
    restaurant_name,
    status: group.status,
    items,
    total: items.reduce((s, i) => s + i.line_total, 0),
    created_at: group.created_at,
  };
}

export function addGroupOrderItem(
  code: string,
  participantName: string,
  dishId: string,
  quantity = 1
): GroupOrder {
  const db = getDb();
  const group = getGroupOrder(code);
  if (group.status !== 'OPEN') {
    throw new CommerceError('This group order is no longer open.', 409, 'GROUP_ORDER_CLOSED');
  }

  const dishRow = db
    .prepare('SELECT * FROM dishes WHERE UPPER(id) = UPPER(?)')
    .get(dishId.trim()) as unknown as DbDishRow | undefined;
  if (!dishRow) {
    throw new CommerceError(`Dish "${dishId}" not found.`, 404, 'DISH_NOT_FOUND');
  }
  const restRow = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(dishRow.restaurant_id) as unknown as DbRestaurantRow | undefined;
  if (!restRow || !restRow.is_open) {
    throw new CommerceError('This restaurant is currently closed.', 422, 'RESTAURANT_CLOSED');
  }

  if (group.restaurant_id && group.restaurant_id !== dishRow.restaurant_id) {
    throw new CommerceError(
      `This group order is locked to ${group.restaurant_name}. Please pick a dish from the same restaurant.`,
      409,
      'MULTI_RESTAURANT_GROUP'
    );
  }

  withTransaction(() => {
    if (!group.restaurant_id) {
      db.prepare('UPDATE group_orders SET restaurant_id = ? WHERE code = ?').run(
        dishRow.restaurant_id,
        group.code
      );
    }
    db.prepare(
      `INSERT INTO group_order_items (group_code, participant_name, dish_id, quantity, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(
      group.code,
      participantName.trim() || 'Guest',
      dishRow.id,
      Math.max(1, Math.min(20, Math.round(quantity))),
      new Date().toISOString()
    );
  });

  return getGroupOrder(group.code);
}
