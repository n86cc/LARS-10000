import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send, X } from 'lucide-react';
import type { ChatMessage } from '../types/game';

interface PlayerChatProps {
  messages: ChatMessage[];
  localClientId: string;
  onSendMessage: (text: string) => void;
  variant?: 'embedded' | 'drawer';
  isOpen?: boolean;
  onClose?: () => void;
}

const QUICK_PHRASES = [
  'Godt kast!',
  'Av for søren!',
  'Held og lykke!',
  'Pas på Lars!',
];

function formatTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat('da-DK', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export function PlayerChat({
  messages,
  localClientId,
  onSendMessage,
  variant = 'embedded',
  isOpen = true,
  onClose,
}: PlayerChatProps) {
  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, isOpen]);

  if (variant === 'drawer' && !isOpen) {
    return null;
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean) return;
    onSendMessage(clean);
    setDraft('');
  };

  const inner = (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-sky-800/50">
        <div className="flex items-center gap-2 text-sm font-display font-bold text-slate-900 dark:text-white">
          <MessageCircle className="w-4 h-4 text-sky-500" />
          <span>Spillerchat</span>
        </div>
        {variant === 'drawer' && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Luk chat"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-sky-200/70 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-sky-900/50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Message List */}
      <div
        className={`flex-1 overflow-y-auto px-3.5 py-3 space-y-2 ${
          variant === 'embedded' ? 'max-h-52' : 'min-h-[200px]'
        }`}
      >
        {messages.length === 0 ? (
          <p className="text-xs text-center text-slate-500 dark:text-sky-200/60 py-4">
            Ingen beskeder endnu. Skriv hej til de andre spillere!
          </p>
        ) : (
          messages.map((m) => {
            if (m.isSystem) {
              return (
                <div
                  key={m.id}
                  className="text-[11px] text-center text-slate-500 dark:text-sky-300/75 py-0.5"
                >
                  {m.text}
                </div>
              );
            }
            const isMine = m.senderClientId === localClientId;
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-baseline gap-1.5 px-1 mb-0.5 text-[10px] text-slate-500 dark:text-sky-200/65">
                  <span className="font-semibold">{isMine ? 'Dig' : m.senderName}</span>
                  <span>{formatTime(m.timestamp)}</span>
                </div>
                <div
                  className={`max-w-[85%] px-3 py-1.5 rounded-2xl text-xs sm:text-sm break-words ${
                    isMine
                      ? 'bg-sky-500 text-slate-950 font-medium rounded-br-sm'
                      : 'bg-slate-100 dark:bg-[#133561] text-slate-900 dark:text-white rounded-bl-sm'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Quick Reactions */}
      <div className="px-3 py-1.5 flex items-center gap-1.5 overflow-x-auto border-t border-slate-200/70 dark:border-sky-800/40">
        {QUICK_PHRASES.map((phrase) => (
          <button
            key={phrase}
            type="button"
            onClick={() => onSendMessage(phrase)}
            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-[#133561] dark:hover:bg-[#19457d] text-slate-700 dark:text-sky-100 whitespace-nowrap transition-colors cursor-pointer shrink-0"
          >
            {phrase}
          </button>
        ))}
      </div>

      {/* Input Bar */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 p-3 border-t border-slate-200 dark:border-sky-800/50 safe-pb"
      >
        <input
          type="text"
          maxLength={240}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Skriv en besked..."
          aria-label="Skriv en chatbesked"
          className="flex-1 min-w-0 px-3 py-2 rounded-xl text-sm bg-slate-50 dark:bg-[#081b34] border border-slate-200 dark:border-sky-800/70 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-400"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          aria-label="Send besked"
          className="w-10 h-10 rounded-xl flex items-center justify-center bg-sky-500 hover:bg-sky-400 text-slate-950 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );

  if (variant === 'embedded') {
    return (
      <div className="rounded-2xl bg-slate-50/70 dark:bg-[#081b34]/75 border border-slate-200 dark:border-sky-800/50 overflow-hidden">
        {inner}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-end sm:items-center justify-center sm:justify-end sm:p-4 bg-slate-950/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Spillerchat"
      onClick={onClose}
    >
      <div
        className="w-full sm:w-96 h-[70dvh] sm:h-[520px] rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#0d2749] border border-slate-200 dark:border-sky-800/60 shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {inner}
      </div>
    </div>
  );
}
