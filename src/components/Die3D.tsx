import { memo, useEffect, useLayoutEffect, useRef, useState, type AnimationEvent } from 'react';
import type { DieValue } from '../types/game';

interface Die3DProps {
  dieId?: number;
  value: DieValue;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  isScoring?: boolean;
  isSelected?: boolean;
  isLocked?: boolean;
  isDimmed?: boolean;
  rollNonce?: number;
  staggerIndex?: number;
  disabled?: boolean;
  isInteractive?: boolean;
  onSelect?: (dieId: number) => void;
  onClick?: () => void;
  ariaLabel?: string;
}

const STAGGER_MS = 60;
const FACE_SWAP_MS = 260;

const PIP_POSITIONS: Record<DieValue, Array<[number, number]>> = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [28, 28],
    [50, 50],
    [72, 72],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [28, 28],
    [72, 28],
    [50, 50],
    [28, 72],
    [72, 72],
  ],
  6: [
    [28, 25],
    [72, 25],
    [28, 50],
    [72, 50],
    [28, 75],
    [72, 75],
  ],
};

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function DieFaceSvg({ value, pipRadius }: { value: DieValue; pipRadius: number }) {
  const pips = PIP_POSITIONS[value];
  const isOne = value === 1;
  return (
    <svg viewBox="0 0 100 100" className="w-full h-full block" aria-hidden="true">
      {pips.map(([cx, cy], idx) => (
        <g key={idx}>
          {/* Subtle bottom rim highlight for recessed pip depth */}
          <circle
            cx={cx}
            cy={cy + 1.1}
            r={pipRadius + 0.5}
            fill="rgba(255,255,255,0.85)"
          />
          {/* Main pip body */}
          <circle
            cx={cx}
            cy={cy}
            r={pipRadius}
            fill={isOne ? '#dc2626' : '#0f172a'}
          />
          {/* Subtle top inner shadow inside pip */}
          <circle
            cx={cx}
            cy={cy + 0.8}
            r={pipRadius * 0.72}
            fill={isOne ? '#b91c1c' : '#1e293b'}
            opacity="0.55"
          />
        </g>
      ))}
    </svg>
  );
}

/** Opposite faces sum to 7 on a standard die */
function getAdjacentFaces(front: DieValue): {
  back: DieValue;
  right: DieValue;
  left: DieValue;
  top: DieValue;
  bottom: DieValue;
} {
  const map: Record<
    DieValue,
    { back: DieValue; right: DieValue; left: DieValue; top: DieValue; bottom: DieValue }
  > = {
    1: { back: 6, right: 3, left: 4, top: 2, bottom: 5 },
    2: { back: 5, right: 3, left: 4, top: 6, bottom: 1 },
    3: { back: 4, right: 6, left: 1, top: 2, bottom: 5 },
    4: { back: 3, right: 1, left: 6, top: 2, bottom: 5 },
    5: { back: 2, right: 3, left: 4, top: 1, bottom: 6 },
    6: { back: 1, right: 3, left: 4, top: 5, bottom: 2 },
  };
  return map[front];
}

