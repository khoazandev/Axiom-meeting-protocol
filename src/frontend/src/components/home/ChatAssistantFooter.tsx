'use client';

import { useState, useRef, useEffect } from 'react';
import { Send } from 'lucide-react';
import clsx from 'clsx';
import LottiePlayer from '@/components/LottiePlayer';
import animHiHola from '@/public/images/Hi Hola.json';
import { useLanguageStore } from '@/lib/store/useLanguageStore';
import { candidatePortalApi } from '@/lib/recruitment-api';

export function ChatAssistantFooter() {
  const { t } = useLanguageStore();
  const [messages, setMessages] = useState<{ role: string; content: string }[]>([]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const chatRef = useRef<HTMLDivElement>(null);

  const SUGGESTIONS = [t.landing.chatQuestion1, t.landing.chatQuestion2, t.landing.chatQuestion3];

  useEffect(() => {
    if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight;
  }, [messages, isTyping]);

  const handleSend = async (text: string) => {
    if (!text.trim() || isTyping) return;
    const userMsg = { role: 'user', content: text };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setIsTyping(true);

    try {
      const res = await candidatePortalApi.assistantChat({
        message: text,
        history: messages.map((m) => ({ role: m.role, content: m.content })),
      });
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res.reply || t.landing.chatDefaultReply,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: t.landing.chatDefaultReply,
        },
      ]);
    } finally {
      setIsTyping(false);
    }
  };

  return (
    <footer className="bg-background text-foreground pt-20 pb-10 border-t border-border transition-colors">
      <div className="container mx-auto px-6 max-w-3xl">
        {/* Clean Assistant Header */}
        <div className="flex flex-col sm:flex-row items-center gap-6 mb-8">
          <div className="w-28 h-28 shrink-0 flex items-center justify-center pointer-events-none">
            <LottiePlayer animationData={animHiHola} loop={true} className="w-32 h-32" />
          </div>
          <div className="text-center sm:text-left">
            <h2 className="text-3xl font-bold text-foreground tracking-tight">
              {t.landing.chatHello}
            </h2>
            <p className="text-sm text-muted-foreground mt-1">{t.landing.chatGreeting}</p>
          </div>
        </div>

        {/* Focused Suggestion Chips */}
        <div className="flex flex-wrap gap-2 mb-6">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => handleSend(s)}
              className="px-4 py-2 rounded-xl border border-border text-xs font-medium text-muted-foreground bg-card hover:text-foreground hover:border-foreground/30 transition-colors cursor-pointer"
            >
              {s}
            </button>
          ))}
        </div>

        {/* Chat Messages */}
        {messages.length > 0 && (
          <div
            ref={chatRef}
            className="bg-card rounded-2xl border border-border p-5 max-h-[300px] overflow-y-auto mb-5 flex flex-col gap-3"
          >
            {messages.map((msg, idx) => (
              <div
                key={idx}
                className={clsx(
                  'max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed',
                  msg.role === 'user'
                    ? 'bg-primary text-primary-foreground self-end rounded-br-sm'
                    : 'bg-muted text-foreground self-start rounded-bl-sm'
                )}
              >
                {msg.content}
              </div>
            ))}
            {isTyping && (
              <div className="bg-muted text-muted-foreground self-start rounded-2xl rounded-bl-sm px-4 py-3 flex gap-1.5 items-center">
                <div className="w-1.5 h-1.5 bg-muted-foreground/60 rounded-full animate-bounce" />
                <div
                  className="w-1.5 h-1.5 bg-muted-foreground/60 rounded-full animate-bounce"
                  style={{ animationDelay: '0.15s' }}
                />
                <div
                  className="w-1.5 h-1.5 bg-muted-foreground/60 rounded-full animate-bounce"
                  style={{ animationDelay: '0.3s' }}
                />
              </div>
            )}
          </div>
        )}

        {/* Chat Input */}
        <div className="relative mb-12">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend(input);
              }
            }}
            placeholder={t.landing.chatInputPlaceholder}
            rows={3}
            className="w-full pl-5 pr-14 py-3.5 rounded-2xl border border-border bg-card text-sm text-foreground resize-none focus:outline-hidden focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all placeholder:text-muted-foreground"
          />
          <button
            type="button"
            onClick={() => handleSend(input)}
            disabled={!input.trim()}
            aria-label="Gửi câu hỏi"
            className="absolute right-3.5 bottom-3.5 w-9 h-9 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground flex items-center justify-center transition-colors disabled:opacity-30 cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>

        {/* Minimal Footer Bar */}
        <div className="pt-6 border-t border-border flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>Axiom Digital Enterprise OS</span>
          <div className="flex items-center gap-5">
            <a href="/docs" className="hover:text-foreground transition-colors">
              {t.nav.docs}
            </a>
            <a href="/careers" className="hover:text-foreground transition-colors">
              Tuyển dụng
            </a>
            <a href="/login" className="hover:text-foreground transition-colors">
              {t.nav.login}
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
