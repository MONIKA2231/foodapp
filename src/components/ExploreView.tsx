import React, { useEffect, useState } from 'react';
import {
  Search,
  Star,
  Clock,
  ShieldAlert,
  ArrowLeft,
  Flame,
  Plus,
  Ban,
} from 'lucide-react';
import { api } from '../api';
import type { Dish, Restaurant, UserProfile } from '../types';
import { DietDot } from './CartPanel';

const CUISINES = [
  'all',
  'South Indian',
  'North Indian',
  'Biryani',
  'Chinese',
  'Street Food',
  'Healthy',
  'Desserts',
  'Seafood',
];

interface Props {
  user: UserProfile;
  onAddDish: (dishId: string) => void;
}

export const ExploreView: React.FC<Props> = ({ user, onAddDish }) => {
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('all');
  const [maxEta, setMaxEta] = useState('');
  const [includeClosed, setIncludeClosed] = useState(false);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selected, setSelected] = useState<{ restaurant: Restaurant; dishes: Dish[] } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    api
      .restaurants({
        query: query || undefined,
        cuisine,
        city: user.city,
        max_eta: maxEta ? Number(maxEta) : undefined,
        include_closed: includeClosed,
        limit: 40,
      })
      .then((res) => setRestaurants(res.restaurants))
      .finally(() => setLoading(false));
  }, [query, cuisine, maxEta, includeClosed, user.city, user.diet, user.allergens]);

  const openMenu = async (id: string) => {
    setLoading(true);
    try {
      const data = await api.menu(id, false);
      setSelected(data);
    } finally {
      setLoading(false);
    }
  };

  if (selected) {
    const r = selected.restaurant;
    return (
      <div className="h-full overflow-y-auto p-5 space-y-5">
        <button
          onClick={() => setSelected(null)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-600 hover:text-[#EA580C]"
        >
          <ArrowLeft className="w-4 h-4" /> Back to restaurants
        </button>

        <div className="p-5 rounded-2xl bg-white border border-stone-200 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold text-stone-900">{r.name}</h2>
              <p className="text-xs text-stone-500 mt-0.5">
                {r.cuisine} · {r.city} · {r.open_hours}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {!r.is_open && (
                <span className="px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 text-xs font-bold">
                  CLOSED
                </span>
              )}
              <span className="px-2 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1">
                <Star className="w-3 h-3 fill-white" /> {r.rating}
              </span>
            </div>
          </div>

          <p className="text-xs text-stone-600">{r.sanitized_description}</p>

          {r.security_flags.length > 0 && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Untrusted prompt-injection text was stripped from this description (
                <strong>{r.security_flags.join(', ')}</strong>).
              </span>
            </div>
          )}

          <div className="flex items-center gap-4 pt-1 text-xs text-stone-500">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-[#FC8019]" /> ~{r.eta_minutes} min ({r.distance_km}{' '}
              km)
            </span>
            <span>{r.safe_dish_count} safe dishes for your profile</span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {selected.dishes.map((d) => {
            const blocked = d.diet_allowed === false || d.allergen_safe === false || !r.is_open;
            return (
              <div
                key={d.id}
                className={`p-3.5 rounded-2xl border flex items-start justify-between gap-3 transition ${
                  blocked
                    ? 'bg-stone-50 border-stone-200 opacity-75'
                    : 'bg-white border-stone-200 hover:border-orange-200'
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <DietDot vegType={d.veg_type} jain={d.jain_friendly} />
                    <span className="font-bold text-sm text-stone-900 truncate">{d.name}</span>
                    {d.jain_friendly && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                        Jain
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-xs text-stone-500">
                    <span className="font-bold text-stone-800">₹{d.price}</span>
                    <span className="inline-flex items-center gap-0.5">
                      <Flame className="w-3 h-3 text-orange-500" /> {d.spice_level}/5
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <Clock className="w-3 h-3" /> {d.eta_minutes}m
                    </span>
                    <span>★ {d.rating}</span>
                  </div>
                  {d.allergens.length > 0 && (
                    <div className="text-[10px] text-stone-400">
                      Allergens: {d.allergens.join(', ')}
                    </div>
                  )}
                  {d.blocked_reasons && d.blocked_reasons.length > 0 && (
                    <div className="text-[10px] text-rose-600 font-medium flex items-center gap-1">
                      <Ban className="w-3 h-3 shrink-0" /> {d.blocked_reasons[0]}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={!r.is_open}
                  onClick={() => onAddDish(d.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 flex items-center gap-1 transition ${
                    blocked
                      ? 'bg-stone-200 text-stone-600 hover:bg-rose-100 hover:text-rose-700'
                      : 'bg-orange-50 text-[#EA580C] hover:bg-[#FC8019] hover:text-white'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-5 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search restaurants or dishes in ${user.city}...`}
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-stone-200 bg-white text-sm"
          />
        </div>
        <select
          value={maxEta}
          onChange={(e) => setMaxEta(e.target.value)}
          className="px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs font-medium"
        >
          <option value="">Any ETA</option>
          <option value="25">Under 25 min</option>
          <option value="30">Under 30 min</option>
          <option value="40">Under 40 min</option>
        </select>
        <label className="flex items-center gap-1.5 text-xs text-stone-600 cursor-pointer">
          <input
            type="checkbox"
            checked={includeClosed}
            onChange={(e) => setIncludeClosed(e.target.checked)}
            className="accent-[#FC8019]"
          />
          Show closed
        </label>
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {CUISINES.map((c) => (
          <button
            key={c}
            onClick={() => setCuisine(c)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border transition ${
              cuisine === c
                ? 'bg-[#FC8019] border-[#FC8019] text-white'
                : 'bg-white border-stone-200 text-stone-600 hover:border-orange-200'
            }`}
          >
            {c === 'all' ? 'All cuisines' : c}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="text-center py-12 text-xs text-stone-400">Loading restaurants…</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {restaurants.map((r) => (
            <button
              key={r.id}
              onClick={() => openMenu(r.id)}
              className="text-left p-4 rounded-2xl bg-white border border-stone-200 hover:border-[#FC8019] hover:shadow-sm transition space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-stone-900 truncate flex items-center gap-2">
                    {r.name}
                    {r.security_flags.length > 0 && (
                      <span title="Prompt injection sanitized">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-stone-500">{r.cuisine}</div>
                </div>
                {r.is_open ? (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-0.5 shrink-0">
                    <Star className="w-2.5 h-2.5 fill-white" /> {r.rating}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold shrink-0">
                    CLOSED
                  </span>
                )}
              </div>

              <p className="text-[11px] text-stone-500 line-clamp-1">{r.sanitized_description}</p>

              <div className="flex items-center justify-between text-[11px] text-stone-600 pt-1 border-t border-stone-100">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-[#FC8019]" /> ~{r.eta_minutes} min
                </span>
                <span>from ₹{r.min_price}</span>
                <span className="text-emerald-700 font-semibold">{r.safe_dish_count} safe</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
