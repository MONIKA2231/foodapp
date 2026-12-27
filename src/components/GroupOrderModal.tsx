import React, { useState } from 'react';
import { X, Users, Copy, Check, Plus, ShoppingCart } from 'lucide-react';
import { api } from '../api';
import type { GroupOrder } from '../types';

interface Props {
  onClose: () => void;
  onImported: () => void;
}

export const GroupOrderModal: React.FC<Props> = ({ onClose, onImported }) => {
  const [group, setGroup] = useState<GroupOrder | null>(null);
  const [joinCode, setJoinCode] = useState('');
  const [friendName, setFriendName] = useState('');
  const [dishId, setDishId] = useState('D0001');
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState('');

  const create = async () => {
    setMsg('');
    const g = await api.createGroup();
    setGroup(g);
  };

  const join = async () => {
    setMsg('');
    try {
      const g = await api.getGroup(joinCode.trim());
      setGroup(g);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Group not found');
    }
  };

  const addItem = async () => {
    if (!group) return;
    setMsg('');
    try {
      const g = await api.addGroupItem(group.code, friendName || 'Friend', dishId, 1);
      setGroup(g);
      setMsg(`Added ${dishId} for ${friendName || 'Friend'}!`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Failed to add');
    }
  };

  const importToCart = async () => {
    if (!group) return;
    setMsg('');
    try {
      const res = await api.importGroup(group.code);
      if (res.skipped.length > 0) {
        setMsg(`Imported safe items! Skipped: ${res.skipped.join('; ')}`);
      } else {
        setMsg('All group items imported into your cart!');
      }
      onImported();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Import failed');
    }
  };

  const copyLink = () => {
    if (!group) return;
    navigator.clipboard.writeText(`${window.location.origin}?group=${group.code}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl bg-white shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#FC8019]" />
            <h2 className="font-bold text-stone-900">Group Order (Share Link)</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-stone-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!group ? (
            <>
              <p className="text-xs text-stone-600">
                Start a shared order link so friends can add dishes. When you import into your cart,
                every dish still passes your safety guardrails!
              </p>
              <button
                onClick={create}
                className="w-full py-2.5 rounded-xl bg-[#FC8019] hover:bg-[#EA580C] text-white font-bold text-xs"
              >
                Create New Group Link
              </button>
              <div className="flex gap-2">
                <input
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value)}
                  placeholder="Or enter code (TWG-...)"
                  className="flex-1 rounded-xl border border-stone-200 px-3 py-2 text-xs"
                />
                <button
                  onClick={join}
                  className="px-4 py-2 rounded-xl border border-stone-200 hover:bg-stone-50 text-xs font-semibold"
                >
                  Load
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-between">
                <div>
                  <div className="text-[10px] uppercase font-bold text-orange-700">Share Code</div>
                  <div className="font-mono font-extrabold text-sm text-stone-900">{group.code}</div>
                </div>
                <button
                  onClick={copyLink}
                  className="px-3 py-1.5 rounded-lg bg-white border border-orange-200 text-xs font-semibold flex items-center gap-1"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy Link'}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <input
                  value={friendName}
                  onChange={(e) => setFriendName(e.target.value)}
                  placeholder="Friend name"
                  className="rounded-xl border border-stone-200 px-2.5 py-2 text-xs"
                />
                <input
                  value={dishId}
                  onChange={(e) => setDishId(e.target.value)}
                  placeholder="Dish ID"
                  className="rounded-xl border border-stone-200 px-2.5 py-2 text-xs font-mono"
                />
                <button
                  onClick={addItem}
                  className="rounded-xl bg-stone-900 text-white text-xs font-semibold flex items-center justify-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>

              <div className="max-h-40 overflow-y-auto divide-y divide-stone-100 border rounded-xl border-stone-200 px-3">
                {group.items.length === 0 ? (
                  <p className="py-4 text-center text-xs text-stone-400">No items added yet.</p>
                ) : (
                  group.items.map((item) => (
                    <div key={item.id} className="py-2 flex justify-between text-xs">
                      <span>
                        <strong>{item.participant_name}</strong>: {item.dish_name}
                      </span>
                      <span className="font-semibold">₹{item.line_total}</span>
                    </div>
                  ))
                )}
              </div>

              <button
                onClick={importToCart}
                disabled={group.items.length === 0}
                className="w-full py-2.5 rounded-xl bg-[#FC8019] hover:bg-[#EA580C] disabled:bg-stone-300 text-white font-bold text-xs flex items-center justify-center gap-1.5"
              >
                <ShoppingCart className="w-3.5 h-3.5" /> Import Safe Items to Cart (₹{group.total})
              </button>
            </div>
          )}

          {msg && (
            <div className="p-2.5 rounded-xl bg-stone-100 text-xs text-stone-700">{msg}</div>
          )}
        </div>
      </div>
    </div>
  );
};
