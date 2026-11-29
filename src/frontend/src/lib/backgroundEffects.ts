import type { LocalVideoTrack } from 'livekit-client';
import type {
  BackgroundProcessorWrapper,
  SwitchBackgroundProcessorOptions,
} from '@livekit/track-processors';

export interface BackgroundOption {
  id: string;
  name: string;
  type: 'none' | 'blur-light' | 'blur-heavy' | 'preset' | 'custom';
  url?: string;
  thumbnail?: string;
}

export type BackgroundEffectStatus = 'idle' | 'applying' | 'active' | 'error';

export const BLUR_RADIUS = {
  'blur-light': 5,
  'blur-heavy': 12,
} as const;

export const PRESET_BACKGROUNDS: BackgroundOption[] = [
  {
    id: 'none',
    name: 'Tự nhiên',
    type: 'none',
  },
  {
    id: 'blur-light',
    name: 'Mờ nhẹ',
    type: 'blur-light',
  },
  {
    id: 'blur-heavy',
    name: 'Mờ sâu',
    type: 'blur-heavy',
  },
  {
    id: 'office',
    name: 'Văn phòng',
    type: 'preset',
    url: 'https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=1920&q=85',
    thumbnail:
      'https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=200&q=60',
  },
  {
    id: 'minimal',
    name: 'Studio',
    type: 'preset',
    url: 'https://images.unsplash.com/photo-1517502884422-41eaead166d4?auto=format&fit=crop&w=1920&q=85',
    thumbnail:
      'https://images.unsplash.com/photo-1517502884422-41eaead166d4?auto=format&fit=crop&w=200&q=60',
  },
  {
    id: 'library',
    name: 'Ấm cúng',
    type: 'preset',
    url: 'https://images.unsplash.com/photo-1524995997946-a1c2e315a42f?auto=format&fit=crop&w=1920&q=85',
    thumbnail:
      'https://images.unsplash.com/photo-1524995997946-a1c2e315a42f?auto=format&fit=crop&w=200&q=60',
  },
  {
    id: 'tech',
    name: 'Command',
    type: 'preset',
    url: 'https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=1920&q=85',
    thumbnail:
      'https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=200&q=60',
  },
];

/**
 * Convert UI background option to LiveKit BackgroundProcessor options, or null to disable.
 */
export function toProcessorOptions(
  bg: BackgroundOption | null
): SwitchBackgroundProcessorOptions | null {
  if (!bg || bg.type === 'none') return null;
  if (bg.type === 'blur-light' || bg.type === 'blur-heavy') {
    return {
      mode: 'background-blur',
      blurRadius: BLUR_RADIUS[bg.type],
    };
  }
  if ((bg.type === 'preset' || bg.type === 'custom') && bg.url) {
    return {
      mode: 'virtual-background',
      imagePath: bg.url,
    };
  }
  return null;
}

/**
 * Check client browser support for WebGL2 / VideoFrame / MediaPipe background segmentation.
 */
export async function isBackgroundEffectSupported(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const mod = await import('@livekit/track-processors');
    return mod.supportsBackgroundProcessors();
  } catch {
    return false;
  }
}

/**
 * Apply, switch, or clear the background processor on a LiveKit LocalVideoTrack.
 */
export async function applyBackgroundEffect(
  track: LocalVideoTrack,
  bg: BackgroundOption | null
): Promise<void> {
  const opts = toProcessorOptions(bg);
  if (!opts) {
    if (track.getProcessor()) {
      await track.stopProcessor();
    }
    return;
  }

  const { BackgroundProcessor } = await import('@livekit/track-processors');
  const existing = track.getProcessor() as Partial<BackgroundProcessorWrapper> | undefined;
  if (existing?.name === 'background-processor' && typeof existing.switchTo === 'function') {
    await existing.switchTo(opts);
  } else {
    if (existing) {
      await track.stopProcessor();
    }
    await track.setProcessor(BackgroundProcessor(opts, 'background-processor'));
  }
}

const MAX_CUSTOM_BG_BYTES = 5 * 1024 * 1024;

/**
 * Validate and convert a user-selected image file into a custom BackgroundOption.
 */
export function readBackgroundImageFile(file: File): Promise<BackgroundOption> {
  if (file.size > MAX_CUSTOM_BG_BYTES) {
    return Promise.reject(new Error('Vui lòng chọn ảnh nền có kích thước dưới 5MB.'));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target?.result;
      if (typeof dataUrl !== 'string') {
        reject(new Error('Không thể đọc tệp hình ảnh đã chọn.'));
        return;
      }
      resolve({
        id: 'custom',
        name: 'Ảnh tải lên',
        type: 'custom',
        url: dataUrl,
        thumbnail: dataUrl,
      });
    };
    reader.onerror = () => reject(new Error('Không thể đọc tệp hình ảnh đã chọn.'));
    reader.readAsDataURL(file);
  });
}
