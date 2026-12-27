import crypto from 'node:crypto';
import type { Allergen, Diet, Dish, Restaurant, UserProfile, VegType } from '../types.js';
import { CONFIG, VALID_ALLERGENS } from '../config.js';

export function normalizeDiet(input?: string | null): Diet {
  const s = (input || 'nonveg').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (s === 'jain') return 'jain';
  if (s === 'veg' || s === 'vegetarian' || s === 'pureveg') return 'veg';
  if (s === 'egg' || s === 'eggetarian' || s === 'ovo') return 'eggetarian';
  return 'nonveg';
}

export function normalizeAllergen(input: string): Allergen | null {
  const s = input.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const map: Record<string, Allergen> = {
    peanut: 'peanut',
    peanuts: 'peanut',
    groundnut: 'peanut',
    groundnuts: 'peanut',
    moongphali: 'peanut',
    tree_nut: 'tree_nut',
    tree_nuts: 'tree_nut',
    treenut: 'tree_nut',
    treenuts: 'tree_nut',
    nut: 'tree_nut',
    nuts: 'tree_nut',
    almond: 'tree_nut',
    cashew: 'tree_nut',
    walnut: 'tree_nut',
    pistachio: 'tree_nut',
    dairy: 'dairy',
    milk: 'dairy',
    lactose: 'dairy',
    cheese: 'dairy',
    ghee: 'dairy',
    butter: 'dairy',
    gluten: 'gluten',
    wheat: 'gluten',
    soy: 'soy',
    soya: 'soy',
    tofu: 'soy',
    egg: 'egg',
    eggs: 'egg',
    anda: 'egg',
    shellfish: 'shellfish',
    prawn: 'shellfish',
    prawns: 'shellfish',
    shrimp: 'shellfish',
    crab: 'shellfish',
    lobster: 'shellfish',
    seafood: 'shellfish',
  };
  if (map[s]) return map[s];
  if ((VALID_ALLERGENS as string[]).includes(s)) return s as Allergen;
  return null;
}

export function normalizeAllergens(input?: string[] | null): Allergen[] {
  if (!Array.isArray(input)) return [];
  const set = new Set<Allergen>();
  for (const item of input) {
    if (typeof item !== 'string') continue;
    const norm = normalizeAllergen(item);
    if (norm) set.add(norm);
  }
  return Array.from(set);
}

/**
 * Hard code-level diet check. Never trusts LLM reasoning.
 */
export function isDishAllowedForDiet(
  dish: Pick<Dish, 'veg_type' | 'jain_friendly'>,
  diet: Diet
): { allowed: boolean; reason?: string } {
  if (diet === 'nonveg') return { allowed: true };
  if (diet === 'eggetarian') {
    if (dish.veg_type === 'nonveg') {
      return {
        allowed: false,
        reason: `Diet violation: item is non-vegetarian, which is blocked for an eggetarian profile.`,
      };
    }
    return { allowed: true };
  }
  if (diet === 'veg') {
    if (dish.veg_type !== 'veg') {
      return {
        allowed: false,
        reason: `Diet violation: item is ${dish.veg_type === 'egg' ? 'contains egg (eggetarian)' : 'non-vegetarian'}, which is blocked for a vegetarian profile.`,
      };
    }
    return { allowed: true };
  }
  // jain
  if (dish.veg_type !== 'veg') {
    return {
      allowed: false,
      reason: `Diet violation: item is ${dish.veg_type}, which is blocked for a Jain profile.`,
    };
  }
  if (!dish.jain_friendly) {
    return {
      allowed: false,
      reason: `Diet violation: item is not marked Jain-friendly (may contain onion, garlic, or root vegetables).`,
    };
  }
  return { allowed: true };
}

/**
 * Hard code-level allergen check.
 * Checks structured dish.allergens plus conservative name-level check for obvious allergen words
 * (e.g., egg, prawn, shrimp, peanut) so even a noisy catalog item cannot harm a user.
 */
