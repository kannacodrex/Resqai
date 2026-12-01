import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertTriangle,
  Camera,
  Crosshair,
  Layers,
  MapPin,
  Navigation,
  ShieldAlert,
  WifiOff,
  X,
} from 'lucide-react';
import type { CaseFile, RiskLevel, ZoneAssessment } from '../types/resq.ts';
import { BeforeAfterImagery } from './BeforeAfterImagery.tsx';

interface LeafletDisasterMapProps {
  caseFile: CaseFile;
  selectedRegionId: string;
  onSelectRegion: (zoneId: string) => void;
  sarEnabled: boolean;
  onToggleSar: (val: boolean) => void;
  isOnline: boolean;
  onOpenSceneAnalyse: () => void;
  mapPickMode?: boolean;
  onMapPickLocation?: (lat: number, lon: number) => void;
  onCancelMapPick?: () => void;
}

const LEVEL_COLORS: Record<RiskLevel, string> = {
  Critical: '#DC2626',
  High: '#EA580C',
  Moderate: '#D97706',
  Low: '#16A34A',
};

export const LeafletDisasterMap: React.FC<LeafletDisasterMapProps> = ({
  caseFile,
  selectedRegionId,
  onSelectRegion,
  sarEnabled,
  onToggleSar,
  isOnline,
  onOpenSceneAnalyse,
  mapPickMode = false,
  onMapPickLocation,
  onCancelMapPick,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);

  const [tileError, setTileError] = useState(false);
  const [showDetections, setShowDetections] = useState(true);
  const [userPos, setUserPos] = useState<{ lat: number; lon: number } | null>(null);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);
  const [navWarningZone, setNavWarningZone] = useState<ZoneAssessment | null>(null);

  const activeZone =
    caseFile.zones.find((z) => z.zone_id === selectedRegionId) || caseFile.zones[0] || null;
  const useSchematicFallback = !isOnline || tileError;

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [12.995, 80.232],
      zoom: 12,
      zoomControl: true,
      attributionControl: true,
    });

    const tiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    });

    tiles.on('tileerror', () => {
      setTileError(true);
    });
    tiles.on('tileload', () => {
      setTileError(false);
    });

    tiles.addTo(map);
    const lg = L.layerGroup().addTo(map);

    mapRef.current = map;
    layerGroupRef.current = lg;
    tileLayerRef.current = tiles;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      tileLayerRef.current = null;
    };
  }, []);

  // Handle map click for manual location picking (Item 16b)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handler = (e: L.LeafletMouseEvent) => {
      if (mapPickMode && onMapPickLocation) {
        onMapPickLocation(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
      }
    };
    map.on('click', handler);
    return () => {
      map.off('click', handler);
    };
  }, [mapPickMode, onMapPickLocation]);

  // Update Leaflet layers when data or selection changes
  useEffect(() => {
    const map = mapRef.current;
    const lg = layerGroupRef.current;
    if (!map || !lg) return;
    lg.clearLayers();

    // 1. Roads
    caseFile.roads.forEach((rd) => {
      const p = rd.properties;
      const latlngs: [number, number][] = rd.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
      const color = p.status === 'blocked' ? '#DC2626' : p.status === 'partial' ? '#D97706' : '#16A34A';
      L.polyline(latlngs, {
        color,
        weight: p.status === 'blocked' ? 5 : 4,
        opacity: 0.85,
        dashArray: p.status === 'blocked' ? '6 6' : undefined,
      })
        .bindPopup(
          `<div style="font-size:12px"><strong>${p.name}</strong><br/>Status: ${p.status} (${p.effective_flood_depth_m} m)<br/>${p.decision_explanation}</div>`
        )
        .addTo(lg);
    });

    // 2. Active zone safe route
    if (activeZone && activeZone.safe_route_coords.length >= 2) {
      const routeLatLngs: [number, number][] = activeZone.safe_route_coords.map(([lng, lat]) => [lat, lng]);
      L.polyline(routeLatLngs, {
        color: '#0F766E',
        weight: 6,
        opacity: 0.95,
      })
        .bindPopup(
          `<div style="font-size:12px"><strong>Safe Route (${activeZone.zone_name})</strong><br/>ETA: ${
            activeZone.safe_route_eta_min ?? 'N/A'
          } min<br/>${activeZone.safe_route_roads.join(' → ')}</div>`
        )
        .addTo(lg);
    }

    // 3. Facilities (Hospitals / Shelters)
    caseFile.facilities.forEach((fac) => {
      const icon = L.divIcon({
        className: 'resq-fac-icon',
        html: `<div style="width:20px;height:20px;border-radius:4px;background:${
          fac.type === 'hospital' ? '#1D4ED8' : '#0F766E'
        };color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.3)">${
          fac.type === 'hospital' ? 'H' : 'S'
        }</div>`,
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      });
      L.marker([fac.lat, fac.lon], { icon })
        .bindPopup(
          `<div style="font-size:12px"><strong>${fac.name}</strong><br/>Occupancy: ${fac.occupied}/${fac.capacity}<br/>${fac.notes}</div>`
        )
        .addTo(lg);
    });

    // 4. Located detections
    if (showDetections) {
      caseFile.detections.forEach((d) => {
        if (d.lat === null || d.lon === null) return;
        L.circleMarker([d.lat, d.lon], {
          radius: 5,
          color: '#FFFFFF',
          weight: 1.5,
          fillColor: d.class.includes('person') ? '#DC2626' : '#0284C7',
          fillOpacity: 0.9,
        })
          .bindPopup(
            `<div style="font-size:12px"><strong>${d.id} · ${d.class}</strong><br/>Conf: ${Math.round(
              d.confidence * 100
            )}% · Engine: ${d.engine}<br/>Source: ${d.source}</div>`
          )
          .addTo(lg);
      });
    }

    // 5. Zone pins
    caseFile.zones.forEach((z) => {
      const selected = z.zone_id === selectedRegionId;
      const color = LEVEL_COLORS[z.level];
      const size = selected ? 30 : 24;
      const icon = L.divIcon({
        className: 'resq-zone-pin',
        html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${color};color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;border:${
          selected ? '3px solid #0F172A' : '2px solid #FFFFFF'
        };box-shadow:0 2px 6px rgba(0,0,0,0.35)">${z.rank}</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      const marker = L.marker([z.lat, z.lon], { icon });
      marker.on('click', () => {
        if (!mapPickMode) onSelectRegion(z.zone_id);
      });
      marker.bindTooltip(`${z.zone_name} — ${z.level}, ${z.risk_pct}% (${z.range_low}–${z.range_high})`, {
        direction: 'top',
      });
      marker.addTo(lg);
    });

    // 6. Client-side responder location pin (never stored)
    if (userPos) {
      L.circleMarker([userPos.lat, userPos.lon], {
        radius: 7,
        color: '#FFFFFF',
        weight: 2,
        fillColor: '#2563EB',
        fillOpacity: 1,
      })
        .bindTooltip('Your location (local browser only, not stored)')
        .addTo(lg);
    }

    if (activeZone && !useSchematicFallback) {
      map.panTo([activeZone.lat, activeZone.lon], { animate: true });
    }
  }, [caseFile, selectedRegionId, showDetections, userPos, activeZone, mapPickMode, onSelectRegion, useSchematicFallback]);

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      setGeoMessage('Browser geolocation unavailable.');
      return;
    }
    setGeoMessage('Locating (client-side only, not stored)...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        setUserPos(coords);
        setGeoMessage('Location shown on map (never transmitted or saved).');
        if (mapRef.current && !useSchematicFallback) {
          mapRef.current.setView([coords.lat, coords.lon], 13);
        }
      },
      (err) => setGeoMessage(`Location error: ${err.message}`),
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const openExternalMaps = (zone: ZoneAssessment) => {
    const isApple = /iphone|ipad|ipod|macintosh/i.test(navigator.userAgent);
    const url = isApple
      ? `https://maps.apple.com/?daddr=${zone.lat},${zone.lon}&dirflg=d`
      : `https://www.google.com/maps/dir/?api=1&destination=${zone.lat},${zone.lon}&travelmode=driving`;
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.click();
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {/* Compact Map Toolbar */}
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-teal-700" />
              South Chennai Tactical Map
            </h2>
            <p className="text-xs text-slate-500">
              Sample data · {useSchematicFallback ? 'Offline schematic fallback active' : 'OpenStreetMap live tiles'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenSceneAnalyse}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Camera className="w-3.5 h-3.5" />
              Analyse a scene
            </button>
            <button
              type="button"
              onClick={() => setShowDetections(!showDetections)}
              className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1 whitespace-nowrap ${
                showDetections
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Detections
            </button>
            <button
              type="button"
              onClick={handleLocateMe}
              className="min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 flex items-center gap-1 whitespace-nowrap"
            >
              <Crosshair className="w-3.5 h-3.5" />
              Locate me
            </button>
            {activeZone && (
              <button
                type="button"
                onClick={() => setNavWarningZone(activeZone)}
                className="min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap"
              >
                <Navigation className="w-3.5 h-3.5" />
                Navigate
              </button>
            )}
          </div>
        </div>

        {/* Manual Map Pick Prompt (Item 16b) */}
        {mapPickMode && (
          <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 text-xs text-amber-900">
            <span className="font-medium">
              Tap anywhere on the map to manually set the location for your analysed scene.
            </span>
            {onCancelMapPick && (
              <button
                type="button"
                onClick={onCancelMapPick}
                className="px-2 py-1 rounded border border-amber-300 bg-white text-amber-900 font-medium"
              >
                Cancel
              </button>
            )}
          </div>
        )}

        {geoMessage && (
          <div className="px-4 py-1.5 bg-slate-50 border-b border-slate-200 text-xs text-slate-600 flex items-center justify-between">
            <span>{geoMessage}</span>
            <button type="button" onClick={() => setGeoMessage(null)} className="text-slate-400 hover:text-slate-700">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Map Canvas: Leaflet (online) or Offline SVG Schematic Fallback (Item 11) */}
        <div className="relative w-full h-[380px] sm:h-[430px] bg-slate-100">
          <div
            ref={mapContainerRef}
            className={`w-full h-full z-10 ${useSchematicFallback ? 'hidden' : 'block'}`}
          />

          {useSchematicFallback && (
            <OfflineSvgSchematic
              caseFile={caseFile}
              selectedRegionId={selectedRegionId}
              onSelectRegion={(zid) => {
                if (!mapPickMode) onSelectRegion(zid);
              }}
              mapPickMode={mapPickMode}
              onPickLatLon={onMapPickLocation}
            />
          )}

          {/* Legend */}
          <div className="absolute bottom-2 left-2 z-20 rounded-lg bg-white/95 border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-700 flex flex-wrap items-center gap-x-3 gap-y-1 shadow-sm pointer-events-none">
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" /> Critical
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-orange-600 inline-block" /> High
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" /> Moderate
            </span>
            <span className="flex items-center gap-1">
              <span className="w-4 h-0.5 bg-teal-700 inline-block" /> Safe route
            </span>
            <span className="flex items-center gap-1">
              <span className="w-4 h-0.5 border-t-2 border-dashed border-red-600 inline-block" /> Blocked road
            </span>
          </div>
        </div>

        {/* Safe Route & High/Critical Warning Strip (Item 6) */}
        {activeZone && (
          <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 text-xs space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                Safe route ({activeZone.zone_name.split('—')[0].trim()} → {activeZone.nearest_hospital})
              </span>
              <span className="font-mono tabular-nums text-teal-800 font-semibold">
                {activeZone.safe_route_eta_min !== null
                  ? `ETA ~${activeZone.safe_route_eta_min} min (avoiding blocked roads)`
                  : 'Cut off by road — boat extraction required'}
              </span>
            </div>
            <div className="text-slate-600">
              Corridor: {activeZone.safe_route_roads.join(' → ')}
            </div>
            {activeZone.safe_route_passes_high_critical && (
              <div className="flex items-center gap-1.5 text-amber-800 font-medium pt-0.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Caution: This route passes through a High or Critical zone. Verify water depth before dispatch.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Satellite Before/After Slider (Sample data) */}
      <BeforeAfterImagery sarEnabled={sarEnabled} onToggleSar={onToggleSar} />

      {/* Navigation Safety Modal (Item 6) */}
      {navWarningZone && (
        <div className="fixed inset-0 z-[1000] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-5 shadow-xl space-y-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900">Flood Closure Warning</h3>
                <p className="mt-1 text-xs text-slate-700 leading-relaxed">
                  <strong>External maps do not know about flood closures.</strong> Follow the safe route shown here.
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1 text-slate-700">
              <div>
                <strong>Destination:</strong> {navWarningZone.zone_name}
              </div>
              <div>
                <strong>Safe corridor:</strong> {navWarningZone.safe_route_roads.join(' → ')}
              </div>
              <div>
                <strong>Estimated transit:</strong>{' '}
                {navWarningZone.safe_route_eta_min !== null
                  ? `${navWarningZone.safe_route_eta_min} min`
                  : 'Blocked for wheeled vehicles — boat required'}
              </div>
              {navWarningZone.safe_route_passes_high_critical && (
                <div className="text-amber-800 font-medium">
                  Warning: Safe corridor crosses a High or Critical zone.
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setNavWarningZone(null)}
                className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50"
              >
                Follow safe route here
              </button>
              <button
                type="button"
                onClick={() => {
                  const z = navWarningZone;
                  setNavWarningZone(null);
                  openExternalMaps(z);
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
              >
                Open external maps anyway
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const OfflineSvgSchematic: React.FC<{
  caseFile: CaseFile;
  selectedRegionId: string;
  onSelectRegion: (zid: string) => void;
  mapPickMode?: boolean;
  onPickLatLon?: (lat: number, lon: number) => void;
}> = ({ caseFile, selectedRegionId, onSelectRegion, mapPickMode, onPickLatLon }) => {
  const minLat = 12.93;
  const maxLat = 13.05;
  const minLon = 80.195;
  const maxLon = 80.285;
  const W = 680;
  const H = 400;

  const toX = (lon: number) => ((lon - minLon) / (maxLon - minLon)) * (W - 80) + 40;
  const toY = (lat: number) => H - (((lat - minLat) / (maxLat - minLat)) * (H - 70) + 35);

  const activeZone = caseFile.zones.find((z) => z.zone_id === selectedRegionId);

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!mapPickMode || !onPickLatLon) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const py = ((e.clientY - rect.top) / rect.height) * H;
    const lon = minLon + ((px - 40) / (W - 80)) * (maxLon - minLon);
    const lat = minLat + ((H - py - 35) / (H - 70)) * (maxLat - minLat);
    onPickLatLon(Number(lat.toFixed(6)), Number(lon.toFixed(6)));
  };

  return (
    <div className="w-full h-full bg-slate-100 relative">
      <div className="absolute top-2 left-2 z-10 bg-white/95 border border-slate-200 rounded px-2 py-1 text-[11px] font-medium text-amber-800 flex items-center gap-1">
        <WifiOff className="w-3 h-3" />
        Offline Schematic Map (South Chennai Basin)
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        onClick={handleSvgClick}
        className={`w-full h-full ${mapPickMode ? 'cursor-crosshair' : ''}`}
      >
        <rect x={0} y={0} width={W} height={H} fill="#F1F5F9" />
        {/* Coastline reference */}
        <path d={`M ${W - 65} 0 L ${W - 50} ${H} L ${W} ${H} L ${W} 0 Z`} fill="#DBEAFE" />
        <text x={W - 45} y={40} fontSize="10" fill="#1E40AF">Bay of</text>
        <text x={W - 45} y={53} fontSize="10" fill="#1E40AF">Bengal</text>

        {/* Roads */}
        {caseFile.roads.map((rd) => {
          const pts = rd.geometry.coordinates.map(([lon, lat]) => `${toX(lon)},${toY(lat)}`).join(' ');
          const color =
            rd.properties.status === 'blocked'
              ? '#DC2626'
              : rd.properties.status === 'partial'
              ? '#D97706'
              : '#16A34A';
          return (
            <polyline
              key={rd.properties.id}
              points={pts}
              fill="none"
              stroke={color}
              strokeWidth={3.5}
              strokeDasharray={rd.properties.status === 'blocked' ? '6 4' : undefined}
            />
          );
        })}

        {/* Active safe route */}
        {activeZone && activeZone.safe_route_coords.length >= 2 && (
          <polyline
            points={activeZone.safe_route_coords.map(([lon, lat]) => `${toX(lon)},${toY(lat)}`).join(' ')}
            fill="none"
            stroke="#0F766E"
            strokeWidth={5}
          />
        )}

        {/* Zone pins */}
        {caseFile.zones.map((z) => {
          const cx = toX(z.lon);
          const cy = toY(z.lat);
          const sel = z.zone_id === selectedRegionId;
          return (
            <g key={z.zone_id} onClick={() => onSelectRegion(z.zone_id)} className="cursor-pointer">
              <circle
                cx={cx}
                cy={cy}
                r={sel ? 14 : 11}
                fill={LEVEL_COLORS[z.level]}
                stroke={sel ? '#0F172A' : '#FFFFFF'}
                strokeWidth={sel ? 3 : 2}
              />
              <text x={cx} y={cy + 4} textAnchor="middle" fontSize="10" fontWeight="700" fill="#FFFFFF">
                {z.rank}
              </text>
              <text x={cx + 16} y={cy + 3} fontSize="10.5" fontWeight="600" fill="#0F172A">
                {z.zone_name.split('—')[0].trim()} ({z.risk_pct}%)
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
