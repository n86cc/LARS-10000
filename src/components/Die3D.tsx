import { memo } from 'react';
import type { DieValue } from '../types/game';

interface Die3DProps {
  dieId?: number;
  value: DieValue;
  size?: 'sm' | 'md' | 'lg';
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

function DieFaceSvg({ value, pipRadius }: { value: DieValue; pipRadius: number }) {
  const pips = PIP_POSITIONS[value];
  return (
    <svg viewBox="0 0 100 100" className="w-full h-full block" aria-hidden="true">
      {pips.map(([cx, cy], idx) => (
        <circle
          key={idx}
          cx={cx}
          cy={cy}
          r={pipRadius}
          fill={value === 1 ? '#dc2626' : '#0f172a'}
        />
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
  isSelected = false,
  isLocked = false,
  isDimmed = false,
  rollNonce = 0,
  staggerIndex = 0,
  disabled = false,
  isInteractive = false,
  onSelect,
  onClick,
  ariaLabel,
}: Die3DProps) {
  const pipRadius = size === 'sm' ? 8.5 : 8.2;
  const canClick = Boolean((onSelect && dieId !== undefined) || onClick);

  const handlePress = () => {
    if (disabled) return;
    if (onSelect && dieId !== undefined) {
      onSelect(dieId);
    } else if (onClick) {
      onClick();
    }
  };

  // Compact 2D badge dice for locked staircase batches
  if (!isInteractive && !canClick) {
    const smallSize =
      size === 'sm'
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
  const adjacent = getAdjacentFaces(value);
  const stateClasses = isSelected
    ? '-translate-y-2 scale-[1.04]'
    : isScoring && !isLocked
      ? 'hover:-translate-y-1'
      : isDimmed
        ? 'opacity-65'
        : 'hover:-translate-y-0.5';

  const interactiveClasses =
    canClick && !disabled
      ? 'cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-amber-400'
      : 'cursor-default';

  const frontRing = isSelected
    ? 'ring-3 ring-amber-400 shadow-[0_12px_24px_rgba(245,158,11,0.42)]'
    : isScoring
      ? 'scoring-die-glow ring-2 ring-sky-300 dark:ring-sky-300/90'
      : 'shadow-[0_8px_18px_rgba(2,12,27,0.34)]';

  // Half-depth matches half width: 30px on mobile (w-15 = 60px), 40px on sm+ (w-20 = 80px)
  const delayStyle =
    rollNonce > 0 ? { animationDelay: `${staggerIndex * 24}ms` } : undefined;

  return (
    <div className="relative die-scene w-15 h-15 sm:w-20 sm:h-20">
      {/* Ground shadow beneath the 3D cube */}
      <div
        key={`shadow-${rollNonce}-${value}`}
        aria-hidden="true"
        style={delayStyle}
        className={`pointer-events-none absolute -bottom-1.5 left-1.5 right-1.5 h-3 rounded-full bg-slate-950/45 blur-[4px] ${
          rollNonce > 0 ? 'animate-dice-shadow' : ''
        }`}
      />

      <button
        key={`cube-${rollNonce}-${value}`}
        type="button"
        onClick={handlePress}
        disabled={disabled}
        aria-pressed={isSelected}
        aria-label={ariaLabel ?? `Terning ${value}${isSelected ? ' (valgt)' : ''}`}
        style={delayStyle}
        className={`relative w-full h-full select-none transition-transform duration-150 ease-out rounded-2xl die-cube [--die-z:30px] sm:[--die-z:40px] ${stateClasses} ${interactiveClasses} ${
          rollNonce > 0 ? 'animate-dice-3d' : ''
        }`}
      >
        {/* Front Face (Actual Rolled Value) */}
        <span
          className={`absolute inset-0 rounded-2xl bg-gradient-to-br from-white via-slate-50 to-slate-200 border border-white/95 ${frontRing}`}
          style={{
            transform: 'translateZ(var(--die-z))',
            backfaceVisibility: 'hidden',
          }}
        >
          <DieFaceSvg value={value} pipRadius={pipRadius} />
        </span>

        {/* Back Face */}
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-2xl bg-slate-200 border border-slate-300/80"
          style={{
            transform: 'rotateY(180deg) translateZ(var(--die-z))',
            backfaceVisibility: 'hidden',
          }}
        >
          <DieFaceSvg value={adjacent.back} pipRadius={pipRadius} />
        </span>

        {/* Right Face */}
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-2xl bg-gradient-to-br from-slate-100 to-slate-300 border border-slate-300/80"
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
          className="absolute inset-0 rounded-2xl bg-gradient-to-br from-slate-100 to-slate-300 border border-slate-300/80"
          style={{
            transform: 'rotateY(-90deg) translateZ(var(--die-z))',
            backfaceVisibility: 'hidden',
          }}
        >
          <DieFaceSvg value={adjacent.left} pipRadius={pipRadius} />
        </span>

        {/* Top Face */}
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-2xl bg-gradient-to-br from-white to-slate-200 border border-slate-200"
          style={{
            transform: 'rotateX(90deg) translateZ(var(--die-z))',
            backfaceVisibility: 'hidden',
          }}
        >
          <DieFaceSvg value={adjacent.top} pipRadius={pipRadius} />
        </span>

        {/* Bottom Face */}
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-2xl bg-slate-300 border border-slate-400/70"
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
  );
});
