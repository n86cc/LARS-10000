import { useState } from 'react';
import { Bot } from 'lucide-react';
import type { AvatarId } from '../types/game';

export interface AvatarOption {
  id: AvatarId;
  label: string;
  description: string;
}

export const AVATAR_OPTIONS: AvatarOption[] = [
  { id: 'lars_classic', label: 'Klassisk', description: 'Klassisk Lars-stil' },
  { id: 'lars_shades', label: 'Cool', description: 'Lars med solbriller' },
  { id: 'lars_crown', label: 'Konge', description: 'Lars med guldkrone' },
  { id: 'lars_lucky', label: 'Terning', description: 'Lars med heldig terning' },
];

export function LarsInspiredAvatarIcon({
  avatarId,
  sizeClass = 'w-10 h-10',
  className = '',
  label,
}: {
  avatarId: AvatarId;
  sizeClass?: string;
  className?: string;
  label?: string;
}) {
  const bgGradient =
    avatarId === 'lars_shades'
      ? 'from-sky-500 to-blue-800'
      : avatarId === 'lars_crown'
        ? 'from-amber-500 to-orange-700'
        : avatarId === 'lars_lucky'
          ? 'from-emerald-500 to-teal-800'
          : 'from-[#1b5e4a] to-[#0b2b3c]';

  return (
    <div
      className={`${sizeClass} rounded-full bg-gradient-to-br ${bgGradient} flex items-center justify-center overflow-hidden shadow-inner border border-white/25 shrink-0 select-none ${className}`}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <svg viewBox="0 0 64 64" className="w-full h-full block" aria-hidden="true">
        {/* Shoulders / Collar */}
        <path
          d="M12 64 C14 50, 22 46, 32 46 C42 46, 50 50, 52 64 Z"
          fill={
            avatarId === 'lars_crown'
              ? '#7c2d12'
              : avatarId === 'lars_shades'
                ? '#0f172a'
                : avatarId === 'lars_lucky'
                  ? '#991b1b'
                  : '#1e293b'
          }
        />
        {/* Shirt V-neck detail */}
        <path d="M26 47 L32 56 L38 47 Z" fill="#f8fafc" opacity="0.9" />

        {/* Neck */}
        <rect x="27" y="40" width="10" height="8" rx="3" fill="#e6b08a" />

        {/* Ears */}
        <circle cx="19" cy="30" r="3.8" fill="#e6b08a" />
        <circle cx="45" cy="30" r="3.8" fill="#e6b08a" />

        {/* Head */}
        <rect x="20" y="16" width="24" height="27" rx="11" fill="#f1c29d" />

        {/* Hair (tousled Lars style) */}
        <path
          d="M18.5 27 C18 16, 24 11, 32 11 C40 11, 46 16, 45.5 27 C44 21, 39 18.5, 34 19 C29 18, 22 20, 18.5 27 Z"
          fill="#2c1e16"
        />
        <path
          d="M23 15 C27 11, 35 10.5, 40 14.5 C36 14, 28 14, 23 15 Z"
          fill="#3d2b20"
        />

        {/* Full Beard */}
        <path
          d="M20 31 C20 39, 25 45.5, 32 45.5 C39 45.5, 44 39, 44 31 C42.5 34.5, 39 36, 35.5 35.5 C33.5 35, 30.5 35, 28.5 35.5 C25 36, 21.5 34.5, 20 31 Z"
          fill="#2c1e16"
        />

        {/* Mustache & Smile */}
        <path
          d="M26 35.5 Q32 33 38 35.5"
          stroke="#1f140e"
          strokeWidth="2.2"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M28.5 38 Q32 40.5 35.5 38"
          stroke="#fde68a"
          strokeWidth="1.6"
          strokeLinecap="round"
          fill="none"
        />

        {/* Eyebrows */}
        <path
          d="M23.5 24.5 Q26.5 23 29 24.5"
          stroke="#2c1e16"
          strokeWidth="1.8"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M35 24.5 Q37.5 23 40.5 24.5"
          stroke="#2c1e16"
          strokeWidth="1.8"
          strokeLinecap="round"
          fill="none"
        />

        {/* Variant Accessories & Eyes */}
        {avatarId === 'lars_shades' ? (
          <>
            {/* Cool Aviator Sunglasses */}
            <rect x="21.5" y="25.5" width="9" height="5.5" rx="2" fill="#0f172a" />
            <rect x="33.5" y="25.5" width="9" height="5.5" rx="2" fill="#0f172a" />
            <path d="M30.5 27.5 H33.5" stroke="#cbd5e1" strokeWidth="1.5" />
            <path d="M23 27 L25.5 29.5" stroke="#38bdf8" strokeWidth="1.2" strokeLinecap="round" />
            <path d="M35 27 L37.5 29.5" stroke="#38bdf8" strokeWidth="1.2" strokeLinecap="round" />
          </>
        ) : (
          <>
            <circle cx="26.5" cy="28" r="1.8" fill="#1e293b" />
            <circle cx="37.5" cy="28" r="1.8" fill="#1e293b" />
            <circle cx="27.1" cy="27.4" r="0.6" fill="#ffffff" />
            <circle cx="38.1" cy="27.4" r="0.6" fill="#ffffff" />
          </>
        )}

        {avatarId === 'lars_crown' && (
          <>
            {/* Royal Gold Crown */}
            <path
              d="M21 15 L23 7 L28.5 12 L32 6 L35.5 12 L41 7 L43 15 Z"
              fill="#fbbf24"
              stroke="#b45309"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <circle cx="32" cy="11.5" r="1.3" fill="#ef4444" />
          </>
        )}

        {avatarId === 'lars_lucky' && (
          <>
            {/* Red Lucky Headband */}
            <path
              d="M19.5 21.5 Q32 18.5 44.5 21.5 L44.5 24.5 Q32 21.5 19.5 24.5 Z"
              fill="#dc2626"
            />
            {/* Mini Lucky Die Badge on Headband */}
            <rect
              x="36"
              y="14"
              width="12"
              height="12"
              rx="2.5"
              transform="rotate(12 42 20)"
              fill="#ffffff"
              stroke="#cbd5e1"
              strokeWidth="0.9"
            />
            <circle cx="42" cy="20" r="1.7" fill="#dc2626" />
          </>
        )}
      </svg>
    </div>
  );
}

