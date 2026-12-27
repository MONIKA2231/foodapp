import React, { useEffect, useState } from 'react';
import { Sparkles, ShieldCheck, ArrowRight, Loader2 } from 'lucide-react';
import { api, setStoredToken } from '../api';
import type { DemoUser, UserProfile } from '../types';

const ALLERGEN_OPTIONS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];

interface Props {
  onSuccess: (user: UserProfile) => void;
}

export const AuthModal: React.FC<Props> = ({ onSuccess }) => {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [demos, setDemos] = useState<DemoUser[]>([]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [diet, setDiet] = useState('veg');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [city, setCity] = useState('Bengaluru');
  const [budget, setBudget] = useState(400);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.demoUsers().then((d) => setDemos(d.demo_users)).catch(() => {});
  }, []);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleDemoLogin = async (d: DemoUser) => {
    setError('');
    setLoading(true);
    try {
      const res = await api.login(d.email, d.password);
      setStoredToken(res.token);
      onSuccess(res.user);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Demo login failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(email, password)
          : await api.signup({ email, password, name, diet, allergens, city, default_budget: budget });
      setStoredToken(res.token);
      onSuccess(res.user);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#FFF7ED] via-[#FFFDFB] to-[#FEF2F2] flex items-center justify-center p-4">
      <div className="w-full max-w-4xl grid md:grid-cols-2 rounded-3xl overflow-hidden bg-white shadow-xl border border-orange-100">
        {/* Left brand hero */}
        <div className="p-8 md:p-10 bg-gradient-to-br from-[#FC8019] to-[#EA580C] text-white flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/20 backdrop-blur text-xs font-semibold mb-6">
              <Sparkles className="w-3.5 h-3.5" /> MCP-Native AI Food Ordering
            </div>
            <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight leading-tight">
              Meet Twiggy Genie.
            </h1>
            <p className="mt-3 text-orange-50 text-sm leading-relaxed">
              Order across 120 restaurants and 3,000 dishes in 6 Indian cities using natural language
              or voice — protected by hard code-level guardrails on every cart and checkout.
            </p>

            <div className="mt-7 space-y-2.5 text-xs text-orange-50">
              {[
                'Zero allergen or diet violations — enforced in code, not just prompts',
                'Single-use confirmation IDs & double check above ₹2,000',
                'Prompt-injection sanitizer on untrusted restaurant descriptions',
                'Remote Streamable HTTP MCP server at /mcp',
              ].map((line) => (
                <div key={line} className="flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 shrink-0 text-white mt-0.5" />
                  <span>{line}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-white/20">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-orange-100 mb-3">
              One-Click Demo Profiles
            </p>
            <div className="space-y-2">
              {demos.map((d) => (
                <button
                  key={d.email}
                  type="button"
                  disabled={loading}
                  onClick={() => handleDemoLogin(d)}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 transition text-left text-xs backdrop-blur"
                >
                  <div>
                    <div className="font-bold text-white">{d.name}</div>
                    <div className="text-orange-100 text-[11px]">{d.label}</div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-white/90" />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right auth form */}
        <div className="p-8 md:p-10 flex flex-col justify-center">
          <div className="flex gap-1 p-1 rounded-xl bg-stone-100 mb-6 w-fit">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
                mode === 'login' ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500'
              }`}
            >
              Log in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError('');
              }}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
                mode === 'signup' ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500'
              }`}
            >
              Create account
            </button>
          </div>

          <h2 className="text-xl font-bold text-stone-900">
            {mode === 'login' ? 'Welcome back' : 'Set up your food profile'}
          </h2>
          <p className="text-xs text-stone-500 mt-1 mb-5">
            {mode === 'login'
              ? 'Sign in with your account or pick a demo profile on the left.'
              : 'Your diet, allergens, and budget are strictly enforced on every order.'}
          </p>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'signup' && (
              <div>
                <label className="text-xs font-semibold text-stone-700">Full Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="mt-1 w-full rounded-xl border border-stone-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400"
                />
              </div>
            )}

            <div>
              <label className="text-xs font-semibold text-stone-700">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1 w-full rounded-xl border border-stone-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-stone-700">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1 w-full rounded-xl border border-stone-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400"
              />
            </div>

            {mode === 'signup' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-stone-700">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm bg-white"
                    >
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-veg</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-stone-700">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm bg-white"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-semibold text-stone-700">
                    Allergens to strictly block
                  </label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {ALLERGEN_OPTIONS.map((a) => (
                      <button
                        key={a}
                        type="button"
                        onClick={() => toggleAllergen(a)}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                          allergens.includes(a)
                            ? 'bg-rose-50 border-rose-300 text-rose-700'
                            : 'bg-white border-stone-200 text-stone-600 hover:border-stone-300'
                        }`}
                      >
                        {a.replace('_', ' ')}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-xs font-semibold text-stone-700">
                    Default budget (₹)
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={10000}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-stone-200 px-3.5 py-2 text-sm"
                  />
                </div>
              </>
            )}

            {error && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-[#FC8019] hover:bg-[#EA580C] text-white font-semibold text-sm shadow-sm transition flex items-center justify-center gap-2"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {mode === 'login' ? 'Sign in to Genie' : 'Create account & start ordering'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
