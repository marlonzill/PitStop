import { Capacitor } from '@capacitor/core';
import { QueueStrategy, TextToSpeech } from '@capacitor-community/text-to-speech';

export interface VoiceEngineDiagnostic {
  engineKind: 'capacitor_android_tts' | 'web_speech' | 'unavailable';
  engineLabel: string;
  audioUnlocked: boolean;
  voiceCount: number;
  selectedVoiceName: string | null;
  ptBrSupported: boolean;
}

let sharedAudioCtx: AudioContext | null = null;
let audioUnlocked = false;
let cachedPtBrVoice: SpeechSynthesisVoice | null = null;
let cachedVoiceCount = 0;
let listenersInitialized = false;

function resolveAudioContextCtor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return w.AudioContext || w.webkitAudioContext || null;
}

function refreshWebVoices(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  try {
    const voices = window.speechSynthesis.getVoices();
    cachedVoiceCount = voices.length;
    if (voices.length === 0) return cachedPtBrVoice;

    const exactPtBr = voices.find((v) => v.lang.toLowerCase() === 'pt-br');
    const anyPt = voices.find((v) => v.lang.toLowerCase().startsWith('pt'));
    const localPt = voices.find(
      (v) => v.lang.toLowerCase().startsWith('pt') && v.localService
    );
    cachedPtBrVoice = localPt || exactPtBr || anyPt || null;
    return cachedPtBrVoice;
  } catch {
    return null;
  }
}

export function initVoiceAlertEngine(): void {
  if (typeof window === 'undefined' || listenersInitialized) return;
  listenersInitialized = true;

  if ('speechSynthesis' in window) {
    refreshWebVoices();
    const synth = window.speechSynthesis;
    const prevHandler = synth.onvoiceschanged;
    synth.onvoiceschanged = (ev) => {
      refreshWebVoices();
      if (typeof prevHandler === 'function') {
        prevHandler.call(synth, ev);
      }
    };
  }

  const unlockOnce = () => {
    void unlockAudioAndVoice();
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('touchstart', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('touchstart', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });
}

export async function unlockAudioAndVoice(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const Ctor = resolveAudioContextCtor();
    if (Ctor) {
      if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
        sharedAudioCtx = new Ctor();
      }
      if (sharedAudioCtx.state === 'suspended') {
        await sharedAudioCtx.resume();
      }
      // Pulso silencioso para liberar iOS/Android WebView AudioContext
      const osc = sharedAudioCtx.createOscillator();
      const gain = sharedAudioCtx.createGain();
      gain.gain.setValueAtTime(0.00001, sharedAudioCtx.currentTime);
      osc.connect(gain);
      gain.connect(sharedAudioCtx.destination);
      osc.start();
      osc.stop(sharedAudioCtx.currentTime + 0.02);
    }

    if ('speechSynthesis' in window) {
      const synth = window.speechSynthesis;
      refreshWebVoices();
      if (synth.paused) {
        synth.resume();
      }
      if (!audioUnlocked) {
        const warmup = new SpeechSynthesisUtterance('');
        warmup.lang = 'pt-BR';
        warmup.volume = 0;
        synth.speak(warmup);
      }
    }

    audioUnlocked = true;
    return true;
  } catch {
    return audioUnlocked;
  }
}

export function playToneBeep(
  freqHz = 980,
  durationSec = 0.14,
  volume = 0.28,
  type: OscillatorType = 'sine'
): void {
  if (typeof window === 'undefined') return;
  try {
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new Ctor();
    }
    const ctx = sharedAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqHz, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.02, Math.min(0.6, volume)), now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(0.04, durationSec));
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + Math.max(0.05, durationSec + 0.02));
  } catch {
    // Ignore audio context block
  }
}

export function playStartCountdownBeep(isGo: boolean): void {
  if (isGo) {
    // Bipe agudo duplo/longo de largada ("VAI!")
    playToneBeep(1320, 0.34, 0.36, 'triangle');
  } else {
    // Bipe preciso de contagem regressiva (5, 4, 3, 2, 1)
    playToneBeep(880, 0.12, 0.28, 'sine');
  }
}

