'use client';

import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AXIS_TICK, CHART_COLORS, CHART_PALETTE, TOOLTIP_STYLE } from './chartTheme';

export interface BarSeries {
  key: string;
  label: string;
  color?: string;
}

interface BarListChartProps {
  data: Array<Record<string, string | number>>;
  /** Field used for the category label. */
  categoryKey?: string;
  series: BarSeries[];
  layout?: 'horizontal' | 'vertical';
  stacked?: boolean;
  /** Colour each bar of a single series by its category index. */
  colorByCategory?: boolean;
  ariaLabel: string;
}

export default function BarListChart({
  data,
  categoryKey = 'name',
  series,
  layout = 'horizontal',
  stacked = false,
  colorByCategory = false,
  ariaLabel,
}: BarListChartProps) {
  const vertical = layout === 'vertical';
  return (
    <div role="img" aria-label={ariaLabel} className="w-full h-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout={vertical ? 'vertical' : 'horizontal'}>
          <CartesianGrid stroke={CHART_COLORS.grid} strokeDasharray="3 3" vertical={!vertical} />
          {vertical ? (
            <>
              <XAxis type="number" tick={AXIS_TICK} allowDecimals={false} />
              <YAxis type="category" dataKey={categoryKey} tick={AXIS_TICK} width={90} />
            </>
          ) : (
            <>
              <XAxis dataKey={categoryKey} tick={AXIS_TICK} />
              <YAxis tick={AXIS_TICK} allowDecimals={false} width={32} />
            </>
          )}
          <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: 'var(--muted)', opacity: 0.4 }} />
          {series.length > 1 && <Legend iconSize={8} wrapperStyle={{ fontSize: 11 }} />}
          {series.map((s, si) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              stackId={stacked ? 'a' : undefined}
              fill={s.color ?? CHART_PALETTE[si % CHART_PALETTE.length]}
              radius={stacked ? 0 : 3}
              maxBarSize={28}
            >
              {colorByCategory &&
                data.map((_, i) => <Cell key={i} fill={CHART_PALETTE[i % CHART_PALETTE.length]} />)}
            </Bar>
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
