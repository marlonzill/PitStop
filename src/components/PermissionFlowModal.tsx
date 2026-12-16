import React, { useCallback, useEffect, useState } from 'react';
import { BatteryCharging, Bell, Check, MapPin, ShieldAlert, X } from 'lucide-react';
import {
  permissionManager,
  type AndroidPermissionSnapshot,
  type PermissionStepId,
} from '../services/PermissionManagerService';

interface PermissionFlowModalProps {
  open: boolean;
  onClose: () => void;
  onCompleted?: (snapshot: AndroidPermissionSnapshot) => void;
}

export const PermissionFlowModal: React.FC<PermissionFlowModalProps> = ({
  open,
  onClose,
  onCompleted,
}) => {
  const [snapshot, setSnapshot] = useState<AndroidPermissionSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [bgExplanationConfirmed, setBgExplanationConfirmed] = useState(false);

  const refreshSnapshot = useCallback(async () => {
    const next = await permissionManager.getSnapshot();
    setSnapshot(next);
    if (next.fullyHardened) {
      onCompleted?.(next);
    }
    return next;
  }, [onCompleted]);

  useEffect(() => {
    if (!open) return;
    void refreshSnapshot();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshSnapshot();
      }
    };
    window.addEventListener('focus', onVisibility);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onVisibility);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [open, refreshSnapshot]);

  if (!open) return null;

  const activeStep: PermissionStepId | 'done' = snapshot?.nextPendingStep ?? 'done';

  const handleStep1Notifications = async () => {
    setBusy(true);
    try {
      await permissionManager.requestStep1Notifications();
      await refreshSnapshot();
    } finally {
      setBusy(false);
    }
  };

  const handleStep2FineLocation = async () => {
    setBusy(true);
    try {
      await permissionManager.requestStep2FineLocation();
      await refreshSnapshot();
    } finally {
      setBusy(false);
    }
  };

  const handleStep3BackgroundSettings = async () => {
    setBusy(true);
    try {
      setBgExplanationConfirmed(true);
      await permissionManager.openStep3BackgroundLocationSettings();
    } finally {
      setBusy(false);
    }
  };

  const handleStep4Battery = async () => {
    setBusy(true);
    try {
      await permissionManager.requestStep4BatteryOptimizationExemption();
      await refreshSnapshot();
    } finally {
      setBusy(false);
    }
  };

  const stepRows: Array<{
    id: PermissionStepId;
    order: number;
    title: string;
    subtitle: string;
    status: AndroidPermissionSnapshot['notifications'] | undefined;
    icon: React.ReactNode;
  }> = [
    {
      id: 'notifications',
      order: 1,
      title: 'Notificações Persistentes (Android 13+)',
      subtitle: 'Mantém a barra ativa do serviço de GPS em primeiro plano.',
      status: snapshot?.notifications,
      icon: <Bell className="h-4 w-4" />,
    },
    {
      id: 'fine_location',
      order: 2,
      title: 'Localização Precisa (GPS)',
      subtitle: 'Permissão "Durante o uso do app" para odômetro e PCs.',
      status: snapshot?.fineLocation,
      icon: <MapPin className="h-4 w-4" />,
    },
    {
      id: 'background_location',
      order: 3,
      title: 'Localização em Segundo Plano (Android 10+)',
      subtitle: 'Obrigatório selecionar "Permitir o tempo todo" nas configurações.',
      status: snapshot?.backgroundLocation,
      icon: <ShieldAlert className="h-4 w-4" />,
    },
    {
      id: 'battery_optimization',
      order: 4,
      title: 'Bateria Sem Restrições',
      subtitle: 'Evita que o Android encerre o datalogger com a tela bloqueada.',
      status: snapshot?.batteryOptimization,
      icon: <BatteryCharging className="h-4 w-4" />,
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Blindagem de Permissões Android"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/90 p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-neutral-700 bg-neutral-950 text-white">
        <div className="shrink-0 flex items-center justify-between border-b border-neutral-800 px-5 py-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
              Blindagem de Datalogger
            </p>
            <h2 className="text-lg font-extrabold">
              Permissões Obrigatórias em Etapas
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-neutral-800 bg-neutral-900 text-neutral-300 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {!snapshot?.isNativeAndroid && (
            <div className="rounded-xl border border-neutral-800 bg-neutral-900 p-3 text-xs text-neutral-300">
              Modo Navegador Web detectado. As etapas de Segundo Plano e Bateria se aplicam ao APK nativo Android; aqui validamos notificações e GPS do navegador.
            </div>
          )}

          <div className="space-y-2">
            {stepRows.map((row) => {
              const isGranted =
                row.status === 'granted' || row.status === 'not_applicable';
              const isCurrent = activeStep === row.id;
              return (
                <div
                  key={row.id}
                  className={`flex items-start gap-3 rounded-xl border p-3.5 ${
                    isGranted
                      ? 'border-emerald-500/45 bg-emerald-950/25'
                      : isCurrent
                        ? 'border-amber-400 bg-amber-950/25'
                        : 'border-neutral-800 bg-neutral-900/70'
                  }`}
                >
                  <div
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-black ${
                      isGranted
                        ? 'bg-emerald-500 text-black'
                        : isCurrent
                          ? 'bg-amber-400 text-black'
                          : 'bg-neutral-800 text-neutral-400'
                    }`}
                  >
                    {isGranted ? <Check className="h-4 w-4" /> : row.order}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-white">{row.title}</p>
                      <span
                        className={`shrink-0 text-[11px] font-bold uppercase ${
                          isGranted
                            ? 'text-emerald-400'
                            : isCurrent
                              ? 'text-amber-300'
                              : 'text-neutral-500'
                        }`}
                      >
                        {row.status === 'not_applicable'
                          ? 'Automático'
                          : isGranted
                            ? 'Concedida'
                            : isCurrent
                              ? 'Etapa Atual'
                              : 'Aguardando'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-neutral-400">{row.subtitle}</p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Ação guiada obrigatória da etapa ativa */}
          {activeStep === 'notifications' && (
            <div className="rounded-xl border border-amber-400/50 bg-neutral-900 p-4 space-y-3">
              <p className="text-xs text-neutral-200 leading-relaxed">
                <strong>Etapa 1:</strong> O Android 13+ exige permissão de notificação para manter o serviço de rastreamento fixo na barra superior sem ser bloqueado.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStep1Notifications()}
                className="min-h-[48px] w-full rounded-xl bg-amber-400 px-4 text-sm font-black text-black uppercase active:scale-[0.99] disabled:opacity-50"
              >
                1. Autorizar Notificações
              </button>
            </div>
          )}

          {activeStep === 'fine_location' && (
            <div className="rounded-xl border border-amber-400/50 bg-neutral-900 p-4 space-y-3">
              <p className="text-xs text-neutral-200 leading-relaxed">
                <strong>Etapa 2:</strong> Selecione <strong>&quot;Durante o uso do app&quot;</strong> com localização precisa ativada.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStep2FineLocation()}
                className="min-h-[48px] w-full rounded-xl bg-amber-400 px-4 text-sm font-black text-black uppercase active:scale-[0.99] disabled:opacity-50"
              >
                2. Autorizar Localização Precisa
              </button>
            </div>
          )}

          {activeStep === 'background_location' && (
            <div className="rounded-xl border border-amber-400 bg-amber-950/30 p-4 space-y-3">
              <p className="text-sm font-bold text-amber-200 leading-snug">
                Para gravar a trilha com a tela bloqueada, selecione &quot;Permitir o tempo todo&quot; na próxima tela.
              </p>
              <p className="text-xs text-neutral-300">
                Toque abaixo para abrir as configurações do app em <strong>Permissões → Localização</strong> e marque <strong>Permitir o tempo todo</strong>. Depois volte para este aplicativo.
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleStep3BackgroundSettings()}
                  className="min-h-[48px] rounded-xl bg-amber-400 px-4 text-xs font-black text-black uppercase"
                >
                  3. Abrir Configurações do App
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void refreshSnapshot()}
                  className="min-h-[48px] rounded-xl border border-neutral-700 bg-neutral-900 px-4 text-xs font-bold text-white uppercase"
                >
                  {bgExplanationConfirmed ? 'Verificar Permissão' : 'Atualizar Status'}
                </button>
              </div>
            </div>
          )}

          {activeStep === 'battery_optimization' && (
            <div className="rounded-xl border border-amber-400/60 bg-neutral-900 p-4 space-y-3">
              <p className="text-xs text-neutral-200 leading-relaxed">
                <strong>Etapa 4:</strong> Em provas longas, o Android pode suspender o GPS se a economia de energia estiver ativa. Defina o uso de bateria como <strong>&quot;Sem restrições&quot;</strong>.
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleStep4Battery()}
                  className="min-h-[48px] rounded-xl bg-amber-400 px-4 text-xs font-black text-black uppercase"
                >
                  4. Liberar Bateria (Sem Restrições)
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[48px] rounded-xl border border-neutral-700 bg-neutral-900 px-4 text-xs font-bold text-neutral-200 uppercase"
                >
                  Pular Agora
                </button>
              </div>
            </div>
          )}

          {activeStep === 'done' && (
            <div className="rounded-xl border border-emerald-500/60 bg-emerald-950/30 p-4 text-center space-y-2">
              <p className="text-sm font-black text-emerald-300 uppercase">
                Datalogger 100% Blindado e Pronto
              </p>
              <p className="text-xs text-neutral-300">
                Todas as permissões necessárias estão ativas para gravar a prova contínua, mesmo com a tela apagada.
              </p>
            </div>
          )}
        </div>

        <div className="shrink-0 flex items-center justify-between gap-2 border-t border-neutral-800 px-5 py-3.5">
          <button
            type="button"
            onClick={() => void refreshSnapshot()}
            className="min-h-[44px] rounded-xl border border-neutral-800 bg-neutral-900 px-4 text-xs font-bold text-neutral-200"
          >
            Revalidar Etapas
          </button>
          <button
            type="button"
            onClick={() => {
              if (snapshot) onCompleted?.(snapshot);
              onClose();
            }}
            className="min-h-[44px] rounded-xl bg-emerald-600 px-5 text-xs font-black text-white uppercase"
          >
            {snapshot?.allRequiredGranted ? 'Concluir' : 'Fechar'}
          </button>
        </div>
      </div>
    </div>
  );
};