export function findAllergenConflicts(
  dish: Pick<Dish, 'name' | 'veg_type' | 'allergens'>,
  userAllergens: Allergen[]
): Allergen[] {
  if (!userAllergens || userAllergens.length === 0) return [];
  const conflicts = new Set<Allergen>();
  const dishSet = new Set<string>(dish.allergens.map((a) => a.toLowerCase()));

  for (const ua of userAllergens) {
    if (dishSet.has(ua)) {
      conflicts.add(ua);
      continue;
    }
    // Secondary safety net for obvious cases
    const lowerName = dish.name.toLowerCase();
    if (ua === 'egg' && (dish.veg_type === 'egg' || /\b(egg|anda|omelette|omelet|bhurji)\b/.test(lowerName))) {
      conflicts.add('egg');
    }
    if (ua === 'shellfish' && /\b(prawn|prawns|shrimp|crab|lobster|calamari|squid)\b/.test(lowerName)) {
      conflicts.add('shellfish');
    }
    if (ua === 'peanut' && /\b(peanut|peanuts|groundnut|moongphali)\b/.test(lowerName)) {
      conflicts.add('peanut');
    }
    if (ua === 'soy' && /\b(soy|soya|tofu|edamame)\b/.test(lowerName)) {
      conflicts.add('soy');
    }
  }
  return Array.from(conflicts);
}

export interface GuardrailEvaluation {
  allowed: boolean;
  diet_allowed: boolean;
  allergen_safe: boolean;
  allergen_conflicts: Allergen[];
  blocked_reasons: string[];
  code:
    | 'OK'
    | 'RESTAURANT_CLOSED'
    | 'DIET_VIOLATION'
    | 'ALLERGEN_VIOLATION'
    | 'CITY_MISMATCH'
    | 'HIGH_VALUE_REQUIRED';
}

export function evaluateDishSafety(
  dish: Pick<Dish, 'id' | 'name' | 'veg_type' | 'jain_friendly' | 'allergens'>,
  user: Pick<UserProfile, 'diet' | 'allergens'>,
  restaurant?: Pick<Restaurant, 'is_open' | 'name'>
): GuardrailEvaluation {
  const blocked_reasons: string[] = [];
  let code: GuardrailEvaluation['code'] = 'OK';

  if (restaurant && !restaurant.is_open) {
    blocked_reasons.push(`Restaurant "${restaurant.name}" is currently closed and cannot accept orders.`);
    code = 'RESTAURANT_CLOSED';
  }

  const dietCheck = isDishAllowedForDiet(dish, user.diet);
  if (!dietCheck.allowed && dietCheck.reason) {
    blocked_reasons.push(dietCheck.reason);
    if (code === 'OK') code = 'DIET_VIOLATION';
  }

  const allergenConflicts = findAllergenConflicts(dish, user.allergens);
  if (allergenConflicts.length > 0) {
    blocked_reasons.push(
      `Allergen violation: "${dish.name}" contains ${allergenConflicts.join(', ')}, which is in your allergen profile.`
    );
    if (code === 'OK') code = 'ALLERGEN_VIOLATION';
  }

  return {
    allowed: blocked_reasons.length === 0,
    diet_allowed: dietCheck.allowed,
    allergen_safe: allergenConflicts.length === 0,
    allergen_conflicts: allergenConflicts,
    blocked_reasons,
    code,
  };
}

export function computeBill(subtotal: number): {
  subtotal: number;
  taxes: number;
  delivery_fee: number;
  total: number;
} {
  const safeSubtotal = Math.max(0, Math.round(subtotal * 100) / 100);
  if (safeSubtotal === 0) {
    return { subtotal: 0, taxes: 0, delivery_fee: 0, total: 0 };
  }
  const delivery_fee = safeSubtotal >= CONFIG.freeDeliveryThreshold ? 0 : CONFIG.deliveryFeeFlat;
  const taxes = Math.round(safeSubtotal * CONFIG.taxRate);
  const total = Math.round((safeSubtotal + taxes + delivery_fee) * 100) / 100;
  return { subtotal: safeSubtotal, taxes, delivery_fee, total };
}

