import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, Flag, Layers, X } from 'lucide-react';
import type {
  DataloggerSubmission,
  EventCheckPoint,
  PcPassageResult,
  RallyEvent,
} from '../types/rally';
import { createPitStopOfflineTileLayer } from '../utils/leafletOfflineLayer';
import { haversineMeters } from '../utils/rallyEngine';

interface ComparativeTrackMapModalProps {
  open: boolean;
  event: RallyEvent;
  submission: DataloggerSubmission;
  onClose: () => void;
}

function colorForDeltaSec(deltaSec?: number): string {
  if (deltaSec === undefined || !Number.isFinite(deltaSec)) return '#10B981';
  const abs = Math.abs(deltaSec);
  if (abs <= 1.0) return '#10B981';
  if (abs <= 3.0) return '#F59E0B';
  return '#EF4444';
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function computeBearingAngleDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const cosLat = Math.max(0.15, Math.cos((lat1 * Math.PI) / 180));
  const dLat = lat2 - lat1;
  const dLon = (lon2 - lon1) * cosLat;
  return (Math.atan2(dLon, dLat) * 180) / Math.PI;
}

function computePcNormalSegment(
  lat: number,
  lon: number,
  trackPts: Array<{ lat: number; lon: number }>,
  halfWidthMeters = 18,
  angleOffsetDeg = 0
): [[number, number], [number, number]] {
  let bearingLat = 1;
  let bearingLon = 0;
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  if (trackPts.length >= 2) {
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < trackPts.length - 1; i++) {
      const a = trackPts[i];
      const b = trackPts[i + 1];
      const d = haversineMeters(lat, lon, (a.lat + b.lat) / 2, (a.lon + b.lon) / 2);
      if (d < bestDist) {
        const dLat = b.lat - a.lat;
        const dLon = (b.lon - a.lon) * cosLat;
        const len = Math.hypot(dLat, dLon);
        if (len > 1e-7) {
          bestDist = d;
          bearingLat = dLat / len;
          bearingLon = dLon / len;
        }
      }
    }
  }
  const rad = (angleOffsetDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const baseNormLat = -bearingLon;
  const baseNormLon = bearingLat;
  const normLat = baseNormLat * cosA - baseNormLon * sinA;
  const normLon = baseNormLat * sinA + baseNormLon * cosA;
  const metersPerDegLat = 111320;
  const dLatDeg = (normLat * halfWidthMeters) / metersPerDegLat;
  const dLonDeg = (normLon * halfWidthMeters) / (metersPerDegLat * cosLat);
  return [
    [lat - dLatDeg, lon - dLonDeg],
    [lat + dLatDeg, lon + dLonDeg],
  ];
}

