'use client';

import { useEffect, useState } from 'react';
import { useLocalParticipant } from '@livekit/components-react';
import type { LocalVideoTrack } from 'livekit-client';
import {
  applyBackgroundEffect,
  isBackgroundEffectSupported,
  type BackgroundEffectStatus,
  type BackgroundOption,
} from '@/lib/backgroundEffects';

export interface CameraBackgroundEffectState {
  status: BackgroundEffectStatus;
  error: string | null;
  hasCamera: boolean;
  supported: boolean;
}

/**
 * Apply the selected background blur or virtual image directly onto the published
 * LiveKit local camera video track so remote participants see the processed stream.
 */
export function useCameraBackgroundEffect(
  background: BackgroundOption | null
): CameraBackgroundEffectState {
  const { cameraTrack } = useLocalParticipant();
  const track = cameraTrack?.track as LocalVideoTrack | undefined;

  const [supported, setSupported] = useState(true);
  const [status, setStatus] = useState<BackgroundEffectStatus>('idle');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    isBackgroundEffectSupported().then((ok) => {
      if (mounted) setSupported(ok);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const bgId = background?.id;
  const bgUrl = background?.url;
  const bgType = background?.type;

  useEffect(() => {
    let cancelled = false;

    if (!track) {
      Promise.resolve().then(() => {
        if (!cancelled) {
          setError(null);
          setStatus('idle');
        }
      });
      return () => {
        cancelled = true;
      };
    }

    if (!bgType || bgType === 'none') {
      applyBackgroundEffect(track, null)
        .then(() => {
          if (!cancelled) {
            setError(null);
            setStatus('idle');
          }
        })
        .catch(() => {
          if (!cancelled) {
            setError(null);
            setStatus('idle');
          }
        });
      return () => {
        cancelled = true;
      };
    }

    if (!supported) {
      Promise.resolve().then(() => {
        if (!cancelled) {
          setStatus('error');
          setError('Trình duyệt không hỗ trợ hiệu ứng phông nền.');
        }
      });
      return () => {
        cancelled = true;
      };
    }

    Promise.resolve().then(() => {
      if (!cancelled) {
        setStatus('applying');
        setError(null);
      }
    });

    const targetBg: BackgroundOption = {
      id: bgId ?? bgType,
      name: bgId ?? bgType,
      type: bgType,
      url: bgUrl,
    };

    applyBackgroundEffect(track, targetBg)
      .then(() => {
        if (!cancelled) setStatus('active');
      })
      .catch((err) => {
        console.warn('Background effect failed on room camera track:', err);
        if (!cancelled) {
          setStatus('error');
          setError('Không thể áp dụng hiệu ứng nền (kiểm tra kết nối mạng).');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [track, bgId, bgUrl, bgType, supported]);

  return {
    status,
    error,
    hasCamera: Boolean(track),
    supported,
  };
}
