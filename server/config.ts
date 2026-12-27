import path from 'node:path';
import dotenv from 'dotenv';
import type { Allergen } from './types.js';

dotenv.config();

export const CONFIG = {
  port: Number(process.env.PORT || 3001),
  dbPath: path.resolve(process.cwd(), process.env.DB_PATH || './data/twiggy.db'),
  seedDir: path.resolve(process.cwd(), './data/seed/twiggy_genie_v1'),
  orderSimIntervalMs: Number(process.env.ORDER_SIM_INTERVAL_MS || 12000),
  confirmationTtlMinutes: Number(process.env.CONFIRMATION_TTL_MINUTES || 10),
  sessionTtlDays: 30,
  highValueThreshold: 2000,
  taxRate: 0.05,
  deliveryFeeFlat: 29,
  freeDeliveryThreshold: 299,
  llmProvider: (process.env.LLM_PROVIDER || 'auto').toLowerCase(),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  groqApiKey: process.env.GROQ_API_KEY || '',
  groqModel: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
  openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
  openrouterModel: process.env.OPENROUTER_MODEL || 'google/gemini-2.0-flash-001',
};

export const VALID_ALLERGENS: Allergen[] = [
  'gluten',
  'tree_nut',
  'peanut',
  'soy',
  'dairy',
  'egg',
  'shellfish',
];

export const CITIES: Record<string, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: {
    lat: 12.968,
    lng: 77.5871,
    defaultAddress: '42 Church Street, Indiranagar, Bengaluru 560038',
  },
  Mumbai: {
    lat: 19.059,
    lng: 72.8782,
    defaultAddress: '14 Carter Road, Bandra West, Mumbai 400050',
  },
  Delhi: {
    lat: 28.6225,
    lng: 77.2146,
    defaultAddress: '18 Connaught Place, Inner Circle, New Delhi 110001',
  },
  Hyderabad: {
    lat: 17.3892,
    lng: 78.4804,
    defaultAddress: '27 Road No. 12, Banjara Hills, Hyderabad 500034',
  },
  Pune: {
    lat: 18.5116,
    lng: 73.8745,
    defaultAddress: '9 Lane 5, Koregaon Park, Pune 411001',
  },
  Chennai: {
    lat: 13.0689,
    lng: 80.2747,
    defaultAddress: '11 Khader Nawaz Khan Road, Nungambakkam, Chennai 600006',
  },
};

export function normalizeCity(input?: string): string {
  if (!input) return 'Bengaluru';
  const cleaned = input.trim().toLowerCase();
  const map: Record<string, string> = {
    bengaluru: 'Bengaluru',
    bangalore: 'Bengaluru',
    blr: 'Bengaluru',
    mumbai: 'Mumbai',
    bombay: 'Mumbai',
    bom: 'Mumbai',
    delhi: 'Delhi',
    'new delhi': 'Delhi',
    ncr: 'Delhi',
    hyderabad: 'Hyderabad',
    hyd: 'Hyderabad',
    pune: 'Pune',
    pnq: 'Pune',
    chennai: 'Chennai',
    madras: 'Chennai',
    maa: 'Chennai',
  };
  return map[cleaned] || Object.keys(CITIES).find((c) => c.toLowerCase() === cleaned) || 'Bengaluru';
}

export function getCityCenter(city: string): { lat: number; lng: number; defaultAddress: string } {
  return CITIES[normalizeCity(city)] || CITIES.Bengaluru;
}

export function getActiveLlmMode(): {
  provider: 'gemini' | 'openai' | 'groq' | 'openrouter' | 'local';
  model: string;
} {
  const pref = CONFIG.llmProvider;
  if (pref === 'local') return { provider: 'local', model: 'local-mcp-planner-v1' };
  if (pref === 'gemini' && CONFIG.geminiApiKey) {
    return { provider: 'gemini', model: CONFIG.geminiModel };
  }
  if (pref === 'openai' && CONFIG.openaiApiKey) {
    return { provider: 'openai', model: CONFIG.openaiModel };
  }
  if (pref === 'groq' && CONFIG.groqApiKey) {
    return { provider: 'groq', model: CONFIG.groqModel };
  }
  if (pref === 'openrouter' && CONFIG.openrouterApiKey) {
    return { provider: 'openrouter', model: CONFIG.openrouterModel };
  }
  if (pref === 'auto') {
    if (CONFIG.geminiApiKey) return { provider: 'gemini', model: CONFIG.geminiModel };
    if (CONFIG.groqApiKey) return { provider: 'groq', model: CONFIG.groqModel };
    if (CONFIG.openrouterApiKey) return { provider: 'openrouter', model: CONFIG.openrouterModel };
    if (CONFIG.openaiApiKey) return { provider: 'openai', model: CONFIG.openaiModel };
  }
  return { provider: 'local', model: 'local-mcp-planner-v1' };
}
