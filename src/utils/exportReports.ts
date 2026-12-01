import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import type { CaseFile, Detection, GeorefEval, ZoneAssessment } from '../types/resq.ts';

/**
 * Priority tab export: Excel (.xlsx) ONLY with color-coded risk rows.
 * (No CSV fallback and no GeoJSON on Priority tab.)
 */
export function exportPriorityExcel(zones: ZoneAssessment[], suffix = 'all'): void {
  const sorted = [...zones].sort(
    (a, b) => b.risk_pct - a.risk_pct || a.time_to_critical_minutes - b.time_to_critical_minutes
  );

  const headers = [
    'Rank',
    'Zone',
    'Band',
    'Prioritisation Index %',
    'Range',
    'Confidence',
    'Damage',
    'People at risk',
    'Road access',
    'Lat',
    'Lon',
    'Time to Critical (screening estimate)',
    'Recommended action',
    'Assigned team',
    'Timestamp',
  ];

  const rows = sorted.map((z) => [
    z.rank,
    z.zone_name,
    z.level,
    z.risk_pct,
    `${z.range_low}-${z.range_high}`,
    `${z.confidence.label} (${z.confidence.score}/100)`,
    z.damage_level,
    z.people_at_risk_range,
    z.road_access,
    z.lat,
    z.lon,
    z.time_to_critical,
    z.recommended_action,
    z.assigned_team,
    z.timestamp,
  ]);

  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  ws['!cols'] = [
    { wch: 6 },
    { wch: 30 },
    { wch: 10 },
    { wch: 18 },
    { wch: 11 },
    { wch: 24 },
    { wch: 11 },
    { wch: 16 },
    { wch: 12 },
    { wch: 10 },
    { wch: 10 },
    { wch: 28 },
    { wch: 48 },
    { wch: 24 },
    { wch: 22 },
  ];

  const levelFills: Record<string, string> = {
    Critical: 'FEE2E2',
    High: 'FFEDD5',
    Moderate: 'FEF3C7',
    Low: 'DCFCE7',
  };

  sorted.forEach((z, idx) => {
    const r = idx + 1;
    const fillHex = levelFills[z.level] || 'FFFFFF';
    for (let c = 0; c < headers.length; c++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (ws[ref]) {
        ws[ref].s = {
          fill: { fgColor: { rgb: fillHex } },
        };
      }
    }
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Priority Queue');
  XLSX.writeFile(wb, `resq_eye_priority_${suffix}.xlsx`);
}

/**
 * Detections tab export: GeoJSON (geometry: null for unlocated detections).
 * Strips any raw EXIF metadata unless explicitly opted in.
 */
export function exportDetectionsGeoJSON(detections: Detection[], includeExif = false): void {
  const fc = {
    type: 'FeatureCollection',
    metadata: {
      exported_at: new Date().toISOString(),
      privacy_note: includeExif
        ? 'EXIF opt-in enabled; people records contain anonymous counts/boxes only.'
        : 'EXIF stripped by default; people records contain anonymous counts/boxes only.',
    },
    features: detections.map((d) => ({
      type: 'Feature',
      id: d.id,
      geometry:
        d.lat !== null && d.lon !== null
          ? { type: 'Point', coordinates: [d.lon, d.lat] }
          : null,
      properties: {
        id: d.id,
        class: d.class,
        confidence: d.confidence,
        bbox: d.bbox,
        frame_id: d.frame_id,
        video_time: d.video_time ?? null,
        zone_id: d.zone_id,
        error_radius_m: d.error_radius_m,
        location_status: d.location_status ?? (d.lat !== null ? 'georeferenced' : 'unlocated'),
        count: d.count,
        engine: d.engine,
        source: d.source,
        source_filename: includeExif ? d.source_filename ?? null : null,
        ai_estimated: Boolean(d.ai_estimated),
        timestamp: d.timestamp,
      },
    })),
  };

  const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'resq_eye_detections.geojson';
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Detections tab export: CSV
 */
export function exportDetectionsCSV(detections: Detection[]): void {
  const headers = [
    'id',
    'class',
    'confidence',
    'bbox',
    'lat',
    'lon',
    'error_radius_m',
    'location_status',
    'frame_id',
    'video_time',
    'zone_id',
    'engine',
    'source',
    'timestamp',
  ];
  const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.join(','),
    ...detections.map((d) =>
      [
        d.id,
        d.class,
        d.confidence,
        JSON.stringify(d.bbox),
        d.lat ?? '',
        d.lon ?? '',
        d.error_radius_m ?? '',
        d.location_status ?? (d.lat !== null ? 'georeferenced' : 'unlocated'),
        d.frame_id,
        d.video_time ?? '',
        d.zone_id,
        d.engine,
        d.source,
        d.timestamp,
      ]
        .map(escape)
        .join(',')
    ),
  ];

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'resq_eye_detections.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export function exportSituationPdf(caseFile: CaseFile, georefEval: GeorefEval): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let y = 46;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('ResQ-Eye — Situation Brief (Sample Data / Screening Estimate)', 40, y);
  y += 18;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Locality: ${caseFile.metadata.locality} | Case: ${caseFile.metadata.case_id} | Updated: ${caseFile.metadata.last_updated_iso}`,
    40,
    y
  );
  y += 15;
  const georefText = georefEval.loaded
    ? `Georef evaluation (${georefEval.is_sample ? 'Sample data' : 'User file'}): mean ${georefEval.mean_error_m} m, median ${georefEval.median_error_m} m`
    : 'Georef evaluation: not yet loaded';
  doc.text(
    `Notice: Prioritisation index (not a probability). ${georefText}.`,
    40,
    y
  );
  y += 22;

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Travel-Time Coverage & Rainfall Summary', 40, y);
  y += 16;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`• ${caseFile.planner.coverage_summary}`, 44, y);
  y += 14;
  doc.text(
    `• Rainfall: 1h=${caseFile.rain_summary.rolling_1h_mm}mm, 3h=${caseFile.rain_summary.rolling_3h_mm}mm, 6h=${caseFile.rain_summary.rolling_6h_mm}mm, 24h=${caseFile.rain_summary.rolling_24h_mm}mm (IMD: ${caseFile.rain_summary.imd_class})`,
    44,
    y
  );
  y += 24;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Top Priority Zones', 40, y);
  y += 16;

  caseFile.zones.slice(0, 5).forEach((z) => {
    if (y > 740) {
      doc.addPage();
      y = 46;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(
      `#${z.rank} ${z.zone_name} — ${z.level}, ${z.risk_pct}% (${z.range_low}-${z.range_high}) | At Risk: ${z.people_at_risk_range}`,
      40,
      y
    );
    y += 13;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    const wrapped = doc.splitTextToSize(`Team: ${z.assigned_team} — ${z.recommended_action}`, 510);
    doc.text(wrapped, 48, y);
    y += wrapped.length * 12 + 8;
  });

  doc.save(`resq_eye_situation_brief_${caseFile.metadata.case_id}.pdf`);
}