export const Die3D = memo(function Die3D({
  dieId,
  value,
  size = 'lg',
  isScoring = false,
  isLocked = false,
  isDimmed = false,
  isSelected = false,
  rollNonce = 0,
  staggerIndex = 0,
  disabled = false,
  isInteractive = false,
  onSelect,
  onClick,
  ariaLabel,
}: Die3DProps) {
  const pipRadius = size === 'xs' ? 9.2 : size === 'sm' ? 8.5 : 8.2;
  const canClick = Boolean((onSelect && dieId !== undefined) || onClick);

  const lastNonce = useRef(rollNonce);
  const faceRef = useRef(value);
  const [faceValue, setFaceValue] = useState(value);
  const [rolling, setRolling] = useState(false);

  useLayoutEffect(() => {
    if (rollNonce <= 0 || rollNonce === lastNonce.current) return;
    lastNonce.current = rollNonce;
    setRolling(false);
    const frame = requestAnimationFrame(() => {
      setRolling(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [rollNonce]);

  useEffect(() => {
    if (value === faceRef.current) return;
    if (prefersReducedMotion() || rollNonce <= 0) {
      faceRef.current = value;
      setFaceValue(value);
      return;
    }
    const t = window.setTimeout(() => {
      faceRef.current = value;
      setFaceValue(value);
    }, FACE_SWAP_MS + staggerIndex * STAGGER_MS);
    return () => window.clearTimeout(t);
  }, [value, rollNonce, staggerIndex]);

  const handlePress = () => {
    if (disabled || rolling) return;
    if (onSelect && dieId !== undefined) {
      onSelect(dieId);
    } else if (onClick) {
      onClick();
    }
  };

  const handleThrowEnd = (event: AnimationEvent<HTMLButtonElement>) => {
    if (!event.animationName.startsWith('dice3dThrow') && event.animationName !== 'diceReducedFade') {
      return;
    }
    setRolling(false);
  };

  // Compact 2D badge dice for locked staircase / horizontal strip
  if (!isInteractive && !canClick) {
    const smallSize =
      size === 'xs'
        ? 'w-6 h-6 sm:w-7 sm:h-7 rounded-md'
        : size === 'sm'
          ? 'w-9 h-9 rounded-lg'
          : size === 'md'
            ? 'w-14 h-14 sm:w-16 sm:h-16 rounded-xl'
            : 'w-15 h-15 sm:w-20 sm:h-20 rounded-2xl';
    const lockedSurface = isLocked
      ? 'bg-gradient-to-br from-slate-100 to-slate-200 dark:from-slate-200 dark:to-slate-300 border border-slate-300/90 shadow-sm'
      : 'bg-gradient-to-br from-white via-slate-50 to-slate-200 border border-white/90 shadow-md';

    return (
      <div
        className={`relative select-none ${smallSize} ${lockedSurface} ${
          isDimmed ? 'opacity-65' : ''
        }`}
        aria-label={ariaLabel ?? `Terning ${value}`}
      >
        <DieFaceSvg value={value} pipRadius={pipRadius} />
      </div>
    );
  }

  // Real 3D perspective cube for arena dice
  const adjacent = getAdjacentFaces(faceValue);
  const liftClass = rolling
    ? 'die-lift-rolling'
    : isSelected
      ? 'die-lift-selected'
      : isScoring && !isLocked
        ? 'die-lift-hover'
        : isDimmed
          ? ''
          : 'die-lift-hover';

  const interactiveClasses =
    canClick && !disabled && !rolling
      ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-amber-400'
      : 'cursor-default';

  const frontRing = isSelected
    ? 'ring-3 ring-amber-400 shadow-[0_12px_24px_rgba(245,158,11,0.42),inset_0_1px_1.5px_rgba(255,255,255,0.95),inset_0_-3px_5px_rgba(15,23,42,0.12)]'
    : isScoring
      ? 'scoring-die-glow ring-2 ring-sky-300 dark:ring-sky-300/90 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),inset_0_-3px_5px_rgba(15,23,42,0.12)]'
      : 'shadow-[0_8px_18px_rgba(2,12,27,0.34),inset_0_1px_1.5px_rgba(255,255,255,0.95),inset_0_-3px_5px_rgba(15,23,42,0.14)]';

  // Half-depth matches half width: 30px on mobile (w-15 = 60px), 40px on sm+ (w-20 = 80px)
  const delayMs = staggerIndex * STAGGER_MS;
  const delayStyle = rolling ? { animationDelay: `${delayMs}ms` } : undefined;
  const throwVariant = ((dieId ?? staggerIndex) + rollNonce) % 4;
  const throwAnimClass = rolling ? `animate-dice-3d-${throwVariant}` : 'die-cube-resting';
  const dimClass = isDimmed && !rolling ? 'opacity-65' : '';

  return (
    <div className="relative die-scene w-15 h-15 sm:w-20 sm:h-20">
      {/* Ground shadow beneath the 3D cube */}
      <div
        aria-hidden="true"
        style={delayStyle}
        className={`pointer-events-none absolute -bottom-1.5 left-1.5 right-1.5 h-3.5 rounded-full bg-slate-950/50 blur-[5px] ${
          rolling ? 'animate-dice-shadow' : ''
        }`}
      />

      <div className={`die-lift relative w-full h-full ${liftClass} ${dimClass}`}>
        <button
          type="button"
          onClick={handlePress}
          onAnimationEnd={handleThrowEnd}
          disabled={disabled || rolling}
          aria-pressed={isSelected}
          aria-label={ariaLabel ?? `Terning ${faceValue}${isSelected ? ' (valgt)' : ''}`}
          style={delayStyle}
          className={`relative w-full h-full select-none rounded-2xl die-cube [--die-z:30px] sm:[--die-z:40px] ${interactiveClasses} ${throwAnimClass}`}
        >
          {/* Front Face (Actual Rolled Value) */}
          <span
            className={`absolute inset-0 rounded-2xl bg-gradient-to-br from-white via-slate-50 to-slate-200 border border-white/95 ${frontRing}`}
            style={{
              transform: 'translateZ(var(--die-z))',
              backfaceVisibility: 'hidden',
            }}
          >
            <DieFaceSvg value={faceValue} pipRadius={pipRadius} />
          </span>

          {/* Back Face */}
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-2xl bg-slate-300 border border-slate-400/70"
            style={{
              transform: 'rotateY(180deg) translateZ(var(--die-z))',
              backfaceVisibility: 'hidden',
            }}
          >
            <DieFaceSvg value={adjacent.back} pipRadius={pipRadius} />
          </span>

          {/* Right Face (slightly shaded side plane for 3D depth) */}
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-2xl bg-gradient-to-br from-slate-200 to-slate-300 border border-slate-300/90"
            style={{
              transform: 'rotateY(90deg) translateZ(var(--die-z))',
              backfaceVisibility: 'hidden',
            }}
          >
            <DieFaceSvg value={adjacent.right} pipRadius={pipRadius} />
          </span>

          {/* Left Face */}
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-2xl bg-gradient-to-br from-slate-100 to-slate-200 border border-slate-300/80"
            style={{
              transform: 'rotateY(-90deg) translateZ(var(--die-z))',
              backfaceVisibility: 'hidden',
            }}
          >
            <DieFaceSvg value={adjacent.left} pipRadius={pipRadius} />
          </span>

          {/* Top Face (brightest highlight) */}
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-2xl bg-gradient-to-br from-white to-slate-100 border border-slate-200"
            style={{
              transform: 'rotateX(90deg) translateZ(var(--die-z))',
              backfaceVisibility: 'hidden',
            }}
          >
            <DieFaceSvg value={adjacent.top} pipRadius={pipRadius} />
          </span>

          {/* Bottom Face (deepest shadow plane) */}
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-2xl bg-gradient-to-b from-slate-300 to-slate-400 border border-slate-400/80"
            style={{
              transform: 'rotateX(-90deg) translateZ(var(--die-z))',
              backfaceVisibility: 'hidden',
            }}
          >
            <DieFaceSvg value={adjacent.bottom} pipRadius={pipRadius} />
          </span>

          {isSelected && (
            <span
              aria-hidden="true"
              style={{ transform: 'translateZ(calc(var(--die-z) + 2px))' }}
              className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-amber-500 text-slate-950 font-mono text-[11px] font-bold flex items-center justify-center shadow"
            >
              ✓
            </span>
          )}
        </button>
      </div>
    </div>
  );
});
