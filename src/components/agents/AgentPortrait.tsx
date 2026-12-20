import { useState } from 'react';

const DUCK_PHOTO_URL =
  'https://images.unsplash.com/photo-1559715541-5daf8a0296d0?auto=format&fit=crop&w=180&h=180&q=85';

const AGENT_PHOTOS: Record<string, string> = {
  barnaby:
    'https://images.unsplash.com/photo-1543549790-8b5f4a028cfb?auto=format&fit=crop&w=180&h=180&q=85',
  mittens:
    'https://images.unsplash.com/photo-1514888286974-6c03e2ca1dba?auto=format&fit=crop&w=180&h=180&q=85',
};

export interface AgentMeta {
  id: string;
  name: string;
  role: 'student' | 'mentor';
  subtitle: string;
}

export const AGENT_CATALOG: Record<string, AgentMeta> = {
  alex: { id: 'alex', name: 'Alex', role: 'student', subtitle: 'Curious Peer' },
  quacksworth: {
    id: 'quacksworth',
    name: 'Quacksworth',
    role: 'student',
    subtitle: 'Rubber Duck Listener',
  },
  barnaby: { id: 'barnaby', name: 'Barnaby', role: 'student', subtitle: 'Sleepy Owl' },
  mittens: { id: 'mittens', name: 'Mittens', role: 'student', subtitle: 'Skeptical Cat' },
  bit0: { id: 'bit0', name: 'Bit-0', role: 'student', subtitle: 'Literal Tiny Robot' },
  archibald: {
    id: 'archibald',
    name: 'Archibald',
    role: 'student',
    subtitle: 'Victorian Time-Traveller',
  },
  coach_vera: {
    id: 'coach_vera',
    name: 'Coach Vera',
    role: 'mentor',
    subtitle: 'Warm Strategist',
  },
  magnus_bot: {
    id: 'magnus_bot',
    name: 'GM Magnus-Bot',
    role: 'mentor',
    subtitle: 'Chess Tactician',
  },
  socrates_jr: {
    id: 'socrates_jr',
    name: 'Socrates Jr.',
    role: 'mentor',
    subtitle: 'Philosopher',
  },
  dr_spark: { id: 'dr_spark', name: 'Dr. Spark', role: 'mentor', subtitle: 'Lab Professor' },
  sterling: {
    id: 'sterling',
    name: 'Chief Examiner Sterling',
    role: 'mentor',
    subtitle: 'Strict Marker',
  },
};

export function RubberDuckAvatar({ size = 32 }: { size?: number }) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div
      style={{ width: size, height: size }}
      className="relative rounded-full overflow-hidden shrink-0 ring-1 ring-slate-900/10 bg-[#E2ECF7]"
      title="Quacksworth"
    >
      {!imgFailed ? (
        <img
          src={DUCK_PHOTO_URL}
          alt="Quacksworth the rubber duck"
          className="w-full h-full object-cover scale-110"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <svg viewBox="0 0 80 80" className="w-full h-full" aria-label="Quacksworth">
          <defs>
            <radialGradient id="duckBg" cx="40%" cy="35%" r="70%">
              <stop offset="0%" stopColor="#EFF6FF" />
              <stop offset="100%" stopColor="#CBD8E8" />
            </radialGradient>
            <radialGradient id="duckYellow" cx="35%" cy="28%" r="68%">
              <stop offset="0%" stopColor="#FFF08A" />
              <stop offset="42%" stopColor="#FACC15" />
              <stop offset="82%" stopColor="#EAB308" />
              <stop offset="100%" stopColor="#CA8A04" />
            </radialGradient>
            <radialGradient id="duckBill" cx="30%" cy="30%" r="75%">
              <stop offset="0%" stopColor="#FB923C" />
              <stop offset="65%" stopColor="#EA580C" />
              <stop offset="100%" stopColor="#C2410C" />
            </radialGradient>
          </defs>
          <rect width="80" height="80" fill="url(#duckBg)" />
          <ellipse cx="42" cy="72" rx="26" ry="7" fill="#0F172A" opacity="0.14" />
          <path
            d="M15 56 C16 42, 32 39, 48 43 C61 46, 68 53, 66 64 C64 73, 21 75, 15 56 Z"
            fill="url(#duckYellow)"
          />
          <circle cx="37" cy="31" r="18" fill="url(#duckYellow)" />
          <ellipse
            cx="31"
            cy="22"
            rx="6.5"
            ry="3.2"
            transform="rotate(-24 31 22)"
            fill="#FFFFFF"
            opacity="0.62"
          />
          <path
            d="M17 31 C11 32, 9 36, 13 39 C18 42, 25 40, 27 36 C25 32, 21 30, 17 31 Z"
            fill="url(#duckBill)"
          />
          <circle cx="29.5" cy="28.5" r="3.4" fill="#0F172A" />
          <circle cx="28.4" cy="27.3" r="1.2" fill="#FFFFFF" />
        </svg>
      )}
    </div>
  );
}