export function playProximityBeep(kind: 'short' | 'long' = 'short'): void {
  if (kind === 'long') {
    playToneBeep(780, 0.32, 0.28, 'sine');
  } else {
    playToneBeep(1040, 0.12, 0.26, 'sine');
  }
}

export async function stopAllVoice(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await TextToSpeech.stop();
    } catch {
      // Ignore native stop errors
    }
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore Web Speech errors
    }
  }
}

export async function speakPortugueseAlert(
  text: string,
  options?: { rate?: number; pitch?: number; volume?: number }
): Promise<boolean> {
  const cleanText = text.trim();
  if (!cleanText || typeof window === 'undefined') return false;

  const rate = Math.max(0.8, Math.min(2.0, options?.rate ?? 1.15));
  const pitch = Math.max(0.5, Math.min(2.0, options?.pitch ?? 1.0));
  const volume = Math.max(0.1, Math.min(1.0, options?.volume ?? 1.0));

  // Motor Android Nativo Offline (funciona offline e com tela bloqueada)
  if (Capacitor.isNativePlatform()) {
    try {
      await TextToSpeech.speak({
        text: cleanText,
        lang: 'pt-BR',
        rate,
        pitch,
        volume,
        category: 'ambient',
        queueStrategy: QueueStrategy.Flush,
      });
      audioUnlocked = true;
      return true;
    } catch {
      // Fall back to Web Speech if native plugin unavailable
    }
  }

  if ('speechSynthesis' in window) {
    try {
      const synth = window.speechSynthesis;
      if (synth.paused) {
        synth.resume();
      }
      synth.cancel(); // Sobrescreve fila antiga imediatamente
      const voice = refreshWebVoices();
      const utt = new SpeechSynthesisUtterance(cleanText);
      utt.lang = voice?.lang || 'pt-BR';
      if (voice) utt.voice = voice;
      utt.rate = rate;
      utt.pitch = pitch;
      utt.volume = volume;
      synth.speak(utt);
      audioUnlocked = true;
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

export async function getVoiceEngineDiagnostic(): Promise<VoiceEngineDiagnostic> {
  if (typeof window === 'undefined') {
    return {
      engineKind: 'unavailable',
      engineLabel: 'Indisponível',
      audioUnlocked: false,
      voiceCount: 0,
      selectedVoiceName: null,
      ptBrSupported: false,
    };
  }

  if (Capacitor.isNativePlatform()) {
    try {
      const [{ supported }, { languages }] = await Promise.all([
        TextToSpeech.isLanguageSupported({ lang: 'pt-BR' }).catch(() => ({ supported: true })),
        TextToSpeech.getSupportedLanguages().catch(() => ({ languages: ['pt-BR'] })),
      ]);
      return {
        engineKind: 'capacitor_android_tts',
        engineLabel: 'Motor Android Nativo Offline',
        audioUnlocked: true,
        voiceCount: languages.length,
        selectedVoiceName: 'Android TTS pt-BR (Offline)',
        ptBrSupported: supported,
      };
    } catch {
      return {
        engineKind: 'capacitor_android_tts',
        engineLabel: 'Motor Android Nativo Offline',
        audioUnlocked: true,
        voiceCount: 1,
        selectedVoiceName: 'Android TTS pt-BR',
        ptBrSupported: true,
      };
    }
  }

  if ('speechSynthesis' in window) {
    const voice = refreshWebVoices();
    return {
      engineKind: 'web_speech',
      engineLabel: 'Web Speech API (Navegador)',
      audioUnlocked,
      voiceCount: cachedVoiceCount,
      selectedVoiceName: voice?.name || (cachedVoiceCount > 0 ? 'Voz padrão do navegador' : null),
      ptBrSupported: Boolean(voice) || cachedVoiceCount > 0,
    };
  }

  return {
    engineKind: 'unavailable',
    engineLabel: 'Voz indisponível (Apenas Bipe WebAudio)',
    audioUnlocked,
    voiceCount: 0,
    selectedVoiceName: null,
    ptBrSupported: false,
  };
}

if (typeof window !== 'undefined') {
  initVoiceAlertEngine();
}
