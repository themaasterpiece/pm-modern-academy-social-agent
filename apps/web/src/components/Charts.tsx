import { CATEGORY_LABEL, FORMAT_LABEL, PLATFORM_LABEL } from "../lib/labels";

const MAPS = { category: CATEGORY_LABEL, format: FORMAT_LABEL, platform: PLATFORM_LABEL } as const;

/** Horizontal bar list: readable on any screen, no chart library needed. */
export function Bars({ data, format = (v) => String(v), labelMap, color = "bg-navy-600" }: { data: { label: string; value: number; sub?: string }[]; format?: (v: number) => string; labelMap?: keyof typeof MAPS; color?: string }) {
  if (!data.length) return <p className="text-sm text-slate-500">No data yet.</p>;
  const max = Math.max(...data.map((d) => d.value), 0.000001);
  const sorted = [...data].sort((a, b) => b.value - a.value);
  return (
    <ul className="space-y-1.5">
      {sorted.map((d) => (
        <li key={d.label} className="grid grid-cols-[9rem_1fr_4.5rem] items-center gap-2 text-xs">
          <span className="truncate text-slate-600" title={d.label}>{(labelMap && (MAPS[labelMap] as Record<string, string>)[d.label]) || d.label}</span>
          <span className="h-2.5 rounded-full bg-slate-100"><span className={`block h-2.5 rounded-full ${color}`} style={{ width: `${Math.max(2, (d.value / max) * 100)}%` }} /></span>
          <span className="text-right tabular-nums text-slate-700">{format(d.value)}{d.sub && <span className="block text-[10px] text-slate-400">{d.sub}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

/** Simple SVG line/area chart for daily series. */
export function Line({ points, height = 140, format = (v) => String(v), color = "#2a5280" }: { points: { x: string; y: number | null }[]; height?: number; format?: (v: number) => string; color?: string }) {
  const pts = points.filter((p) => p.y != null) as { x: string; y: number }[];
  if (pts.length < 2) return <p className="text-sm text-slate-500">Not enough data yet. Daily snapshots build up over time.</p>;
  const w = 600, h = height, pad = 24;
  const min = Math.min(...pts.map((p) => p.y)), max = Math.max(...pts.map((p) => p.y));
  const sx = (i: number) => pad + (i / (pts.length - 1)) * (w - pad * 2);
  const sy = (v: number) => h - pad - ((v - min) / (max - min || 1)) * (h - pad * 2);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${sx(i).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="Trend chart">
      <path d={`${d} L${sx(pts.length - 1)},${h - pad} L${sx(0)},${h - pad} Z`} fill={color} opacity="0.08" />
      <path d={d} fill="none" stroke={color} strokeWidth="2" />
      <text x={pad} y={14} fontSize="11" fill="#64748b">{format(max)}</text>
      <text x={pad} y={h - 6} fontSize="11" fill="#64748b">{pts[0].x}</text>
      <text x={w - pad} y={h - 6} fontSize="11" fill="#64748b" textAnchor="end">{pts[pts.length - 1].x}</text>
      {pts.map((p, i) => <circle key={i} cx={sx(i)} cy={sy(p.y)} r="2.5" fill={color}><title>{`${p.x}: ${format(p.y)}`}</title></circle>)}
    </svg>
  );
}
