import React, { useEffect, useRef, useState } from 'react';
import { KeyRound, Lock, MessageSquare, Send, ShieldCheck, Trash2, X } from 'lucide-react';

interface ChatMessage {
  id: string;
  sender: string;
  text: string;
  createdAt: string;
}

interface MaskedKeys {
  gemini: string | null;
  elevenlabs: string | null;
  openai: string | null;
}

interface SecretChatModalProps {
  passcode: string;
  isAdmin: boolean;
  onKeysUpdated?: () => void;
  onClose: () => void;
}

const LOCAL_CHAT_KEY = 'vanicare_secret_chat_v1';

function getOrCreateGuestAlias(isAdmin: boolean): string {
  try {
    const existing = sessionStorage.getItem('vanicare_guest_alias');
    if (existing) return existing;
    const generated = isAdmin ? 'Admin' : `Guest-${Math.floor(1000 + Math.random() * 9000)}`;
    sessionStorage.setItem('vanicare_guest_alias', generated);
    return generated;
  } catch {
    return isAdmin ? 'Admin' : 'Guest';
  }
}

export const SecretChatModal: React.FC<SecretChatModalProps> = ({
  passcode,
  isAdmin,
  onKeysUpdated,
  onClose,
}) => {
  const [senderName, setSenderName] = useState<string>(() => getOrCreateGuestAlias(isAdmin));
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const raw = localStorage.getItem(LOCAL_CHAT_KEY);
      return raw ? (JSON.parse(raw) as ChatMessage[]) : [];
    } catch {
      return [];
    }
  });
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [showKeyManager, setShowKeyManager] = useState(false);
  const [maskedKeys, setMaskedKeys] = useState<MaskedKeys>({
    gemini: null,
    elevenlabs: null,
    openai: null,
  });
  const [removingKey, setRemovingKey] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const persistLocal = (list: ChatMessage[]) => {
    try {
      localStorage.setItem(LOCAL_CHAT_KEY, JSON.stringify(list.slice(-100)));
    } catch {
      // ignore storage errors
    }
  };

  const fetchMessages = async () => {
    try {
      const res = await fetch('/api/secret-chat', {
        headers: { 'x-secret-passcode': passcode },
      });
      if (!res.ok) return;
      const data = (await res.json()) as { messages?: ChatMessage[] };
      if (Array.isArray(data.messages)) {
        setMessages(data.messages);
        persistLocal(data.messages);
      }
    } catch {
      // Offline mode keeps local messages
    }
  };

  const fetchAdminKeys = async () => {
    if (!isAdmin) return;
    try {
      const res = await fetch('/api/secret-chat/keys', {
        headers: { 'x-secret-passcode': passcode },
      });
      if (!res.ok) return;
      const data = (await res.json()) as { keys?: MaskedKeys };
      if (data.keys) setMaskedKeys(data.keys);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    fetchMessages();
    if (isAdmin) fetchAdminKeys();
    const interval = window.setInterval(fetchMessages, 2500);
    return () => window.clearInterval(interval);
  }, [passcode, isAdmin]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanText = draft.trim();
    if (!cleanText || sending) return;

    const cleanSender = senderName.trim() || (isAdmin ? 'Admin' : 'Guest');
    try {
      sessionStorage.setItem('vanicare_guest_alias', cleanSender);
    } catch {
      // ignore
    }

    setSending(true);
    setDraft('');

    const optimistic: ChatMessage = {
      id: `local-${Date.now()}`,
      sender: cleanSender,
      text: cleanText,
      createdAt: new Date().toISOString(),
    };
    const optimisticList = [...messages, optimistic];
    setMessages(optimisticList);
    persistLocal(optimisticList);

    try {
      const res = await fetch('/api/secret-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode,
          sender: cleanSender,
          text: cleanText,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { messages?: ChatMessage[] };
        if (Array.isArray(data.messages)) {
          setMessages(data.messages);
          persistLocal(data.messages);
        }
      }
    } catch {
      // Optimistic local message already saved
    } finally {
      setSending(false);
    }
  };

  const handleDeleteMessage = async (id: string) => {
    if (!isAdmin) return;
    const nextLocal = messages.filter((m) => m.id !== id);
    setMessages(nextLocal);
    persistLocal(nextLocal);

    try {
      const res = await fetch(`/api/secret-chat/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-secret-passcode': passcode,
        },
        body: JSON.stringify({ passcode }),
      });
      if (res.ok) {
        const data = (await res.json()) as { messages?: ChatMessage[] };
        if (Array.isArray(data.messages)) {
          setMessages(data.messages);
          persistLocal(data.messages);
        }
      }
    } catch {
      // Offline deletion persisted locally
    }
  };

  const handleClearAll = async () => {
    if (!isAdmin) return;
    setMessages([]);
    persistLocal([]);
    try {
      await fetch('/api/secret-chat', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-secret-passcode': passcode,
        },
        body: JSON.stringify({ passcode }),
      });
    } catch {
      // ignore
    }
  };

  const handleRemoveApiKeys = async (targets: Array<'gemini' | 'elevenlabs' | 'openai'>) => {
    if (!isAdmin || removingKey) return;
    setRemovingKey(true);
    try {
      const res = await fetch('/api/config/clear', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-secret-passcode': passcode,
        },
        body: JSON.stringify({ passcode, targets }),
      });
      if (res.ok) {
        const data = (await res.json()) as { keys?: MaskedKeys };
        if (data.keys) setMaskedKeys(data.keys);
        onKeysUpdated?.();
      }
    } catch {
      // ignore
    } finally {
      setRemovingKey(false);
    }
  };

  const formatTime = (iso: string) => {
    try {
      return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Private Chat Room"
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
    >
      <div className="bg-slate-900 text-slate-100 border border-teal-500/40 rounded-3xl max-w-lg w-full h-[82vh] max-h-[680px] flex flex-col shadow-2xl overflow-hidden">
        {/* Top Bar */}
        <div className="px-4 py-3 bg-slate-950/80 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-teal-600/20 border border-teal-500/40 text-teal-300 flex items-center justify-center">
              <MessageSquare className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-white flex items-center gap-1.5">
                <span>Private Lounge</span>
                <Lock className="w-3.5 h-3.5 text-teal-400" />
                {isAdmin && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/40">
                    <ShieldCheck className="w-3 h-3" />
                    Admin
                  </span>
                )}
              </h2>
              <p className="text-[11px] text-slate-400">
                {isAdmin
                  ? 'Admin moderation • Delete messages & spam API keys'
                  : 'Anonymous chat • No sign-in required'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  const next = !showKeyManager;
                  setShowKeyManager(next);
                  if (next) fetchAdminKeys();
                }}
                className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1 transition ${
                  showKeyManager
                    ? 'bg-amber-500/30 border-amber-400 text-amber-200'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Keys</span>
              </button>
            )}
            {isAdmin && messages.length > 0 && (
              <button
                type="button"
                onClick={handleClearAll}
                className="px-2.5 py-1.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-300 text-xs font-bold flex items-center gap-1 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close private chat"
              className="p-2 rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Admin Spam API Key Cleanup Panel */}
        {isAdmin && showKeyManager && (
          <div className="px-4 py-3 bg-slate-950/90 border-b border-amber-500/30 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                Admin: Remove Spam API Keys
              </span>
              {(maskedKeys.gemini || maskedKeys.elevenlabs || maskedKeys.openai) && (
                <button
                  type="button"
                  disabled={removingKey}
                  onClick={() => handleRemoveApiKeys(['gemini', 'elevenlabs', 'openai'])}
                  className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white"
                >
                  Remove All Keys
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-1.5 text-xs">
              {(
                [
                  { id: 'gemini', label: 'Gemini Key', value: maskedKeys.gemini },
                  { id: 'elevenlabs', label: 'ElevenLabs Key', value: maskedKeys.elevenlabs },
                  { id: 'openai', label: 'OpenAI Key', value: maskedKeys.openai },
                ] as const
              ).map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-slate-300">{entry.label}:</span>
                    <span className="font-mono text-slate-400 truncate">
                      {entry.value || 'Not Set'}
                    </span>
                  </div>
                  {entry.value && (
                    <button
                      type="button"
                      disabled={removingKey}
                      onClick={() => handleRemoveApiKeys([entry.id])}
                      aria-label={`Remove ${entry.label}`}
                      className="px-2 py-1 rounded-lg bg-rose-600/20 hover:bg-rose-600/40 text-rose-300 font-bold text-[11px] flex items-center gap-1 shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Optional Alias Bar (No Sign-in) */}
        <div className="px-4 py-2 bg-slate-900/90 border-b border-slate-800 flex items-center gap-2">
          <span className="text-xs font-bold text-slate-400 shrink-0">Chatting as:</span>
          <input
            type="text"
            value={senderName}
            onChange={(e) => setSenderName(e.target.value)}
            maxLength={24}
            placeholder="Guest name..."
            className="flex-1 bg-slate-800 border border-slate-700 focus:border-teal-500 focus:outline-none rounded-lg px-2.5 py-1 text-xs font-semibold text-white"
          />
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 text-sm px-6">
              <MessageSquare className="w-8 h-8 mb-2 opacity-50" />
              <p className="font-semibold">No messages yet.</p>
              <p className="text-xs mt-1">Start chatting anonymously — no account needed.</p>
            </div>
          ) : (
            messages.map((msg) => {
              const isMine = msg.sender === (senderName.trim() || (isAdmin ? 'Admin' : 'Guest'));
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                >
                  <div className="flex items-center gap-2 mb-0.5 px-1">
                    <span className="text-[11px] font-bold text-teal-300">{msg.sender}</span>
                    <span className="text-[10px] text-slate-500">{formatTime(msg.createdAt)}</span>
                  </div>
                  <div className="flex items-center gap-1.5 max-w-[88%]">
                    {isAdmin && isMine && (
                      <button
                        type="button"
                        onClick={() => handleDeleteMessage(msg.id)}
                        aria-label={`Delete message from ${msg.sender}`}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-600/30 text-slate-400 hover:text-rose-300 transition shrink-0"
                        title="Delete message"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <div
                      className={`rounded-2xl px-3.5 py-2 text-sm leading-snug break-words ${
                        isMine
                          ? 'bg-teal-600 text-white rounded-br-sm'
                          : 'bg-slate-800 text-slate-100 border border-slate-700 rounded-bl-sm'
                      }`}
                    >
                      {msg.text}
                    </div>
                    {isAdmin && !isMine && (
                      <button
                        type="button"
                        onClick={() => handleDeleteMessage(msg.id)}
                        aria-label={`Delete message from ${msg.sender}`}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-600/30 text-slate-400 hover:text-rose-300 transition shrink-0"
                        title="Delete message"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {/* Input */}
        <form
          onSubmit={handleSend}
          className="p-3 bg-slate-950/80 border-t border-slate-800 flex items-center gap-2"
        >
          <input
            type="text"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Type a message..."
            className="flex-1 bg-slate-800 border border-slate-700 focus:border-teal-500 focus:outline-none rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            aria-label="Send message"
            className="px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white font-bold text-sm flex items-center gap-1.5 transition"
          >
            <Send className="w-4 h-4" />
            <span>Send</span>
          </button>
        </form>
      </div>
    </div>
  );
};
