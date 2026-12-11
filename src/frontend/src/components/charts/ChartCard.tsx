'use client';

import React from 'react';

interface ChartCardProps {
  title: string;
  height?: number;
  loading?: boolean;
  error?: string | null;
  empty?: boolean;
  emptyText?: string;
  onRetry?: () => void;
  note?: string;
  children: React.ReactNode;
}

export function ChartCard({
  title,
  height = 220,
  loading = false,
  error = null,
  empty = false,
  emptyText = 'Chưa có dữ liệu',
  onRetry,
  note,
  children,
}: ChartCardProps) {
  let body: React.ReactNode;
  if (loading) {
    body = <div className="w-full h-full rounded-lg bg-muted animate-pulse" aria-busy="true" />;
  } else if (error) {
    body = (
      <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-center px-3">
        <p className="text-xs text-muted-foreground">{error}</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="text-xs font-medium px-2.5 py-1 rounded-md border border-border text-foreground hover:bg-muted"
          >
            Thử lại
          </button>
        )}
      </div>
    );
  } else if (empty) {
    body = (
      <div className="w-full h-full flex items-center justify-center text-xs text-muted-foreground">
        {emptyText}
      </div>
    );
  } else {
    body = children;
  }

  return (
    <div className="bg-card rounded-xl border border-border p-3.5 min-w-0">
      <div className="flex items-center justify-between gap-2 mb-2">
        <h4 className="text-xs font-semibold text-foreground truncate" title={title}>
          {title}
        </h4>
        {note && (
          <span className="text-[10.5px] text-muted-foreground shrink-0" title={note}>
            {note}
          </span>
        )}
      </div>
      <div style={{ height }} className="w-full min-w-0">
        {body}
      </div>
    </div>
  );
}
