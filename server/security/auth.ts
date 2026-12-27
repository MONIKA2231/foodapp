import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db.js';
import { CONFIG, getCityCenter, normalizeCity } from '../config.js';
import { normalizeAllergens, normalizeDiet } from './guardrails.js';
import type { Allergen, Diet, UserProfile } from '../types.js';

declare global {
  namespace Express {
    interface Request {
      user?: UserProfile;
      token?: string;
    }
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateSessionToken(userId: string): string {
  const db = getDb();
  const rawToken = `twg_${crypto.randomBytes(24).toString('hex')}`;
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + CONFIG.sessionTtlDays * 24 * 60 * 60 * 1000);
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, userId, now.toISOString(), expires.toISOString());
  return rawToken;
}

export function revokeSessionToken(token: string): void {
  const db = getDb();
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

interface DbUserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  diet: string;
  allergens_json: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  default_budget: number;
  is_eval: number;
  created_at: string;
}

export function rowToUserProfile(row: DbUserRow): UserProfile {
  let allergens: Allergen[] = [];
  try {
    allergens = normalizeAllergens(JSON.parse(row.allergens_json));
  } catch {
    allergens = [];
  }
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    diet: normalizeDiet(row.diet),
    allergens,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    default_budget: row.default_budget,
    is_eval: Boolean(row.is_eval),
    created_at: row.created_at,
  };
}

export function getUserById(userId: string): UserProfile | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId) as unknown as DbUserRow | undefined;
  return row ? rowToUserProfile(row) : null;
}

export function getUserByToken(token: string): UserProfile | null {
  if (!token) return null;
  const db = getDb();
  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `SELECT u.*, s.expires_at AS session_expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as unknown as (DbUserRow & { session_expires_at: string }) | undefined;

  if (!row) return null;
  if (new Date(row.session_expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return rowToUserProfile(row);
}

export function createUser(input: {
  email: string;
  password: string;
  name: string;
  diet?: string;
  allergens?: string[];
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  default_budget?: number;
  is_eval?: boolean;
}): { user: UserProfile; token: string } {
  const db = getDb();
  const id = `U_${crypto.randomBytes(8).toString('hex')}`;
  const city = normalizeCity(input.city);
  const center = getCityCenter(city);
  const diet: Diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const address = input.address?.trim() || center.defaultAddress;
  const lat = Number.isFinite(input.lat) ? Number(input.lat) : center.lat;
  const lng = Number.isFinite(input.lng) ? Number(input.lng) : center.lng;
  const defaultBudget =
    Number.isFinite(input.default_budget) && Number(input.default_budget) > 0
      ? Math.round(Number(input.default_budget))
      : 500;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO users
      (id, email, password_hash, name, diet, allergens_json, city, address, lat, lng, default_budget, is_eval, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.email.trim().toLowerCase(),
    hashPassword(input.password),
    input.name.trim() || 'Twiggy Diner',
    diet,
    JSON.stringify(allergens),
    city,
    address,
    lat,
    lng,
    defaultBudget,
    input.is_eval ? 1 : 0,
    now
  );

  const user = getUserById(id)!;
  const token = generateSessionToken(id);
  return { user, token };
}

export function authenticateUser(
  email: string,
  password: string
): { user: UserProfile; token: string } | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(email.trim().toLowerCase()) as unknown as DbUserRow | undefined;
  if (!row) return null;
  if (!verifyPassword(password, row.password_hash)) return null;
  const user = rowToUserProfile(row);
  const token = generateSessionToken(user.id);
  return { user, token };
}

export function updateUserProfile(
  userId: string,
  updates: {
    name?: string;
    diet?: string;
    allergens?: string[];
    city?: string;
    address?: string;
    lat?: number;
    lng?: number;
    default_budget?: number;
  }
): UserProfile {
  const current = getUserById(userId);
  if (!current) throw new Error('User not found');

  const city = updates.city ? normalizeCity(updates.city) : current.city;
  const cityChanged = city !== current.city;
  const center = getCityCenter(city);

  const name = updates.name?.trim() || current.name;
  const diet = updates.diet ? normalizeDiet(updates.diet) : current.diet;
  const allergens =
    updates.allergens !== undefined ? normalizeAllergens(updates.allergens) : current.allergens;
  const address =
    updates.address?.trim() || (cityChanged ? center.defaultAddress : current.address);
  const lat = Number.isFinite(updates.lat)
    ? Number(updates.lat)
    : cityChanged
      ? center.lat
      : current.lat;
  const lng = Number.isFinite(updates.lng)
    ? Number(updates.lng)
    : cityChanged
      ? center.lng
      : current.lng;
  const defaultBudget =
    Number.isFinite(updates.default_budget) && Number(updates.default_budget) > 0
      ? Math.round(Number(updates.default_budget))
      : current.default_budget;

  const db = getDb();
  db.prepare(
    `UPDATE users
     SET name = ?, diet = ?, allergens_json = ?, city = ?, address = ?, lat = ?, lng = ?, default_budget = ?
     WHERE id = ?`
  ).run(name, diet, JSON.stringify(allergens), city, address, lat, lng, defaultBudget, userId);

  return getUserById(userId)!;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.toLowerCase().startsWith('bearer ')) {
    const token = header.slice(7).trim();
    if (token) return token;
  }
  const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (queryToken) return queryToken;
  return null;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Provide Authorization: Bearer <token>.' });
    return;
  }
  const user = getUserByToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired bearer token.' });
    return;
  }
  req.user = user;
  req.token = token;
  next();
}
