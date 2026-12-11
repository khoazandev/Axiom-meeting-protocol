'use client';

import React from 'react';

/**
 * Standardized compact action control classes for uniform h-8 toolbars across all workspace tabs.
 */
export const TAB_ACTION_PRIMARY =
  'h-8 px-3 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-2xs transition-all cursor-pointer shrink-0 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed max-w-full';

export const TAB_ACTION_SECONDARY =
  'h-8 px-2.5 rounded-lg bg-card hover:bg-muted text-foreground border border-border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed max-w-full';

export const TAB_ACTION_ICON =
  'h-8 w-8 rounded-lg bg-card hover:bg-muted text-muted-foreground hover:text-foreground border border-border inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed';

export const TAB_ACTION_INPUT =
  'h-8 pl-8 pr-2.5 rounded-lg bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all max-w-full';

export const TAB_ACTION_SELECT =
  'h-8 px-2.5 rounded-lg bg-card border border-border text-xs font-medium text-foreground cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all max-w-full';

export const TAB_SEGMENT_WRAP =
  'h-8 p-0.5 rounded-lg bg-card border border-border inline-flex items-center gap-0.5 shrink-0 max-w-full overflow-x-auto scrollbar-none';

export const TAB_SEGMENT_ITEM_ACTIVE =
  'h-full px-2.5 rounded-[6px] bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap';

export const TAB_SEGMENT_ITEM_IDLE =
  'h-full px-2.5 rounded-[6px] text-muted-foreground hover:text-foreground hover:bg-muted/70 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap';

export interface TabPageHeaderProps {
  title: string;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  leading?: React.ReactNode;
  actions?: React.ReactNode;
  bottomBar?: React.ReactNode;
  className?: string;
}

/**
 * Unified, compact, theme-synced header frame for every workspace tab.
 * Visually elevated from page content with a subtle primary tint and accent edge.
 */
export function TabPageHeader({
  title,
  subtitle,
  badge,
  leading,
  actions,
  bottomBar,
  className = '',
}: TabPageHeaderProps) {
  return (
    <section
      className={`rounded-xl border border-primary/25 border-l-4 border-l-primary bg-[color-mix(in_srgb,var(--core-primary)_8%,var(--core-surface))] px-3.5 sm:px-4 py-2.5 sm:py-3 shadow-2xs transition-colors ${className}`}
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {leading && <div className="shrink-0">{leading}</div>}
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm sm:text-base font-bold tracking-tight text-foreground truncate">
                {title}
              </h1>
              {badge}
            </div>
            {subtitle && (
              <div className="text-[11px] sm:text-xs text-muted-foreground mt-0.5 tabular-nums truncate">
                {subtitle}
              </div>
            )}
          </div>
        </div>

        {actions && (
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">{actions}</div>
        )}
      </div>

      {bottomBar && (
        <div className="mt-2.5 pt-2.5 border-t border-primary/15 min-w-0 max-w-full">
          {bottomBar}
        </div>
      )}
    </section>
  );
}
