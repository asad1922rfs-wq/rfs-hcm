"use client";

import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const usd = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(v);
const usd2 = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
const tip = { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--popover-foreground)" };
const axis = { tickLine: false, axisLine: false, fontSize: 11, stroke: "var(--muted-foreground)" } as const;
const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];

export function MonthlyRevenueChart({ data }: { data: { label: string; usd: number }[] }) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" {...axis} />
          <YAxis {...axis} tickFormatter={usd} width={64} />
          <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={tip} formatter={(v) => [usd2(Number(v)), "Net revenue (USD)"]} />
          <Bar dataKey="usd" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={36} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CountBars({ data, nameKey, label }: { data: Record<string, string | number>[]; nameKey: string; label: string }) {
  if (!data.length) return <p className="flex h-48 items-center justify-center text-sm text-muted-foreground">No data yet</p>;
  return (
    <div className="w-full" style={{ height: Math.max(160, data.length * 34 + 30) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
          <CartesianGrid horizontal={false} stroke="var(--border)" />
          <XAxis type="number" allowDecimals={false} {...axis} />
          <YAxis type="category" dataKey={nameKey} {...axis} width={118} />
          <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={tip} formatter={(v) => [v, label]} />
          <Bar dataKey="count" radius={[0, 4, 4, 0]} maxBarSize={20}>{data.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function PersonChart({ data }: { data: { name: string; revenueUsd: number }[] }) {
  if (!data.length) return <p className="flex h-48 items-center justify-center text-sm text-muted-foreground">No revenue in this period</p>;
  return (
    <div className="w-full" style={{ height: Math.max(160, data.length * 38 + 30) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
          <CartesianGrid horizontal={false} stroke="var(--border)" />
          <XAxis type="number" {...axis} tickFormatter={usd} />
          <YAxis type="category" dataKey="name" {...axis} width={128} />
          <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={tip} formatter={(v) => [usd2(Number(v)), "Net revenue (USD)"]} />
          <Bar dataKey="revenueUsd" fill="var(--chart-2)" radius={[0, 4, 4, 0]} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CurrencyDonut({ data }: { data: { name: string; value: number }[] }) {
  const rows = data.filter((d) => d.value > 0);
  if (!rows.length) return <p className="flex h-48 items-center justify-center text-sm text-muted-foreground">No revenue in this period</p>;
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={rows} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="85%" paddingAngle={2} stroke="none">{rows.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie>
          <Tooltip contentStyle={tip} formatter={(v, n) => [usd2(Number(v)), String(n)]} />
          <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}
