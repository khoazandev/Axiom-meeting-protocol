'use client';

import React from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AXIS_TICK, CHART_COLORS, CHART_PALETTE, TOOLTIP_STYLE } from './chartTheme';

export interface TrendSeries {
  key: string;
  label: string;
  color?: string;
  dashed?: boolean;
}

interface TrendChartProps {
  data: Array<Record<string, string | number>>;
  xKey?: string;
  series: TrendSeries[];
  ariaLabel: string;
}

export default function TrendChart({ data, xKey = 'date', series, ariaLabel }: TrendChartProps) {
  return (
    <div role="img" aria-label={ariaLabel} className="w-full h-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data}>
          <CartesianGrid stroke={CHART_COLORS.grid} strokeDasharray="3 3" />
          <XAxis dataKey={xKey} tick={AXIS_TICK} minTickGap={24} />
          <YAxis tick={AXIS_TICK} allowDecimals={false} width={32} />
          <Tooltip contentStyle={TOOLTIP_STYLE} />
          {series.length > 1 && <Legend iconSize={8} wrapperStyle={{ fontSize: 11 }} />}
          {series.map((s, i) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={s.color ?? CHART_PALETTE[i % CHART_PALETTE.length]}
              strokeWidth={2}
              strokeDasharray={s.dashed ? '5 4' : undefined}
              dot={false}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
