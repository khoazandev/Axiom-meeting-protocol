'use client';

import React, { useCallback, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Pause, Play } from 'lucide-react';
import type { LottieHandle } from 'lottie-react';

const LottieComponent = dynamic(
  () =>
    import('lottie-react').then((mod) => {
      const typedMod = mod as unknown as {
        Lottie?: React.ComponentType<Record<string, unknown>>;
        default?: React.ComponentType<Record<string, unknown>>;
      };
      const Component = typedMod.Lottie || typedMod.default || mod;
      return { default: Component as React.ComponentType<Record<string, unknown>> };
    }),
  { ssr: false }
);

export interface LottiePlayerProps {
  animationData?: unknown;
  src?: unknown;
  loop?: boolean | number;
  autoplay?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

export default function LottiePlayer({
  animationData,
  src,
  loop = true,
  autoplay = true,
  className,
  style,
}: LottiePlayerProps) {
  const animSrc = src || animationData;
  const lottieRef = useRef<LottieHandle | null>(null);
  const [isPaused, setIsPaused] = useState(!autoplay);

  const handleReady = useCallback(() => {
    if (!autoplay) return;
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      setIsPaused(true);
      return;
    }
    lottieRef.current?.play();
    setIsPaused(false);
  }, [autoplay]);

  const subscriptions = useMemo(() => ({ ready: handleReady }), [handleReady]);

  const handleTogglePlay = useCallback(() => {
    const handle = lottieRef.current;
    if (!handle) return;
    if (isPaused) {
      handle.play();
      setIsPaused(false);
    } else {
      handle.pause();
      setIsPaused(true);
    }
  }, [isPaused]);

  if (!animSrc) return null;

  return (
    <div className={`relative group/lottie ${className || ''}`} style={style}>
      <LottieComponent
        src={animSrc}
        loop={loop}
        autoplay={false}
        lottieRef={lottieRef}
        subscriptions={subscriptions}
        className="w-full h-full"
      />
      <button
        type="button"
        onClick={handleTogglePlay}
        aria-label={isPaused ? 'Phát hoạt ảnh' : 'Tạm dừng hoạt ảnh'}
        aria-pressed={isPaused}
        title={isPaused ? 'Phát hoạt ảnh' : 'Tạm dừng hoạt ảnh'}
        className="absolute bottom-1.5 right-1.5 z-20 w-6 h-6 rounded-full bg-card/85 backdrop-blur-xs border border-border text-muted-foreground hover:text-foreground flex items-center justify-center opacity-0 group-hover/lottie:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
      >
        {isPaused ? <Play size={11} /> : <Pause size={11} />}
      </button>
    </div>
  );
}
