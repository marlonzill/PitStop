import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ArrowLeft, Award, ChevronRight, Crosshair, EyeOff, Layers, Map as MapIcon, Trophy } from 'lucide-react';
import type {
  DataloggerSubmission,
  EventCheckPoint,
  PcPassageResult,
  RallyCategory,
  RallyEvent,
} from '../types/rally';
import { createPitStopOfflineTileLayer } from '../utils/leafletOfflineLayer';
import { normalizeDataloggerSubmissionCba } from '../utils/dataloggerEngine';
import { haversineMeters, resolveEventCategories } from '../utils/rallyEngine';
import { normalizeEmail } from '../utils/rallyEventsStorage';
import { ComparativeTrackMapModal } from './ComparativeTrackMapModal';

interface PostRaceResultsViewProps {
  event: RallyEvent;
  dataloggers: DataloggerSubmission[];
  userEmail: string;
  userTeamId?: string | null;
  isOrganizerMode?: boolean;
  canAuditAllTeams?: boolean;
  initialSubTab?: 'resultados' | 'performance';
  initialTeamId?: string;
  onBack?: () => void;
}

function formatPts(value: number): string {
  return Math.round(value).toLocaleString('pt-BR');
}

function computeCompetitionRanks(
  entries: Array<{ teamId: string; score: number }>
): Map<string, number> {
  const sorted = [...entries].sort((a, b) => a.score - b.score);
  const rankMap = new Map<string, number>();
  let lastScore: number | null = null;
  let lastRank = 1;
  sorted.forEach((item, idx) => {
    if (lastScore !== null && item.score === lastScore) {
      rankMap.set(item.teamId, lastRank);
    } else {
      lastRank = idx + 1;
      lastScore = item.score;
      rankMap.set(item.teamId, lastRank);
    }
  });
  return rankMap;
}

function resolveOrderedStageNames(
  event: RallyEvent,
  subs: DataloggerSubmission[]
): string[] {
  if (event.stages && event.stages.length > 0) {
    return event.stages.map((s) => s.name).filter(Boolean);
  }
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const pc of event.pcs || []) {
    const name = pc.stageName || 'Prova 1';
    if (!seen.has(name)) {
      seen.add(name);
      ordered.push(name);
    }
  }
  if (ordered.length === 0) {
    for (const sub of subs) {
      for (const row of sub.pcPassages) {
        const name = row.stageName || 'Prova 1';
        if (!seen.has(name)) {
          seen.add(name);
          ordered.push(name);
        }
      }
    }
  }
  return ordered.length > 0 ? ordered : ['Prova 1'];
}

function buildStageGroups(sub: DataloggerSubmission) {
  const map = new Map<string, PcPassageResult[]>();
  for (const row of sub.pcPassages) {
    const stage = row.stageName || 'Prova 1';
    const arr = map.get(stage) || [];
    arr.push(row);
    map.set(stage, arr);
  }
  return Array.from(map.entries()).map(([stageName, rows]) => {
    const subtotal = rows.reduce(
      (sum, r) => sum + (r.discarded ? 0 : Math.abs(r.inPcPoints ?? r.absPoints ?? r.signedPoints)),
      0
    );
    return { stageName, rows, subtotal };
  });
}

function getPontosDisplay(r: PcPassageResult): { text: string; colorClass: string } {
  const absVal = Math.abs(r.inPcPoints ?? r.absPoints ?? r.signedPoints ?? 0);
  const isCeiling =
    r.status === 'NAO_PASSOU' ||
    r.discardReason === 'ceiling' ||
    absVal >= 6000;
  const isZero = r.status === 'PASSOU' && !isCeiling && r.signedPoints === 0;
  const isLate = !isCeiling && r.signedPoints > 0;
  const isEarly = !isCeiling && r.signedPoints < 0;

  // Preserva cor verde (+) / vermelho (-) mesmo quando descartado entre colchetes
  const colorClass = isCeiling
    ? 'text-rose-400 font-black'
    : isZero
      ? 'text-amber-300 font-black'
      : isLate
        ? 'text-emerald-400 font-bold'
        : isEarly
          ? 'text-rose-400 font-bold'
          : 'text-[var(--text-secondary)]';

  const rawText = isCeiling
    ? '6.000'
    : isZero
      ? '0'
      : isLate
        ? `+${formatPts(absVal)}`
        : `-${formatPts(absVal)}`;

  return {
    text: r.discarded ? `[${rawText}]` : rawText,
    colorClass,
  };
}

function computeBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const cosLat = Math.max(0.15, Math.cos((lat1 * Math.PI) / 180));
  const dLat = lat2 - lat1;
  const dLon = (lon2 - lon1) * cosLat;
  return (Math.atan2(dLon, dLat) * 180) / Math.PI;
}

function computeNormalCrossSegment(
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
  const baseNormLat = -bearingLon;
  const baseNormLon = bearingLat;
  const rad = ((angleOffsetDeg || 0) * Math.PI) / 180;
  const normLon = baseNormLon * Math.cos(rad) - baseNormLat * Math.sin(rad);
  const normLat = baseNormLon * Math.sin(rad) + baseNormLat * Math.cos(rad);
  const metersPerDegLat = 111320;
  const dLatDeg = (normLat * halfWidthMeters) / metersPerDegLat;
  const dLonDeg = (normLon * halfWidthMeters) / (metersPerDegLat * cosLat);
  return [
    [lat - dLatDeg, lon - dLonDeg],
    [lat + dLatDeg, lon + dLonDeg],
  ];
}

