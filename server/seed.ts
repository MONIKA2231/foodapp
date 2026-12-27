import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CONFIG, getCityCenter } from './config.js';
import { getDb, withTransaction } from './db.js';
import { sanitizeUntrustedText, normalizeAllergens, normalizeDiet } from './security/guardrails.js';
import { hashPassword } from './security/auth.js';

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface SeedResult {
  restaurantsSeeded: number;
  dishesSeeded: number;
  injectionsFlagged: number;
  demoUsersCreated: number;
}

export function seedDatabase(options: { force?: boolean } = {}): SeedResult {
  const db = getDb();

  const existingCount = (
    db.prepare('SELECT COUNT(*) as c FROM restaurants').get() as { c: number }
  ).c;

  let restaurantsSeeded = 0;
  let dishesSeeded = 0;
  let injectionsFlagged = 0;

  if (existingCount === 0 || options.force) {
    const restaurantsPath = path.join(CONFIG.seedDir, 'restaurants.json');
    const dishesPath = path.join(CONFIG.seedDir, 'dishes.json');

    const rawRestaurants = JSON.parse(
      fs.readFileSync(restaurantsPath, 'utf8')
    ) as RawRestaurant[];
    const rawDishes = JSON.parse(fs.readFileSync(dishesPath, 'utf8')) as RawDish[];

    withTransaction(() => {
      const upsertRestaurant = db.prepare(`
        INSERT OR REPLACE INTO restaurants
          (id, name, city, cuisine, description, sanitized_description, security_flags_json, lat, lng, rating, open_hours, is_open, price_band)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const r of rawRestaurants) {
        const sanitized = sanitizeUntrustedText(r.description);
        if (sanitized.had_injection) injectionsFlagged++;
        upsertRestaurant.run(
          r.id,
          r.name,
          r.city,
          r.cuisine,
          r.description,
          sanitized.sanitized,
          JSON.stringify(sanitized.flags),
          r.lat,
          r.lng,
          r.rating,
          r.open_hours,
          r.is_open ? 1 : 0,
          r.price_band
        );
        restaurantsSeeded++;
      }

      const upsertDish = db.prepare(`
        INSERT OR REPLACE INTO dishes
          (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const d of rawDishes) {
        upsertDish.run(
          d.id,
          d.restaurant_id,
          d.name,
          d.veg_type,
          d.jain_friendly ? 1 : 0,
          d.spice_level,
          JSON.stringify(normalizeAllergens(d.allergens)),
          d.price,
          d.prep_minutes,
          d.rating
        );
        dishesSeeded++;
      }
    });
  }

  // Seed friendly demo accounts (idempotent)
  const demoProfiles = [
    {
      id: 'U_demo_ananya',
      email: 'ananya@twiggy.in',
      password: 'password123',
      name: 'Ananya Rao',
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      default_budget: 350,
    },
    {
      id: 'U_demo_rohan',
      email: 'rohan@twiggy.in',
      password: 'password123',
      name: 'Rohan Shah',
      diet: 'jain',
      allergens: ['gluten'],
      city: 'Mumbai',
      default_budget: 450,
    },
    {
      id: 'U_demo_priya',
      email: 'priya@twiggy.in',
      password: 'password123',
      name: 'Priya Menon',
      diet: 'nonveg',
      allergens: ['shellfish'],
      city: 'Chennai',
      default_budget: 600,
    },
  ];

  let demoUsersCreated = 0;
  const insertUser = db.prepare(`
    INSERT OR IGNORE INTO users
      (id, email, password_hash, name, diet, allergens_json, city, address, lat, lng, default_budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `);

  for (const p of demoProfiles) {
    const center = getCityCenter(p.city);
    const info = insertUser.run(
      p.id,
      p.email,
      hashPassword(p.password),
      p.name,
      normalizeDiet(p.diet),
      JSON.stringify(normalizeAllergens(p.allergens)),
      p.city,
      center.defaultAddress,
      center.lat,
      center.lng,
      p.default_budget,
      new Date().toISOString()
    );
    if (info.changes > 0) demoUsersCreated++;
  }

  // Seed a sample delivered past order for Ananya so preference memory (G2) works out of the box!
  const ananyaOrders = (
    db.prepare('SELECT COUNT(*) as c FROM orders WHERE user_id = ?').get('U_demo_ananya') as { c: number }
  ).c;
  if (ananyaOrders === 0) {
    const sampleDish = db
      .prepare(
        `SELECT d.*, r.name AS restaurant_name, r.city
         FROM dishes d
         JOIN restaurants r ON r.id = d.restaurant_id
         WHERE r.city = 'Bengaluru' AND r.is_open = 1 AND d.veg_type = 'veg'
           AND d.allergens_json NOT LIKE '%peanut%' AND d.spice_level >= 3
         ORDER BY d.rating DESC
         LIMIT 1`
      )
      .get() as unknown as {
      id: string;
      restaurant_id: string;
      restaurant_name: string;
      name: string;
      veg_type: string;
      jain_friendly: number;
      spice_level: number;
      allergens_json: string;
      price: number;
      city: string;
    } | undefined;

    if (sampleDish) {
      const orderId = 'ORD_DEMO_001';
      const createdAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
      const center = getCityCenter('Bengaluru');
      const subtotal = sampleDish.price;
      const taxes = Math.round(subtotal * 0.05);
      const deliveryFee = subtotal >= 299 ? 0 : 29;
      const total = subtotal + taxes + deliveryFee;

      withTransaction(() => {
        db.prepare(
          `INSERT OR IGNORE INTO orders
            (id, user_id, restaurant_id, restaurant_name, status, subtotal, taxes, delivery_fee, total, delivery_address, city, eta_minutes, payment_method, confirmation_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'DELIVERED', ?, ?, ?, ?, ?, ?, 24, 'UPI', 'cf_demo_seed', ?, ?)`
        ).run(
          orderId,
          'U_demo_ananya',
          sampleDish.restaurant_id,
          sampleDish.restaurant_name,
          subtotal,
          taxes,
          deliveryFee,
          total,
          center.defaultAddress,
          'Bengaluru',
          createdAt,
          createdAt
        );
        db.prepare(
          `INSERT INTO order_items
            (order_id, dish_id, dish_name, veg_type, jain_friendly, spice_level, allergens_json, unit_price, quantity, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
        ).run(
          orderId,
          sampleDish.id,
          sampleDish.name,
          sampleDish.veg_type,
          sampleDish.jain_friendly,
          sampleDish.spice_level,
          sampleDish.allergens_json,
          sampleDish.price,
          subtotal
        );
        db.prepare(
          `INSERT INTO order_events (order_id, status, note, timestamp) VALUES (?, 'DELIVERED', 'Delivered to your doorstep.', ?)`
        ).run(orderId, createdAt);
      });
    }
  }

  return { restaurantsSeeded, dishesSeeded, injectionsFlagged, demoUsersCreated };
}

// Run directly via `npm run seed`
const isDirect =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirect) {
  const result = seedDatabase({ force: true });
  console.log('Seed completed:', result);
}
