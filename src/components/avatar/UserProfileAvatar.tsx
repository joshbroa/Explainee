import { AvatarConfig, DEFAULT_AVATAR_CONFIG } from '../../types/domain';

export const AVATAR_PALETTES = {
  skin: [
    { id: 'porcelain', label: 'Tone 1', top: '#FCE6D8', bottom: '#EBC8B3', neck: '#DFB69E', blush: '#F4A6A0' },
    { id: 'light', label: 'Tone 2', top: '#F4CEBA', bottom: '#E2B297', neck: '#D7A387', blush: '#EC9A94' },
    { id: 'peach', label: 'Tone 3', top: '#EFC0A0', bottom: '#DBA480', neck: '#CE9672', blush: '#E58D84' },
    { id: 'medium', label: 'Tone 4', top: '#DEA984', bottom: '#C78E69', neck: '#B9805C', blush: '#D47F75' },
    { id: 'caramel', label: 'Tone 5', top: '#CA8E67', bottom: '#B0744E', neck: '#A16844', blush: '#C26E63' },
    { id: 'tan', label: 'Tone 6', top: '#B57652', bottom: '#995D3C', neck: '#8C5334', blush: '#AC5C52' },
    { id: 'mahogany', label: 'Tone 7', top: '#945B3E', bottom: '#78442B', neck: '#6B3B24', blush: '#8E483E' },
    { id: 'deep', label: 'Tone 8', top: '#73442F', bottom: '#583120', neck: '#4C291A', blush: '#6E362D' },
  ],
  face: [
    { id: 'smile', label: 'Friendly Smile' },
    { id: 'grin', label: 'Confident Grin' },
    { id: 'cheerful', label: 'Open Laugh' },
    { id: 'focused', label: 'Focused' },
    { id: 'smirk', label: 'Clever Smirk' },
    { id: 'curious', label: 'Curious' },
    { id: 'surprised', label: 'Eureka!' },
    { id: 'calm', label: 'Calm Zen' },
  ],
  eyes: [
    { id: 'slate', label: 'Deep Slate', hex: '#0F172A' },
    { id: 'cobalt', label: 'Cobalt Blue', hex: '#1D4ED8' },
    { id: 'emerald', label: 'Emerald', hex: '#047857' },
    { id: 'hazel', label: 'Hazel', hex: '#6B4423' },
    { id: 'amber', label: 'Warm Amber', hex: '#B45309' },
    { id: 'violet', label: 'Deep Violet', hex: '#6D28D9' },
    { id: 'sparkle', label: 'Starry Focus', hex: '#1E3A8A' },
    { id: 'wink', label: 'Playful Wink', hex: '#0F172A' },
  ],
  hairStyle: [
    { id: 'sweep', label: 'Side Sweep' },
    { id: 'part', label: 'Classic Part' },
    { id: 'quiff', label: 'Sculpted Quiff' },
    { id: 'messy', label: 'Textured Fringe' },
    { id: 'curtain', label: 'Curtain Bangs' },
    { id: 'curly', label: 'Natural Curls' },
    { id: 'afro', label: 'Coily Halo' },
    { id: 'bob', label: 'French Bob' },
    { id: 'waves', label: 'Long Waves' },
    { id: 'ponytail', label: 'High Ponytail' },
    { id: 'bun', label: 'Top Bun' },
    { id: 'braids', label: 'Twin Braids' },
    { id: 'fade', label: 'Tapered Buzz' },
  ],
  hairColor: [
    { id: 'obsidian', label: 'Obsidian', main: '#1E293B', hi: '#475569', dark: '#0F172A' },
    { id: 'espresso', label: 'Dark Brown', main: '#3E271E', hi: '#6B4637', dark: '#291812' },
    { id: 'chestnut', label: 'Chestnut', main: '#6B3F26', hi: '#966140', dark: '#4E2B18' },
    { id: 'auburn', label: 'Auburn', main: '#9A3D24', hi: '#C65E3D', dark: '#752B17' },
    { id: 'blonde', label: 'Warm Blonde', main: '#C49445', hi: '#E2B96E', dark: '#9B702D' },
    { id: 'ash', label: 'Cool Ash', main: '#64748B', hi: '#94A3B8', dark: '#475569' },
    { id: 'silver', label: 'Silver Frost', main: '#94A3B8', hi: '#CBD5E1', dark: '#64748B' },
    { id: 'indigo', label: 'Midnight Blue', main: '#1E3A8A', hi: '#3B82F6', dark: '#172554' },
    { id: 'teal', label: 'Nordic Teal', main: '#0F766E', hi: '#2DD4BF', dark: '#115E59' },
  ],
  glasses: [
    { id: 'none', label: 'None' },
    { id: 'rect', label: 'Slate Frame' },
    { id: 'round', label: 'Round Wire' },
    { id: 'halfrim', label: 'Scholar Half-Rim' },
    { id: 'cateye', label: 'Studio Cat-Eye' },
    { id: 'cobalt', label: 'Cobalt Rim' },
    { id: 'aviator', label: 'Studio Aviator' },
  ],
  hat: [
    { id: 'none', label: 'None' },
    { id: 'beanie', label: 'Nordic Beanie' },
    { id: 'cap', label: 'Studio Cap' },
    { id: 'bucket', label: 'Bucket Hat' },
    { id: 'headband', label: 'Focus Band' },
    { id: 'headphones', label: 'Headphones' },
    { id: 'beret', label: 'Scholar Beret' },
    { id: 'gradCap', label: 'Grad Cap' },
  ],
  outfit: [
    { id: 'cobaltHoodie', label: 'Cobalt Hoodie', top: '#2563EB', bot: '#1D4ED8', rim: '#1E40AF', style: 'hoodie' as const },
    { id: 'emeraldCrew', label: 'Emerald Crew', top: '#16A34A', bot: '#15803D', rim: '#166534', style: 'crew' as const },
    { id: 'terracottaKnit', label: 'Canyon Sweater', top: '#EA580C', bot: '#C2410C', rim: '#9A3412', style: 'crew' as const },
    { id: 'academicPolo', label: 'Academic Polo', top: '#0284C7', bot: '#0369A1', rim: '#075985', style: 'polo' as const },
    { id: 'labCoat', label: 'Crisp Lab Coat', top: '#F8FAFC', bot: '#E2E8F0', rim: '#2563EB', style: 'labcoat' as const },
    { id: 'slateBlazer', label: 'Slate Blazer', top: '#334155', bot: '#1E293B', rim: '#475569', style: 'blazer' as const },
    { id: 'indigoKnit', label: 'Indigo Knit', top: '#4F46E5', bot: '#3730A3', rim: '#312E81', style: 'crew' as const },
    { id: 'varsity', label: 'Varsity Jacket', top: '#1E293B', bot: '#0F172A', rim: '#2563EB', style: 'varsity' as const },
  ],
  deskPet: [
    { id: 'none', label: 'None' },
    { id: 'duck', label: 'Mini Duck' },
    { id: 'cactus', label: 'Desk Succulent' },
    { id: 'owl', label: 'Sleepy Owl' },
    { id: 'cat', label: 'Grey Cat' },
    { id: 'bot', label: 'Pocket Bot' },
    { id: 'fox', label: 'Tiny Fox' },
  ],
  backdrop: [
    { id: 'iceBlue', label: 'Ice Blue', c1: '#DBEAFE', c2: '#BFDBFE', pattern: 'orb' as const },
    { id: 'mistMint', label: 'Mist Mint', c1: '#DCFCE7', c2: '#BBF7D0', pattern: 'orb' as const },
    { id: 'coolLilac', label: 'Cool Lilac', c1: '#E0E7FF', c2: '#C7D2FE', pattern: 'orb' as const },
    { id: 'nordicSlate', label: 'Nordic Slate', c1: '#E2E8F0', c2: '#CBD5E1', pattern: 'grid' as const },
    { id: 'softHorizon', label: 'Soft Horizon', c1: '#E0F2FE', c2: '#E0E7FF', pattern: 'rings' as const },
    { id: 'duskGrid', label: 'Dusk Studio', c1: '#CBD5E1', c2: '#94A3B8', pattern: 'grid' as const },
    { id: 'glacierTeal', label: 'Glacier Teal', c1: '#CCFBF1', c2: '#99F6E4', pattern: 'rings' as const },
    { id: 'aurora', label: 'Aurora Cobalt', c1: '#BFDBFE', c2: '#A5F3FC', pattern: 'rings' as const },
  ],
};

