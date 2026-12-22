import { useId } from 'react';
import { ChestRarityId, getRarityStyle } from './chestRarity';

interface ChestArtworkProps {
  variant?: 'daily' | 'milestone';
  rarity?: ChestRarityId | string | null;
  state?: 'idle' | 'charging' | 'rolling' | 'opened';
  size?: number;
  className?: string;
}

/**
 * Custom multi-layered Nordic vector treasure chest with beveled hardwood panels,
 * riveted metal trims, ornate keyhole crest, glowing inner energy beam, and hinged lid.
 * Uses generous top viewBox headroom so the hinged lid & light beams NEVER clip when opened.
 */
export function ChestArtwork({
  variant = 'daily',
  rarity = null,
  state = 'idle',
  size = 156,
  className = '',
}: ChestArtworkProps) {
  const uid = useId().replace(/:/g, '');
  const isOpened = state === 'opened';
  const isCharged = state === 'charging' || state === 'rolling';

  const rarityStyle = rarity ? getRarityStyle(rarity) : null;
  const gemColor = rarityStyle
    ? rarityStyle.accent
    : variant === 'milestone'
      ? '#7C3AED'
      : '#2563EB';
  const gemHighlight = rarityStyle
    ? rarityStyle.border
    : variant === 'milestone'
      ? '#DDD6FE'
      : '#93C5FD';
  const trimTop = variant === 'milestone' ? '#FDE68A' : '#FCD34D';
  const trimMid = variant === 'milestone' ? '#F59E0B' : '#D97706';
  const trimDark = '#92400E';

  const woodLight = variant === 'milestone' ? '#4C1D95' : '#9A5B2C';
  const woodMid = variant === 'milestone' ? '#3B0764' : '#783F1D';
  const woodDark = variant === 'milestone' ? '#240544' : '#532810';

  // Compact viewBox for small UI icons (closed); generous top headroom for large/opened chests so lid & beams NEVER clip!
  const isCompactIcon = size <= 48 && !isOpened;
  const vbY = isCompactIcon ? 14 : -32;
  const vbH = isCompactIcon ? 132 : 184;
  const height = Math.round(size * (vbH / 180));

  return (
    <svg
      width={size}
      height={height}
      viewBox={`0 ${vbY} 180 ${vbH}`}
      fill="none"
      overflow="visible"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`wood-${uid}`} x1="90" y1="54" x2="90" y2="132" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={woodLight} />
          <stop offset="55%" stopColor={woodMid} />
          <stop offset="100%" stopColor={woodDark} />
        </linearGradient>
        <linearGradient id={`lid-${uid}`} x1="90" y1="22" x2="90" y2="72" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={woodLight} />
          <stop offset="70%" stopColor={woodMid} />
          <stop offset="100%" stopColor={woodDark} />
        </linearGradient>
        <linearGradient id={`gold-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={trimTop} />
          <stop offset="52%" stopColor={trimMid} />
          <stop offset="100%" stopColor={trimDark} />
        </linearGradient>
        <linearGradient id={`beam-${uid}`} x1="90" y1="-26" x2="90" y2="78" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={gemColor} stopOpacity="0" />
          <stop offset="50%" stopColor={gemHighlight} stopOpacity="0.62" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.95" />
        </linearGradient>
        <radialGradient id={`glow-${uid}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={gemColor} stopOpacity={isOpened ? 0.5 : isCharged ? 0.42 : 0.16} />
          <stop offset="100%" stopColor={gemColor} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Ambient Ground Shadow & Rarity Halo */}
      <ellipse cx="90" cy="134" rx="64" ry="10" fill="#0F172A" opacity="0.13" />
      <ellipse cx="90" cy="76" rx="80" ry="62" fill={`url(#glow-${uid})`} />

      {/* Inner Radiant Light Beam (visible when charging or opened!) */}
      {(isOpened || isCharged) && (
        <g opacity={isOpened ? 1 : 0.72}>
          <path d="M36 68 L10 -24 L170 -24 L144 68 Z" fill={`url(#beam-${uid})`} />
          <path d="M56 68 L42 -18 L138 -18 L124 68 Z" fill="#FFFFFF" opacity={isOpened ? 0.48 : 0.25} />
          {/* Floating Sparkle Diamonds */}
          <path d="M36 16 L39 10 L42 16 L39 22 Z" fill={gemHighlight} />
          <path d="M142 8 L145.5 0 L149 8 L145.5 16 Z" fill="#FFFFFF" />
          <path d="M88 -12 L91 -20 L94 -12 L91 -4 Z" fill={trimTop} />
        </g>
      )}

      {/* Open Chest Dark Interior Cavity */}
      {isOpened && (
        <g>
          <path
            d="M28 66 L152 66 L148 76 L32 76 Z"
            fill="#1E1B4B"
            stroke={trimDark}
            strokeWidth="2"
          />
          {/* Glowing treasure bed inside */}
          <ellipse cx="90" cy="70" rx="52" ry="6" fill={gemColor} opacity="0.9" />
          <ellipse cx="90" cy="70" rx="36" ry="3.5" fill="#FFFFFF" opacity="0.85" />
        </g>
      )}

      {/* CHEST BASE BODY */}
      <g>
        {/* Main Beveled Hardwood Body */}
        <path
          d="M28 68 L152 68 L146 126 C145.5 130 142.5 133 138.5 133 L41.5 133 C37.5 133 34.5 130 34 126 Z"
          fill={`url(#wood-${uid})`}
          stroke="#1E293B"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />

        {/* Horizontal Wood Plank Grooves */}
        <line x1="31" y1="88" x2="149" y2="88" stroke="#0F172A" strokeOpacity="0.28" strokeWidth="1.5" />
        <line x1="33" y1="108" x2="147" y2="108" stroke="#0F172A" strokeOpacity="0.28" strokeWidth="1.5" />

        {/* Left & Right Gold Corner Armor Straps */}
        <path
          d="M28 68 L44 68 L48 133 L41.5 133 C37.5 133 34.5 130 34 126 Z"
          fill={`url(#gold-${uid})`}
          stroke="#1E293B"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M152 68 L136 68 L132 133 L138.5 133 C142.5 133 145.5 130 146 126 Z"
          fill={`url(#gold-${uid})`}
          stroke="#1E293B"
          strokeWidth="2"
          strokeLinejoin="round"
        />

        {/* Bottom Trim Rail */}
        <rect
          x="39"
          y="122"
          width="102"
          height="11"
          rx="2"
          fill={`url(#gold-${uid})`}
          stroke="#1E293B"
          strokeWidth="2"
        />

        {/* Center Vertical Strap on Body */}
        <rect
          x="81"
          y="68"
          width="18"
          height="65"
          fill={`url(#gold-${uid})`}
          stroke="#1E293B"
          strokeWidth="2"
        />

        {/* Rivets on Corner Straps */}
        <circle cx="38" cy="80" r="2.2" fill="#FEF3C7" stroke="#78350F" strokeWidth="1" />
        <circle cx="40" cy="116" r="2.2" fill="#FEF3C7" stroke="#78350F" strokeWidth="1" />
        <circle cx="142" cy="80" r="2.2" fill="#FEF3C7" stroke="#78350F" strokeWidth="1" />
        <circle cx="140" cy="116" r="2.2" fill="#FEF3C7" stroke="#78350F" strokeWidth="1" />
      </g>

      {/* HINGED DOMED LID (swings cleanly open with generous top headroom — ZERO clipping!) */}
      <g
        style={{
          transform: isOpened
            ? 'translateY(-18px) rotate(-12deg)'
            : isCharged
              ? 'translateY(-3px)'
              : 'none',
          transformOrigin: '26px 66px',
          transition: 'transform 340ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {/* Domed Wood Roof */}
        <path
          d="M24 66 C24 34, 48 24, 90 24 C132 24, 156 34, 156 66 Z"
          fill={`url(#lid-${uid})`}
          stroke="#1E293B"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />

        {/* Top Specular Wood Highlight */}
        <path
          d="M42 36 C60 29, 120 29, 138 36"
          stroke="#FFFFFF"
          strokeOpacity="0.22"
          strokeWidth="3.5"
          strokeLinecap="round"
        />

        {/* Lid Side Armor Bands */}
        <path
          d="M24 66 C24 44, 34 32, 48 27 L52 66 Z"
          fill={`url(#gold-${uid})`}
          stroke="#1E293B"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M156 66 C156 44, 146 32, 132 27 L128 66 Z"
          fill={`url(#gold-${uid})`}
          stroke="#1E293B"
          strokeWidth="2"
          strokeLinejoin="round"
        />

        {/* Center Crown Strap on Lid */}
        <path
          d="M79 24.5 L101 24.5 L100 66 L80 66 Z"
          fill={`url(#gold-${uid})`}
          stroke="#1E293B"
          strokeWidth="2"
          strokeLinejoin="round"
        />

        {/* Horizontal Rim Lip */}
        <rect
          x="22"
          y="58"
          width="136"
          height="10"
          rx="3"
          fill={`url(#gold-${uid})`}
          stroke="#1E293B"
          strokeWidth="2"
        />

        {/* Lid Rivets */}
        <circle cx="38" cy="48" r="2.2" fill="#FEF3C7" stroke="#78350F" strokeWidth="1" />
        <circle cx="142" cy="48" r="2.2" fill="#FEF3C7" stroke="#78350F" strokeWidth="1" />
      </g>

      {/* ORNATE CENTER LOCK SHIELD + RARITY GEMSTONE */}
      <g
        style={{
          transform: isOpened ? 'translateY(4px) scale(0.95)' : 'none',
          transformOrigin: '90px 72px',
          transition: 'transform 280ms ease',
        }}
      >
        <path
          d="M74 58 L106 58 L106 78 C106 87, 98 93, 90 96 C82 93, 74 87, 74 78 Z"
          fill={`url(#gold-${uid})`}
          stroke="#1E293B"
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        {/* Cut Faceted Gemstone */}
        <polygon
          points="90,64 100,74 90,87 80,74"
          fill={gemColor}
          stroke="#0F172A"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <polygon points="90,64 100,74 90,74" fill={gemHighlight} opacity="0.85" />
        <polygon points="90,64 80,74 90,74" fill="#FFFFFF" opacity="0.55" />
      </g>
    </svg>
  );
}
