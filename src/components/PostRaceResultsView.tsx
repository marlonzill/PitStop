import React, { useMemo, useState } from 'react';
import { Award, Lock, Map as MapIcon, Trophy } from 'lucide-react';
import type {
  DataloggerSubmission,
  PcPassageResult,
  RallyCategory,
  RallyEvent,
} from '../types/rally';
import { normalizeEmail, RALLY_CATEGORIES } from '../utils/rallyEventsStorage';
import { ComparativeTrackMapModal } from './ComparativeTrackMapModal';

interface PostRaceResultsViewProps {
  event: RallyEvent;
  dataloggers: DataloggerSubmission[];
  userEmail: string;
  userTeamId?: string | null;
  isOrganizerMode?: boolean;
  canAuditAllTeams?: boolean;
}

export const PostRaceResultsView: React.FC<PostRaceResultsViewProps> = ({
  event,
  dataloggers,
  userEmail,
  userTeamId,
  isOrganizerMode = false,
  canAuditAllTeams = false,
}) => {
  const [subTab, setSubTab] = useState<'performance' | 'resultados'>('performance');
  const [selectedCategory, setSelectedCategory] = useState<RallyCategory>('Graduado');
  const [showMapModal, setShowMapModal] = useState(false);

  const effectiveOrganizer = Boolean(isOrganizerMode || canAuditAllTeams);

  const eventSubs = useMemo(
    () => dataloggers.filter((d) => d.eventId === event.id),
    [dataloggers, event.id]
  );

  const normalizedUser = normalizeEmail(userEmail);

  // Restringe a aba Performance aos e-mails da própria dupla (ou modo Organizador / Super Admin)
  const allowedPerformanceSub = useMemo(() => {
    if (effectiveOrganizer) {
      return (
        eventSubs.find((s) => s.teamId === userTeamId) ||
        eventSubs[0] ||
        null
      );
    }
    if (!normalizedUser) return null;
    return (
      eventSubs.find(
        (s) =>
          normalizeEmail(s.navigatorEmail || '') === normalizedUser ||
          normalizeEmail(s.pilotEmail || '') === normalizedUser
      ) || null
    );
  }, [effectiveOrganizer, eventSubs, normalizedUser, userTeamId]);

  const [organizerInspectTeamId, setOrganizerInspectTeamId] = useState<string>('');
  const inspectedSub = useMemo(() => {
    if (effectiveOrganizer && organizerInspectTeamId) {
      return eventSubs.find((s) => s.teamId === organizerInspectTeamId) || allowedPerformanceSub;
    }
    return allowedPerformanceSub;
  }, [allowedPerformanceSub, effectiveOrganizer, eventSubs, organizerInspectTeamId]);

  const stageGroups = useMemo(() => {
    if (!inspectedSub) return [];
    const map = new Map<string, PcPassageResult[]>();
    for (const row of inspectedSub.pcPassages) {
      const stage = row.stageName || 'Prova 1';
      const arr = map.get(stage) || [];
      arr.push(row);
      map.set(stage, arr);
    }
    return Array.from(map.entries()).map(([stageName, rows]) => {
      const subtotal = rows.reduce(
        (sum, r) => sum + (r.discarded ? 0 : r.inPcPoints ?? r.absPoints),
        0
      );
      return { stageName, rows, subtotal };
    });
  }, [inspectedSub]);

  const standingsByCategory = useMemo(() => {
    return eventSubs
      .filter((s) => s.category === selectedCategory)
      .sort((a, b) => a.totalPoints - b.totalPoints);
  }, [eventSubs, selectedCategory]);

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Sub-abas Performance / Resultados */}
      <div className="shrink-0 grid grid-cols-2 border-b border-[var(--border-color)] bg-[var(--bg-surface)]">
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
      </div>

      {subTab === 'performance' ? (
        !inspectedSub ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] flex items-center justify-center mb-3">
              <Lock className="w-6 h-6 text-amber-400" />
            </div>
            <h4 className="text-base font-black text-[var(--text-primary)]">
              Performance Restrita à Dupla
            </h4>
            <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-xs leading-relaxed">
              Entre com o e-mail de Piloto ou Navegador inscrito e envie o datalogger após
              a prova para visualizar seus tempos PC a PC.
            </p>
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-0">
            {/* Cabeçalho da Dupla inspecionada */}
            <div className="shrink-0 px-3 py-2 bg-[var(--bg-card)] border-b border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-black text-[var(--text-primary)] truncate">
                  Nº {inspectedSub.carNumber} · {inspectedSub.pilotName} /{' '}
                  {inspectedSub.navigatorName}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {inspectedSub.category} · Largada {inspectedSub.startTime}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowMapModal(true)}
                  className="min-h-[36px] px-2.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-[11px] font-extrabold text-sky-300 flex items-center gap-1"
                >
                  <MapIcon className="w-3.5 h-3.5" />
                  <span>Ver Traçado no Mapa</span>
                </button>
                {effectiveOrganizer && eventSubs.length > 1 && (
                  <select
                    value={inspectedSub.teamId}
                    onChange={(e) => setOrganizerInspectTeamId(e.target.value)}
                    className="min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] text-xs font-bold text-amber-300"
                  >
                    {eventSubs.map((s) => (
                      <option key={s.teamId} value={s.teamId}>
                        Nº {s.carNumber} ({s.category})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {/* Tabela detalhada PC a PC */}
            <div className="flex-1 overflow-y-auto pb-16">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10 bg-[var(--bg-surface)] border-b border-[var(--border-color)] text-[10px] font-black uppercase tracking-wider text-[var(--text-secondary)]">
                  <tr>
                    <th className="py-2 px-2">PC</th>
                    <th className="py-2 px-1.5">IDEAL</th>
                    <th className="py-2 px-1.5">PASSAGEM</th>
                    <th className="py-2 px-1.5 text-right">PONTOS</th>
                    <th className="py-2 px-1.5 text-right">No PC</th>
                    <th className="py-2 px-2 text-right">Até PC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-color)] font-mono tabular-nums text-xs">
                  {stageGroups.map((grp) => (
                    <React.Fragment key={grp.stageName}>
                      <tr className="bg-[var(--bg-elevated)]">
                        <td
                          colSpan={6}
                          className="py-1.5 px-2.5 text-[11px] font-sans font-black uppercase tracking-wider text-amber-300"
                        >
                          {grp.stageName}
                        </td>
                      </tr>
                      {grp.rows.map((r) => {
                        const isZero = r.status === 'PASSOU' && r.signedPoints === 0;
                        const isLate = r.signedPoints > 0;
                        const isEarly = r.signedPoints < 0;
                        const ptsColor = r.discarded
                          ? 'text-[var(--text-secondary)]'
                          : isZero
                            ? 'text-amber-300 font-black'
                            : isLate
                              ? 'text-emerald-400 font-bold'
                              : isEarly
                                ? 'text-rose-400 font-bold'
                                : 'text-[var(--text-secondary)]';

                        const ptsText = r.status === 'NAO_PASSOU'
                          ? `${r.absPoints}`
                          : isZero
                            ? '0'
                            : isLate
                              ? `+${r.signedPoints}`
                              : `${r.signedPoints}`;

                        return (
                          <tr
                            key={r.pcId}
                            className={
                              r.discarded ? 'bg-[var(--bg-app)] opacity-60' : 'bg-[var(--bg-card)]'
                            }
                          >
                            <td className="py-2 px-2 font-bold text-[var(--text-primary)]">
                              {r.pcNumber}
                            </td>
                            <td className="py-2 px-1.5 text-[var(--text-secondary)]">
                              {r.idealClockStr}
                            </td>
                            <td className="py-2 px-1.5 text-[var(--text-primary)] font-semibold">
                              {r.passageClockStr}
                            </td>
                            <td className={`py-2 px-1.5 text-right ${ptsColor}`}>
                              {r.discarded ? `[${ptsText}]` : ptsText}
                            </td>
                            <td className="py-2 px-1.5 text-right text-[var(--text-primary)]">
                              {r.discarded ? `[${r.inPcPoints ?? r.absPoints}]` : r.inPcPoints ?? r.absPoints}
                            </td>
                            <td className="py-2 px-2 text-right font-bold text-[var(--text-primary)]">
                              {r.upToPcPoints ?? 0}
                            </td>
                          </tr>
                        );
                      })}
                      <tr className="bg-[var(--bg-elevated)] border-t border-[var(--border-color)]">
                        <td
                          colSpan={4}
                          className="py-1.5 px-2.5 text-[11px] font-sans font-extrabold uppercase text-[var(--text-secondary)]"
                        >
                          Subtotal {grp.stageName}
                        </td>
                        <td
                          colSpan={2}
                          className="py-1.5 px-2 text-right font-black text-amber-300"
                        >
                          {grp.subtotal} pts
                        </td>
                      </tr>
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Rodapé fixo Total */}
            <div className="shrink-0 bg-[var(--bg-card)] border-t border-amber-400/40 px-4 py-2.5 flex items-center justify-between">
              <span className="text-xs font-black uppercase tracking-wider text-[var(--text-secondary)]">
                Total Geral da Dupla
              </span>
              <span className="text-lg font-mono tabular-nums font-black text-amber-300">
                {inspectedSub.totalPoints} pts
              </span>
            </div>
          </div>
        )
      ) : (
        /* Classificação Geral por Categoria */
        <div className="flex-1 flex flex-col min-h-0">
          <div className="shrink-0 p-2.5 flex gap-1.5 overflow-x-auto border-b border-[var(--border-color)] bg-[var(--bg-surface)]">
            {RALLY_CATEGORIES.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-black uppercase tracking-wide shrink-0 border transition-colors ${
                    active
                      ? 'bg-amber-400 text-zinc-950 border-amber-300'
                      : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border-color)] hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {standingsByCategory.length === 0 ? (
              <div className="text-center py-10 text-xs text-[var(--text-secondary)]">
                Nenhum datalogger enviado nesta categoria ainda.
              </div>
            ) : (
              standingsByCategory.map((row, idx) => {
                const isMine =
                  normalizedUser &&
                  (normalizeEmail(row.navigatorEmail || '') === normalizedUser ||
                    normalizeEmail(row.pilotEmail || '') === normalizedUser);
                return (
                  <div
                    key={row.teamId}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                      isMine
                        ? 'bg-amber-400/15 border-amber-400/60'
                        : 'bg-[var(--bg-card)] border-[var(--border-color)]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center font-mono font-black text-sm shrink-0 ${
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
                          Nº {row.carNumber} · {row.pilotName} / {row.navigatorName}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] font-mono">
                          Largada {row.startTime} · {row.pcPassages.length} PCs
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-base font-mono tabular-nums font-black text-amber-300">
                        {row.totalPoints}
                      </div>
                      <div className="text-[10px] font-bold uppercase text-[var(--text-secondary)]">
                        pts
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {inspectedSub && (
        <ComparativeTrackMapModal
          open={showMapModal}
          event={event}
          submission={inspectedSub}
          onClose={() => setShowMapModal(false)}
        />
      )}
    </div>
  );
};
