import { useState, useEffect, useRef, useCallback } from 'react';

interface SpeechRecognitionResultItem {
  transcript: string;
}

interface SpeechRecognitionResult {
  isFinal: boolean;
  [index: number]: SpeechRecognitionResultItem;
}

interface SpeechRecognitionResultList {
  length: number;
  [index: number]: SpeechRecognitionResult;
}

interface SpeechRecognitionEvent {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}

interface SpeechRecognitionErrorEvent {
  error: string;
}

interface ISpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: SpeechRecognitionErrorEvent) => void) | null;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type WindowWithSpeech = Window & {
  SpeechRecognition?: new () => ISpeechRecognition;
  webkitSpeechRecognition?: new () => ISpeechRecognition;
};

export interface UseWebSpeechOptions {
  enabled?: boolean;
  lang?: string;
  onFinalTranscript?: (text: string) => void;
  onInterimTranscript?: (text: string) => void;
  onSpeechActive?: () => void;
  onSpeechError?: (error: string) => void;
}

export function useWebSpeech(
  optionsOrOnFinal: UseWebSpeechOptions | ((text: string) => void),
  legacyOnInterim?: (text: string) => void
) {
  // Support both legacy signature and options object
  const options: UseWebSpeechOptions =
    typeof optionsOrOnFinal === 'function'
      ? {
          onFinalTranscript: optionsOrOnFinal,
          onInterimTranscript: legacyOnInterim,
          enabled: false,
          lang: 'vi-VN',
        }
      : optionsOrOnFinal;

  const {
    enabled = false,
    lang = 'vi-VN',
    onFinalTranscript,
    onInterimTranscript,
    onSpeechActive,
    onSpeechError,
  } = options;

  const [isListening, setIsListening] = useState(false);
  const [isSupported] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const win = window as WindowWithSpeech;
    return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
  });

  const recognitionRef = useRef<ISpeechRecognition | null>(null);
  const isRunningRef = useRef(false);
  const enabledRef = useRef(enabled);
  const restartTimerRef = useRef<number | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const latestInterimRef = useRef<string>('');
  const lastFinalRef = useRef<string>('');
  const lastFinalTimeRef = useRef<number>(0);
  const lastErrorRef = useRef<string | null>(null);
  const callbacksRef = useRef({
    onFinalTranscript,
    onInterimTranscript,
    onSpeechActive,
    onSpeechError,
  });

  useEffect(() => {
    callbacksRef.current = {
      onFinalTranscript,
      onInterimTranscript,
      onSpeechActive,
      onSpeechError,
    };
  }, [onFinalTranscript, onInterimTranscript, onSpeechActive, onSpeechError]);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  const commitFinal = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;

    const now = Date.now();
    // Strong deduplication: exact match or recent repetition within 2.5s
    if (
      (clean === lastFinalRef.current || lastFinalRef.current.endsWith(clean)) &&
      now - lastFinalTimeRef.current < 2500
    ) {
      return;
    }

    lastFinalRef.current = clean;
    lastFinalTimeRef.current = now;
    latestInterimRef.current = '';

    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }

    callbacksRef.current.onFinalTranscript?.(clean);
  }, []);

  useEffect(() => {
    if (!isSupported || typeof window === 'undefined') {
      callbacksRef.current.onSpeechError?.('unsupported');
      return;
    }

    const win = window as WindowWithSpeech;
    const SpeechRecognitionClass = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRecognitionClass) {
      callbacksRef.current.onSpeechError?.('unsupported');
      return;
    }

    let isDisposed = false;
    const recognition = new SpeechRecognitionClass();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = lang;

    const scheduleStart = (delayMs = 200, attempt = 0) => {
      if (isDisposed) return;
      if (restartTimerRef.current) window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = window.setTimeout(() => {
        if (isDisposed || !enabledRef.current || !recognitionRef.current || isRunningRef.current) {
          return;
        }
        try {
          recognitionRef.current.start();
        } catch {
          // Previous language session may still be releasing in Chromium; retry with backoff
          if (!isDisposed && enabledRef.current && attempt < 10) {
            scheduleStart(350, attempt + 1);
          }
        }
      }, delayMs);
    };

    recognition.onstart = () => {
      if (isDisposed) return;
      isRunningRef.current = true;
      lastErrorRef.current = null;
      setIsListening(true);
      console.warn('[WebSpeech-Diag] Recognition started for lang:', lang);
    };

    recognition.onend = () => {
      if (isDisposed) return;
      isRunningRef.current = false;
      setIsListening(false);
      console.warn(
        '[WebSpeech-Diag] Recognition ended, enabled:',
        enabledRef.current,
        'lastErr:',
        lastErrorRef.current
      );
      // Auto-restart if user still has mic enabled (continuous loop)
      if (enabledRef.current) {
        const err = lastErrorRef.current;
        const isFatalPerm = err === 'not-allowed' || err === 'service-not-allowed';
        if (isFatalPerm) return;
        const delayMs = err === 'network' || err === 'audio-capture' ? 2000 : 180;
        scheduleStart(delayMs, 0);
      }
    };

    recognition.onerror = (e: SpeechRecognitionErrorEvent) => {
      if (isDisposed) return;
      // Benign errors in continuous speech recognition
      if (e.error === 'no-speech' || e.error === 'aborted') {
        return;
      }
      lastErrorRef.current = e.error;
      console.warn('[WebSpeech] Recognition notice:', e.error);
      callbacksRef.current.onSpeechError?.(e.error);
    };

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      if (isDisposed) return;
      let interim = '';
      let finalized = '';

      for (let i = event.resultIndex; i < event.results.length; ++i) {
        const result = event.results[i];
        const text = result[0]?.transcript || '';
        if (result.isFinal) {
          finalized += text;
        } else {
          interim += text;
        }
      }

      const cleanInterim = interim.trim();
      const cleanFinal = finalized.trim();

      if (cleanFinal || cleanInterim) {
        lastErrorRef.current = null;
        callbacksRef.current.onSpeechActive?.();
      }

      if (cleanFinal) {
        commitFinal(cleanFinal);
      }

      if (cleanInterim) {
        latestInterimRef.current = cleanInterim;
        callbacksRef.current.onInterimTranscript?.(cleanInterim);

        // Natural pause fallback timer: commit if silence extends beyond 1.8s without native isFinal
        if (silenceTimerRef.current) {
          window.clearTimeout(silenceTimerRef.current);
        }
        silenceTimerRef.current = window.setTimeout(() => {
          if (
            !isDisposed &&
            latestInterimRef.current &&
            latestInterimRef.current === cleanInterim
          ) {
            commitFinal(latestInterimRef.current);
          }
        }, 1800);
      }
    };

    recognitionRef.current = recognition;

    if (enabledRef.current) {
      scheduleStart(250, 0);
    }

    // Periodic watchdog to guarantee recognition never stays stopped after language/device switches
    const watchdogInterval = window.setInterval(() => {
      if (isDisposed || !enabledRef.current || isRunningRef.current) return;
      const err = lastErrorRef.current;
      if (err === 'not-allowed' || err === 'service-not-allowed') return;
      scheduleStart(100, 0);
    }, 2500);

    return () => {
      isDisposed = true;
      window.clearInterval(watchdogInterval);
      if (restartTimerRef.current) window.clearTimeout(restartTimerRef.current);
      if (silenceTimerRef.current) window.clearTimeout(silenceTimerRef.current);
      isRunningRef.current = false;
      try {
        recognition.onstart = null;
        recognition.onend = null;
        recognition.onerror = null;
        recognition.onresult = null;
        recognition.abort();
      } catch {
        // Ignored
      }
    };
  }, [isSupported, lang, commitFinal]);

  // Sync with enabled prop
  useEffect(() => {
    const recognition = recognitionRef.current;
    if (!recognition) return;

    if (enabled) {
      if (!isRunningRef.current) {
        if (restartTimerRef.current) window.clearTimeout(restartTimerRef.current);
        restartTimerRef.current = window.setTimeout(() => {
          if (enabledRef.current && recognitionRef.current && !isRunningRef.current) {
            try {
              recognitionRef.current.start();
            } catch {
              // Recognition may already be running
            }
          }
        }, 200);
      }
    } else {
      if (restartTimerRef.current) window.clearTimeout(restartTimerRef.current);
      if (isRunningRef.current) {
        try {
          recognition.stop();
        } catch {
          // Ignored
        }
      }
    }
  }, [enabled]);

  const startRecognition = useCallback(() => {
    enabledRef.current = true;
    try {
      recognitionRef.current?.start();
    } catch {
      // Ignored
    }
  }, []);

  const stopRecognition = useCallback(() => {
    enabledRef.current = false;
    if (restartTimerRef.current) window.clearTimeout(restartTimerRef.current);
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignored
    }
  }, []);

  return {
    isListening,
    isSupported,
    startRecognition,
    stopRecognition,
  };
}