const PerformanceSatellitePanel: React.FC<{
  event: RallyEvent;
  submission: DataloggerSubmission;
  focusedPcKey: string | null;
  onSelectPcKey: (key: string) => void;
}> = ({ event, submission, focusedPcKey, onSelectPcKey }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.GridLayer | null>(null);
  const overlayRef = useRef<L.LayerGroup | null>(null);
  const pcMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const [layerKind, setLayerKind] = useState<'satellite' | 'streets'>('satellite');

  const teamTrackPts = useMemo(() => {
    if (submission.trackPoints && submission.trackPoints.length >= 2) {
      return submission.trackPoints.map((p) => ({ lat: p.lat, lon: p.lon }));
    }
    if (event.officialTrack && event.officialTrack.length >= 2) {
      return event.officialTrack.map((p) => ({ lat: p.lat, lon: p.lon }));
    }
    return event.pcs.map((pc) => ({ lat: pc.lat, lon: pc.lon }));
  }, [event.officialTrack, event.pcs, submission.trackPoints]);

  const boundsLatLngs = useMemo(() => {
    const pts: L.LatLngExpression[] = [];
    for (const p of teamTrackPts) {
      if (Number.isFinite(p.lat) && Number.isFinite(p.lon)) pts.push([p.lat, p.lon]);
    }
    for (const pc of event.pcs) {
      if (Number.isFinite(pc.lat) && Number.isFinite(pc.lon)) pts.push([pc.lat, pc.lon]);
    }
    return pts;
  }, [event.pcs, teamTrackPts]);

  const fitAll = () => {
    const map = mapRef.current;
    if (!map || boundsLatLngs.length === 0) return;
    if (boundsLatLngs.length === 1) {
      map.setView(boundsLatLngs[0], 16);
      return;
    }
    map.fitBounds(L.latLngBounds(boundsLatLngs), { padding: [28, 28], maxZoom: 17 });
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const initialCenter: L.LatLngExpression = boundsLatLngs[0] || [-27.67286, -52.3512];
    const map = L.map(el, {
      center: initialCenter,
      zoom: 15,
      zoomControl: false,
      attributionControl: false,
    });
    mapRef.current = map;

    const baseLayer = createPitStopOfflineTileLayer(layerKind, 18);
    baseLayer.addTo(map);
    baseLayerRef.current = baseLayer;

    const overlay = L.layerGroup().addTo(map);
    overlayRef.current = overlay;

    if (boundsLatLngs.length >= 2) {
      map.fitBounds(L.latLngBounds(boundsLatLngs), { padding: [28, 28], maxZoom: 17 });
    }

    const timer = window.setTimeout(() => map.invalidateSize(), 120);
    const resizeObs =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => map.invalidateSize())
        : null;
    resizeObs?.observe(el);

    return () => {
      window.clearTimeout(timer);
      resizeObs?.disconnect();
      map.remove();
      mapRef.current = null;
      baseLayerRef.current = null;
      overlayRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (baseLayerRef.current) map.removeLayer(baseLayerRef.current);
    const next = createPitStopOfflineTileLayer(layerKind, 18);
    next.addTo(map);
    baseLayerRef.current = next;
  }, [layerKind]);

  // Renderiza trilha verde com setas direcionais e linha transversal vermelha dos PCs
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    overlay.clearLayers();
    pcMarkersRef.current.clear();

    // Traçado oficial discreto ao fundo (quando o track da dupla existir)
    if (event.officialTrack && event.officialTrack.length >= 2) {
      L.polyline(
        event.officialTrack.map((p) => [p.lat, p.lon] as L.LatLngExpression),
        {
          color: '#38BDF8',
          weight: 2.5,
          opacity: 0.45,
          dashArray: '5 5',
        }
      ).addTo(overlay);
    }

    // Trilha verde da dupla com setas direcionais
    if (teamTrackPts.length >= 2) {
      L.polyline(
        teamTrackPts.map((p) => [p.lat, p.lon] as L.LatLngExpression),
        {
          color: '#10B981',
          weight: 4.5,
          opacity: 0.96,
          lineCap: 'round',
        }
      ).addTo(overlay);

      const arrowStep = Math.max(2, Math.floor(teamTrackPts.length / 10));
      for (let i = 0; i < teamTrackPts.length - 1; i += arrowStep) {
        const a = teamTrackPts[i];
        const b = teamTrackPts[i + 1];
        const deg = computeBearingDeg(a.lat, a.lon, b.lat, b.lon);
        L.marker([(a.lat + b.lat) / 2, (a.lon + b.lon) / 2], {
          interactive: false,
          icon: L.divIcon({
            className: '',
            html: `<div style="transform:rotate(${deg.toFixed(1)}deg);color:#34D399;font-size:13px;font-weight:900;text-shadow:0 1px 3px #000;">▲</div>`,
            iconSize: [14, 14],
            iconAnchor: [7, 7],
          }),
        }).addTo(overlay);
      }
    }

    const passageByPcId = new Map(submission.pcPassages.map((p) => [p.pcId, p]));
    const passageByPcNum = new Map(submission.pcPassages.map((p) => [p.pcNumber, p]));

    event.pcs.forEach((pc: EventCheckPoint) => {
      const pcKey = pc.id || String(pc.number);
      const passage = passageByPcId.get(pc.id) || passageByPcNum.get(pc.number);
      const isFocused = focusedPcKey === pcKey || focusedPcKey === String(pc.number);

      // Linha vermelha transversal cruzando a via (com ângulo configurável)
      const crossSeg = computeNormalCrossSegment(
        pc.lat,
        pc.lon,
        teamTrackPts,
        isFocused ? 24 : 18,
        pc.lineAngleDeg ?? 0
      );
      L.polyline(crossSeg, {
        color: '#EF4444',
        weight: isFocused ? 6 : 4.5,
        opacity: 0.98,
      }).addTo(overlay);

      L.circle([pc.lat, pc.lon], {
        radius: pc.radiusM || 15,
        color: '#EF4444',
        fillColor: '#EF4444',
        fillOpacity: isFocused ? 0.25 : 0.1,
        weight: isFocused ? 2 : 1,
      }).addTo(overlay);

      const badgeBg = isFocused ? '#FBBF24' : '#DC2626';
      const badgeText = isFocused ? '#090A0D' : '#FFFFFF';
      const marker = L.marker([pc.lat, pc.lon], {
        icon: L.divIcon({
          className: '',
          html: `<div style="padding:2px 6px;border-radius:7px;background:${badgeBg};color:${badgeText};border:2px solid #FFFFFF;font-family:monospace;font-size:10px;font-weight:900;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.8);">PC ${pc.number}${pc.hiddenFromRoadbook ? '·SEC' : ''}</div>`,
          iconSize: [64, 22],
          iconAnchor: [32, 11],
        }),
      });

      const ptsLabel = passage ? getPontosDisplay(passage).text : '--';
      const spdLabel =
        passage?.speedKmh !== null && passage?.speedKmh !== undefined
          ? `${passage.speedKmh.toFixed(1)} km/h`
          : '--';
      marker.bindPopup(
        `<div style="font-family:monospace;font-size:11px;line-height:1.4;color:#0f172a;">
          <div style="font-weight:900;font-size:12px;">PC ${pc.number} · ${pc.km.toFixed(3)} km${pc.hiddenFromRoadbook ? ' (Secreto)' : ''}</div>
          <div><b>Ideal:</b> ${passage?.idealClockStr || '--:--:--.--'}</div>
          <div><b>Passagem:</b> ${passage?.passageClockStr || '--:--:--.--'}</div>
          <div><b>Pontos:</b> ${ptsLabel} · <b>Vel:</b> ${spdLabel}</div>
        </div>`
      );
      marker.on('click', () => onSelectPcKey(pcKey));
      marker.addTo(overlay);
      pcMarkersRef.current.set(pcKey, marker);
      pcMarkersRef.current.set(String(pc.number), marker);
    });
  }, [event.officialTrack, event.pcs, focusedPcKey, onSelectPcKey, submission, teamTrackPts]);

  // Centraliza automaticamente no PC clicado na tabela à esquerda
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusedPcKey) return;
    const targetPc = event.pcs.find(
      (pc) => pc.id === focusedPcKey || String(pc.number) === focusedPcKey
    );
    if (!targetPc || !Number.isFinite(targetPc.lat) || !Number.isFinite(targetPc.lon)) return;
    map.setView([targetPc.lat, targetPc.lon], 18, { animate: true });
    const marker = pcMarkersRef.current.get(focusedPcKey);
    marker?.openPopup();
  }, [event.pcs, focusedPcKey]);

  return (
    <div className="relative h-full w-full min-h-0 bg-[var(--bg-app)]">
      <div ref={containerRef} className="h-full w-full" />

      <div className="absolute top-2.5 right-2.5 z-[400] flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setLayerKind((k) => (k === 'satellite' ? 'streets' : 'satellite'))}
          className="min-h-[34px] px-2.5 rounded-xl bg-[var(--bg-surface)]/92 backdrop-blur-md border border-[var(--border-color)] text-[11px] font-extrabold text-[var(--text-primary)] flex items-center gap-1 shadow-lg"
        >
          <Layers className="w-3.5 h-3.5 text-sky-400" />
          <span>{layerKind === 'satellite' ? 'Satélite' : 'Mapa'}</span>
        </button>
        <button
          type="button"
          onClick={fitAll}
          className="min-h-[34px] px-2.5 rounded-xl bg-[var(--bg-surface)]/92 backdrop-blur-md border border-[var(--border-color)] text-[11px] font-extrabold text-amber-300 flex items-center gap-1 shadow-lg"
        >
          <Crosshair className="w-3.5 h-3.5" />
          <span>Enquadrar</span>
        </button>
      </div>

      <div className="absolute bottom-2 left-2 right-2 z-[400] rounded-xl bg-[var(--bg-surface)]/90 backdrop-blur-md border border-[var(--border-color)] px-2.5 py-1 flex flex-wrap items-center justify-between gap-2 text-[10px] font-bold">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1 text-emerald-400">
            <span className="w-3 h-1 rounded-full bg-emerald-500 inline-block" /> Trilha Dupla ▲
          </span>
          <span className="inline-flex items-center gap-1 text-rose-400">
            <span className="w-3 h-1 rounded-full bg-red-500 inline-block" /> Linha PC
          </span>
        </div>
        <span className="text-[var(--text-secondary)]">Toque num PC na tabela para dar zoom</span>
      </div>
    </div>
  );
};