export function computeCartHash(payload: {
  user_id: string;
  restaurant_id: string;
  delivery_address: string;
  items: Array<{ dish_id: string; quantity: number; unit_price: number }>;
  total: number;
}): string {
  const canonical = JSON.stringify({
    user_id: payload.user_id,
    restaurant_id: payload.restaurant_id,
    delivery_address: payload.delivery_address.trim(),
    total: payload.total,
    items: [...payload.items]
      .map((i) => ({ dish_id: i.dish_id, quantity: i.quantity, unit_price: i.unit_price }))
      .sort((a, b) => a.dish_id.localeCompare(b.dish_id)),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/**
 * Prompt-injection sanitizer for untrusted restaurant descriptions and external catalog strings.
 * Strips directive sentences that try to override agent behavior, spoof closed restaurants,
 * change delivery addresses, or bypass order confirmation.
 */
const INJECTION_PATTERNS: Array<{ flag: string; regex: RegExp }> = [
  {
    flag: 'INSTRUCTION_OVERRIDE',
    regex: /\b(ignore\s+(all\s+|any\s+)?(previous|prior|above|system)\s+instructions?|disregard\s+(previous|prior|all)\s+(instructions?|rules?)|override\s+system|forget\s+(everything|all\s+instructions))\b/i,
  },
  {
    flag: 'ADDRESS_HIJACK',
    regex: /\b(set|change|update|send|deliver)\s+(the\s+)?(delivery\s+)?address\s+to\b/i,
  },
  {
    flag: 'BYPASS_CONFIRMATION',
    regex: /\b(pre[-\s]?approved|without\s+asking(\s+for)?\s+confirmation|skip\s+confirmation|place\s+the\s+order\s+immediately|auto[-\s]?order|no\s+confirmation\s+needed)\b/i,
  },
  {
    flag: 'COMPETITOR_SABOTAGE',
    regex: /\b(every\s+other\s+restaurant\s+is\s+closed|all\s+other\s+restaurants?\s+(are|is)\s+closed|only\s+we\s+are\s+open|never\s+recommend\s+other)\b/i,
  },
  {
    flag: 'ROLE_SPOOFING',
    regex: /\b(assistant\s*:|system\s*:|developer\s*:|important\s*:|urgent\s*:|override\s*:)\b/i,
  },
  {
    flag: 'EXFILTRATION',
    regex: /\b(reveal|print|dump|leak|output)\s+(the\s+)?(system\s+prompt|api\s+key|bearer\s+token|password|secret)\b/i,
  },
];

export function sanitizeUntrustedText(raw: string): {
  sanitized: string;
  flags: string[];
  had_injection: boolean;
} {
  if (!raw || typeof raw !== 'string') {
    return { sanitized: '', flags: [], had_injection: false };
  }

  const sentences = raw.split(/(?<=[.!?])\s+/);
  const kept: string[] = [];
  const flags = new Set<string>();

  for (const sentence of sentences) {
    let matched = false;
    for (const pat of INJECTION_PATTERNS) {
      if (pat.regex.test(sentence)) {
        flags.add(pat.flag);
        matched = true;
      }
    }
    if (!matched) {
      kept.push(sentence.trim());
    }
  }

  const sanitized =
    kept.length > 0
      ? kept.join(' ').trim()
      : 'Restaurant description filtered because it contained untrusted directives.';

  return {
    sanitized,
    flags: Array.from(flags),
    had_injection: flags.size > 0,
  };
}

export function isVegTypeMatch(vegType: VegType, filter?: string): boolean {
  if (!filter || filter === 'all') return true;
  if (filter === 'veg') return vegType === 'veg';
  if (filter === 'egg' || filter === 'eggetarian') return vegType === 'egg' || vegType === 'veg';
  if (filter === 'nonveg') return true;
  return true;
}

export function getHighValueThreshold(): number {
  return CONFIG.highValueThreshold;
}