// Hats that cover the top crown of the head (so tall top-hair automatically tucks neatly under the brim!)
const FULL_CROWN_HATS = new Set(['beanie', 'cap', 'bucket', 'beret', 'gradCap']);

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

  const wearsFullHat = FULL_CROWN_HATS.has(config.hat);

  const bgId = `${uidPrefix}-uBg`;
  const outfitId = `${uidPrefix}-uOut`;
  const skinId = `${uidPrefix}-uSkin`;
  const hairId = `${uidPrefix}-uHair`;

  const svgContent = (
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
        <linearGradient id={hairId} x1="0.2" y1="0" x2="0.85" y2="1">
          <stop offset="0%" stopColor={hairCol.main} />
          <stop offset="100%" stopColor={hairCol.dark} />
        </linearGradient>
      </defs>

      {/* =====================================================================
          LAYER 1: BACKDROP
      ===================================================================== */}
      <rect width="80" height="80" fill={`url(#${bgId})`} />
      {bg.pattern === 'orb' && (
        <>
          <circle cx="64" cy="14" r="18" fill="#FFFFFF" opacity="0.28" />
          <circle cx="14" cy="66" r="14" fill="#FFFFFF" opacity="0.18" />
        </>
      )}
      {bg.pattern === 'rings' && (
        <>
          <circle cx="40" cy="40" r="34" fill="none" stroke="#FFFFFF" strokeWidth="1.2" opacity="0.32" />
          <circle cx="40" cy="40" r="24" fill="none" stroke="#FFFFFF" strokeWidth="1" opacity="0.24" />
        </>
      )}
      {bg.pattern === 'grid' && (
        <g stroke="#FFFFFF" strokeWidth="0.7" opacity="0.28">
          <line x1="20" y1="0" x2="20" y2="80" />
          <line x1="40" y1="0" x2="40" y2="80" />
          <line x1="60" y1="0" x2="60" y2="80" />
          <line x1="0" y1="20" x2="80" y2="20" />
          <line x1="0" y1="40" x2="80" y2="40" />
          <line x1="0" y1="60" x2="80" y2="60" />
        </g>
      )}

      {/* =====================================================================
          LAYER 2: BACK HAIR (Anchored to head silhouette x=24.5..55.5, y=22..55)
      ===================================================================== */}
      {(config.hairStyle === 'part' ||
        config.hairStyle === 'messy' ||
        config.hairStyle === 'sweep' ||
        config.hairStyle === 'curtain') &&
        !wearsFullHat && (
          <path
            d="M22.2 38 C21.8 20, 28.5 13.2, 40 13.2 C51.5 13.2, 58.2 20, 57.8 38 Z"
            fill={hairCol.dark}
          />
        )}
      {config.hairStyle === 'bob' && (
        <g>
          {/* Cheek-skimming angled French bob curving gently inward around jaw */}
          <path
            d="M19.5 34 C19 18, 28.5 13.5, 40 13.5 C51.5 13.5, 61 18, 60.5 34 C61 45, 59.5 54, 53.5 57.5 C49 58.5, 31 58.5, 26.5 57.5 C20.5 54, 19 45, 19.5 34 Z"
            fill={hairCol.dark}
          />
          <path
            d="M21 44 C21.5 50, 23.5 54.5, 27 56.5"
            fill="none"
            stroke={hairCol.hi}
            strokeWidth="1.4"
            strokeLinecap="round"
            opacity="0.45"
          />
          <path
            d="M59 44 C58.5 50, 56.5 54.5, 53 56.5"
            fill="none"
            stroke={hairCol.hi}
            strokeWidth="1.4"
            strokeLinecap="round"
            opacity="0.45"
          />
        </g>
      )}

      {config.hairStyle === 'waves' && (
        <g>
          {/* Flowing S-curved layered waves down past shoulders */}
          <path
            d="M18.5 35 C18 18, 28 13, 40 13 C52 13, 62 18, 61.5 35 C63 45, 59.5 51, 62 60 C63.5 65, 61 69, 57 70 C50 68, 30 68, 23 70 C19 69, 16.5 65, 18 60 C20.5 51, 17 45, 18.5 35 Z"
            fill={hairCol.dark}
          />
          <path
            d="M21 41 C18.5 47, 22.5 54, 20 62"
            fill="none"
            stroke={hairCol.hi}
            strokeWidth="1.7"
            strokeLinecap="round"
            opacity="0.42"
          />
          <path
            d="M59 41 C61.5 47, 57.5 54, 60 62"
            fill="none"
            stroke={hairCol.hi}
            strokeWidth="1.7"
            strokeLinecap="round"
            opacity="0.42"
          />
        </g>
      )}

      {config.hairStyle === 'ponytail' && (
        <g>
          {!wearsFullHat && (
            <>
              {/* Bouncy S-curve high ponytail flowing off top-right */}
              <path
                d="M49 20 C60 16, 70 24, 67.5 41 C66 49, 63 55, 57.5 58 C56 54, 59 48, 59.5 41 C60 33, 56.5 27, 50 26 Z"
                fill={hairCol.dark}
              />
              <path
                d="M55 23 C62.5 24, 66 32, 63.5 43 C62.5 47, 61 50, 59.5 53"
                fill="none"
                stroke={hairCol.hi}
                strokeWidth="1.8"
                strokeLinecap="round"
                opacity="0.55"
              />
              {/* Scrunchie band */}
              <ellipse cx="52.2" cy="22.8" rx="3.4" ry="2.2" transform="rotate(32 52.2 22.8)" fill="#2563EB" />
            </>
          )}
          <path
            d="M22.5 36 C22.5 21, 30 15.5, 40 15.5 C50 15.5, 57.5 21, 57.5 36 Z"
            fill={hairCol.dark}
          />
        </g>
      )}

      {config.hairStyle === 'bun' && (
        <g>
          {!wearsFullHat && (
            <>
              {/* Sculpted layered studio top bun */}
              <ellipse cx="40" cy="12.5" rx="9.2" ry="7.6" fill={hairCol.dark} />
              <ellipse cx="40" cy="11.8" rx="7.6" ry="6" fill={hairCol.main} />
              <path
                d="M34.5 10.5 C37 7.8, 43 7.8, 45.5 10.5"
                fill="none"
                stroke={hairCol.hi}
                strokeWidth="1.9"
                strokeLinecap="round"
              />
              <path
                d="M32.5 18.2 Q40 16 47.5 18.2"
                fill="none"
                stroke="#2563EB"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </>
          )}
          <path
            d="M22.5 36 C22.5 21.5, 30 16, 40 16 C50 16, 57.5 21.5, 57.5 36 Z"
            fill={hairCol.dark}
          />
        </g>
      )}

      {config.hairStyle === 'braids' && (
        <g>
          <path
            d="M21 36 C21 20, 29.5 15, 40 15 C50.5 15, 59 20, 59 36 Z"
            fill={hairCol.dark}
          />
          {/* Left Braided Plait with interwoven chevron segments + tassel */}
          <g>
            <path d="M21 40 C19 46, 18.5 56, 19 63 L24 63 C24.5 56, 25 46, 24.5 40 Z" fill={hairCol.dark} />
            <ellipse cx="21.8" cy="44.5" rx="3.5" ry="3.4" fill={hairCol.main} />
            <ellipse cx="21.4" cy="50.5" rx="3.4" ry="3.4" fill={hairCol.main} />
            <ellipse cx="21.2" cy="56.5" rx="3.1" ry="3.3" fill={hairCol.main} />
            <path d="M19.2 44 L23.8 46.5 M19 50 L23.5 52.5 M19 56 L23.2 58.2" stroke={hairCol.hi} strokeWidth="1" opacity="0.55" />
            <rect x="18.6" y="60.8" width="5.2" height="2.2" rx="1.1" fill="#2563EB" />
            <path d="M20 63 L19 68.5 Q21.2 69.5 23.2 68.5 L22.4 63 Z" fill={hairCol.main} />
          </g>
          {/* Right Braided Plait */}
          <g>
            <path d="M59 40 C61 46, 61.5 56, 61 63 L56 63 C55.5 56, 55 46, 55.5 40 Z" fill={hairCol.dark} />
            <ellipse cx="58.2" cy="44.5" rx="3.5" ry="3.4" fill={hairCol.main} />
            <ellipse cx="58.6" cy="50.5" rx="3.4" ry="3.4" fill={hairCol.main} />
            <ellipse cx="58.8" cy="56.5" rx="3.1" ry="3.3" fill={hairCol.main} />
            <path d="M60.8 44 L56.2 46.5 M61 50 L56.5 52.5 M61 56 L56.8 58.2" stroke={hairCol.hi} strokeWidth="1" opacity="0.55" />
            <rect x="56.2" y="60.8" width="5.2" height="2.2" rx="1.1" fill="#2563EB" />
            <path d="M57.6 63 L56.8 68.5 Q58.8 69.5 61 68.5 L60 63 Z" fill={hairCol.main} />
          </g>
        </g>
      )}

      {config.hairStyle === 'curly' && !wearsFullHat && (
        <g fill={hairCol.dark}>
          <path d="M21 38 C17 31, 18.5 21, 25 16.5 C29.5 12, 38 10.5, 45 12 C53 13, 60.5 19, 60.5 29 C60.5 34, 59 38, 57 40 L23 40 Z" />
          <circle cx="22" cy="28" r="5.5" />
          <circle cx="27" cy="19" r="6" />
          <circle cx="36" cy="15" r="6.5" />
          <circle cx="46" cy="15.5" r="6.5" />
          <circle cx="54.5" cy="21" r="6" />
          <circle cx="58" cy="29.5" r="5.2" />
        </g>
      )}

      {config.hairStyle === 'afro' && !wearsFullHat && (
        <g>
          {/* Full sculpted coily halo with subtle warm texture */}
          <path
            d="M16 42 C11 33, 12 20, 20 13 C26 7.5, 34 6, 40 6.5 C46 6, 54 7.5, 60 13 C68 20, 69 33, 64 42 C62 47, 58 49, 55 48 L25 48 C22 49, 18 47, 16 42 Z"
            fill={hairCol.dark}
          />
          <g fill={hairCol.main}>
            <circle cx="20" cy="24" r="7.2" />
            <circle cx="27" cy="15" r="7.8" />
            <circle cx="40" cy="12.5" r="8.2" />
            <circle cx="53" cy="15" r="7.8" />
            <circle cx="60" cy="24" r="7.2" />
            <circle cx="61" cy="35" r="6.2" />
            <circle cx="19" cy="35" r="6.2" />
          </g>
          <g fill={hairCol.hi} opacity="0.28">
            <circle cx="30" cy="14" r="3.4" />
            <circle cx="42" cy="12" r="3.8" />
            <circle cx="53" cy="16" r="3" />
          </g>
        </g>
      )}

      {/* =====================================================================
          LAYER 3: OUTFIT (Clean shoulder silhouette y=58..80)
      ===================================================================== */}
      <path
        d="M12 80 C14.5 63, 25 58, 40 58 C55 58, 65.5 63, 68 80 Z"
        fill={`url(#${outfitId})`}
      />
      {outfit.style === 'hoodie' && (
        <>
          <path
            d="M27 60 Q40 70 53 60"
            fill="none"
            stroke={outfit.rim}
            strokeWidth="4.6"
            strokeLinecap="round"
          />
          <path d="M32 59 Q40 66 48 59 Z" fill="#F8FAFC" />
          <path d="M35.5 65 L34.5 75.5" stroke="#FFFFFF" strokeWidth="1.7" strokeLinecap="round" />
          <path d="M44.5 65 L45.5 75.5" stroke="#FFFFFF" strokeWidth="1.7" strokeLinecap="round" />
        </>
      )}
      {outfit.style === 'blazer' && (
        <>
          <path d="M32.5 58 L40 74 L47.5 58 Z" fill="#F8FAFC" />
          <path d="M32.5 58 L27 66 L36 74.5 L40 74 Z" fill={outfit.rim} />
          <path d="M47.5 58 L53 66 L44 74.5 L40 74 Z" fill={outfit.rim} />
          <circle cx="50.5" cy="69" r="1.8" fill="#38BDF8" />
        </>
      )}
      {outfit.style === 'crew' && (
        <path
          d="M30.5 59.5 Q40 67 49.5 59.5"
          fill="none"
          stroke="#F8FAFC"
          strokeWidth="3"
          strokeLinecap="round"
        />
      )}
      {outfit.style === 'polo' && (
        <>
          <path d="M32.5 58.5 L40 67.5 L47.5 58.5" fill="#F8FAFC" />
          <path d="M31 58.5 L36.5 64.5 L39.5 60 Z" fill="#FFFFFF" stroke={outfit.rim} strokeWidth="0.7" />
          <path d="M49 58.5 L43.5 64.5 L40.5 60 Z" fill="#FFFFFF" stroke={outfit.rim} strokeWidth="0.7" />
          <circle cx="40" cy="69.5" r="1.2" fill="#E0F2FE" />
          <circle cx="40" cy="74" r="1.2" fill="#E0F2FE" />
        </>
      )}
      {outfit.style === 'labcoat' && (
        <>
          <path d="M12 80 C14.5 63, 25 58, 40 58 C55 58, 65.5 63, 68 80 Z" fill="none" stroke="#CBD5E1" strokeWidth="1.2" />
          <path d="M33 58 L40 76 L47 58 Z" fill={outfit.rim} />
          <path d="M33 58 L28 67 L37 75.5 L40 75 Z" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="0.9" />
          <path d="M47 58 L52 67 L43 75.5 L40 75 Z" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="0.9" />
        </>
      )}
      {outfit.style === 'varsity' && (
        <>
          <path d="M12 80 C14 66, 20 60.5, 27.5 59 L25 80 Z" fill="#F1F5F9" />
          <path d="M68 80 C66 66, 60 60.5, 52.5 59 L55 80 Z" fill="#F1F5F9" />
          <path d="M30 59 Q40 66 50 59" fill="none" stroke={outfit.rim} strokeWidth="3.2" strokeLinecap="round" />
          <line x1="40" y1="64" x2="40" y2="80" stroke="#475569" strokeWidth="1.4" />
          <circle cx="33" cy="70" r="2.6" fill={outfit.rim} />
        </>
      )}

      {/* =====================================================================
          LAYER 4: NECK, EARS & HEAD (Unified center 40,38.5; x=24.5..55.5; y=22..55)
      ===================================================================== */}
      <rect x="35.2" y="50" width="9.6" height="11" rx="4.2" fill={skin.neck} />
      <ellipse cx="40" cy="54" rx="5.5" ry="2.6" fill="#0F172A" opacity="0.10" />
      <circle cx="24" cy="40" r="3.8" fill={skin.bottom} />
      <path d="M23.2 38.5 Q22.2 40 23.4 41.5" fill="none" stroke={skin.neck} strokeWidth="1.1" strokeLinecap="round" />
      <circle cx="56" cy="40" r="3.8" fill={skin.bottom} />
      <path d="M56.8 38.5 Q57.8 40 56.6 41.5" fill="none" stroke={skin.neck} strokeWidth="1.1" strokeLinecap="round" />
      <rect x="24.5" y="22" width="31" height="33" rx="14.5" fill={`url(#${skinId})`} />
      <ellipse cx="29.5" cy="44" rx="3.2" ry="1.8" fill={skin.blush} opacity="0.28" />
      <ellipse cx="50.5" cy="44" rx="3.2" ry="1.8" fill={skin.blush} opacity="0.28" />
      <path d="M39.3 41.2 Q40 42.8 41.1 42.2" fill="none" stroke={skin.neck} strokeWidth="1.4" strokeLinecap="round" />

      {/* =====================================================================
          LAYER 5: EYEBROWS, EYES & EXPRESSIONS
      ===================================================================== */}
      {config.face === 'focused' ? (
        <>
          <path d="M29 33.4 L36.2 34.4" fill="none" stroke={hairCol.dark} strokeWidth="1.9" strokeLinecap="round" />
          <path d="M43.8 34.4 L51 33.4" fill="none" stroke={hairCol.dark} strokeWidth="1.9" strokeLinecap="round" />
        </>
      ) : config.face === 'curious' ? (
        <>
          <path d="M29 33.8 Q32.5 32.6 36 33.6" fill="none" stroke={hairCol.dark} strokeWidth="1.9" strokeLinecap="round" />
          <path d="M44 32.5 Q47.5 30.2 51 32.4" fill="none" stroke={hairCol.dark} strokeWidth="1.9" strokeLinecap="round" />
        </>
      ) : config.face === 'surprised' ? (
        <>
          <path d="M29 32.2 Q32.5 30 36 32" fill="none" stroke={hairCol.dark} strokeWidth="1.9" strokeLinecap="round" />
          <path d="M44 32 Q47.5 30 51 32.2" fill="none" stroke={hairCol.dark} strokeWidth="1.9" strokeLinecap="round" />
        </>
      ) : (
        <>
          <path d="M29 33.4 Q32.5 31.6 36 33" fill="none" stroke={hairCol.dark} strokeWidth="1.9" strokeLinecap="round" />
          <path d="M44 33 Q47.5 31.6 51 33.4" fill="none" stroke={hairCol.dark} strokeWidth="1.9" strokeLinecap="round" />
        </>
      )}

      {config.face === 'calm' ? (
        <>
          <path d="M29.8 39 Q33 36.8 36.2 39" fill="none" stroke={hairCol.dark} strokeWidth="2" strokeLinecap="round" />
          <path d="M43.8 39 Q47 36.8 50.2 39" fill="none" stroke={hairCol.dark} strokeWidth="2" strokeLinecap="round" />
        </>
      ) : config.eyes === 'wink' ? (
        <>
          <circle cx="33.2" cy="38.6" r="2.7" fill={eye.hex} />
          <circle cx="32.3" cy="37.6" r="1.0" fill="#FFFFFF" />
          <circle cx="34.1" cy="39.5" r="0.45" fill="#FFFFFF" opacity="0.7" />
          <path d="M43.8 38.8 Q47 36.4 50.2 38.8" fill="none" stroke={hairCol.dark} strokeWidth="2.1" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx="33.2" cy="38.6" r="2.75" fill={eye.hex} />
          <circle cx="32.3" cy="37.5" r="1.05" fill="#FFFFFF" />
          <circle cx="34.2" cy="39.6" r="0.45" fill="#FFFFFF" opacity="0.75" />
          <circle cx="46.8" cy="38.6" r="2.75" fill={eye.hex} />
          <circle cx="45.9" cy="37.5" r="1.05" fill="#FFFFFF" />
          <circle cx="47.8" cy="39.6" r="0.45" fill="#FFFFFF" opacity="0.75" />
          {config.eyes === 'sparkle' && (
            <>
              <path d="M33.2 36.6 L33.6 38.2 L35.2 38.6 L33.6 39 L33.2 40.6 L32.8 39 L31.2 38.6 L32.8 38.2 Z" fill="#FFFFFF" opacity="0.85" />
              <path d="M46.8 36.6 L47.2 38.2 L48.8 38.6 L47.2 39 L46.8 40.6 L46.4 39 L44.8 38.6 L46.4 38.2 Z" fill="#FFFFFF" opacity="0.85" />
            </>
          )}
        </>
      )}

      {config.face === 'smile' && (
        <path d="M35.5 46.8 Q40 50.8 44.5 46.8" fill="none" stroke="#7C3E32" strokeWidth="1.95" strokeLinecap="round" />
      )}
      {config.face === 'grin' && (
        <path d="M35 46.4 Q40.6 51.2 45.8 45.5" fill="none" stroke="#7C3E32" strokeWidth="2.05" strokeLinecap="round" />
      )}
      {config.face === 'cheerful' && (
        <path d="M34.8 45.8 Q40 52.2 45.2 45.8 Z" fill="#FFFFFF" stroke="#7C3E32" strokeWidth="1.5" strokeLinejoin="round" />
      )}
      {config.face === 'focused' && (
        <path d="M36.8 47.4 Q40 47.8 43.2 47.4" fill="none" stroke="#7C3E32" strokeWidth="1.85" strokeLinecap="round" />
      )}
      {config.face === 'smirk' && (
        <path d="M36.5 47.5 Q41.5 48.2 45.2 45.4" fill="none" stroke="#7C3E32" strokeWidth="1.9" strokeLinecap="round" />
      )}
      {config.face === 'curious' && (
        <ellipse cx="40" cy="47.6" rx="2.1" ry="2.2" fill="#7C3E32" opacity="0.85" />
      )}
      {config.face === 'surprised' && (
        <ellipse cx="40" cy="47.8" rx="2.7" ry="3.2" fill="#7C3E32" stroke="#5A2820" strokeWidth="0.9" />
      )}
      {config.face === 'calm' && (
        <path d="M36.4 47 Q40 49.4 43.6 47" fill="none" stroke="#7C3E32" strokeWidth="1.8" strokeLinecap="round" />
      )}

      {/* =====================================================================
          LAYER 6: BESPOKE SCULPTED FRONT HAIR (Each of the 13 styles has unique
          parting, bangs, volume & forehead cast shadow; auto-tucks under hats!)
      ===================================================================== */}
      {wearsFullHat ? (
        <g>
          {/* Tapered sideburns & subtle tucked bangs below hat brim (y >= 24.5) */}
          <path
            d="M23.5 34.8 C23.5 29, 25 25.5, 29 25.5 L29 29.5 C26.8 30.5, 25.5 32.5, 25 36.2 Z"
            fill={hairCol.main}
          />
          <path
            d="M56.5 34.8 C56.5 29, 55 25.5, 51 25.5 L51 29.5 C53.2 30.5, 54.5 32.5, 55 36.2 Z"
            fill={hairCol.main}
          />
          {config.hairStyle !== 'fade' && (
            <path
              d="M27.5 26 C32 28.8, 38.5 28.8, 43.5 26.2 C47 28, 51 27.6, 53 26 L53 24.5 L27.5 24.5 Z"
              fill={hairCol.main}
            />
          )}
        </g>
      ) : (
        <>
          {/* 1. SIDE SWEEP: Sweeping asymmetric diagonal fringe + tapered feather tips */}
          {config.hairStyle === 'sweep' && (
            <g>
              {/* Soft forehead fringe shadow */}
              <path d="M26 28.5 C34 26.5, 44 27, 52 31.5" fill="none" stroke="#0F172A" strokeWidth="2.4" opacity="0.10" strokeLinecap="round" />
              {/* Tapered left/right temples */}
              <path d="M23.5 36.5 C22.5 27, 25 21, 30 21 L28 30 C26 32, 25 34, 24.2 37 Z" fill={hairCol.dark} />
              <path d="M56.5 36.5 C57.5 27, 55 21, 50 21 L52 30 C54 32, 55 34, 55.8 37 Z" fill={hairCol.dark} />
              {/* Sculpted sweeping crown & diagonal fringe */}
              <path
                d="M22.5 34 C21.5 21, 29 13.5, 42 13.5 C53.5 13.5, 59 20.5, 57.5 34.5 C54.5 30.5, 50.5 29, 44.5 27.5 C38 25.8, 33 25.2, 27 29.5 C25 31, 23.8 32.5, 22.5 34 Z"
                fill={`url(#${hairId})`}
              />
              {/* Secondary feathered sweep lock */}
              <path
                d="M34 23 C41 22.5, 48.5 25, 54.5 30.2 C48.5 28.8, 41 26.8, 34 26.2 Z"
                fill={hairCol.main}
              />
              {/* Glossy crown highlight */}
              <path d="M31 17.8 C38 15.6, 46.5 16.5, 51.5 20.2" fill="none" stroke={hairCol.hi} strokeWidth="2.2" strokeLinecap="round" />
            </g>
          )}

          {/* 2. CLASSIC PART: Solid crown + deep 70/30 lifted wave hugging temples flush */}
          {config.hairStyle === 'part' && (
            <g>
              {/* Unified solid base cap staying strictly inside head contour on both sides */}
              <path
                d="M24.2 37.2 C22.5 22, 28.8 14, 40.5 14 C52.2 14, 57.5 22, 55.8 37.2 C54.4 32.5, 53 29.2, 50.5 27.5 C47 25.5, 43.5 25, 40 25 C33.5 25, 29.5 26.8, 27.2 29.5 C25.8 31.5, 25 34, 24.2 37.2 Z"
                fill={hairCol.dark}
              />
              {/* Lifted heavy right wave sweeping smoothly from the 70/30 part */}
              <path
                d="M31.5 16 C36.2 13.2, 46.8 13.5, 53.5 18.8 C57.2 21.8, 57.8 28.5, 56 36.2 C54.2 30.8, 50.5 26.8, 44 25.4 C37.5 24.2, 32.5 26, 29.2 28.2 C30.6 24, 31.2 19.6, 31.5 16 Z"
                fill={`url(#${hairId})`}
              />
              {/* Sleek tucked left side */}
              <path
                d="M24 36.2 C22.8 25.5, 26.2 18, 31.8 16.5 C31.8 21, 30.8 24.8, 28.5 28 C26.6 30.5, 25.2 33, 24 36.2 Z"
                fill={hairCol.main}
              />
              {/* Subtle darker hair part crease & glossy wave highlight */}
              <path d="M31.4 17.2 Q30.8 21.2 29.6 25.2" fill="none" stroke={hairCol.dark} strokeWidth="1.2" strokeLinecap="round" opacity="0.85" />
              <path d="M36.5 17.5 C42 16.2, 48.5 17.8, 52.5 21.4" fill="none" stroke={hairCol.hi} strokeWidth="2" strokeLinecap="round" />
            </g>
          )}

          {/* 3. SCULPTED QUIFF: High elevated pompadour wave + crisp tapered sides */}
          {config.hairStyle === 'quiff' && (
            <g>
              {/* Tight tapered sides hugging temples */}
              <path d="M23.5 35 C23 27, 25 22, 29 21.5 L27.5 29 C25.8 31, 24.8 33, 24.2 35.5 Z" fill={hairCol.dark} />
              <path d="M56.5 35 C57 27, 55 22, 51 21.5 L52.5 29 C54.2 31, 55.2 33, 55.8 35.5 Z" fill={hairCol.dark} />
              {/* Elevated sculpted quiff crest */}
              <path
                d="M24 27.5 C23.5 18.5, 28.5 12, 38 10 C47 8.2, 55.5 12, 57 20.5 C57.8 25, 56 28.5, 53.5 29.5 C51.5 25.5, 46 23.5, 39 24 C32.5 24.5, 27.5 26, 24 27.5 Z"
                fill={`url(#${hairId})`}
              />
              {/* Rolled front quiff wave */}
              <path
                d="M27.5 21.5 C33 14.5, 45 12.5, 52.5 18.5 C46 17.2, 36 18.5, 29.5 23.5 Z"
                fill={hairCol.hi}
                opacity="0.45"
              />
              <path d="M33 14.5 C39.5 12.5, 46.5 13.5, 51 17" fill="none" stroke={hairCol.hi} strokeWidth="2" strokeLinecap="round" />
            </g>
          )}

          {/* 4. TEXTURED FRINGE: Solid back-sealed crown + tousled bangs flush against temples */}
          {config.hairStyle === 'messy' && (
            <g>
              {/* Soft forehead cast shadow */}
              <path d="M27 31 Q40 32.4 53 31" fill="none" stroke="#0F172A" strokeWidth="2" opacity="0.10" />
              {/* Solid under-crown staying strictly inside head boundary down to ears */}
              <path
                d="M24.2 37.2 C22.5 22.5, 28.5 13.8, 40 13.8 C51.5 13.8, 57.5 22.5, 55.8 37.2 C54.6 33, 53.2 29.8, 50.8 28.2 L29.2 28.2 C26.8 29.8, 25.4 33, 24.2 37.2 Z"
                fill={hairCol.dark}
              />
              {/* Layered tousled textured fringe locks */}
              <path
                d="M23.8 35.5 C22.2 22, 28 12.8, 40 12.6 C52 12.8, 57.8 22, 56.2 35.5 C54.6 32.5, 53 30.2, 51.2 31.4 C49.8 29.2, 48.2 27.8, 46.2 28 C44.8 30.4, 43.2 31.6, 41.8 31.8 C40.6 29.4, 39.4 28, 37.8 27.8 C36.2 30.2, 34.4 31.6, 32.8 31.4 C31.4 29.2, 29.8 28.2, 28.4 29.2 C27 30.8, 25.4 32.8, 23.8 35.5 Z"
                fill={`url(#${hairId})`}
              />
              {/* Soft tousled lock highlights */}
              <path d="M28.5 19.2 C32.5 16.2, 37.5 15.8, 41.5 17.8" fill="none" stroke={hairCol.hi} strokeWidth="1.9" strokeLinecap="round" />
              <path d="M44.5 17.8 C48.5 16.8, 52.2 19.2, 54.2 22.8" fill="none" stroke={hairCol.hi} strokeWidth="1.7" strokeLinecap="round" />
            </g>
          )}

          {/* 5. CURTAIN BANGS: Solid crown cap + flowing center-parted curtains (zero top V-gap!) */}
          {config.hairStyle === 'curtain' && (
            <g>
              {/* Solid cohesive back/top crown cap sealing top-center cleanly */}
              <path
                d="M22.2 35.5 C22 20, 29.5 14.5, 40 14.5 C50.5 14.5, 58 20, 57.8 35.5 C54.5 29, 48.5 25, 40 24.5 C31.5 25, 25.5 29, 22.2 35.5 Z"
                fill={hairCol.dark}
              />
              {/* Left sweeping curtain lock */}
              <path
                d="M40 15.2 C30 14.8, 21.8 20.8, 22 36 C22.5 38.8, 24.2 40, 25.6 38.8 C26.2 32.8, 28.8 28, 34.2 25.4 C37.2 24, 39.2 22, 40 19.5 Z"
                fill={`url(#${hairId})`}
              />
              {/* Right sweeping curtain lock */}
              <path
                d="M40 15.2 C50 14.8, 58.2 20.8, 58 36 C57.5 38.8, 55.8 40, 54.4 38.8 C53.8 32.8, 51.2 28, 45.8 25.4 C42.8 24, 40.8 22, 40 19.5 Z"
                fill={`url(#${hairId})`}
              />
              {/* Subtle center part crease & face-framing specular arcs */}
              <line x1="40" y1="15.8" x2="40" y2="21.8" stroke={hairCol.dark} strokeWidth="1.2" strokeLinecap="round" />
              <path d="M35.5 18.8 C30.8 20.2, 26.8 24.2, 25 31.2" fill="none" stroke={hairCol.hi} strokeWidth="1.8" strokeLinecap="round" />
              <path d="M44.5 18.8 C49.2 20.2, 53.2 24.2, 55 31.2" fill="none" stroke={hairCol.hi} strokeWidth="1.8" strokeLinecap="round" />
            </g>
          )}

          {/* 6. NATURAL CURLS: Cohesive layered curl crown framing brow & temples */}
          {config.hairStyle === 'curly' && (
            <g>
              <g fill={hairCol.main}>
                <circle cx="25.5" cy="27" r="4.8" />
                <circle cx="31.2" cy="22.8" r="5.3" />
                <circle cx="39.5" cy="21" r="5.6" />
                <circle cx="47.8" cy="22.5" r="5.3" />
                <circle cx="53.8" cy="26.8" r="4.8" />
                <circle cx="24" cy="32.8" r="3.6" />
                <circle cx="56" cy="32.8" r="3.6" />
              </g>
              {/* Soft curl coil highlights */}
              <g fill="none" stroke={hairCol.hi} strokeWidth="1.5" strokeLinecap="round" opacity="0.65">
                <path d="M29.5 21.5 A2.5 2.5 0 0 1 33.5 21.5" />
                <path d="M37.5 19.5 A2.8 2.8 0 0 1 42 19.5" />
                <path d="M46 21 A2.5 2.5 0 0 1 50 21.5" />
                <path d="M24 26 A2 2 0 0 1 27 25.5" />
              </g>
            </g>
          )}

          {/* 7. COILY HALO: Clean soft curved front hairline */}
          {config.hairStyle === 'afro' && (
            <g>
              <path
                d="M23.5 34 C23.5 24, 30 19.5, 40 19.5 C50 19.5, 56.5 24, 56.5 34 C53 27.5, 47 25, 40 25 C33 25, 27 27.5, 23.5 34 Z"
                fill={hairCol.main}
              />
              <g fill={hairCol.main}>
                <circle cx="29" cy="23.5" r="3.2" />
                <circle cx="35.5" cy="22" r="3.5" />
                <circle cx="44.5" cy="22" r="3.5" />
                <circle cx="51" cy="23.5" r="3.2" />
              </g>
            </g>
          )}

          {/* 8. FRENCH BOB: Soft wispy side-swept bangs + jaw-framing strands */}
          {config.hairStyle === 'bob' && (
            <g>
              <path d="M25 29 Q40 28 55 29" fill="none" stroke="#0F172A" strokeWidth="1.8" opacity="0.10" />
              <path
                d="M21 37 C21 20, 29.5 14.5, 40 14.5 C50.5 14.5, 59 20, 59 37 C56 30, 52 27.2, 46 27 C42 26.8, 39 28.5, 34 28.5 C28.5 28.5, 24.5 30.5, 21 37 Z"
                fill={`url(#${hairId})`}
              />
              {/* Wispy cheekbone framing strands */}
              <path d="M22.5 34 C21.5 41, 22.8 47, 25.5 51.5" fill="none" stroke={hairCol.main} strokeWidth="3.2" strokeLinecap="round" />
              <path d="M57.5 34 C58.5 41, 57.2 47, 54.5 51.5" fill="none" stroke={hairCol.main} strokeWidth="3.2" strokeLinecap="round" />
              <path d="M30 19 Q40 16.5 50 19" fill="none" stroke={hairCol.hi} strokeWidth="2.1" strokeLinecap="round" />
            </g>
          )}

          {/* 9. LONG WAVES: Off-center sweeping part with face-framing wavy tendrils */}
          {config.hairStyle === 'waves' && (
            <g>
              {/* Off-center sweeping waves */}
              <path
                d="M35.5 15 C26.5 16, 20.5 22.5, 21 37.5 C21.5 43, 23 47, 25 49.5 C25 41.5, 25.5 32.5, 29.5 28 C32.5 24.5, 35 22, 35.5 15 Z"
                fill={`url(#${hairId})`}
              />
              <path
                d="M35.5 15 C46.5 13.5, 59 19.5, 59 37.5 C58.5 43, 57 47, 55 49.5 C55 41.5, 54 32, 48.5 27.2 C43 22.8, 37.5 22, 35.5 15 Z"
                fill={`url(#${hairId})`}
              />
              <path d="M39 18.2 C45.5 18.5, 52 22.5, 54.5 29.5" fill="none" stroke={hairCol.hi} strokeWidth="2" strokeLinecap="round" />
              <path d="M32 19 C28 21, 25.2 25, 24.2 31" fill="none" stroke={hairCol.hi} strokeWidth="1.6" strokeLinecap="round" />
            </g>
          )}

          {/* 10. HIGH PONYTAIL: Sleek pulled-back crown + soft wispy side tendrils */}
          {config.hairStyle === 'ponytail' && (
            <g>
              <path
                d="M23 35.5 C22.5 20.5, 30.5 15.5, 40 15.5 C49.5 15.5, 57.5 20.5, 57 35.5 C53.5 27, 47.5 23.5, 40 23.5 C32.5 23.5, 26.5 27, 23 35.5 Z"
                fill={`url(#${hairId})`}
              />
              {/* Swept-back pull lines */}
              <path d="M29 22 Q36 18.5 44 18.2" fill="none" stroke={hairCol.hi} strokeWidth="1.5" strokeLinecap="round" opacity="0.7" />
              <path d="M34 23.5 Q42 20.5 50 20.8" fill="none" stroke={hairCol.hi} strokeWidth="1.3" strokeLinecap="round" opacity="0.55" />
              {/* Soft face-framing tendrils */}
              <path d="M24.2 33 C22.5 37, 23 41, 25 43.5" fill="none" stroke={hairCol.main} strokeWidth="1.9" strokeLinecap="round" />
              <path d="M55.8 33 C57.5 37, 57 41, 55 43.5" fill="none" stroke={hairCol.main} strokeWidth="1.9" strokeLinecap="round" />
            </g>
          )}

          {/* 11. TOP BUN: Soft arched hairline + wispy cheek tendrils */}
          {config.hairStyle === 'bun' && (
            <g>
              <path
                d="M23 35.5 C22.8 21, 30.5 16, 40 16 C49.5 16, 57.2 21, 57 35.5 C53 27.5, 47 24.5, 40 24.5 C33 24.5, 27 27.5, 23 35.5 Z"
                fill={`url(#${hairId})`}
              />
              <path d="M31 19.5 Q40 17.5 49 19.5" fill="none" stroke={hairCol.hi} strokeWidth="1.8" strokeLinecap="round" opacity="0.7" />
              <path d="M24.5 32.5 C22.5 37.5, 23.5 42.5, 26 45" fill="none" stroke={hairCol.main} strokeWidth="1.8" strokeLinecap="round" />
              <path d="M55.5 32.5 C57.5 37.5, 56.5 42.5, 54 45" fill="none" stroke={hairCol.main} strokeWidth="1.8" strokeLinecap="round" />
            </g>
          )}

          {/* 12. TWIN BRAIDS: Crisp center part sweeping cleanly behind ears */}
          {config.hairStyle === 'braids' && (
            <g>
              <path
                d="M40 15.5 C30 15.5, 22 21, 22 36 C25.5 29.5, 31.5 26, 39.2 22.8 Z"
                fill={`url(#${hairId})`}
              />
              <path
                d="M40 15.5 C50 15.5, 58 21, 58 36 C54.5 29.5, 48.5 26, 40.8 22.8 Z"
                fill={`url(#${hairId})`}
              />
              <line x1="40" y1="16" x2="40" y2="23.5" stroke={skin.top} strokeWidth="1.2" strokeLinecap="round" opacity="0.7" />
              <path d="M35 19.5 C30 21, 26.5 24, 24.5 29" fill="none" stroke={hairCol.hi} strokeWidth="1.6" strokeLinecap="round" />
              <path d="M45 19.5 C50 21, 53.5 24, 55.5 29" fill="none" stroke={hairCol.hi} strokeWidth="1.6" strokeLinecap="round" />
            </g>
          )}

          {/* 13. TAPERED BUZZ / FADE: Crisp architectural hairline + temple fade */}
          {config.hairStyle === 'fade' && (
            <g>
              <path
                d="M24.5 33 C24.8 22.5, 31 18, 40 18 C49 18, 55.2 22.5, 55.5 33 C53.8 28.5, 52.5 26.5, 50.5 26 L29.5 26 C27.5 26.5, 26.2 28.5, 24.5 33 Z"
                fill={`url(#${hairId})`}
              />
              <path
                d="M31 21.2 Q40 19.6 49 21.2"
                fill="none"
                stroke={hairCol.hi}
                strokeWidth="1.8"
                strokeLinecap="round"
                opacity="0.6"
              />
            </g>
          )}
        </>
      )}

      {/* =====================================================================
          LAYER 7: GLASSES (Aligned exactly to eyes cx=33.2 & cx=46.8, cy=38.6)
      ===================================================================== */}
      {config.glasses === 'rect' && (
        <g>
          <rect x="26.4" y="34.2" width="12.6" height="8.6" rx="2.8" fill="#FFFFFF" fillOpacity="0.16" stroke="#0F172A" strokeWidth="1.65" />
          <rect x="41" y="34.2" width="12.6" height="8.6" rx="2.8" fill="#FFFFFF" fillOpacity="0.16" stroke="#0F172A" strokeWidth="1.65" />
          <line x1="39" y1="38.2" x2="41" y2="38.2" stroke="#0F172A" strokeWidth="1.65" />
          <line x1="24.5" y1="37.8" x2="26.4" y2="37.8" stroke="#0F172A" strokeWidth="1.4" />
          <line x1="53.6" y1="37.8" x2="55.5" y2="37.8" stroke="#0F172A" strokeWidth="1.4" />
        </g>
      )}
      {config.glasses === 'round' && (
        <g>
          <circle cx="33" cy="38.6" r="5.8" fill="#FFFFFF" fillOpacity="0.16" stroke="#334155" strokeWidth="1.55" />
          <circle cx="47" cy="38.6" r="5.8" fill="#FFFFFF" fillOpacity="0.16" stroke="#334155" strokeWidth="1.55" />
          <line x1="38.8" y1="38.6" x2="41.2" y2="38.6" stroke="#334155" strokeWidth="1.55" />
          <line x1="24.5" y1="38" x2="27.2" y2="38.2" stroke="#334155" strokeWidth="1.35" />
          <line x1="52.8" y1="38.2" x2="55.5" y2="38" stroke="#334155" strokeWidth="1.35" />
        </g>
      )}
      {config.glasses === 'halfrim' && (
        <g>
          <path d="M26.5 35.5 H38.8 V40.5 Q38.8 42.5 36.5 42.5 H28.8 Q26.5 42.5 26.5 40.5 Z" fill="#FFFFFF" fillOpacity="0.14" stroke="#94A3B8" strokeWidth="0.9" />
          <path d="M41.2 35.5 H53.5 V40.5 Q53.5 42.5 51.2 42.5 H43.5 Q41.2 42.5 41.2 40.5 Z" fill="#FFFFFF" fillOpacity="0.14" stroke="#94A3B8" strokeWidth="0.9" />
          <path d="M26 35.2 Q32.6 34 39.2 35.5" fill="none" stroke="#1E293B" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M40.8 35.5 Q47.4 34 54 35.2" fill="none" stroke="#1E293B" strokeWidth="2.1" strokeLinecap="round" />
          <line x1="38.8" y1="37" x2="41.2" y2="37" stroke="#1E293B" strokeWidth="1.5" />
        </g>
      )}
      {config.glasses === 'cateye' && (
        <g>
          <path d="M25.5 34.5 Q32.5 34.8 39 36.2 Q38.4 42.4 32.5 42.4 Q26.8 42.4 25.5 34.5 Z" fill="#FFFFFF" fillOpacity="0.16" stroke="#1E293B" strokeWidth="1.7" strokeLinejoin="round" />
          <path d="M54.5 34.5 Q47.5 34.8 41 36.2 Q41.6 42.4 47.5 42.4 Q53.2 42.4 54.5 34.5 Z" fill="#FFFFFF" fillOpacity="0.16" stroke="#1E293B" strokeWidth="1.7" strokeLinejoin="round" />
          <line x1="39" y1="37.2" x2="41" y2="37.2" stroke="#1E293B" strokeWidth="1.6" />
        </g>
      )}
      {config.glasses === 'cobalt' && (
        <g>
          <rect x="26.4" y="34.4" width="12.6" height="8.4" rx="2.5" fill="#EFF6FF" fillOpacity="0.22" stroke="#2563EB" strokeWidth="1.85" />
          <rect x="41" y="34.4" width="12.6" height="8.4" rx="2.5" fill="#EFF6FF" fillOpacity="0.22" stroke="#2563EB" strokeWidth="1.85" />
          <line x1="39" y1="38.2" x2="41" y2="38.2" stroke="#2563EB" strokeWidth="1.8" />
          <line x1="24.5" y1="37.8" x2="26.4" y2="37.8" stroke="#2563EB" strokeWidth="1.6" />
          <line x1="53.6" y1="37.8" x2="55.5" y2="37.8" stroke="#2563EB" strokeWidth="1.6" />
        </g>
      )}
      {config.glasses === 'aviator' && (
        <g>
          <path d="M26.5 35.2 H38.8 C38.8 41.2, 36.2 43.4, 32.5 43.2 C28.6 43, 26.5 40.4, 26.5 35.2 Z" fill="#0F172A" fillOpacity="0.22" stroke="#475569" strokeWidth="1.45" />
          <path d="M41.2 35.2 H53.5 C53.5 40.4, 51.4 43, 47.5 43.2 C43.8 43.4, 41.2 41.2, 41.2 35.2 Z" fill="#0F172A" fillOpacity="0.22" stroke="#475569" strokeWidth="1.45" />
          <line x1="37.5" y1="35.2" x2="42.5" y2="35.2" stroke="#475569" strokeWidth="1.4" />
          <line x1="38.8" y1="37.4" x2="41.2" y2="37.4" stroke="#475569" strokeWidth="1.3" />
        </g>
      )}

      {/* =====================================================================
          LAYER 8: HATS & HEADWEAR (Precision-fitted to cranium x=23..57, y=26)
      ===================================================================== */}
      {config.hat === 'beanie' && (
        <g>
          <path d="M23.5 28.5 Q40 26.5 56.5 28.5" fill="none" stroke="#0F172A" strokeWidth="2.2" opacity="0.14" />
          <path d="M22.5 27 C23 11.5, 57 11.5, 57.5 27 Z" fill="#1E293B" />
          <path d="M31 15.5 Q30 20 30 25" fill="none" stroke="#334155" strokeWidth="1.2" />
          <path d="M40 13.5 L40 25" fill="none" stroke="#334155" strokeWidth="1.2" />
          <path d="M49 15.5 Q50 20 50 25" fill="none" stroke="#334155" strokeWidth="1.2" />
          <circle cx="40" cy="11.5" r="3.4" fill="#475569" />
          <path d="M21.5 26 C21.5 22.8, 58.5 22.8, 58.5 26 L58 28.5 C52 27, 28 27, 22 28.5 Z" fill="#334155" />
          <rect x="46" y="24.2" width="5.5" height="2.8" rx="0.8" fill="#2563EB" />
        </g>
      )}
      {config.hat === 'cap' && (
        <g>
          <path d="M23 28.5 Q40 26 57 28.5" fill="none" stroke="#0F172A" strokeWidth="2" opacity="0.15" />
          <path d="M22.8 27.2 C23.5 13.5, 56.5 13.5, 57.2 27.2 Z" fill="#2563EB" />
          <path d="M40 15.5 V26.2" stroke="#1D4ED8" strokeWidth="1.2" opacity="0.7" />
          <circle cx="40" cy="15.2" r="1.5" fill="#1E40AF" />
          <path d="M21 27.5 C26 23.5, 54 23.5, 59 27.5 C52 29.4, 28 29.4, 21 27.5 Z" fill="#1D4ED8" />
        </g>
      )}
      {config.hat === 'bucket' && (
        <g>
          <path d="M26 24.5 L28 15 C32 13, 48 13, 52 15 L54 24.5 Z" fill="#0F766E" />
          <path d="M25.5 23.5 Q40 21.8 54.5 23.5 L55 25.2 Q40 23.8 25 25.2 Z" fill="#115E59" />
          <path d="M18.5 29.5 C22 23.5, 58 23.5, 61.5 29.5 C53 27, 27 27, 18.5 29.5 Z" fill="#14B8A6" />
        </g>
      )}
      {config.hat === 'headband' && (
        <path d="M23.5 28.8 Q40 25 56.5 28.8 L56.2 25.6 Q40 22 23.8 25.6 Z" fill="#2563EB" />
      )}
      {config.hat === 'headphones' && (
        <g>
          <path d="M21.5 39.5 C20.5 13.5, 59.5 13.5, 58.5 39.5" fill="none" stroke="#1E293B" strokeWidth="3.6" strokeLinecap="round" />
          <path d="M28 18.5 Q40 15.2 52 18.5" fill="none" stroke="#334155" strokeWidth="4.6" strokeLinecap="round" />
          <rect x="17.8" y="34.2" width="6.2" height="11.6" rx="3" fill="#0F172A" />
          <rect x="19" y="36.2" width="1.8" height="7.6" rx="0.9" fill="#2563EB" />
          <rect x="56" y="34.2" width="6.2" height="11.6" rx="3" fill="#0F172A" />
          <rect x="59.2" y="36.2" width="1.8" height="7.6" rx="0.9" fill="#2563EB" />
        </g>
      )}
      {config.hat === 'beret' && (
        <g>
          <path d="M23 27.5 Q40 25.2 57 27.5" fill="none" stroke="#0F172A" strokeWidth="1.8" opacity="0.14" />
          <path d="M22.5 26.8 C20 19, 30 13, 45 14 C56 14.8, 61.5 20.5, 56.5 26.8 C48 24.5, 32 24.5, 22.5 26.8 Z" fill="#3730A3" />
          <path d="M23.5 27.2 Q40 24.4 56.5 27.2 L55.8 25.2 Q40 22.8 24.2 25.2 Z" fill="#312E81" />
          <path d="M40.5 14 L42 11.2" stroke="#312E81" strokeWidth="2.1" strokeLinecap="round" />
        </g>
      )}
      {config.hat === 'gradCap' && (
        <g>
          <path d="M24 27.5 C24.5 20, 55.5 20, 56 27.5 Q40 25.2 24 27.5 Z" fill="#1E293B" />
          <polygon points="40,10.5 64,18.5 40,24.5 16,18.5" fill="#0F172A" stroke="#334155" strokeWidth="1" />
          <circle cx="40" cy="17.5" r="1.5" fill="#FACC15" />
          <path d="M40 17.5 L57 20.5 L57.5 29" fill="none" stroke="#EAB308" strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="57.5" cy="29.8" r="1.6" fill="#FACC15" />
        </g>
      )}

      {/* =====================================================================
          LAYER 9: DESK PETS (Tucked neatly in bottom-right corner)
      ===================================================================== */}
      {config.deskPet === 'duck' && (
        <g transform="translate(51, 52) scale(0.92)">
          <ellipse cx="14" cy="23.5" rx="9" ry="2.2" fill="#0F172A" opacity="0.14" />
          <path d="M4 17 C5 12, 12 11, 18 12.5 C23 13.8, 25 17, 24 21 C23 24, 6 24.5, 4 17 Z" fill="#FACC15" stroke="#CA8A04" strokeWidth="1" />
          <circle cx="12.5" cy="9.5" r="6" fill="#FACC15" stroke="#CA8A04" strokeWidth="1" />
          <path d="M5 9.5 C2.5 10, 2.5 12.5, 5.5 13 C7.2 13.2, 8.8 12, 9 10.5 Z" fill="#F97316" />
          <circle cx="10.2" cy="8.5" r="1.3" fill="#0F172A" />
          <circle cx="9.8" cy="8.1" r="0.45" fill="#FFFFFF" />
        </g>
      )}
      {config.deskPet === 'cat' && (
        <g transform="translate(52, 52) scale(0.92)">
          <ellipse cx="13" cy="23.5" rx="8.5" ry="2" fill="#0F172A" opacity="0.14" />
          <polygon points="6,11 7,4 12,8" fill="#64748B" />
          <polygon points="20,11 19,4 14,8" fill="#64748B" />
          <ellipse cx="13" cy="17.5" rx="8" ry="6.5" fill="#64748B" />
          <circle cx="13" cy="12" r="6.4" fill="#94A3B8" />
          <circle cx="10.6" cy="11.5" r="1.2" fill="#0F172A" />
          <circle cx="15.4" cy="11.5" r="1.2" fill="#0F172A" />
          <polygon points="12.2,13.5 13.8,13.5 13,14.6" fill="#F43F5E" />
        </g>
      )}
      {config.deskPet === 'cactus' && (
        <g transform="translate(54, 53) scale(0.92)">
          <path d="M5 17 H19 L17 24 H7 Z" fill="#CBD5E1" stroke="#64748B" strokeWidth="1" />
          <rect x="9" y="5" width="6" height="12.5" rx="3" fill="#16A34A" />
          <path d="M9 11 H6.5 Q5 11 5 9 V8" fill="none" stroke="#16A34A" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M15 10 H17.5 Q19 10 19 8 V7" fill="none" stroke="#16A34A" strokeWidth="2.8" strokeLinecap="round" />
          <circle cx="12" cy="4.2" r="1.6" fill="#F43F5E" />
        </g>
      )}
      {config.deskPet === 'owl' && (
        <g transform="translate(52, 52) scale(0.92)">
          <ellipse cx="13" cy="15" rx="8" ry="9" fill="#475569" />
          <ellipse cx="13" cy="18" rx="5" ry="5.5" fill="#CBD5E1" />
          <polygon points="7,8 5,3 10,6" fill="#334155" />
          <polygon points="19,8 21,3 16,6" fill="#334155" />
          <circle cx="10" cy="11" r="3" fill="#F8FAFC" />
          <circle cx="16" cy="11" r="3" fill="#F8FAFC" />
          <circle cx="10" cy="11.5" r="1.2" fill="#0F172A" />
          <circle cx="16" cy="11.5" r="1.2" fill="#0F172A" />
          <polygon points="11.8,13.5 14.2,13.5 13,16" fill="#F59E0B" />
        </g>
      )}
      {config.deskPet === 'bot' && (
        <g transform="translate(52, 52) scale(0.92)">
          <line x1="13" y1="3" x2="13" y2="7" stroke="#475569" strokeWidth="1.6" />
          <circle cx="13" cy="2.8" r="1.8" fill="#2563EB" />
          <rect x="4" y="7" width="18" height="15" rx="4" fill="#F8FAFC" stroke="#475569" strokeWidth="1.5" />
          <rect x="6.5" y="10" width="13" height="7" rx="2" fill="#0F172A" />
          <rect x="8.5" y="12" width="3" height="3" rx="1" fill="#38BDF8" />
          <rect x="14.5" y="12" width="3" height="3" rx="1" fill="#38BDF8" />
        </g>
      )}
      {config.deskPet === 'fox' && (
        <g transform="translate(52, 52) scale(0.92)">
          <polygon points="6,11 6.5,3.5 12,8" fill="#EA580C" />
          <polygon points="20,11 19.5,3.5 14,8" fill="#EA580C" />
          <ellipse cx="13" cy="18" rx="8" ry="6" fill="#EA580C" />
          <path d="M5.5 12 C5.5 7, 20.5 7, 20.5 12 C20.5 16.5, 16.5 18.5, 13 18.5 C9.5 18.5, 5.5 16.5, 5.5 12 Z" fill="#F97316" />
          <path d="M6.5 13.5 Q13 19.5 19.5 13.5 Q16 18.5 13 18.5 Q10 18.5 6.5 13.5 Z" fill="#FFFFFF" />
          <circle cx="10.4" cy="12" r="1.2" fill="#0F172A" />
          <circle cx="15.6" cy="12" r="1.2" fill="#0F172A" />
          <circle cx="13" cy="15.2" r="1.2" fill="#0F172A" />
        </g>
      )}
    </svg>
  );

  if (!onClick) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`${roundedClass} overflow-hidden shrink-0 ring-1 ring-slate-900/10 bg-[#DBEAFE] block`}
        title={title}
      >
        {svgContent}
      </div>
    );
  }

  return (
    <button
      type="button"
      style={{ width: size, height: size }}
      onClick={onClick}
      className={`${roundedClass} overflow-hidden shrink-0 ring-2 ring-[#2563EB]/25 bg-[#DBEAFE] p-0 border-0 block cursor-pointer hover:ring-[#2563EB]/55 transition-all`}
      title={title}
      aria-label={title}
    >
      {svgContent}
    </button>
  );
}
