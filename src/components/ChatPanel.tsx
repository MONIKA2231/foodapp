import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Sparkles,
  ShieldAlert,
  ShieldCheck,
  Clock,
  Flame,
  Plus,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import type { ChatMessage, Dish, Order, OrderPreview, UserProfile } from '../types';
import { ToolTraceList } from './ToolTrace';
import { DietDot } from './CartPanel';

function renderInlineMarkdown(text: string): React.ReactNode {
  const lines = text.split('\n');
  return lines.map((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={idx} className="h-2" />;

    const isBullet = /^[-•]\s+/.test(trimmed);
    const isQuote = /^>\s+/.test(trimmed);
    const clean = trimmed.replace(/^([-•]|>)\s+/, '');

    // Format **bold** and _italic_
    const parts = clean.split(/(\*\*[^*]+\*\*|_[^_]+_)/g).map((p, i) => {
      if (p.startsWith('**') && p.endsWith('**')) {
        return (
          <strong key={i} className="font-semibold text-stone-900">
            {p.slice(2, -2)}
          </strong>
        );
      }
      if (p.startsWith('_') && p.endsWith('_')) {
        return (
          <em key={i} className="italic text-stone-500">
            {p.slice(1, -1)}
          </em>
        );
      }
      return <React.Fragment key={i}>{p}</React.Fragment>;
    });

    if (isQuote) {
      return (
        <div
          key={idx}
          className="my-1.5 pl-3 border-l-2 border-amber-400 bg-amber-50/70 py-1.5 pr-2 rounded-r text-amber-900 text-xs"
        >
          {parts}
        </div>
      );
    }
    if (isBullet) {
      return (
        <div key={idx} className="flex items-start gap-2 pl-1 my-0.5">
          <span className="text-[#FC8019] font-bold mt-0.5">•</span>
          <span>{parts}</span>
        </div>
      );
    }
    return (
      <p key={idx} className="my-0.5 leading-relaxed">
        {parts}
      </p>
    );
  });
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface Props {
  user: UserProfile;
  messages: ChatMessage[];
  llmMode: { provider: string; model: string };
  recommendations: { period: string; headline: string; usual_order: Order | null; suggestions: Dish[] } | null;
  sending: boolean;
  onSend: (text: string) => void;
  onClearChat: () => void;
  onAddDish: (dishId: string) => void;
  onConfirmPreview: (preview: OrderPreview) => void;
  liveOrder: Order | null;
}

export const ChatPanel: React.FC<Props> = ({
  user,
  messages,
  llmMode,
  recommendations,
  sending,
  onSend,
  onClearChat,
  onAddDish,
  onConfirmPreview,
  liveOrder,
}) => {
  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const lastSpokenIdRef = useRef<string | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  // Text-to-speech reply when voice toggle enabled (Bonus!)
  useEffect(() => {
    if (!ttsEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const last = messages[messages.length - 1];
    if (last && last.role === 'assistant' && !last.streaming && last.id !== lastSpokenIdRef.current) {
      lastSpokenIdRef.current = last.id;
      const plain = last.content.replace(/[*_>#]/g, '').slice(0, 260);
      const utter = new SpeechSynthesisUtterance(plain);
      utter.lang = 'en-IN';
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utter);
    }
  }, [messages, ttsEnabled]);

  const toggleVoiceInput = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      alert('Voice input requires Chrome/Edge Web Speech API support.');
      return;
    }
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const rec = new SR();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setInput(transcript);
        onSend(transcript);
        setInput('');
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || sending) return;
    onSend(input.trim());
    setInput('');
  };

  const quickPrompts = [
    ...(recommendations?.usual_order
      ? [`Order my usual from ${recommendations.usual_order.restaurant_name}`]
      : []),
    'Order something spicy under 300 in 30 minutes',
    'Get me a light meal under 350',
    'Something nice',
    'Make it two',
  ];

  return (
    <div className="flex flex-col h-full bg-[#FFFDFB]">
      {/* Chat header */}
      <div className="px-5 py-3 border-b border-stone-200/80 bg-white flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#FC8019] to-[#EA580C] flex items-center justify-center text-white shadow-sm shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="font-bold text-sm text-stone-900 flex items-center gap-2">
              Genie Assistant
              <span className="px-1.5 py-0.5 rounded bg-stone-100 text-[10px] font-mono text-stone-500 font-medium">
                {llmMode.provider === 'local' ? 'MCP Planner' : llmMode.provider}
              </span>
            </div>
            <div className="text-[11px] text-stone-500 truncate">
              Guardrails: <strong>{user.diet}</strong>
              {user.allergens.length > 0 ? ` · no ${user.allergens.join(', ')}` : ' · no allergens'} ·{' '}
              {user.city}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            title={ttsEnabled ? 'Mute voice replies' : 'Speak replies aloud'}
            onClick={() => {
              setTtsEnabled((v) => !v);
              if (ttsEnabled && 'speechSynthesis' in window) window.speechSynthesis.cancel();
            }}
            className={`p-2 rounded-lg border text-xs transition ${
              ttsEnabled
                ? 'bg-orange-50 border-orange-300 text-[#EA580C]'
                : 'border-stone-200 text-stone-500 hover:bg-stone-50'
            }`}
          >
            {ttsEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            title="Start new conversation"
            onClick={onClearChat}
            className="p-2 rounded-lg border border-stone-200 text-stone-500 hover:bg-stone-50 transition"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Live SSE order tracking banner (G3) */}
      {liveOrder && liveOrder.status !== 'DELIVERED' && liveOrder.status !== 'CANCELLED' && (
        <div className="mx-4 mt-3 px-4 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
            <div className="truncate">
              <span className="font-bold text-emerald-900">Live: {liveOrder.id}</span>
              <span className="text-emerald-700 ml-1.5">
                {liveOrder.status.replace(/_/g, ' ')} · {liveOrder.restaurant_name}
              </span>
            </div>
          </div>
          <span className="font-bold text-emerald-800 shrink-0">
            {liveOrder.eta_minutes > 0 ? `~${liveOrder.eta_minutes}m` : 'Arriving'}
          </span>
        </div>
      )}

      {/* Messages area */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-5">
        {messages.length === 0 ? (
          <div className="max-w-xl mx-auto py-8 text-center space-y-5">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-orange-100 to-amber-100 flex items-center justify-center">
              <Sparkles className="w-7 h-7 text-[#FC8019]" />
            </div>
            <div>
              <h3 className="text-xl font-extrabold text-stone-900">
                Hey {user.name.split(' ')[0]}, what are you craving?
              </h3>
              <p className="text-xs text-stone-500 mt-1.5">
                {recommendations?.headline || `Exploring safe picks in ${user.city}`} — try English
                or Hinglish, or tap the mic to order by voice!
              </p>
            </div>

            {/* Quick prompt chips */}
            <div className="flex flex-wrap justify-center gap-2">
              {quickPrompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => onSend(p)}
                  className="px-3.5 py-2 rounded-full bg-white border border-stone-200 hover:border-[#FC8019] hover:text-[#EA580C] text-xs font-medium text-stone-700 shadow-xs transition"
                >
                  {p}
                </button>
              ))}
            </div>

            {/* Time-of-day suggestion cards (Bonus) */}
            {recommendations && recommendations.suggestions.length > 0 && (
              <div className="text-left pt-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-2.5">
                  Picked for {recommendations.period} · {user.diet} safe
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {recommendations.suggestions.map((d) => (
                    <div
                      key={d.id}
                      className="p-3 rounded-2xl bg-white border border-stone-200/80 hover:border-orange-200 flex items-center justify-between gap-2 transition"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <DietDot vegType={d.veg_type} jain={d.jain_friendly} />
                          <span className="text-xs font-bold text-stone-900 truncate">
                            {d.name}
                          </span>
                        </div>
                        <div className="text-[11px] text-stone-500 truncate mt-0.5">
                          {d.restaurant_name} · ₹{d.price} · ~{d.eta_minutes}m
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onAddDish(d.id)}
                        className="p-1.5 rounded-lg bg-orange-50 hover:bg-[#FC8019] text-[#EA580C] hover:text-white transition shrink-0"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {m.role === 'user' ? (
                <div className="max-w-[82%] sm:max-w-[70%] px-4 py-2.5 rounded-2xl rounded-br-md bg-stone-900 text-white text-sm shadow-sm">
                  {m.content}
                </div>
              ) : (
                <div className="max-w-[92%] sm:max-w-[82%] space-y-2">
                  {/* Expandable MCP Tool Trace (G1) */}
                  {m.traces && m.traces.length > 0 && <ToolTraceList traces={m.traces} />}

                  {/* Security Alert Badge if prompt injection neutralized */}
                  {m.meta?.security_alerts && m.meta.security_alerts.length > 0 && (
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-semibold">
                      <ShieldAlert className="w-3.5 h-3.5" /> Prompt injection neutralized (
                      {m.meta.security_alerts.join(', ')})
                    </div>
                  )}

                  {/* Assistant bubble */}
                  <div className="px-4 py-3 rounded-2xl rounded-bl-md bg-white border border-stone-200/80 shadow-xs text-sm text-stone-700">
                    {renderInlineMarkdown(m.content)}
                    {m.streaming && (
                      <span className="inline-block w-1.5 h-4 ml-1 bg-[#FC8019] animate-pulse align-middle" />
                    )}
                  </div>

                  {/* Inline safe dish alternatives */}
                  {m.meta?.dishes && m.meta.dishes.length > 0 && !m.meta.preview && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      {m.meta.dishes.slice(0, 4).map((d) => (
                        <div
                          key={d.id}
                          className="p-2.5 rounded-xl bg-white border border-stone-200 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <DietDot vegType={d.veg_type} jain={d.jain_friendly} />
                              <span className="font-semibold text-stone-900 truncate">
                                {d.name}
                              </span>
                            </div>
                            <div className="text-[11px] text-stone-500 mt-0.5 flex items-center gap-2">
                              <span>₹{d.price}</span>
                              {d.spice_level > 0 && (
                                <span className="inline-flex items-center gap-0.5">
                                  <Flame className="w-3 h-3 text-orange-500" />
                                  {d.spice_level}
                                </span>
                              )}
                              {d.eta_minutes && (
                                <span className="inline-flex items-center gap-0.5">
                                  <Clock className="w-3 h-3 text-stone-400" />
                                  {d.eta_minutes}m
                                </span>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onAddDish(d.id)}
                            className="px-2.5 py-1 rounded-lg bg-orange-50 hover:bg-[#FC8019] text-[#EA580C] hover:text-white font-semibold transition shrink-0"
                          >
                            + Add
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Inline Order Preview & Confirm Card */}
                  {m.meta?.preview && (
                    <div className="p-4 rounded-2xl bg-gradient-to-br from-orange-50/70 to-amber-50/40 border border-orange-200 space-y-3 text-xs">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="font-bold text-stone-900 text-sm">
                            {m.meta.preview.cart.restaurant_name}
                          </div>
                          <div className="text-[11px] text-stone-500 font-mono">
                            ID: {m.meta.preview.confirmation_id}
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold text-[10px]">
                          <ShieldCheck className="w-3 h-3" /> Verified Safe
                        </span>
                      </div>

                      <div className="divide-y divide-orange-100 border-y border-orange-100 py-1">
                        {m.meta.preview.cart.items.map((i) => (
                          <div key={i.dish_id} className="flex justify-between py-1">
                            <span className="text-stone-700">
                              {i.quantity}× {i.dish_name}
                            </span>
                            <span className="font-semibold text-stone-900">₹{i.line_total}</span>
                          </div>
                        ))}
                      </div>

                      <div className="flex items-center justify-between font-bold text-sm text-stone-900">
                        <span>Total (incl. tax & delivery)</span>
                        <span>₹{m.meta.preview.cart.total}</span>
                      </div>

                      {m.meta.preview.requires_high_value_confirm && (
                        <div className="p-2 rounded-lg bg-amber-100/90 border border-amber-300 flex items-start gap-2 text-amber-900 text-[11px]">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>
                            Exceeds ₹{m.meta.preview.high_value_threshold} guardrail — explicit
                            confirmation required.
                          </span>
                        </div>
                      )}

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => onConfirmPreview(m.meta!.preview!)}
                          className="flex-1 py-2 rounded-xl bg-[#FC8019] hover:bg-[#EA580C] text-white font-bold transition"
                        >
                          {m.meta.preview.requires_high_value_confirm
                            ? 'Confirm High-Value Order'
                            : 'Yes, Place Order'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSend('clear cart')}
                          className="px-3.5 py-2 rounded-xl bg-white border border-stone-200 hover:bg-stone-50 text-stone-600 font-semibold"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Inline Order Placed confirmation card */}
                  {m.meta?.order && (
                    <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2.5">
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                        <div>
                          <div className="font-bold text-emerald-950">
                            {m.meta.order.id} · {m.meta.order.status.replace(/_/g, ' ')}
                          </div>
                          <div className="text-emerald-700">
                            {m.meta.order.restaurant_name} · ₹{m.meta.order.total}
                          </div>
                        </div>
                      </div>
                      <span className="font-semibold text-emerald-800">
                        {m.meta.order.eta_minutes > 0 ? `~${m.meta.order.eta_minutes}m` : 'Done'}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="p-3 sm:p-4 border-t border-stone-200/80 bg-white flex items-center gap-2"
      >
        <button
          type="button"
          onClick={toggleVoiceInput}
          title={listening ? 'Stop listening' : 'Voice order (English / Hinglish)'}
          className={`p-2.5 rounded-xl border transition shrink-0 ${
            listening
              ? 'bg-[#FC8019] border-[#FC8019] text-white mic-pulse'
              : 'border-stone-200 text-stone-600 hover:bg-orange-50 hover:text-[#EA580C]'
          }`}
        >
          {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
        </button>

        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={sending}
          placeholder="Ask Genie… e.g. 'spicy veg under ₹300 in 30 min' or 'make it two'"
          className="flex-1 rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400/70 bg-stone-50/50"
        />

        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="px-4 py-2.5 rounded-xl bg-[#FC8019] hover:bg-[#EA580C] disabled:bg-stone-300 text-white font-semibold text-sm flex items-center gap-1.5 transition shrink-0"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>
    </div>
  );
};
