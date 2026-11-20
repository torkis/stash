import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { locationIdFromCode } from '../api.ts';
import { storage } from '../hooks.ts';
import { useSession } from '../session.ts';

const ZOOM_KEY = 'stash:scanZoom';
const SCAN_BOX = 0.6; // fraction of the shorter video side used as the target frame
const DECODE_MAX = 720; // jsQR works on at most this many pixels per side

// Camera capabilities/constraints not (yet) in the DOM typings.
interface CameraCapabilities {
  zoom?: { min: number; max: number; step?: number };
  torch?: boolean;
  focusMode?: string[];
}
type AdvancedConstraint = Record<string, unknown>;

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>>;
}
interface BarcodeDetectorCtor {
  new (options: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats(): Promise<string[]>;
}

/**
 * Full-screen QR scanner: rear camera, target frame, zoom, torch.
 * Uses the native BarcodeDetector if present (Android Chrome), else jsQR.
 */
export default function Scanner({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { config } = useSession();
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  // translation key (+ params), translated when rendered
  const [error, setError] = useState<{ key: string; params?: Record<string, string> } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [caps, setCaps] = useState<CameraCapabilities>({});
  const [zoom, setZoom] = useState<number | null>(null);
  const [torch, setTorch] = useState(false);
  const [engine, setEngine] = useState('');

  const applyAdvanced = (advanced: AdvancedConstraint[]) =>
    trackRef.current?.applyConstraints({ advanced } as MediaTrackConstraints) ?? Promise.resolve();

  // start the camera
  useEffect(() => {
    let stream: MediaStream | undefined;
    let cancelled = false;
    void (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError({ key: window.isSecureContext ? 'scanner.noCamera' : 'scanner.httpsOnly' });
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
      } catch (e) {
        const err = e as DOMException;
        setError(
          err.name === 'NotAllowedError'
            ? { key: 'scanner.denied' }
            : { key: 'scanner.failed', params: { message: err.message } },
        );
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const track = stream.getVideoTracks()[0]!;
      trackRef.current = track;
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play().catch(() => {});

      const c = (track.getCapabilities?.() ?? {}) as CameraCapabilities;
      setCaps(c);
      const advanced: AdvancedConstraint[] = [];
      if (c.focusMode?.includes('continuous')) advanced.push({ focusMode: 'continuous' });
      if (c.zoom) {
        const saved = Number(storage.get(ZOOM_KEY));
        const z = saved && saved >= c.zoom.min && saved <= c.zoom.max ? saved : c.zoom.min;
        advanced.push({ zoom: z });
        setZoom(z);
      }
      if (advanced.length) applyAdvanced(advanced).catch(() => {});
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  // decoding loop
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

    const decoderPromise = (async (): Promise<() => Promise<string | null>> => {
      const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
      if (Detector) {
        try {
          if ((await Detector.getSupportedFormats()).includes('qr_code')) {
            setEngine(t('scanner.native'));
            const det = new Detector({ formats: ['qr_code'] });
            return async () => (await det.detect(canvas))[0]?.rawValue ?? null;
          }
        } catch {
          /* fall back to jsQR */
        }
      }
      const { default: jsQR } = await import('jsqr');
      setEngine('jsQR');
      return async () => {
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
      };
    })();

    const handle = (text: string) => {
      const id = ownLocationId(text, config.publicUrl);
      if (id) {
        stop = true;
        navigator.vibrate?.(60);
        onClose();
        void navigate(`/${id}`);
      } else {
        setHint(t('scanner.notOurs', { text: text.slice(0, 60) }));
        timer = setTimeout(tick, 1200);
      }
    };

    const tick = async () => {
      if (stop) return;
      const video = videoRef.current;
      const decode = await decoderPromise;
      if (video && video.readyState >= 2 && video.videoWidth) {
        // crop the target frame, scaled to at most DECODE_MAX
        const side = Math.min(video.videoWidth, video.videoHeight) * SCAN_BOX;
        const sx = (video.videoWidth - side) / 2;
        const sy = (video.videoHeight - side) / 2;
        const out = Math.min(DECODE_MAX, Math.round(side));
        canvas.width = canvas.height = out;
        ctx.drawImage(video, sx, sy, side, side, 0, 0, out, out);
        let text: string | null = null;
        try {
          text = await decode();
        } catch {
          /* try the next frame */
        }
        if (text && !stop) {
          handle(text);
          return;
        }
      }
      timer = setTimeout(tick, 120);
    };

    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
    // the decoder starts once per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changeZoom = (z: number) => {
    setZoom(z);
    applyAdvanced([{ zoom: z }]).catch(() => {});
    storage.set(ZOOM_KEY, String(z));
  };

  const toggleTorch = () => {
    const on = !torch;
    setTorch(on);
    applyAdvanced([{ torch: on }]).catch(() => setTorch(false));
  };

  return (
    <div className="scanner" role="dialog" aria-label={t('scanner.title')}>
      <video ref={videoRef} playsInline muted />
      <div className="scan-frame" style={{ '--box': `${SCAN_BOX * 100}vmin` } as CSSProperties} />
      <div className="scan-top">
        <span className="small">
          {error ? '' : t('scanner.hint')}
          {engine && <span className="muted"> · {engine}</span>}
        </span>
        <button className="scan-close" onClick={onClose} aria-label={t('scanner.close')}>
          ✕
        </button>
      </div>
      {(error || hint) && <div className="scan-msg">{error ? t(error.key, error.params ?? {}) : hint}</div>}
      <div className="scan-controls">
        {caps.zoom && zoom !== null && (
          <label className="scan-zoom">
            <span>{t('scanner.zoom', { value: zoom.toFixed(1) })}</span>
            <input
              type="range"
              min={caps.zoom.min}
              max={caps.zoom.max}
              step={caps.zoom.step || 0.1}
              value={zoom}
              onChange={(e) => changeZoom(Number(e.target.value))}
            />
          </label>
        )}
        {caps.torch && (
          <button className={`scan-torch ${torch ? 'on' : ''}`} onClick={toggleTorch}>
            {torch ? t('scanner.torchOff') : t('scanner.torchOn')}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Location number from a scanned text, if it is one of our labels: starts with
 * PUBLIC_URL or the current origin (or is just a number / #number).
 */
export function ownLocationId(text: string, publicUrl?: string | null): number | null {
  const t = String(text).trim();
  if (/^#?\d{1,9}$/.test(t)) return Number(t.replace('#', ''));
  const bases = [publicUrl, window.location.origin]
    .filter((b): b is string => Boolean(b))
    .map((b) => b.replace(/\/$/, '').toLowerCase());
  if (!bases.some((b) => t.toLowerCase().startsWith(`${b}/`))) return null;
  return locationIdFromCode(t);
}