export function CoachVeraAvatar({ size = 32 }: { size?: number }) {
  return (
    <div
      style={{ width: size, height: size }}
      className="rounded-full overflow-hidden shrink-0 ring-1 ring-slate-900/12 bg-[#DCE7F5]"
      title="Coach Vera"
    >
      <svg viewBox="0 0 80 80" className="w-full h-full" aria-label="Coach Vera">
        <defs>
          <linearGradient id="veraBg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#E6EFFA" />
            <stop offset="100%" stopColor="#C9DBF0" />
          </linearGradient>
          <linearGradient id="veraHair" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="55%" stopColor="#1E293B" />
            <stop offset="100%" stopColor="#0F172A" />
          </linearGradient>
          <linearGradient id="veraSkin" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#F5D5C4" />
            <stop offset="100%" stopColor="#E5B7A1" />
          </linearGradient>
          <linearGradient id="veraBlazer" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#263B59" />
            <stop offset="100%" stopColor="#17253B" />
          </linearGradient>
        </defs>
        <rect width="80" height="80" fill="url(#veraBg)" />
        <path
          d="M17 42 C15 22, 26 11, 41 11 C56 11, 66 23, 64 44 C63 54, 58 60, 54 61 L26 61 C21 58, 18 51, 17 42 Z"
          fill="url(#veraHair)"
        />
        <path
          d="M12 80 C14 63, 25 57, 40 57 C55 57, 66 63, 68 80 Z"
          fill="url(#veraBlazer)"
        />
        <path d="M32 57 L40 73 L48 57 Z" fill="#F8FAFC" />
        <path d="M32 57 L27 65 L36 74 L40 73 Z" fill="#334E73" />
        <path d="M48 57 L53 65 L44 74 L40 73 Z" fill="#334E73" />
        <circle cx="51.5" cy="68.5" r="2" fill="#38BDF8" />
        <rect x="34.5" y="48" width="11" height="12" rx="4" fill="#DEB099" />
        <circle cx="23.5" cy="39" r="3.5" fill="#E8BCA6" />
        <circle cx="56.5" cy="39" r="3.5" fill="#E8BCA6" />
        <path
          d="M24 33 C24 22, 56 22, 56 33 C56 46, 48.5 54, 40 54 C31.5 54, 24 46, 24 33 Z"
          fill="url(#veraSkin)"
        />
        <path
          d="M21 35 C21 19, 32 13, 44 14 C56 15, 61 24, 60 36 C56 27, 48 23, 38 23 C30 23, 25 28, 21 35 Z"
          fill="url(#veraHair)"
        />
        <circle cx="33" cy="36.5" r="2.2" fill="#0F172A" />
        <circle cx="32.3" cy="35.8" r="0.8" fill="#FFFFFF" />
        <circle cx="47" cy="36.5" r="2.2" fill="#0F172A" />
        <circle cx="46.3" cy="35.8" r="0.8" fill="#FFFFFF" />
        <rect
          x="26.5"
          y="32.8"
          width="12"
          height="8"
          rx="3"
          fill="#FFFFFF"
          fillOpacity="0.18"
          stroke="#1E293B"
          strokeWidth="1.4"
        />
        <rect
          x="41.5"
          y="32.8"
          width="12"
          height="8"
          rx="3"
          fill="#FFFFFF"
          fillOpacity="0.18"
          stroke="#1E293B"
          strokeWidth="1.4"
        />
        <path d="M38.5 36.4 H41.5" stroke="#1E293B" strokeWidth="1.4" />
        <path
          d="M35.5 46.5 Q40 49.5 44.5 46.5"
          fill="none"
          stroke="#9A5C4E"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

export function AgentPortrait({
  agentId,
  size = 32,
}: {
  agentId: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);

  if (agentId === 'quacksworth') return <RubberDuckAvatar size={size} />;
  if (agentId === 'coach_vera') return <CoachVeraAvatar size={size} />;

  if (AGENT_PHOTOS[agentId] && !failed) {
    return (
      <div
        style={{ width: size, height: size }}
        className="rounded-full overflow-hidden shrink-0 ring-1 ring-slate-900/10 bg-[#E2E8F0]"
        title={AGENT_CATALOG[agentId]?.name ?? agentId}
      >
        <img
          src={AGENT_PHOTOS[agentId]}
          alt={AGENT_CATALOG[agentId]?.name ?? agentId}
          className="w-full h-full object-cover"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }

  return (
    <div
      style={{ width: size, height: size }}
      className="rounded-full overflow-hidden shrink-0 ring-1 ring-slate-900/10 bg-[#DBEAFE]"
      title={AGENT_CATALOG[agentId]?.name ?? agentId}
    >
      <svg viewBox="0 0 80 80" className="w-full h-full" aria-label={agentId}>
        {agentId === 'bit0' && (
          <>
            <rect width="80" height="80" fill="#E0F2FE" />
            <line x1="40" y1="9" x2="40" y2="21" stroke="#475569" strokeWidth="3" />
            <circle cx="40" cy="9" r="4" fill="#2563EB" />
            <rect x="26" y="59" width="28" height="21" rx="6" fill="#64748B" />
            <rect
              x="16"
              y="21"
              width="48"
              height="38"
              rx="10"
              fill="#F8FAFC"
              stroke="#475569"
              strokeWidth="2.2"
            />
            <rect x="23" y="29" width="34" height="20" rx="5" fill="#0F172A" />
            <rect x="29" y="35" width="7" height="8" rx="3" fill="#38BDF8" />
            <rect x="44" y="35" width="7" height="8" rx="3" fill="#38BDF8" />
            <circle cx="31.5" cy="37.5" r="1.3" fill="#FFFFFF" />
            <circle cx="46.5" cy="37.5" r="1.3" fill="#FFFFFF" />
          </>
        )}

        {agentId === 'barnaby' && (
          <>
            <rect width="80" height="80" fill="#E2E8F0" />
            <ellipse cx="40" cy="52" rx="26" ry="28" fill="#64748B" />
            <ellipse cx="40" cy="58" rx="16" ry="18" fill="#CBD5E1" />
            <polygon points="22,26 16,14 31,20" fill="#475569" />
            <polygon points="58,26 64,14 49,20" fill="#475569" />
            <circle cx="31" cy="36" r="10" fill="#F8FAFC" stroke="#334155" strokeWidth="1.5" />
            <circle cx="49" cy="36" r="10" fill="#F8FAFC" stroke="#334155" strokeWidth="1.5" />
            <path d="M22 33 Q31 37 40 33" fill="#64748B" />
            <path d="M40 33 Q49 37 58 33" fill="#64748B" />
            <circle cx="31" cy="37.5" r="3.4" fill="#0F172A" />
            <circle cx="49" cy="37.5" r="3.4" fill="#0F172A" />
            <polygon points="36,44 44,44 40,51" fill="#D97706" />
          </>
        )}

        {agentId === 'mittens' && (
          <>
            <rect width="80" height="80" fill="#E0E7FF" />
            <polygon points="18,34 22,12 36,24" fill="#475569" />
            <polygon points="62,34 58,12 44,24" fill="#475569" />
            <polygon points="21,31 24,17 33,25" fill="#94A3B8" />
            <polygon points="59,31 56,17 47,25" fill="#94A3B8" />
            <ellipse cx="40" cy="46" rx="23" ry="21" fill="#64748B" />
            <ellipse cx="40" cy="53" rx="11" ry="9" fill="#F1F5F9" />
            <ellipse cx="31" cy="42" rx="4" ry="3.2" fill="#FEF08A" />
            <ellipse cx="49" cy="42" rx="4" ry="3.2" fill="#FEF08A" />
            <line x1="26" y1="39.5" x2="36" y2="40.5" stroke="#1E293B" strokeWidth="1.8" />
            <line x1="54" y1="39.5" x2="44" y2="40.5" stroke="#1E293B" strokeWidth="1.8" />
            <circle cx="31" cy="42.5" r="1.7" fill="#0F172A" />
            <circle cx="49" cy="42.5" r="1.7" fill="#0F172A" />
            <polygon points="37.5,48 42.5,48 40,51" fill="#E11D48" />
          </>
        )}

        {agentId === 'archibald' && (
          <>
            <rect width="80" height="80" fill="#E2E8F0" />
            <path d="M12 80 C15 62, 26 57, 40 57 C54 57, 65 62, 68 80 Z" fill="#1E293B" />
            <path d="M32 57 L40 70 L48 57 Z" fill="#F8FAFC" />
            <polygon points="36,61 44,61 40,66" fill="#2563EB" />
            <rect x="35" y="49" width="10" height="10" rx="4" fill="#DDA682" />
            <rect x="24" y="25" width="32" height="29" rx="14" fill="#F2C8B2" />
            {/* Victorian Top Hat */}
            <rect x="25" y="6" width="30" height="17" rx="2" fill="#0F172A" />
            <rect x="25" y="18" width="30" height="3.5" fill="#2563EB" />
            <rect x="17" y="21" width="46" height="4" rx="2" fill="#1E293B" />
            {/* Eyes + Monocle */}
            <circle cx="33" cy="37" r="2.3" fill="#0F172A" />
            <circle cx="47" cy="37" r="2.3" fill="#0F172A" />
            <circle cx="47" cy="37" r="6" fill="#FFFFFF" fillOpacity="0.18" stroke="#D97706" strokeWidth="1.6" />
            <path d="M53 39 Q55 48 52 57" fill="none" stroke="#D97706" strokeWidth="1" />
            {/* Crisp Mustache */}
            <path d="M31 46 Q35.5 43 40 46 Q44.5 43 49 46 Q44.5 49 40 47.2 Q35.5 49 31 46 Z" fill="#475569" />
          </>
        )}

        {agentId === 'magnus_bot' && (
          <>
            <rect width="80" height="80" fill="#DBEAFE" />
            <path d="M14 80 C17 63, 28 58, 40 58 C52 58, 63 63, 66 80 Z" fill="#0F172A" />
            <path d="M33 58 L40 72 L47 58 Z" fill="#1BACA6" />
            {/* Chess Crown Crest */}
            <polygon points="24,22 28,11 35,17 40,9 45,17 52,11 56,22" fill="#1E293B" />
            <circle cx="40" cy="9" r="2.5" fill="#1BACA6" />
            <rect x="21" y="22" width="38" height="34" rx="10" fill="#334155" stroke="#0F172A" strokeWidth="2" />
            {/* Tactical Chess Visor */}
            <rect x="26" y="31" width="28" height="12" rx="4" fill="#0F172A" />
            <rect x="30" y="34.5" width="8" height="5" rx="2" fill="#1BACA6" />
            <rect x="42" y="34.5" width="8" height="5" rx="2" fill="#1BACA6" />
            <line x1="34" y1="49" x2="46" y2="49" stroke="#94A3B8" strokeWidth="2" strokeLinecap="round" />
          </>
        )}

        {agentId === 'socrates_jr' && (
          <>
            <rect width="80" height="80" fill="#F1F5F9" />
            <path d="M12 80 C15 62, 26 57, 40 57 C54 57, 65 62, 68 80 Z" fill="#CBD5E1" />
            <path d="M22 60 L54 80 L64 80 L34 57 Z" fill="#2563EB" opacity="0.25" />
            <rect x="24" y="22" width="32" height="32" rx="15" fill="#EBC6B0" />
            {/* Curly Philosopher Hair & Beard */}
            <g fill="#64748B">
              <circle cx="24" cy="25" r="5" />
              <circle cx="32" cy="19" r="5.5" />
              <circle cx="40" cy="18" r="5.5" />
              <circle cx="48" cy="19" r="5.5" />
              <circle cx="56" cy="25" r="5" />
            </g>
            <path d="M25 43 C25 56, 33 61, 40 61 C47 61, 55 56, 55 43 C50 47, 30 47, 25 43 Z" fill="#94A3B8" />
            <circle cx="33" cy="36" r="2.2" fill="#0F172A" />
            <circle cx="47" cy="36" r="2.2" fill="#0F172A" />
            <path d="M36 46 Q40 48.5 44 46" fill="none" stroke="#475569" strokeWidth="1.6" strokeLinecap="round" />
          </>
        )}

        {agentId === 'dr_spark' && (
          <>
            <rect width="80" height="80" fill="#CCFBF1" />
            <path d="M12 80 C15 62, 26 57, 40 57 C54 57, 65 62, 68 80 Z" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="1.5" />
            <path d="M34 57 L40 73 L46 57 Z" fill="#2563EB" />
            <rect x="35" y="48" width="10" height="10" rx="4" fill="#C78D69" />
            <rect x="24" y="22" width="32" height="31" rx="14" fill="#DDA682" />
            {/* Energetic Lab Hair */}
            <path d="M21 31 L22 17 L30 20 L36 10 L42 18 L50 11 L54 19 L60 18 L58 31 C52 24, 28 24, 21 31 Z" fill="#1E293B" />
            {/* Safety Goggles */}
            <rect x="25" y="31" width="13.5" height="9.5" rx="4" fill="#38BDF8" fillOpacity="0.28" stroke="#0F172A" strokeWidth="1.8" />
            <rect x="41.5" y="31" width="13.5" height="9.5" rx="4" fill="#38BDF8" fillOpacity="0.28" stroke="#0F172A" strokeWidth="1.8" />
            <line x1="38.5" y1="35.5" x2="41.5" y2="35.5" stroke="#0F172A" strokeWidth="2" />
            <circle cx="32" cy="36" r="2.2" fill="#0F172A" />
            <circle cx="48" cy="36" r="2.2" fill="#0F172A" />
            <path d="M34 45.5 Q40 51 46 45.5" fill="none" stroke="#7C3E32" strokeWidth="2" strokeLinecap="round" />
          </>
        )}

        {agentId === 'sterling' && (
          <>
            <rect width="80" height="80" fill="#E2E8F0" />
            <path d="M12 80 C15 62, 26 57, 40 57 C54 57, 65 62, 68 80 Z" fill="#0F172A" />
            <path d="M33 57 L40 72 L47 57 Z" fill="#F8FAFC" />
            <path d="M38.5 60 L41.5 60 L42.5 72 L37.5 72 Z" fill="#CA3431" />
            <rect x="35" y="48" width="10" height="10" rx="4" fill="#DFB39A" />
            <rect x="24" y="21" width="32" height="32" rx="13" fill="#F5D5C4" />
            <path d="M22 31 C22 16, 31 12, 40 12 C49 12, 58 16, 58 31 C53 23, 27 23, 22 31 Z" fill="#64748B" />
            {/* Sharp Half-Rim Academic Glasses */}
            <line x1="27" y1="32" x2="37" y2="33" stroke="#334155" strokeWidth="2" />
            <line x1="53" y1="32" x2="43" y2="33" stroke="#334155" strokeWidth="2" />
            <rect x="26.5" y="34" width="11.5" height="7" rx="2" fill="#FFFFFF" fillOpacity="0.2" stroke="#0F172A" strokeWidth="1.6" />
            <rect x="42" y="34" width="11.5" height="7" rx="2" fill="#FFFFFF" fillOpacity="0.2" stroke="#0F172A" strokeWidth="1.6" />
            <line x1="38" y1="37" x2="42" y2="37" stroke="#0F172A" strokeWidth="1.5" />
            <circle cx="32.2" cy="37.5" r="2" fill="#0F172A" />
            <circle cx="47.8" cy="37.5" r="2" fill="#0F172A" />
            <line x1="35.5" y1="47" x2="44.5" y2="47" stroke="#7C3E32" strokeWidth="1.8" strokeLinecap="round" />
          </>
        )}

        {!['bit0', 'barnaby', 'mittens', 'archibald', 'magnus_bot', 'socrates_jr', 'dr_spark', 'sterling'].includes(agentId) && (
          <>
            <rect width="80" height="80" fill="#DBEAFE" />
            <path d="M12 80 C15 62, 26 57, 40 57 C54 57, 65 62, 68 80 Z" fill="#2563EB" />
            <rect x="35" y="48" width="10" height="11" rx="4" fill="#DFB296" />
            <rect x="24" y="21" width="32" height="32" rx="14" fill="#F2C8B2" />
            <path
              d="M21 34 C20 17, 30 11, 44 12 C54 12.5, 61 19, 59 33 C55 25, 48 22, 40 22 C31 22, 25 27, 21 34 Z"
              fill="#1E293B"
            />
            <circle cx="33" cy="37" r="2.4" fill="#0F172A" />
            <circle cx="47" cy="37" r="2.4" fill="#0F172A" />
            <path
              d="M35.5 46 Q40 49.5 44.5 46"
              fill="none"
              stroke="#7C3E32"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </>
        )}
      </svg>
    </div>
  );
}