export const PostRaceResultsView: React.FC<PostRaceResultsViewProps> = ({
  event,
  dataloggers,
  userEmail,
  userTeamId,
  isOrganizerMode = false,
  canAuditAllTeams = false,
  initialSubTab = 'resultados',
  initialTeamId = '',
  onBack,
}) => {
  const eventSubs = useMemo(
    () =>
      dataloggers
        .filter((d) => d.eventId === event.id)
        .map((d) => normalizeDataloggerSubmissionCba(d)),
    [dataloggers, event.id]
  );

  const normalizedUser = normalizeEmail(userEmail);
  const effectiveOrganizer = Boolean(isOrganizerMode || canAuditAllTeams);

  const mySub = useMemo(() => {
    if (userTeamId) {
      const byId = eventSubs.find((s) => s.teamId === userTeamId);
      if (byId) return byId;
    }
    if (normalizedUser) {
      const byEmail = eventSubs.find(
        (s) =>
          normalizeEmail(s.navigatorEmail || '') === normalizedUser ||
          normalizeEmail(s.pilotEmail || '') === normalizedUser
      );
      if (byEmail) return byEmail;
    }
    return eventSubs[0] || null;
  }, [eventSubs, normalizedUser, userTeamId]);

  const eventCategories = useMemo(
    () =>
      resolveEventCategories(
        event,
        eventSubs.map((s) => s.category)
      ),
    [event, eventSubs]
  );

  const defaultCategory = useMemo<RallyCategory>(() => {
    if (mySub && eventCategories.includes(mySub.category)) return mySub.category;
    const withData = eventCategories.find((c) => eventSubs.some((s) => s.category === c));
    return withData || eventCategories[0] || 'Graduado';
  }, [eventCategories, eventSubs, mySub]);

  const [subTab, setSubTab] = useState<'resultados' | 'performance'>(initialSubTab);
  const [selectedCategory, setSelectedCategory] = useState<RallyCategory>(defaultCategory);
  const [selectedTeamId, setSelectedTeamId] = useState<string>(initialTeamId);
  const [compareTeamId, setCompareTeamId] = useState<string>('');
  const [showMap, setShowMap] = useState<boolean>(false);
  const [focusedPcKey, setFocusedPcKey] = useState<string | null>(null);
  const [mapModalSub, setMapModalSub] = useState<DataloggerSubmission | null>(null);

  useEffect(() => {
    if (!eventCategories.includes(selectedCategory)) {
      setSelectedCategory(defaultCategory);
    }
  }, [defaultCategory, eventCategories, selectedCategory]);

  useEffect(() => {
    if (initialTeamId) {
      setSelectedTeamId(initialTeamId);
    }
  }, [initialTeamId]);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  const stageNames = useMemo(
    () => resolveOrderedStageNames(event, eventSubs),
    [event, eventSubs]
  );
  const isMultiStage = stageNames.length > 1;

  const standingsByCategory = useMemo(() => {
    return eventSubs
      .filter((s) => s.category === selectedCategory)
      .sort((a, b) => a.totalPoints - b.totalPoints);
  }, [eventSubs, selectedCategory]);

  // Ranking por etapa dentro da categoria ativa (usado somente quando isMultiStage === true)
  const stageRanksForCategory = useMemo(() => {
    const result = new Map<string, Map<string, { rank: number; points: number }>>();
    if (!isMultiStage) return result;
    for (const stage of stageNames) {
      const entries = standingsByCategory.map((sub) => {
        const stagePts =
          sub.stageTotals?.[stage] ??
          sub.pcPassages
            .filter((p) => (p.stageName || 'Prova 1') === stage)
            .reduce(
              (sum, p) =>
                sum + (p.discarded ? 0 : Math.abs(p.inPcPoints ?? p.absPoints ?? p.signedPoints ?? 0)),
              0
            );
        return { teamId: sub.teamId, score: stagePts };
      });
      const ranks = computeCompetitionRanks(entries);
      const perTeam = new Map<string, { rank: number; points: number }>();
      entries.forEach((e) => {
        perTeam.set(e.teamId, {
          rank: ranks.get(e.teamId) ?? 1,
          points: e.score,
        });
      });
      result.set(stage, perTeam);
    }
    return result;
  }, [isMultiStage, stageNames, standingsByCategory]);

  const inspectedSub = useMemo(() => {
    if (selectedTeamId) {
      const found = eventSubs.find((s) => s.teamId === selectedTeamId);
      if (found) return found;
    }
    return mySub || eventSubs[0] || null;
  }, [eventSubs, mySub, selectedTeamId]);

  // Posição NoPC e AtéPC dentro da mesma categoria para a dupla inspecionada
  const { noPcRankByKey, atePcRankByKey } = useMemo(() => {
    const noPcMap = new Map<string, number>();
    const atePcMap = new Map<string, number>();
    if (!inspectedSub) return { noPcRankByKey: noPcMap, atePcRankByKey: atePcMap };

    const catSubs = eventSubs.filter((s) => s.category === inspectedSub.category);
    const runningTotals = new Map<string, number>();
    catSubs.forEach((s) => runningTotals.set(s.teamId, 0));

    // Ordena PCs na mesma sequência oficial da dupla inspecionada
    for (const row of inspectedSub.pcPassages) {
      const pcKey = row.pcId || String(row.pcNumber);
      const singlePcEntries: Array<{ teamId: string; score: number }> = [];
      const cumPcEntries: Array<{ teamId: string; score: number }> = [];

      for (const teamSub of catSubs) {
        const match = teamSub.pcPassages.find(
          (p) => p.pcId === row.pcId || p.pcNumber === row.pcNumber
        );
        const rawPts = match
          ? Math.abs(match.inPcPoints ?? match.absPoints ?? match.signedPoints ?? 0)
          : 6000;
        const effectivePts = match ? (match.discarded ? 0 : rawPts) : 6000;
        const prevCum = runningTotals.get(teamSub.teamId) || 0;
        const nextCum = prevCum + effectivePts;
        runningTotals.set(teamSub.teamId, nextCum);

        singlePcEntries.push({ teamId: teamSub.teamId, score: rawPts });
        cumPcEntries.push({ teamId: teamSub.teamId, score: nextCum });
      }

      const singleRanks = computeCompetitionRanks(singlePcEntries);
      const cumRanks = computeCompetitionRanks(cumPcEntries);
      noPcMap.set(pcKey, singleRanks.get(inspectedSub.teamId) ?? 1);
      atePcMap.set(pcKey, cumRanks.get(inspectedSub.teamId) ?? 1);
    }

    return { noPcRankByKey: noPcMap, atePcRankByKey: atePcMap };
  }, [eventSubs, inspectedSub]);

  const inspectedStageGroups = useMemo(
    () => (inspectedSub ? buildStageGroups(inspectedSub) : []),
    [inspectedSub]
  );

  const compareSub = useMemo(() => {
    if (!compareTeamId || !inspectedSub) return null;
    if (compareTeamId === inspectedSub.teamId) return null;
    return eventSubs.find((s) => s.teamId === compareTeamId) || null;
  }, [compareTeamId, eventSubs, inspectedSub]);

  useEffect(() => {
    if (inspectedSub && compareTeamId === inspectedSub.teamId) {
      setCompareTeamId('');
    }
  }, [compareTeamId, inspectedSub]);

  const openTeamPerformance = (teamId: string) => {
    setSelectedTeamId(teamId);
    setFocusedPcKey(null);
    setCompareTeamId('');
    setShowMap(false);
    setSubTab('performance');
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Cabeçalho único e limpo da área de Resultados */}
      {onBack ? (
        <div className="shrink-0 border-b border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2">
          <div className="mx-auto w-full max-w-7xl flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <button
                type="button"
                onClick={onBack}
                className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1.5 shrink-0 whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Voltar</span>
              </button>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-black text-[var(--text-primary)] truncate leading-tight">
                  {event.name}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] truncate leading-tight">
                  {event.location ? `${event.location} · ` : ''}
                  {event.date}
                </div>
              </div>
            </div>

            <div className="inline-flex items-center p-1 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] shrink-0">
              <button
                type="button"
                onClick={() => setSubTab('resultados')}
                className={`min-h-[34px] px-3 rounded-lg text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  subTab === 'resultados'
                    ? 'bg-amber-400 text-zinc-950 shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Trophy className="w-3.5 h-3.5" />
                <span>Resultados</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('performance')}
                className={`min-h-[34px] px-3 rounded-lg text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  subTab === 'performance'
                    ? 'bg-amber-400 text-zinc-950 shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Award className="w-3.5 h-3.5" />
                <span>Performance</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="shrink-0 border-b border-[var(--border-color)] bg-[var(--bg-surface)]">
          <div className="mx-auto w-full max-w-7xl grid grid-cols-2">
            <button
              type="button"
              onClick={() => setSubTab('resultados')}
              className={`min-h-[44px] text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                subTab === 'resultados'
                  ? 'border-amber-400 text-amber-300 bg-amber-400/10'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Trophy className="w-4 h-4" /> Resultados
            </button>
            <button
              type="button"
              onClick={() => setSubTab('performance')}
              className={`min-h-[44px] text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                subTab === 'performance'
                  ? 'border-amber-400 text-amber-300 bg-amber-400/10'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Award className="w-4 h-4" /> Performance
            </button>
          </div>
        </div>
      )}

      {subTab === 'resultados' ? (
        /* Classificação Geral por Categoria em Lista Vertical Única */
        <div className="flex-1 flex flex-col min-h-0 mx-auto w-full max-w-6xl">
          <div className="shrink-0 p-2.5 border-b border-[var(--border-color)] bg-[var(--bg-surface)]">
            <div className="max-w-3xl mx-auto w-full flex gap-1.5 overflow-x-auto">
              {eventCategories.map((cat) => {
                const active = selectedCategory === cat;
                const catCount = eventSubs.filter((s) => s.category === cat).length;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`min-h-[40px] px-3.5 rounded-xl text-xs font-black uppercase tracking-wide shrink-0 border transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-amber-400 text-zinc-950 border-amber-300'
                        : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border-color)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    {cat} ({catCount})
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 sm:p-4">
            {standingsByCategory.length === 0 ? (
              <div className="text-center py-12 text-xs text-[var(--text-secondary)]">
                Nenhuma apuração registrada nesta categoria ainda.
              </div>
            ) : (
              <div className="flex flex-col gap-2.5 max-w-3xl mx-auto w-full">
                <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                  <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                    Toque em qualquer dupla para abrir a Performance PC a PC.
                  </span>
                </div>
                {standingsByCategory.map((row, idx) => {
                    const isMine =
                      Boolean(normalizedUser) &&
                      (normalizeEmail(row.navigatorEmail || '') === normalizedUser ||
                        normalizeEmail(row.pilotEmail || '') === normalizedUser);

                    return (
                      <button
                        key={row.teamId}
                        type="button"
                        onClick={() => openTeamPerformance(row.teamId)}
                        className={`w-full text-left p-3.5 rounded-xl border flex flex-col gap-2 transition hover:border-amber-400/70 active:scale-[0.99] cursor-pointer ${
                          isMine
                            ? 'bg-amber-400/12 border-amber-400/60'
                            : 'bg-[var(--bg-card)] border-[var(--border-color)] hover:bg-[var(--bg-elevated)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 w-full">
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`w-9 h-9 rounded-lg flex items-center justify-center font-mono tabular-nums font-black text-sm shrink-0 ${
                                idx === 0
                                  ? 'bg-amber-400 text-zinc-950'
                                  : idx === 1
                                    ? 'bg-zinc-300 text-zinc-950'
                                    : idx === 2
                                      ? 'bg-amber-700 text-white'
                                      : 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                              }`}
                            >
                              {idx + 1}º
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-black text-[var(--text-primary)] truncate">
                                {row.pilotName} / {row.navigatorName}
                              </div>
                              <div className="text-[11px] text-[var(--text-secondary)] font-mono truncate">
                                Nº {row.carNumber} · Largada {row.startTime}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <div className="text-right">
                              <div className="text-lg font-mono tabular-nums font-black text-amber-300 leading-none">
                                {formatPts(row.totalPoints)}
                              </div>
                              <div className="text-[9px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)] mt-0.5">
                                pontos
                              </div>
                            </div>
                            <ChevronRight className="w-4 h-4 text-[var(--text-secondary)]" />
                          </div>
                        </div>

                        {isMultiStage && (
                          <div className="flex flex-wrap gap-1.5 pt-1.5 border-t border-[var(--border-color)]/60">
                            {stageNames.map((stage) => {
                              const stInfo = stageRanksForCategory.get(stage)?.get(row.teamId);
                              if (!stInfo) return null;
                              return (
                                <span
                                  key={stage}
                                  className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[10px] font-mono tabular-nums font-bold text-[var(--text-secondary)] whitespace-nowrap"
                                >
                                  <span className="uppercase text-[var(--text-primary)] font-sans font-extrabold">
                                    {stage}:
                                  </span>{' '}
                                  {stInfo.rank}º ({formatPts(stInfo.points)})
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </button>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      ) : !inspectedSub ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <Trophy className="w-10 h-10 text-amber-400/70 mb-2" />
          <h4 className="text-base font-black text-[var(--text-primary)]">
            Nenhuma apuração disponível ainda
          </h4>
          <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-xs leading-relaxed">
            Assim que o primeiro datalogger for apurado neste evento, a planilha PC a PC
            ficará disponível aqui e na aba Resultados.
          </p>
        </div>
      ) : (
        /* Performance: Tabela em Tela Cheia por Padrão + Comparador entre Duplas + Mapa Sob Demanda */
        <div
          className={`flex-1 min-h-0 flex flex-col mx-auto w-full max-w-7xl overflow-hidden ${
            showMap && !compareSub ? 'lg:grid lg:grid-cols-[1.05fr_0.95fr]' : ''
          }`}
        >
          {/* Painel Principal: Cabeçalho + Seletor Comparador + Tabela Rolável + Rodapé Fixo */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Topo Fixo: ← Voltar · Título Performance · Comparador · Ver/Ocultar Mapa */}
            <div className="shrink-0 px-3 py-2 bg-[var(--bg-card)] border-b border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {!onBack && (
                  <button
                    type="button"
                    onClick={() => setSubTab('resultados')}
                    aria-label="Voltar aos Resultados"
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] border border-[var(--border-color)] flex items-center justify-center text-[var(--text-primary)] shrink-0"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-sm font-black text-[var(--text-primary)] leading-tight">
                      Performance
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] truncate">
                    Nº {inspectedSub.carNumber} · {inspectedSub.pilotName} /{' '}
                    {inspectedSub.navigatorName} · {inspectedSub.category}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {(effectiveOrganizer || eventSubs.length > 1) && (
                  <select
                    aria-label="Selecionar dupla"
                    value={inspectedSub.teamId}
                    onChange={(e) => {
                      setSelectedTeamId(e.target.value);
                      setFocusedPcKey(null);
                    }}
                    className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-xs font-bold text-amber-300 max-w-[190px]"
                  >
                    {eventSubs.map((s) => (
                      <option key={s.teamId} value={s.teamId}>
                        Nº {s.carNumber} · {s.pilotName} ({s.category})
                      </option>
                    ))}
                  </select>
                )}

                {eventSubs.length > 1 && (
                  <label className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--text-secondary)]">
                    <span className="hidden sm:inline whitespace-nowrap">Comparar pontos com:</span>
                    <select
                      aria-label="Comparar pontos com concorrente"
                      value={compareTeamId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setCompareTeamId(nextId);
                        if (nextId) {
                          setShowMap(false);
                        }
                      }}
                      className={`min-h-[40px] px-2.5 rounded-xl border text-xs font-bold max-w-[220px] ${
                        compareSub
                          ? 'bg-sky-500/15 border-sky-400/50 text-sky-300'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-color)] text-[var(--text-primary)]'
                      }`}
                    >
                      <option value="">Comparar: Nenhuma</option>
                      {eventSubs
                        .filter((s) => s.teamId !== inspectedSub.teamId)
                        .map((s) => (
                          <option key={s.teamId} value={s.teamId}>
                            vs Nº {s.carNumber} · {s.pilotName} ({s.category})
                          </option>
                        ))}
                    </select>
                  </label>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (showMap) {
                      setShowMap(false);
                    } else {
                      setCompareTeamId('');
                      setShowMap(true);
                    }
                  }}
                  className={`min-h-[40px] px-3 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                    showMap && !compareSub
                      ? 'bg-amber-400 text-zinc-950 border-amber-300'
                      : 'bg-sky-500/20 hover:bg-sky-500/30 border-sky-400/40 text-sky-400'
                  }`}
                >
                  {showMap && !compareSub ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>Ocultar Mapa</span>
                    </>
                  ) : (
                    <>
                      <MapIcon className="w-3.5 h-3.5" />
                      <span>Ver Mapa</span>
                    </>
                  )}
                </button>

                {showMap && !compareSub && (
                  <button
                    type="button"
                    onClick={() => setMapModalSub(inspectedSub)}
                    className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] border border-[var(--border-color)] text-[11px] font-bold text-[var(--text-primary)] hidden sm:flex items-center gap-1 whitespace-nowrap"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    <span>Expandir</span>
                  </button>
                )}
              </div>
            </div>

            {/* Wrapper com scroll horizontal seguro no modo comparativo */}
            <div className="flex-1 min-h-0 flex flex-col overflow-x-auto">
              <div
                className={`flex-1 min-h-0 flex flex-col ${
                  compareSub ? 'min-w-[540px] sm:min-w-0' : 'w-full'
                }`}
              >
                {/* Cabeçalho Fixo da Tabela PC a PC */}
                <div
                  className={`shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-color)] px-2 sm:px-3 py-2 grid items-center gap-1 text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-[var(--text-secondary)] ${
                    compareSub
                      ? 'grid-cols-[36px_1fr_1fr_70px_80px_54px_42px_44px] sm:grid-cols-[46px_1fr_1fr_84px_104px_68px_50px_54px]'
                      : 'grid-cols-[40px_1fr_1fr_68px_46px_48px] sm:grid-cols-[50px_1fr_1fr_84px_54px_58px]'
                  }`}
                >
                  <span className="whitespace-nowrap">PC</span>
                  <span className="whitespace-nowrap">IDEAL</span>
                  <span className="whitespace-nowrap">PASSAGEM</span>
                  <span className="text-right whitespace-nowrap">PONTOS</span>
                  {compareSub && (
                    <>
                      <span className="text-right whitespace-nowrap text-sky-400">
                        CONCORRENTE (PTS)
                      </span>
                      <span className="text-right whitespace-nowrap">DIF</span>
                    </>
                  )}
                  <span className="text-right whitespace-nowrap">NoPC</span>
                  <span className="text-right whitespace-nowrap">AtéPC</span>
                </div>

                {/* Corpo Rolável PC a PC */}
                <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--border-color)]">
                  {(isMultiStage
                    ? inspectedStageGroups
                    : [{ stageName: '', rows: inspectedSub.pcPassages, subtotal: inspectedSub.totalPoints }]
                  ).map((grp, grpIdx) => (
                    <React.Fragment key={grp.stageName || `single_${grpIdx}`}>
                      {isMultiStage && (
                        <div className="bg-[var(--bg-elevated)] px-3 py-1.5 flex items-center justify-between gap-2 border-y border-[var(--border-color)]">
                          <span className="text-[11px] font-black uppercase tracking-wider text-amber-300">
                            {grp.stageName}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums font-black text-amber-300 whitespace-nowrap">
                            PONTUAÇÃO: {formatPts(grp.subtotal)}
                          </span>
                        </div>
                      )}

                      {grp.rows.map((r) => {
                        const pcKey = r.pcId || String(r.pcNumber);
                        const { text: ptsText, colorClass } = getPontosDisplay(r);
                        const noPcRank = noPcRankByKey.get(pcKey) ?? 1;
                        const atePcRank = atePcRankByKey.get(pcKey) ?? 1;
                        const isFocused =
                          focusedPcKey === pcKey || focusedPcKey === String(r.pcNumber);

                        const compRow = compareSub
                          ? compareSub.pcPassages.find(
                              (p) => p.pcId === r.pcId || p.pcNumber === r.pcNumber
                            )
                          : undefined;
                        const compDisp = compRow
                          ? getPontosDisplay(compRow)
                          : { text: '--', colorClass: 'text-[var(--text-secondary)]' };

                        const myEffectivePts = r.discarded
                          ? 0
                          : Math.abs(r.inPcPoints ?? r.absPoints ?? r.signedPoints ?? 0);
                        const compEffectivePts = compRow
                          ? compRow.discarded
                            ? 0
                            : Math.abs(compRow.inPcPoints ?? compRow.absPoints ?? compRow.signedPoints ?? 0)
                          : null;
                        const diffPts =
                          compEffectivePts !== null
                            ? myEffectivePts - compEffectivePts
                            : null;
                        const diffStr =
                          diffPts === null
                            ? '--'
                            : diffPts < 0
                              ? `-${formatPts(Math.abs(diffPts))}`
                              : diffPts > 0
                                ? `+${formatPts(diffPts)}`
                                : '0';
                        const diffClass =
                          diffPts === null || diffPts === 0
                            ? 'text-[var(--text-secondary)]'
                            : diffPts < 0
                              ? 'text-emerald-400 font-black'
                              : 'text-rose-400 font-black';

                        return (
                          <button
                            type="button"
                            key={pcKey}
                            onClick={() => setFocusedPcKey(pcKey)}
                            className={`w-full text-left px-2 sm:px-3 py-2 grid items-center gap-1 font-mono tabular-nums text-[11px] sm:text-xs transition cursor-pointer ${
                              compareSub
                                ? 'grid-cols-[36px_1fr_1fr_70px_80px_54px_42px_44px] sm:grid-cols-[46px_1fr_1fr_84px_104px_68px_50px_54px]'
                                : 'grid-cols-[40px_1fr_1fr_68px_46px_48px] sm:grid-cols-[50px_1fr_1fr_84px_54px_58px]'
                            } ${
                              isFocused
                                ? 'bg-amber-400/18 ring-1 ring-inset ring-amber-400/60'
                                : r.discarded
                                  ? 'bg-[var(--bg-app)]/80 hover:bg-[var(--bg-elevated)]'
                                  : 'bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)]'
                            }`}
                          >
                            <span className="font-black text-[var(--text-primary)] whitespace-nowrap">
                              {r.pcNumber}
                            </span>
                            <span className="text-[var(--text-secondary)] whitespace-nowrap truncate">
                              {r.idealClockStr}
                            </span>
                            <span className="text-[var(--text-primary)] font-semibold whitespace-nowrap truncate">
                              {r.passageClockStr}
                            </span>
                            <span className={`text-right whitespace-nowrap ${colorClass}`}>
                              {ptsText}
                            </span>
                            {compareSub && (
                              <>
                                <span
                                  className={`text-right whitespace-nowrap ${compDisp.colorClass}`}
                                >
                                  {compDisp.text}
                                </span>
                                <span className={`text-right whitespace-nowrap ${diffClass}`}>
                                  {diffStr}
                                </span>
                              </>
                            )}
                            <span className="text-right text-[var(--text-secondary)] font-semibold whitespace-nowrap">
                              {noPcRank}º
                            </span>
                            <span className="text-right font-bold text-[var(--text-primary)] whitespace-nowrap">
                              {atePcRank}º
                            </span>
                          </button>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </div>
              </div>
            </div>

            {/* Rodapé Fixo Inferior com Total Oficial e Saldo Comparativo */}
            <div className="shrink-0 bg-[var(--bg-card)] border-t border-amber-400/50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
              <span className="text-xs font-black uppercase tracking-wider text-[var(--text-secondary)]">
                Nº {inspectedSub.carNumber} · {inspectedSub.category}
                {compareSub ? ` vs Nº ${compareSub.carNumber}` : ''}
              </span>
              {compareSub ? (
                <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-xs sm:text-sm">
                  <span className="font-black text-amber-300">
                    Total: {formatPts(inspectedSub.totalPoints)}
                  </span>
                  <span className="font-bold text-sky-400">
                    Conc.: {formatPts(compareSub.totalPoints)}
                  </span>
                  {(() => {
                    const totalDiff = Math.round(
                      inspectedSub.totalPoints - compareSub.totalPoints
                    );
                    const totalDiffStr =
                      totalDiff < 0
                        ? `-${formatPts(Math.abs(totalDiff))} pts (vantagem)`
                        : totalDiff > 0
                          ? `+${formatPts(totalDiff)} pts`
                          : '0 pts (empate)';
                    return (
                      <span
                        className={`font-black ${
                          totalDiff < 0
                            ? 'text-emerald-400'
                            : totalDiff > 0
                              ? 'text-rose-400'
                              : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Saldo: {totalDiffStr}
                      </span>
                    );
                  })()}
                </div>
              ) : (
                <span className="text-lg font-mono tabular-nums font-black text-amber-300 whitespace-nowrap">
                  Total: {formatPts(inspectedSub.totalPoints)}
                </span>
              )}
            </div>
          </div>

          {/* Painel Direito: Mapa Satélite Interativo Sob Demanda (Oculto quando modal comparativo estiver aberto) */}
          {showMap && !compareSub && !mapModalSub && (
            <div className="h-[240px] shrink-0 lg:h-full lg:min-h-0 border-t lg:border-t-0 lg:border-l border-[var(--border-color)] overflow-hidden">
              <PerformanceSatellitePanel
                event={event}
                submission={inspectedSub}
                focusedPcKey={focusedPcKey}
                onSelectPcKey={setFocusedPcKey}
              />
            </div>
          )}
        </div>
      )}

      {mapModalSub && (
        <ComparativeTrackMapModal
          open={Boolean(mapModalSub)}
          event={event}
          submission={mapModalSub}
          onClose={() => setMapModalSub(null)}
        />
      )}
    </div>
  );
};
