import { AvatarConfig, DEFAULT_AVATAR_CONFIG } from '../../types/domain';

export const AVATAR_PALETTES = {
  skin: [
    { id: 'porcelain', label: 'Porcelain', top: '#FBE3D3', bottom: '#EBC6B0', neck: '#DFB39A' },
    { id: 'light', label: 'Fair', top: '#F2C8B2', bottom: '#E1AD92', neck: '#D9A389' },
    { id: 'medium', label: 'Olive', top: '#DDA682', bottom: '#C78D69', neck: '#BA7F5C' },
    { id: 'tan', label: 'Bronze', top: '#B97A57', bottom: '#9E6141', neck: '#915739' },
    { id: 'deep', label: 'Espresso', top: '#7E4D36', bottom: '#623825', neck: '#552F1F' },
  ],
  face: [
    { id: 'smile', label: 'Friendly Smile' },
    { id: 'grin', label: 'Confident Grin' },
    { id: 'focused', label: 'Focused' },
    { id: 'cheerful', label: 'Open Smile' },
  ],
  eyes: [
    { id: 'slate', label: 'Deep Slate', hex: '#0F172A' },
    { id: 'cobalt', label: 'Cobalt', hex: '#1D4ED8' },
    { id: 'emerald', label: 'Emerald', hex: '#047857' },
    { id: 'hazel', label: 'Hazel', hex: '#6B4423' },
  ],
  hairStyle: [
    { id: 'sweep', label: 'Textured Sweep' },
    { id: 'curly', label: 'Curly Crop' },
    { id: 'bob', label: 'Sleek Bob' },
    { id: 'part', label: 'Side Part' },
    { id: 'spiky', label: 'Spiky Wave' },
  ],
  hairColor: [
    { id: 'obsidian', label: 'Obsidian', main: '#1E293B', hi: '#475569' },
    { id: 'espresso', label: 'Espresso', main: '#3B261C', hi: '#644435' },
    { id: 'ash', label: 'Cool Ash', main: '#64748B', hi: '#94A3B8' },
    { id: 'indigo', label: 'Midnight Blue', main: '#1E3A8A', hi: '#3B82F6' },
    { id: 'teal', label: 'Nordic Teal', main: '#115E59', hi: '#14B8A6' },
  ],
  glasses: [
    { id: 'none', label: 'None' },
    { id: 'rect', label: 'Slate Frame' },
    { id: 'round', label: 'Round Wire' },
    { id: 'cobalt', label: 'Cobalt Rim' },
  ],
  hat: [
    { id: 'none', label: 'None' },
    { id: 'beanie', label: 'Nordic Beanie' },
    { id: 'cap', label: 'Studio Cap' },
    { id: 'headphones', label: 'Headphones' },
    { id: 'beret', label: 'Scholar Beret' },
  ],
  outfit: [
    { id: 'cobaltHoodie', label: 'Cobalt Hoodie', top: '#2563EB', bot: '#1D4ED8', rim: '#1E40AF', style: 'hoodie' as const },
    { id: 'slateBlazer', label: 'Slate Blazer', top: '#334155', bot: '#1E293B', rim: '#475569', style: 'blazer' as const },
    { id: 'emeraldCrew', label: 'Emerald Crew', top: '#16A34A', bot: '#15803D', rim: '#166534', style: 'crew' as const },
    { id: 'indigoKnit', label: 'Indigo Knit', top: '#4F46E5', bot: '#3730A3', rim: '#312E81', style: 'crew' as const },
  ],
  deskPet: [
    { id: 'none', label: 'None' },
    { id: 'duck', label: 'Mini Duck' },
    { id: 'cat', label: 'Grey Cat' },
    { id: 'cactus', label: 'Desk Succulent' },
    { id: 'bot', label: 'Pocket Bot' },
  ],
  backdrop: [
    { id: 'iceBlue', label: 'Ice Blue', c1: '#DBEAFE', c2: '#BFDBFE' },
    { id: 'mistMint', label: 'Mist Mint', c1: '#DCFCE7', c2: '#BBF7D0' },
    { id: 'coolLilac', label: 'Cool Lilac', c1: '#E0E7FF', c2: '#C7D2FE' },
    { id: 'nordicSlate', label: 'Nordic Slate', c1: '#E2E8F0', c2: '#CBD5E1' },
    { id: 'glacierTeal', label: 'Glacier Teal', c1: '#CCFBF1', c2: '#99F6E4' },
  ],
};

interface UserProfileAvatarProps {
  size?: number;
  config?: AvatarConfig;
  title?: string;
  onClick?: () => void;
  roundedClass?: string;
  uidPrefix?: string;
}

