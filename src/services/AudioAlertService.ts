import {
  getVoiceEngineDiagnostic,
  playProximityBeep,
  playStartCountdownBeep,
  playToneBeep,
  speakPortugueseAlert,
  stopAllVoice,
  unlockAudioAndVoice,
  type VoiceEngineDiagnostic,
} from '../utils/voiceAlertEngine';

export type AudioPriority = 'critical' | 'high' | 'normal' | 'low';
export type RhythmicTnavCueState = 'early' | 'on_time' | 'late';

interface SpeechQueueItem {
  text: string;
  priority: AudioPriority;
  rate: number;
  pitch: number;
  volume: number;
  createdAtMs: number;
}

const PRIORITY_WEIGHT: Record<AudioPriority, number> = {
  critical: 4,
  high: 3,
  normal: 2,
  low: 1,
};

/**
 * Serviço central de áudio, bips rítmicos e voz nativa (pt-BR).
 * - Fila com prioridade: mensagens críticas (ex.: perda de GPS) interrompem alertas menores.
 * - Ducking / Pausa automática: enquanto o TTS está falando, bips rítmicos são pausados ou atenuados
 *   para manter clareza total da voz do navegador sem precisar olhar a tela.
 */
export class AudioAlertService {
  private static instance: AudioAlertService | null = null;

  private queue: SpeechQueueItem[] = [];
  private isSpeaking = false;
  private activePriority: AudioPriority | null = null;
  private duckUntilMs = 0;
  private lastRhythmicCueAtMs = 0;
  private lastGpsLostAlertAtMs = 0;
  private gpsWasLostOrDegraded = false;

  static getInstance(): AudioAlertService {
    if (!AudioAlertService.instance) {
      AudioAlertService.instance = new AudioAlertService();
    }
    return AudioAlertService.instance;
  }

  async unlock(): Promise<boolean> {
    return unlockAudioAndVoice();
  }

  async getDiagnostic(): Promise<VoiceEngineDiagnostic> {
    return getVoiceEngineDiagnostic();
  }

  isVoiceCurrentlySpeaking(): boolean {
    return this.isSpeaking || Date.now() < this.duckUntilMs;
  }

  async stopAll(): Promise<void> {
    this.queue = [];
    this.isSpeaking = false;
    this.activePriority = null;
    this.duckUntilMs = 0;
    await stopAllVoice();
  }

  /**
   * Enfileira ou interrompe fala conforme prioridade:
   * - 'critical' e 'high' limpam fila inferior e falam imediatamente.
   */
  async speak(
    text: string,
    priority: AudioPriority = 'normal',
    options?: { rate?: number; pitch?: number; volume?: number }
  ): Promise<boolean> {
    const clean = text.trim();
    if (!clean) return false;

    const item: SpeechQueueItem = {
      text: clean,
      priority,
      rate: options?.rate ?? 1.15,
      pitch: options?.pitch ?? 1.0,
      volume: options?.volume ?? 1.0,
      createdAtMs: Date.now(),
    };

    const incomingWeight = PRIORITY_WEIGHT[priority];
    const currentWeight = this.activePriority
      ? PRIORITY_WEIGHT[this.activePriority]
      : 0;

    // Interrompe fala atual se chegar algo de maior prioridade ou outra fala crítica/alta recente
    if (this.isSpeaking && incomingWeight >= currentWeight && incomingWeight >= 3) {
      this.queue = this.queue.filter(
        (q) => PRIORITY_WEIGHT[q.priority] >= incomingWeight
      );
      this.queue.unshift(item);
      await stopAllVoice();
      this.isSpeaking = false;
      this.activePriority = null;
      return this.drainQueue();
    }

    // Remove itens obsoletos de prioridade menor quando entra item mais importante
    this.queue = this.queue.filter(
      (q) => PRIORITY_WEIGHT[q.priority] >= incomingWeight || Date.now() - q.createdAtMs < 2000
    );
    this.queue.push(item);
    this.queue.sort((a, b) => PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority]);

