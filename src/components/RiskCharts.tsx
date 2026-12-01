import React from 'react';
import type { HourlyProjection, ZoneAssessment } from '../types/resq.ts';

interface RiskChartsProps {
  zone: ZoneAssessment;
  rainSeries: Array<{ offset_hr: number; time_label: string; mm: number; scaled_mm: number }>;
  imdClass: string;
  disclaimer: string;
}

export const RiskCharts: React.FC<RiskChartsProps> = ({ zone, rainSeries, imdClass, disclaimer }) => {
  const proj: HourlyProjection[] = zone.hourly_projection;
  const maxRain = Math.max(50, ...proj.map((p) => p.rain_mm));
  const critIdx = proj.findIndex((p) => p.projected_risk >= 80);

  const w = 640;
  const h = 235;
  const padL = 42;
  const padR = 46;
  const padT = 22;
  const padB = 34;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const xFor = (i: number) => padL + (proj.length <= 1 ? innerW / 2 : (i / (proj.length - 1)) * innerW);
  const yRisk = (pct: number) => padT + innerH - (pct / 100) * innerH;
  const barH = (mm: number) => (mm / maxRain) * (innerH * 0.72);

  const linePoints = proj.map((p, i) => `${xFor(i).toFixed(1)},${yRisk(p.projected_risk).toFixed(1)}`).join(' ');
  const bandPoly =
    proj.length > 1
      ? [
          ...proj.map((p, i) => `${xFor(i).toFixed(1)},${yRisk(p.projected_risk_high).toFixed(1)}`),
          ...[...proj].reverse().map((p, idx) => {
            const i = proj.length - 1 - idx;
            return `${xFor(i).toFixed(1)},${yRisk(p.projected_risk_low).toFixed(1)}`;
          }),
        ].join(' ')
      : '';

  const recent12 = rainSeries.slice(-12);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Projected Prioritisation Index & Rainfall (±20% Forecast Band) — {zone.zone_name}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              IMD Class: {imdClass} · Time to High (screening estimate): {zone.time_to_high} · Time to Critical (screening estimate): {zone.time_to_critical}
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-700 font-semibold">
            {zone.confidence_tag}
          </span>
        </div>

        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${w} ${h}`}
            className="w-full min-w-[440px] h-auto select-none"
            role="img"
            aria-label="Rainfall bars and projected Risk index curve with x0.8 to x1.2 uncertainty band"
          >
            {[20, 40, 60, 80, 100].map((tick) => {
              const y = yRisk(tick);
              const isHigh = tick === 60;
              const isCrit = tick === 80;
              return (
                <g key={tick}>
                  <line
                    x1={padL}
                    x2={w - padR}
                    y1={y}
                    y2={y}
                    stroke={isCrit ? '#FCA5A5' : isHigh ? '#FDBA74' : '#E2E8F0'}
                    strokeDasharray={isCrit || isHigh ? '4 4' : undefined}
                    strokeWidth={1}
                  />
                  <text x={padL - 8} y={y + 3} textAnchor="end" fontSize="10" fill="#64748B" className="font-mono tabular-nums">
                    {tick}%
                  </text>
                </g>
              );
            })}

            <text x={w - padR + 4} y={yRisk(80) + 3} fontSize="9.5" fill="#DC2626" className="font-medium">
              Critical
            </text>
            <text x={w - padR + 4} y={yRisk(60) + 3} fontSize="9.5" fill="#EA580C" className="font-medium">
              High
            </text>

            {/* Rainfall bars */}
            {proj.map((p, i) => {
              const bw = Math.min(34, innerW / Math.max(1, proj.length) - 10);
              const bh = barH(p.rain_mm);
              const bx = xFor(i) - bw / 2;
              const by = padT + innerH - bh;
              return (
                <g key={p.offset_hr}>
                  <rect x={bx} y={by} width={bw} height={bh} rx={3} fill="#BAE6FD" stroke="#38BDF8" strokeWidth={0.8} />
                  <text x={xFor(i)} y={by - 4} textAnchor="middle" fontSize="9.5" fill="#0369A1" className="font-mono tabular-nums">
                    {p.rain_mm}mm
                  </text>
                </g>
              );
            })}

            {/* x0.8 - x1.2 Forecast Uncertainty Band */}
            {bandPoly && <polygon points={bandPoly} fill="rgba(15,23,42,0.10)" />}

            {critIdx >= 0 && (
              <g>
                <line
                  x1={xFor(critIdx)}
                  x2={xFor(critIdx)}
                  y1={padT}
                  y2={padT + innerH}
                  stroke="#DC2626"
                  strokeWidth={1.5}
                  strokeDasharray="3 3"
                />
                <rect x={xFor(critIdx) - 44} y={padT - 14} width={88} height={15} rx={3} fill="#DC2626" />
                <text x={xFor(critIdx)} y={padT - 3} textAnchor="middle" fontSize="9" fill="#FFFFFF" className="font-medium">
                  Critical Marker
                </text>
              </g>
            )}

            {proj.length > 1 && (
              <polyline fill="none" stroke="#0F172A" strokeWidth={2.5} strokeLinejoin="round" points={linePoints} />
            )}

            {proj.map((p, i) => {
              const cx = xFor(i);
              const cy = yRisk(p.projected_risk);
              const dotColor = p.projected_risk >= 80 ? '#DC2626' : p.projected_risk >= 60 ? '#EA580C' : '#0D9488';
              return (
                <g key={p.offset_hr}>
                  <circle cx={cx} cy={cy} r={4.5} fill={dotColor} stroke="#FFFFFF" strokeWidth={1.5} />
                  <text x={cx} y={cy - 9} textAnchor="middle" fontSize="10" fill="#0F172A" className="font-mono font-semibold tabular-nums">
                    {p.projected_risk}%
                  </text>
                  <text x={cx} y={h - 10} textAnchor="middle" fontSize="9.5" fill="#475569" className="font-mono">
                    {p.time_label.replace(' (Now)', '')}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <p className="mt-2 text-xs text-slate-500 border-t border-slate-100 pt-2">
          {disclaimer} Shaded band shows rainfall ×0.8 to ×1.2 projection spread.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <h4 className="text-xs font-semibold text-slate-700 mb-2">
          Recent Observed & Near-Term Rainfall Sequence (mm/h)
        </h4>
        <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5">
          {recent12.map((r) => (
            <div key={r.offset_hr} className="rounded border border-slate-100 bg-slate-50 px-1.5 py-2 text-center">
              <div className="text-[10px] text-slate-500 font-mono truncate">{r.time_label.split(' ')[0]}</div>
              <div className="text-xs font-semibold font-mono tabular-nums text-slate-900 mt-0.5">{r.scaled_mm}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