export const ComparativeTrackMapModal: React.FC<ComparativeTrackMapModalProps> = ({
  open,
  event,
  submission,
  onClose,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.GridLayer | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);

  const [layerKind, setLayerKind] = useState<'satellite' | 'streets'>('satellite');
  const [selectedPc, setSelectedPc] = useState<{
    pc: EventCheckPoint;
    passage?: PcPassageResult;
  } | null>(null);

  const officialPoints = useMemo(() => {
    if (event.officialTrack && event.officialTrack.length >= 2) {
      return event.officialTrack.map((p) => ({ lat: p.lat, lon: p.lon }));
    }
    const tulipCoords = (event.roadbook?.tulipas || [])
      .filter((t) => Number.isFinite(t.lat) && Number.isFinite(t.lon) && (t.lat !== 0 || t.lon !== 0))
      .map((t) => ({ lat: t.lat, lon: t.lon }));
    if (tulipCoords.length >= 2) return tulipCoords;
    return event.pcs.map((pc) => ({ lat: pc.lat, lon: pc.lon }));
  }, [event]);

  const boundsLatLngs = useMemo(() => {
    const pts: L.LatLngExpression[] = [];
    for (const p of officialPoints) {
      if (Number.isFinite(p.lat) && Number.isFinite(p.lon)) pts.push([p.lat, p.lon]);
    }
    for (const p of submission.trackPoints || []) {
      if (Number.isFinite(p.lat) && Number.isFinite(p.lon)) pts.push([p.lat, p.lon]);
    }
    for (const pc of event.pcs) {
      if (Number.isFinite(pc.lat) && Number.isFinite(pc.lon)) pts.push([pc.lat, pc.lon]);
    }
    return pts;
  }, [event.pcs, officialPoints, submission.trackPoints]);

  const handleFitBounds = () => {
    const map = mapRef.current;
    if (!map || boundsLatLngs.length === 0) return;
    if (boundsLatLngs.length === 1) {
      map.setView(boundsLatLngs[0], 16);
      return;
    }
    map.fitBounds(L.latLngBounds(boundsLatLngs), { padding: [36, 36], maxZoom: 17 });
  };

  useEffect(() => {
    if (!open || !mapContainerRef.current) return;

    const initialCenter: L.LatLngExpression =
      boundsLatLngs[0] || [-25.4284, -49.2733];

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
      zoom: 15,
      zoomControl: false,
      attributionControl: false,
    });
    mapRef.current = map;

    const baseLayer = createPitStopOfflineTileLayer(layerKind, 18);
    baseLayer.addTo(map);
    baseLayerRef.current = baseLayer;

    const group = L.layerGroup().addTo(map);
    overlayGroupRef.current = group;

    if (boundsLatLngs.length >= 2) {
      map.fitBounds(L.latLngBounds(boundsLatLngs), { padding: [36, 36], maxZoom: 17 });
    }

    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);
    const resizeObs =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => map.invalidateSize())
        : null;
    resizeObs?.observe(mapContainerRef.current);

    return () => {
      window.clearTimeout(resizeTimer);
      resizeObs?.disconnect();
      map.remove();
      mapRef.current = null;
      baseLayerRef.current = null;
      overlayGroupRef.current = null;
    };
  }, [open]);

  // Troca camada Satélite / Mapa
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
    }
    const nextLayer = createPitStopOfflineTileLayer(layerKind, 18);
    nextLayer.addTo(map);
    baseLayerRef.current = nextLayer;
  }, [layerKind]);

  // Desenha traçado oficial, trilha colorida da dupla, tulipas e PCs
  useEffect(() => {
    const group = overlayGroupRef.current;
    if (!group || !open) return;
    group.clearLayers();

    // 1. Traçado oficial tracejado ciano
    if (officialPoints.length >= 2) {
      L.polyline(
        officialPoints.map((p) => [p.lat, p.lon] as L.LatLngExpression),
        {
          color: '#38BDF8',
          weight: 4,
          opacity: 0.85,
          dashArray: '8 6',
        }
      ).addTo(group);
    }

    // 2. Marcos de Tulipas numerados (discretos)
    for (const t of event.roadbook?.tulipas || []) {
      if (!Number.isFinite(t.lat) || !Number.isFinite(t.lon) || (t.lat === 0 && t.lon === 0)) {
        continue;
      }
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:22px;height:22px;border-radius:9999px;background:#0F172A;border:2px solid #38BDF8;color:#E0F2FE;font-size:10px;font-weight:900;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,.6);">${t.tulipa}</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      L.marker([t.lat, t.lon], { icon })
        .bindTooltip(`Ref #${t.tulipa} · ${t.totalKm.toFixed(2)} km`, { direction: 'top' })
        .addTo(group);
    }

    // 3. Trilha da dupla com setas direcionais verdes
    const track = submission.trackPoints || [];
    if (track.length >= 2) {
      for (let i = 0; i < track.length - 1; i += 1) {
        const a = track[i];
        const b = track[i + 1];
        const segColor = colorForDeltaSec(b.deltaSec ?? a.deltaSec);
        L.polyline(
          [
            [a.lat, a.lon],
            [b.lat, b.lon],
          ],
          {
            color: segColor,
            weight: 5,
            opacity: 0.95,
            lineCap: 'round',
          }
        ).addTo(group);
      }

      const arrowStep = Math.max(2, Math.floor(track.length / 12));
      for (let i = 0; i < track.length - 1; i += arrowStep) {
        const a = track[i];
        const b = track[i + 1];
        const angle = computeBearingAngleDeg(a.lat, a.lon, b.lat, b.lon);
        L.marker([(a.lat + b.lat) / 2, (a.lon + b.lon) / 2], {
          interactive: false,
          icon: L.divIcon({
            className: '',
            html: `<div style="transform:rotate(${angle.toFixed(1)}deg);color:#10B981;font-size:13px;font-weight:900;text-shadow:0 1px 3px #000;">▲</div>`,
            iconSize: [14, 14],
            iconAnchor: [7, 7],
          }),
        }).addTo(group);
      }
    } else if (event.pcs.length >= 2) {
      // Fallback para dataloggers legados sem amostras trackPoints completas
      const passedMap = new Map(submission.pcPassages.map((p) => [p.pcId, p]));
      for (let i = 0; i < event.pcs.length - 1; i += 1) {
        const a = event.pcs[i];
        const b = event.pcs[i + 1];
        const passB = passedMap.get(b.id);
        const segColor = colorForDeltaSec(passB?.diffSec ?? undefined);
        L.polyline(
          [
            [a.lat, a.lon],
            [b.lat, b.lon],
          ],
          {
            color: segColor,
            weight: 4,
            opacity: 0.85,
            dashArray: '4 4',
          }
        ).addTo(group);
      }
    }

    // 4. Bandeiras interativas e linha transversal vermelha dos PCs
    const passageByPcId = new Map(submission.pcPassages.map((p) => [p.pcId, p]));
    const refTrackPts = track.length >= 2 ? track : officialPoints;
    for (const pc of event.pcs) {
      const passage = passageByPcId.get(pc.id);
      const pcColor =
        !passage || passage.status === 'NAO_PASSOU'
          ? '#64748B'
          : colorForDeltaSec(passage.diffSec ?? undefined);

      const crossSeg = computePcNormalSegment(
        pc.lat,
        pc.lon,
        refTrackPts,
        18,
        pc.lineAngleDeg ?? 0
      );
      L.polyline(crossSeg, {
        color: '#EF4444',
        weight: 4.5,
        opacity: 0.96,
      }).addTo(group);

      L.circle([pc.lat, pc.lon], {
        radius: pc.radiusM || 15,
        color: pcColor,
        fillColor: pcColor,
        fillOpacity: 0.14,
        weight: 1.5,
      }).addTo(group);

      const pcIcon = L.divIcon({
        className: '',
        html: `<div style="padding:2px 7px;border-radius:8px;background:${pcColor};border:2px solid #FFFFFF;color:#090A0D;font-size:10px;font-weight:900;white-space:nowrap;box-shadow:0 3px 8px rgba(0,0,0,.65);">PC ${pc.number}</div>`,
        iconSize: [44, 22],
        iconAnchor: [22, 11],
      });

      const marker = L.marker([pc.lat, pc.lon], { icon: pcIcon });
      const speedLabel =
        passage?.speedKmh !== null && passage?.speedKmh !== undefined
          ? `${passage.speedKmh.toFixed(1)} km/h`
          : '--';
      const diffLabel =
        passage?.diffSec !== null && passage?.diffSec !== undefined
          ? `${passage.diffSec >= 0 ? '+' : ''}${passage.diffSec.toFixed(2)}s`
          : '--';
      const ptsLabel = passage
        ? `${passage.discarded ? `[${passage.absPoints}]` : passage.absPoints} pts`
        : '--';

      marker.bindPopup(
        `<div style="font-family:monospace;font-size:11px;line-height:1.45;color:#0f172a;min-width:170px;">
          <div style="font-weight:900;font-size:12px;margin-bottom:4px;">PC ${pc.number} · ${escapeHtml(pc.stageName)} (${pc.km.toFixed(2)} km)</div>
          <div><b>Hora Ideal:</b> ${escapeHtml(passage?.idealClockStr || '--:--:--.--')}</div>
          <div><b>Hora Real:</b> ${escapeHtml(passage?.passageClockStr || '--:--:--.--')}</div>
          <div><b>Velocidade no PC:</b> ${escapeHtml(speedLabel)}</div>
          <div><b>Diferença / Pontos:</b> ${escapeHtml(diffLabel)} (${escapeHtml(ptsLabel)})</div>
        </div>`
      );
      marker.on('click', () => {
        setSelectedPc({ pc, passage });
      });
      marker.addTo(group);
    }
  }, [event, officialPoints, open, submission]);

  if (!open) return null;

  const modalContent = (
    <div className="fixed inset-0 z-[120] flex flex-col bg-zinc-950 text-[var(--text-primary)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      {/* Cabeçalho */}
      <div className="shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-color)] px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs sm:text-sm font-black text-[var(--text-primary)] truncate">
            Traçado Comparativo · Nº {submission.carNumber} ({submission.pilotName} / {submission.navigatorName})
          </div>
          <div className="text-[11px] font-mono text-[var(--text-secondary)]">
            {event.name} · Total: <strong className="text-amber-300">{submission.totalPoints} pts</strong>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[40px] min-w-[40px] rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] flex items-center justify-center text-[var(--text-primary)] shrink-0"
          aria-label="Fechar mapa comparativo"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Área do Mapa */}
      <div className="relative flex-1 min-h-0 bg-zinc-950">
        <div ref={mapContainerRef} className="w-full h-full bg-zinc-950" />

        {/* Controles flutuantes no canto superior direito */}
        <div className="absolute top-3 right-3 z-[400] flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setLayerKind((k) => (k === 'satellite' ? 'streets' : 'satellite'))}
            className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-surface)]/92 backdrop-blur-md border border-[var(--border-color)] text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1.5 shadow-lg"
          >
            <Layers className="w-4 h-4 text-sky-400" />
            <span>{layerKind === 'satellite' ? 'Satélite' : 'Mapa'}</span>
          </button>
          <button
            type="button"
            onClick={handleFitBounds}
            className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-surface)]/92 backdrop-blur-md border border-[var(--border-color)] text-xs font-extrabold text-amber-300 flex items-center gap-1.5 shadow-lg"
          >
            <Crosshair className="w-4 h-4" />
            <span>Enquadrar</span>
          </button>
        </div>

        {/* Cartão de detalhe do PC selecionado */}
        {selectedPc && (
          <div className="absolute bottom-14 left-3 right-3 sm:left-auto sm:right-3 sm:w-80 z-[400] rounded-2xl bg-[var(--bg-surface)]/95 backdrop-blur-md border border-[var(--border-strong)] p-3 shadow-2xl">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-1.5 text-xs font-black text-[var(--text-primary)]">
                <Flag className="w-4 h-4 text-amber-400" />
                <span>
                  PC {selectedPc.pc.number} · {selectedPc.pc.stageName} ({selectedPc.pc.km.toFixed(2)} km)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPc(null)}
                className="p-1 rounded-lg bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono tabular-nums">
              <div className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)]">
                <div className="text-[9px] uppercase text-[var(--text-secondary)]">Hora Ideal</div>
                <div className="font-bold text-[var(--text-primary)]">
                  {selectedPc.passage?.idealClockStr || '--:--:--.--'}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)]">
                <div className="text-[9px] uppercase text-[var(--text-secondary)]">Hora Real</div>
                <div className="font-bold text-[var(--text-primary)]">
                  {selectedPc.passage?.passageClockStr || '--:--:--.--'}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)]">
                <div className="text-[9px] uppercase text-[var(--text-secondary)]">Velocidade no PC</div>
                <div className="font-bold text-sky-300">
                  {selectedPc.passage?.speedKmh !== null && selectedPc.passage?.speedKmh !== undefined
                    ? `${selectedPc.passage.speedKmh.toFixed(1)} km/h`
                    : '--'}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)]">
                <div className="text-[9px] uppercase text-[var(--text-secondary)]">Pontos / Delta</div>
                <div className="font-bold text-amber-300">
                  {selectedPc.passage
                    ? `${selectedPc.passage.absPoints} pts (${
                        selectedPc.passage.diffSec !== null
                          ? `${selectedPc.passage.diffSec >= 0 ? '+' : ''}${selectedPc.passage.diffSec.toFixed(2)}s`
                          : '--'
                      })`
                    : 'Sem passagem'}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Legenda fixa no rodapé do mapa */}
        <div className="absolute bottom-2 left-2 right-2 z-[400] rounded-xl bg-[var(--bg-surface)]/92 backdrop-blur-md border border-[var(--border-color)] px-3 py-1.5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[10px] font-bold">
          <span className="inline-flex items-center gap-1.5 text-sky-300">
            <span className="w-4 h-0.5 border-t-2 border-dashed border-sky-400 inline-block" />
            Traçado Oficial
          </span>
          <span className="inline-flex items-center gap-1.5 text-emerald-400">
            <span className="w-3 h-1.5 rounded-full bg-emerald-500 inline-block" />
            No Tempo (&le; 1.0s)
          </span>
          <span className="inline-flex items-center gap-1.5 text-amber-300">
            <span className="w-3 h-1.5 rounded-full bg-amber-500 inline-block" />
            Atenção (1s–3s)
          </span>
          <span className="inline-flex items-center gap-1.5 text-rose-400">
            <span className="w-3 h-1.5 rounded-full bg-rose-500 inline-block" />
            Fora do Ideal (&gt; 3s)
          </span>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalContent;
  return createPortal(modalContent, document.body);
};