export function UserProfileAvatar({
  size = 30,
  config = DEFAULT_AVATAR_CONFIG,
  title = 'Learner Profile',
  onClick,
  roundedClass = 'rounded-full',
  uidPrefix = 'hdr',
}: UserProfileAvatarProps) {
  const skin = AVATAR_PALETTES.skin.find((s) => s.id === config.skin) ?? AVATAR_PALETTES.skin[1];
  const eye = AVATAR_PALETTES.eyes.find((e) => e.id === config.eyes) ?? AVATAR_PALETTES.eyes[0];
  const hairCol =
    AVATAR_PALETTES.hairColor.find((h) => h.id === config.hairColor) ??
    AVATAR_PALETTES.hairColor[0];
  const outfit =
    AVATAR_PALETTES.outfit.find((o) => o.id === config.outfit) ?? AVATAR_PALETTES.outfit[0];
  const bg =
    AVATAR_PALETTES.backdrop.find((b) => b.id === config.backdrop) ?? AVATAR_PALETTES.backdrop[0];

  const bgId = `${uidPrefix}-uBg`;
  const outfitId = `${uidPrefix}-uOut`;
  const skinId = `${uidPrefix}-uSkin`;

  return (
    <button
      type="button"
      style={{ width: size, height: size }}
      onClick={onClick}
      disabled={!onClick}
      className={`${roundedClass} overflow-hidden shrink-0 ring-2 ring-[#2563EB]/25 bg-[#DBEAFE] p-0 border-0 block ${
        onClick ? 'cursor-pointer hover:ring-[#2563EB]/55 transition-all' : 'cursor-default'
      }`}
      title={title}
      aria-label={title}
    >
      <svg viewBox="0 0 80 80" className="w-full h-full block" aria-hidden="true">
        <defs>
          <linearGradient id={bgId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={bg.c1} />
            <stop offset="100%" stopColor={bg.c2} />
          </linearGradient>
          <linearGradient id={outfitId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={outfit.top} />
            <stop offset="100%" stopColor={outfit.bot} />
          </linearGradient>
          <linearGradient id={skinId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={skin.top} />
            <stop offset="100%" stopColor={skin.bottom} />
          </linearGradient>
        </defs>

        {/* Layer 1: Backdrop */}
        <rect width="80" height="80" fill={`url(#${bgId})`} />
        <circle cx="64" cy="14" r="18" fill="#FFFFFF" opacity="0.24" />

        {/* Layer 2: Back Hair */}
        {config.hairStyle === 'bob' && (
          <path
            d="M17 34 C16 17, 27 10, 40 10 C53 10, 64 17, 63 34 L62 56 C57 59, 23 59, 18 56 Z"
            fill={hairCol.main}
          />
        )}
        {config.hairStyle === 'curly' && (
          <g fill={hairCol.main}>
            <circle cx="23" cy="24" r="8" />
            <circle cx="32" cy="17" r="9" />
            <circle cx="44" cy="16" r="9.5" />
            <circle cx="55" cy="22" r="8.5" />
            <circle cx="59" cy="31" r="6" />
            <circle cx="21" cy="32" r="6" />
          </g>
        )}

        {/* Layer 3: Outfit */}
        <path
          d="M12 80 C15 62, 26 57, 40 57 C54 57, 65 62, 68 80 Z"
          fill={`url(#${outfitId})`}
        />
        {outfit.style === 'hoodie' && (
          <>
            <path
              d="M27 59 Q40 69 53 59"
              fill="none"
              stroke={outfit.rim}
              strokeWidth="5"
              strokeLinecap="round"
            />
            <path d="M32 58 Q40 65 48 58 Z" fill="#F8FAFC" />
            <path d="M35 64 L34 75" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
            <path d="M45 64 L46 75" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
          </>
        )}
        {outfit.style === 'blazer' && (
          <>
            <path d="M32 57 L40 73 L48 57 Z" fill="#F8FAFC" />
            <path d="M32 57 L27 65 L36 74 L40 73 Z" fill={outfit.rim} />
            <path d="M48 57 L53 65 L44 74 L40 73 Z" fill={outfit.rim} />
          </>
        )}
        {outfit.style === 'crew' && (
          <path
            d="M30 58 Q40 66 50 58"
            fill="none"
            stroke="#F8FAFC"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
        )}

        {/* Layer 4: Neck, Ears & Face */}
        <rect x="35" y="49" width="10" height="10" rx="4" fill={skin.neck} />
        <circle cx="22.5" cy="40" r="4" fill={skin.bottom} />
        <circle cx="57.5" cy="40" r="4" fill={skin.bottom} />
        <rect x="23.5" y="21" width="33" height="33" rx="15" fill={`url(#${skinId})`} />

        {/* Layer 5: Eyebrows, Eyes & Expression */}
        <path
          d={config.face === 'focused' ? 'M28.5 32.5 L36 33.2' : 'M28.5 32.5 Q32.5 30.8 36 32.2'}
          fill="none"
          stroke={hairCol.main}
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d={config.face === 'focused' ? 'M44 33.2 L51.5 32.5' : 'M44 32.2 Q47.5 30.8 51.5 32.5'}
          fill="none"
          stroke={hairCol.main}
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx="32.5" cy="38" r="2.7" fill={eye.hex} />
        <circle cx="31.6" cy="37" r="1" fill="#FFFFFF" />
        <circle cx="47.5" cy="38" r="2.7" fill={eye.hex} />
        <circle cx="46.6" cy="37" r="1" fill="#FFFFFF" />

        {config.face === 'smile' && (
          <path
            d="M35.5 46.5 Q40 50.5 44.5 46.5"
            fill="none"
            stroke="#7C3E32"
            strokeWidth="2"
            strokeLinecap="round"
          />
        )}
        {config.face === 'grin' && (
          <path
            d="M35 46 Q41 51 46 45.2"
            fill="none"
            stroke="#7C3E32"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        )}
        {config.face === 'focused' && (
          <path
            d="M36.5 47.2 Q40 47.8 43.5 47.2"
            fill="none"
            stroke="#7C3E32"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        )}
        {config.face === 'cheerful' && (
          <path
            d="M34.8 45.5 Q40 52 45.2 45.5 Z"
            fill="#FFFFFF"
            stroke="#7C3E32"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        )}

        {/* Layer 6: Front Hair */}
        {config.hairStyle === 'sweep' && (
          <>
            <path
              d="M21 34 C20 18, 30 11, 44 12 C54 12.5, 61 19, 59 33 C56 26, 51 23, 44 23 C36 23, 30 20, 26 26 C24 29, 23 32, 21 34 Z"
              fill={hairCol.main}
            />
            <path
              d="M31 16.5 C37 14.5, 45 14.5, 50 17.5"
              fill="none"
              stroke={hairCol.hi}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          </>
        )}
        {config.hairStyle === 'part' && (
          <>
            <path
              d="M21 33 C21 17, 30 12, 42 12 C54 12, 60 20, 59 33 C54 25, 45 22, 34 25 C28 27, 24 29, 21 33 Z"
              fill={hairCol.main}
            />
            <path d="M33 15 L36 23" stroke={hairCol.hi} strokeWidth="1.8" strokeLinecap="round" />
          </>
        )}
        {config.hairStyle === 'spiky' && (
          <path
            d="M21 33 L23 19 L30 22 L34 11 L41 19 L48 11 L52 20 L58 17 L59 33 C54 25, 47 23, 40 23 C32 23, 25 26, 21 33 Z"
            fill={hairCol.main}
          />
        )}
        {config.hairStyle === 'bob' && (
          <path
            d="M20 33 C21 18, 30 13, 40 13 C50 13, 59 18, 60 33 C54 25, 47 22, 40 22 C33 22, 26 25, 20 33 Z"
            fill={hairCol.main}
          />
        )}
        {config.hairStyle === 'curly' && (
          <g fill={hairCol.hi} opacity="0.45">
            <circle cx="33" cy="18" r="3.5" />
            <circle cx="44" cy="17" r="4" />
          </g>
        )}

        {/* Layer 7: Glasses */}
        {config.glasses === 'rect' && (
          <g>
            <rect
              x="25.5"
              y="33.5"
              width="13"
              height="9"
              rx="3"
              fill="#FFFFFF"
              fillOpacity="0.16"
              stroke="#0F172A"
              strokeWidth="1.7"
            />
            <rect
              x="41.5"
              y="33.5"
              width="13"
              height="9"
              rx="3"
              fill="#FFFFFF"
              fillOpacity="0.16"
              stroke="#0F172A"
              strokeWidth="1.7"
            />
            <line x1="38.5" y1="37.5" x2="41.5" y2="37.5" stroke="#0F172A" strokeWidth="1.7" />
          </g>
        )}
        {config.glasses === 'round' && (
          <g>
            <circle
              cx="32.2"
              cy="38"
              r="6"
              fill="#FFFFFF"
              fillOpacity="0.16"
              stroke="#334155"
              strokeWidth="1.6"
            />
            <circle
              cx="47.8"
              cy="38"
              r="6"
              fill="#FFFFFF"
              fillOpacity="0.16"
              stroke="#334155"
              strokeWidth="1.6"
            />
            <line x1="38.2" y1="38" x2="41.8" y2="38" stroke="#334155" strokeWidth="1.6" />
          </g>
        )}
        {config.glasses === 'cobalt' && (
          <g>
            <rect
              x="25.5"
              y="33.5"
              width="13"
              height="8.5"
              rx="2.5"
              fill="#EFF6FF"
              fillOpacity="0.22"
              stroke="#2563EB"
              strokeWidth="1.9"
            />
            <rect
              x="41.5"
              y="33.5"
              width="13"
              height="8.5"
              rx="2.5"
              fill="#EFF6FF"
              fillOpacity="0.22"
              stroke="#2563EB"
              strokeWidth="1.9"
            />
            <line x1="38.5" y1="37.5" x2="41.5" y2="37.5" stroke="#2563EB" strokeWidth="1.8" />
          </g>
        )}

        {/* Layer 8: Hats / Headwear */}
        {config.hat === 'beanie' && (
          <g>
            <path d="M21 25 C22 10, 58 10, 59 25 Z" fill="#1E293B" />
            <rect x="19.5" y="21" width="41" height="6.5" rx="3" fill="#334155" />
            <circle cx="40" cy="9.5" r="3.2" fill="#64748B" />
          </g>
        )}
        {config.hat === 'cap' && (
          <g>
            <path d="M22 25 C23 12, 57 12, 58 25 Z" fill="#2563EB" />
            <path d="M20 24.5 Q42 20 65 25.5 Q42 27.5 20 24.5 Z" fill="#1D4ED8" />
          </g>
        )}
        {config.hat === 'headphones' && (
          <g>
            <path
              d="M19.5 39 C19.5 14, 60.5 14, 60.5 39"
              fill="none"
              stroke="#334155"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
            <rect x="16" y="34" width="6" height="12" rx="3" fill="#0F172A" />
            <rect x="58" y="34" width="6" height="12" rx="3" fill="#0F172A" />
            <rect x="17" y="36" width="2" height="8" rx="1" fill="#2563EB" />
            <rect x="61" y="36" width="2" height="8" rx="1" fill="#2563EB" />
          </g>
        )}
        {config.hat === 'beret' && (
          <g>
            <path d="M18 23 C20 12, 52 9, 62 19 C56 24, 26 25, 18 23 Z" fill="#0F766E" />
            <path d="M40 12 L42 9" stroke="#0F766E" strokeWidth="2" strokeLinecap="round" />
          </g>
        )}

        {/* Layer 9: Foreground Desk Pet */}
        {config.deskPet === 'duck' && (
          <g transform="translate(53, 56)">
            <circle cx="11" cy="13" r="8" fill="#FACC15" stroke="#CA8A04" strokeWidth="0.9" />
            <circle cx="10" cy="7" r="5.5" fill="#FACC15" stroke="#CA8A04" strokeWidth="0.9" />
            <ellipse cx="4.5" cy="7.5" rx="3" ry="1.6" fill="#EA580C" />
            <circle cx="8.5" cy="6" r="1.1" fill="#0F172A" />
          </g>
        )}
        {config.deskPet === 'cat' && (
          <g transform="translate(54, 57)">
            <path d="M4 10 L6 2 L10 7 L14 7 L18 2 L20 10 Z" fill="#64748B" />
            <circle cx="12" cy="12" r="7.5" fill="#94A3B8" stroke="#475569" strokeWidth="0.9" />
            <circle cx="9.5" cy="11" r="1.2" fill="#0F172A" />
            <circle cx="14.5" cy="11" r="1.2" fill="#0F172A" />
            <polygon points="11,13 13,13 12,14.3" fill="#F43F5E" />
          </g>
        )}
        {config.deskPet === 'cactus' && (
          <g transform="translate(56, 56)">
            <path d="M4 14 L18 14 L16 22 L6 22 Z" fill="#64748B" />
            <rect x="8" y="4" width="6" height="11" rx="3" fill="#16A34A" />
            <path
              d="M8 10 Q4 10 4 7"
              fill="none"
              stroke="#16A34A"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            <path
              d="M14 9 Q18 9 18 6"
              fill="none"
              stroke="#16A34A"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
          </g>
        )}
        {config.deskPet === 'bot' && (
          <g transform="translate(55, 57)">
            <line x1="11" y1="2" x2="11" y2="6" stroke="#475569" strokeWidth="1.4" />
            <circle cx="11" cy="2" r="1.5" fill="#2563EB" />
            <rect
              x="4"
              y="6"
              width="14"
              height="12"
              rx="3"
              fill="#E2E8F0"
              stroke="#475569"
              strokeWidth="1.1"
            />
            <rect x="6.5" y="9" width="9" height="4.5" rx="1.5" fill="#0F172A" />
            <circle cx="9" cy="11.2" r="1.1" fill="#38BDF8" />
            <circle cx="13" cy="11.2" r="1.1" fill="#38BDF8" />
          </g>
        )}
      </svg>
    </button>
  );
}
