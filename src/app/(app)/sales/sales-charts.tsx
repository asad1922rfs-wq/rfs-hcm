"use client";

import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const usd = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(v);
const usd2 = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
const tooltipStyle = { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--popover-foreground)" };
const axis = { tickLine: false, axisLine: false, fontSize: 11, stroke: "var(--muted-foreground)" } as const;

export const SALES_COLORS = { front: "var(--chart-3)", freelance: "var(--chart-2)", pipeline: "var(--chart-5)", received: "var(--chart-1)" };

/** Day-by-day net USD: received per department (stacked) and the pipeline beside it. */
export function DailyNetChart({ data }: { data: { day: string; front: number; freelance: number; pipeline: number }[] }) {
  const rows = data.map((d) => ({ ...d, label: new Date(`${d.day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" }) }));
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" {...axis} interval="preserveStartEnd" minTickGap={12} />
          <YAxis {...axis} tickFormatter={usd} width={64} />
          <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={tooltipStyle} formatter={(v, name) => [usd2(Number(v)), String(name)]} />
          <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" />
          <Bar dataKey="front" name="Front Sales (received)" stackId="r" fill={SALES_COLORS.front} maxBarSize={28} />
          <Bar dataKey="freelance" name="Freelance (received)" stackId="r" fill={SALES_COLORS.freelance} radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar dataKey="pipeline" name="Pipeline" fill={SALES_COLORS.pipeline} fillOpacity={0.45} radius={[4, 4, 0, 0]} maxBarSize={14} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Donut: share of received net revenue per department. */
export function DepartmentDonut({ front, freelance }: { front: number; freelance: number }) {
  const data = [
    { name: "Front Sales", value: front, fill: SALES_COLORS.front },
    { name: "Freelance", value: freelance, fill: SALES_COLORS.freelance },
  ];
  const total = front + freelance;
  if (total <= 0) return <p className="flex h-56 items-center justify-center text-sm text-muted-foreground">No received sales yet</p>;
  return (
    <div className="relative h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="88%" paddingAngle={2} stroke="none">
            {data.map((d) => <Cell key={d.name} fill={d.fill} />)}
          </Pie>
          <Tooltip contentStyle={tooltipStyle} formatter={(v, name) => [`${usd2(Number(v))} · ${Math.round((Number(v) / total) * 100)}%`, String(name)]} />
          <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" verticalAlign="bottom" />
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-x-0 top-[38%] text-center">
        <div className="text-xs text-muted-foreground">Received</div>
        <div className="text-base font-semibold tabular-nums">{usd(total)}</div>
      </div>
    </div>
  );
}

/** Horizontal bars: net per salesperson, received vs pipeline. */
export function SalespersonChart({ data }: { data: { name: string; received: number; pipeline: number }[] }) {
  if (data.length === 0) return <p className="flex h-40 items-center justify-center text-sm text-muted-foreground">No sales yet</p>;
  return (
    <div className="w-full" style={{ height: Math.max(160, data.length * 44 + 40) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 12, left: 8, bottom: 0 }}>
          <CartesianGrid horizontal={false} stroke="var(--border)" />
          <XAxis type="number" {...axis} tickFormatter={usd} />
          <YAxis type="category" dataKey="name" {...axis} width={120} />
          <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={tooltipStyle} formatter={(v, name) => [usd2(Number(v)), String(name)]} />
          <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" />
          <Bar dataKey="received" name="Received" stackId="s" fill={SALES_COLORS.received} maxBarSize={22} />
          <Bar dataKey="pipeline" name="Pipeline" stackId="s" fill={SALES_COLORS.pipeline} fillOpacity={0.5} radius={[0, 4, 4, 0]} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
