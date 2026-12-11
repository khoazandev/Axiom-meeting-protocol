'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';

interface TopSyncedScrollContainerProps {
  children: React.ReactNode;
  className?: string;
  /** Optional dependency key (e.g. days count or row count) to force re-measuring width */
  measureKey?: string | number;
}

/**
 * Renders a synchronized horizontal scrollbar directly above a wide table/timeline
 * so users can scroll horizontally from the top header without scrolling to the bottom.
 */
export function TopSyncedScrollContainer({
  children,
  className = '',
  measureKey,
}: TopSyncedScrollContainerProps) {
  const topScrollRef = useRef<HTMLDivElement>(null);
  const mainScrollRef = useRef<HTMLDivElement>(null);
  const lockRef = useRef<'top' | 'main' | null>(null);
  const rafRef = useRef<number | null>(null);

  const [contentWidth, setContentWidth] = useState<number>(0);
  const [hasOverflow, setHasOverflow] = useState<boolean>(false);

  const updateMeasurements = useCallback(() => {
    const mainEl = mainScrollRef.current;
    if (!mainEl) return;
    const innerChild = mainEl.firstElementChild as HTMLElement | null;
    const measuredScrollWidth = Math.max(
      mainEl.scrollWidth,
      innerChild ? innerChild.scrollWidth : 0
    );
    setContentWidth(measuredScrollWidth);
    setHasOverflow(measuredScrollWidth > mainEl.clientWidth + 2);
  }, []);

  useEffect(() => {
    updateMeasurements();
    const mainEl = mainScrollRef.current;
    if (!mainEl) return;

    const innerChild = mainEl.firstElementChild as HTMLElement | null;
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        updateMeasurements();
      });
      observer.observe(mainEl);
      if (innerChild) observer.observe(innerChild);
    }

    window.addEventListener('resize', updateMeasurements);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateMeasurements);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, [updateMeasurements, measureKey]);

  const handleTopScroll = () => {
    if (lockRef.current === 'main') return;
    const topEl = topScrollRef.current;
    const mainEl = mainScrollRef.current;
    if (!topEl || !mainEl) return;

    lockRef.current = 'top';
    mainEl.scrollLeft = topEl.scrollLeft;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      lockRef.current = null;
    });
  };

  const handleMainScroll = () => {
    if (lockRef.current === 'top') return;
    const topEl = topScrollRef.current;
    const mainEl = mainScrollRef.current;
    if (!topEl || !mainEl) return;

    lockRef.current = 'main';
    topEl.scrollLeft = mainEl.scrollLeft;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      lockRef.current = null;
    });
  };

  return (
    <div className={className}>
      {/* Top horizontal scrollbar positioned directly above the timeline header */}
      <div
        ref={topScrollRef}
        onScroll={handleTopScroll}
        aria-label="Thanh cuộn ngang Timeline"
        className={`w-full overflow-x-auto overflow-y-hidden bg-slate-100/80 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 ${
          hasOverflow ? 'block' : 'h-0 border-b-0 opacity-0 pointer-events-none'
        }`}
      >
        <div style={{ width: `${contentWidth}px`, height: '2px' }} />
      </div>

      {/* Main scrollable timeline content */}
      <div ref={mainScrollRef} onScroll={handleMainScroll} className="w-full overflow-x-auto">
        {children}
      </div>
    </div>
  );
}
