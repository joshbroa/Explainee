import { ArrowLeft, LucideIcon } from 'lucide-react';
import { sfx } from '../audio/sfx';
import { NORDIC } from '../theme/nordic';
import { NavSectionId } from '../types/domain';

interface SectionStubViewProps {
  title: string;
  milestoneLabel: string;
  summary: string;
  bullets: string[];
  icon: LucideIcon;
  onReturnHome: (section: NavSectionId) => void;
}

export function SectionStubView({
  title,
  milestoneLabel,
  summary,
  bullets,
  icon: Icon,
  onReturnHome,
}: SectionStubViewProps) {
  return (
    <section className="flex-1 min-w-0 h-full bg-white flex flex-col overflow-hidden">
      <header className="h-11 px-6 flex items-center justify-between border-b border-[#E2E8F0] shrink-0">
        <div className="flex items-center gap-2">
          <Icon className="w-4 h-4 text-[#2563EB]" />
          <h1 className={NORDIC.paneHeadingClass}>{title}</h1>
        </div>
        <span className="text-[11px] font-medium text-[#64748B] font-mono-tabular">
          {milestoneLabel}
        </span>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto p-6">
        <div className="max-w-xl border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] p-5 space-y-4">
          <p className="text-[13px] text-[#334155] leading-relaxed">{summary}</p>
          <ul className="space-y-1.5 text-[12px] text-[#475569] list-disc pl-5">
            {bullets.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => {
              sfx.play('nav_switch');
              onReturnHome('home');
            }}
            className={`h-8 px-3 inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer ${NORDIC.secondaryBtn}`}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Home</span>
          </button>
        </div>
      </div>
    </section>
  );
}