interface LarsAvatarProps {
  className?: string;
  sizeClass?: string;
  alt?: string;
  variant?: 'icon' | 'portrait';
}

export function LarsAvatar({
  className = '',
  sizeClass = 'w-12 h-12',
  alt = 'Lars — vært og terningmodstander',
  variant = 'icon',
}: LarsAvatarProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`${sizeClass} rounded-full bg-gradient-to-br from-sky-600 to-blue-900 flex items-center justify-center text-white font-display font-bold border border-white/20 shrink-0 ${className}`}
        aria-label={alt}
      >
        <Bot className="w-1/2 h-1/2" />
      </div>
    );
  }

  const src =
    variant === 'portrait'
      ? '/assets/lars-portrait.webp'
      : '/assets/lars-avatar-96.webp';

  return (
    <img
      src={src}
      alt={alt}
      width={variant === 'portrait' ? 344 : 96}
      height={variant === 'portrait' ? 344 : 96}
      decoding="async"
      fetchPriority={variant === 'portrait' ? 'high' : 'auto'}
      onError={() => setFailed(true)}
      className={`${sizeClass} rounded-full object-cover object-top shrink-0 ${className}`}
    />
  );
}

interface PlayerAvatarProps {
  name: string;
  isLars?: boolean;
  avatarId?: AvatarId;
  avatarColor: string;
  sizeClass?: string;
  className?: string;
}

export function PlayerAvatar({
  name,
  isLars,
  avatarId,
  avatarColor,
  sizeClass = 'w-10 h-10',
  className = '',
}: PlayerAvatarProps) {
  if (isLars) {
    return (
      <LarsAvatar
        sizeClass={sizeClass}
        className={className}
        alt={`${name} (AI)`}
        variant="icon"
      />
    );
  }

  if (avatarId) {
    return (
      <LarsInspiredAvatarIcon
        avatarId={avatarId}
        sizeClass={sizeClass}
        className={className}
        label={name}
      />
    );
  }

  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'S';

  return (
    <div
      className={`${sizeClass} rounded-full flex items-center justify-center font-display font-bold text-white shadow-inner shrink-0 select-none ${className}`}
      style={{ backgroundColor: avatarColor }}
      aria-hidden="true"
    >
      <span className="text-sm leading-none">{initials}</span>
    </div>
  );
}
