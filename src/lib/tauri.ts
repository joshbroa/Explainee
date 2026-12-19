import { invoke } from '@tauri-apps/api/core';
import {
  BootstrapState,
  DEFAULT_AVATAR_CONFIG,
  UpdatePreferencesInput,
} from '../types/domain';

const BROWSER_STORAGE_KEY = 'explainee_browser_preview_bootstrap_v1';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function getDefaultBrowserBootstrap(): BootstrapState {
  return {
    profile: {
      displayName: 'Learner',
      avatarConfig: { ...DEFAULT_AVATAR_CONFIG },
      xp: 0,
      level: 1,
      xpForNextLevel: 100,
      gems: 150,
      streakCount: 0,
      lastStreakDate: null,
      streakFreezes: 0,
      activeBoostMultiplier: 1.0,
      activeBoostExpiresAt: null,
      activeStudentAgentId: 'alex',
      activeMentorAgentId: 'coach_vera',
      dailyChestLastClaimedDate: null,
    },
    settings: {
      aiTier: 'cli',
      aiProviderId: 'mock_demo',
      aiConfigJson: '{}',
      mcpEnabled: true,
      ttsProvider: 'web_speech',
      ttsVoiceId: 'default',
      ttsSpeed: 1.0,
      sttProvider: 'web_speech',
      sfxMuted: false,
      sfxVolume: 70,
      animationIntensity: 'full',
    },
    counts: {
      coursesCount: 0,
      lessonsCount: 0,
      conceptsCount: 0,
      dueReviewsCount: 0,
    },
    dbPath: 'Browser Dev Preview (Tauri SQLite active in desktop binary)',
    appVersion: '0.1.0',
  };
}

function readBrowserBootstrap(): BootstrapState {
  try {
    const raw = window.localStorage.getItem(BROWSER_STORAGE_KEY);
    if (!raw) return getDefaultBrowserBootstrap();
    return JSON.parse(raw) as BootstrapState;
  } catch {
    return getDefaultBrowserBootstrap();
  }
}

export async function getBootstrapState(): Promise<BootstrapState> {
  if (isTauriRuntime()) {
    return invoke<BootstrapState>('get_bootstrap_state');
  }
  return readBrowserBootstrap();
}

export async function updateUserPreferences(
  input: UpdatePreferencesInput,
): Promise<BootstrapState> {
  if (isTauriRuntime()) {
    return invoke<BootstrapState>('update_user_preferences', { input });
  }

  const current = readBrowserBootstrap();
  const next: BootstrapState = {
    ...current,
    profile: {
      ...current.profile,
      displayName: input.displayName?.trim() || current.profile.displayName,
    },
    settings: {
      ...current.settings,
      sfxMuted: input.sfxMuted ?? current.settings.sfxMuted,
      sfxVolume: input.sfxVolume ?? current.settings.sfxVolume,
      animationIntensity:
        input.animationIntensity ?? current.settings.animationIntensity,
    },
  };
  try {
    window.localStorage.setItem(BROWSER_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors in restricted browser preview
  }
  return next;
}