    if (!this.isSpeaking) {
      return this.drainQueue();
    }
    return true;
  }

  private async drainQueue(): Promise<boolean> {
    if (this.isSpeaking) return true;
    const next = this.queue.shift();
    if (!next) return false;

    this.isSpeaking = true;
    this.activePriority = next.priority;
    // Pausa bips rítmicos enquanto a voz fala (estimativa mínima segura + conclusão real do TTS)
    const estimatedSpeakMs = Math.max(1100, Math.min(4800, next.text.length * 70));
    this.duckUntilMs = Date.now() + estimatedSpeakMs;

    let spokenOk = false;
    try {
      spokenOk = await speakPortugueseAlert(next.text, {
        rate: next.rate,
        pitch: next.pitch,
        volume: next.volume,
      });
    } finally {
      this.isSpeaking = false;
      this.activePriority = null;
      this.duckUntilMs = Date.now() + 220;
      if (this.queue.length > 0) {
        void this.drainQueue();
      }
    }
    return spokenOk;
  }

  /**
   * Bipes rítmicos distintos para estado do piloto:
   * - Adiantado ('early'): duplo bipe grave suave (segurar velocidade)
   * - No tempo ideal ('on_time'): pulso único limpo equilibrado
   * - Atrasado ('late'): pulso agudo rápido insistente (acelerar)
   * Pausa/atenua automaticamente caso haja voz (TTS) ativa no momento.
   */
  playRhythmicCue(state: RhythmicTnavCueState, options?: { minIntervalMs?: number }): void {
    const now = Date.now();
    const defaultInterval = state === 'late' ? 1100 : state === 'early' ? 1400 : 2200;
    const minInterval = options?.minIntervalMs ?? defaultInterval;
    if (now - this.lastRhythmicCueAtMs < minInterval) return;

    // Pausa bips enquanto a voz nativa está falando
    if (this.isVoiceCurrentlySpeaking()) return;

    this.lastRhythmicCueAtMs = now;
    if (state === 'early') {
      // Adiantado: 2 toques graves suaves (segure)
      playToneBeep(620, 0.08, 0.2, 'sine');
      window.setTimeout(() => {
        if (!this.isVoiceCurrentlySpeaking()) {
          playToneBeep(520, 0.09, 0.18, 'sine');
        }
      }, 130);
    } else if (state === 'late') {
      // Atrasado: 2 toques agudos rápidos (acelere)
      playToneBeep(1320, 0.075, 0.28, 'triangle');
      window.setTimeout(() => {
        if (!this.isVoiceCurrentlySpeaking()) {
          playToneBeep(1480, 0.085, 0.3, 'triangle');
        }
      }, 115);
    } else {
      // No tempo ideal: 1 pulso cristalino curto
      playToneBeep(880, 0.07, 0.14, 'sine');
    }
  }

  playCountdownBeep(isGo: boolean): void {
    playStartCountdownBeep(isGo);
  }

  playProximityTone(kind: 'short' | 'long' = 'short'): void {
    if (this.isVoiceCurrentlySpeaking()) return;
    playProximityBeep(kind);
  }

  /**
   * Monitoramento de GPS (> 5s sem sinal válido ou precisão degradada > 35m):
   * Dispara alerta crítico imediato "Atenção: sinal de GPS perdido".
   */
  notifyGpsHealth(params: {
    healthState: 'waiting' | 'ok' | 'degraded' | 'lost';
    voiceEnabled: boolean;
    muted: boolean;
    rate?: number;
  }): boolean {
    const isProblem = params.healthState === 'lost' || params.healthState === 'degraded';
    if (!isProblem) {
      this.gpsWasLostOrDegraded = false;
      return false;
    }

    const now = Date.now();
    const shouldFire =
      !this.gpsWasLostOrDegraded || now - this.lastGpsLostAlertAtMs > 18000;
    if (!shouldFire) return false;

    this.gpsWasLostOrDegraded = true;
    this.lastGpsLostAlertAtMs = now;

    if (!params.muted && params.voiceEnabled) {
      playToneBeep(440, 0.24, 0.35, 'sawtooth');
      void this.speak('Atenção: sinal de GPS perdido', 'critical', {
        rate: params.rate ?? 1.12,
      });
      return true;
    }
    return false;
  }
}

export const audioAlertService = AudioAlertService.getInstance();
