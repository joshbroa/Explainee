import { ChessRatingId } from '../theme/nordic';

export type SfxCue =
  | 'ui_click'
  | 'nav_switch'
  | 'slide_step'
  | 'timer_shift'
  | 'gem_clink'
  | 'chest_fanfare'
  | 'level_up'
  | 'duck_squeak'
  | 'rating_brilliant'
  | 'rating_great'
  | 'rating_best'
  | 'rating_excellent'
  | 'rating_good'
  | 'rating_book'
  | 'rating_inaccuracy'
  | 'rating_mistake'
  | 'rating_miss'
  | 'rating_blunder'
  // Legacy aliases mapped cleanly to specific studio cues
  | 'rating_positive'
  | 'rating_caution'
  | 'rating_error';

type AssetKey = Exclude<SfxCue, 'rating_positive' | 'rating_caution' | 'rating_error'>;

const ALIAS_MAP: Record<'rating_positive' | 'rating_caution' | 'rating_error', AssetKey> = {
  rating_positive: 'rating_good',
  rating_caution: 'rating_inaccuracy',
  rating_error: 'rating_blunder',
};

const CUE_GAIN: Record<AssetKey, number> = {
  ui_click: 0.52,
  nav_switch: 0.55,
  slide_step: 0.65,
  timer_shift: 0.68,
  gem_clink: 0.78,
  chest_fanfare: 0.88,
  level_up: 0.86,
  duck_squeak: 0.72,
  rating_brilliant: 0.88,
  rating_great: 0.82,
  rating_best: 0.8,
  rating_excellent: 0.78,
  rating_good: 0.74,
  rating_book: 0.72,
  rating_inaccuracy: 0.74,
  rating_mistake: 0.76,
  rating_miss: 0.72,
  rating_blunder: 0.82,
};

const JITTER_CUES = new Set<AssetKey>(['ui_click', 'nav_switch', 'gem_clink', 'slide_step']);

const ALL_ASSET_KEYS: AssetKey[] = Object.keys(CUE_GAIN) as AssetKey[];

/**
 * Sample-based Web Audio API SFX Engine for Explainee.
 * Plays bundled studio-mastered acoustic, glass, wood, and foley audio assets
 * from `/sfx/*.mp3` with zero-latency AudioBuffer caching, polyphonic overlap,
 * subtle micro-pitch variation on tactile taps, and global volume/mute control.
 */
class SfxEngine {
  private ctx: AudioContext | null = null;
  private buffers = new Map<AssetKey, AudioBuffer>();
  private loading = new Map<AssetKey, Promise<AudioBuffer | null>>();
  private activeSources = new Set<AudioBufferSourceNode>();
  private activeFallbackElements = new Set<HTMLAudioElement>();
  private preloaded = false;
  private muted = false;
  private volume = 0.7; // 0.0 .. 1.0

  public configure(opts: { muted?: boolean; volumePercent?: number }): void {
    if (typeof opts.muted === 'boolean') {
      this.muted = opts.muted;
    }
    if (typeof opts.volumePercent === 'number') {
      this.volume = Math.max(0, Math.min(1, opts.volumePercent / 100));
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolumePercent(): number {
    return Math.round(this.volume * 100);
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || this.volume <= 0 || typeof window === 'undefined') {
      return null;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.preloaded) {
      this.preloaded = true;
      // Warm all 18 tiny studio MP3s in the background so subsequent clicks are instant
      for (const key of ALL_ASSET_KEYS) {
        void this.loadBuffer(this.ctx, key);
      }
    }
    return this.ctx;
  }

  private resolveKey(cue: SfxCue): AssetKey {
    if (cue in ALIAS_MAP) {
      return ALIAS_MAP[cue as keyof typeof ALIAS_MAP];
    }
    return cue as AssetKey;
  }

  private async loadBuffer(ctx: AudioContext, key: AssetKey): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(key);
    if (cached) return cached;

    const inflight = this.loading.get(key);
    if (inflight) return inflight;

    const task = (async () => {
      try {
        const res = await fetch(`/sfx/${key}.mp3`);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr);
        this.buffers.set(key, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        this.loading.delete(key);
      }
    })();

    this.loading.set(key, task);
    return task;
  }

  private triggerBuffer(ctx: AudioContext, key: AssetKey, buf: AudioBuffer): void {
    const source = ctx.createBufferSource();
    source.buffer = buf;

    if (JITTER_CUES.has(key)) {
      // Subtle ±2.5% organic pitch variation so repeated clicks feel alive
      source.playbackRate.value = 0.975 + Math.random() * 0.05;
    }

    const gainNode = ctx.createGain();
    gainNode.gain.value = Math.max(0, Math.min(1, CUE_GAIN[key] * this.volume));

    source.connect(gainNode);
    gainNode.connect(ctx.destination);

    // Keep strong reference until playback completes so tails never drop mid-decay
    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      source.disconnect();
      gainNode.disconnect();
    };
    source.start(0);
  }

  private playHtmlAudioFallback(key: AssetKey): void {
    try {
      const audio = new Audio(`/sfx/${key}.mp3`);
      audio.volume = Math.max(0, Math.min(1, CUE_GAIN[key] * this.volume));
      this.activeFallbackElements.add(audio);
      const cleanup = () => {
        this.activeFallbackElements.delete(audio);
      };
      audio.addEventListener('ended', cleanup, { once: true });
      audio.addEventListener('error', cleanup, { once: true });
      void audio.play().catch(cleanup);
    } catch {
      // Ignore autoplay blocks prior to user interaction
    }
  }

  public play(cue: SfxCue): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const key = this.resolveKey(cue);
    const cached = this.buffers.get(key);
    if (cached) {
      this.triggerBuffer(ctx, key, cached);
      return;
    }

    // Play immediately via HTMLAudio while decoding into Web Audio buffer for future triggers
    this.playHtmlAudioFallback(key);
    void this.loadBuffer(ctx, key);
  }

  public playChessRating(rating: ChessRatingId, includeDuckSqueak = false): void {
    const cueMap: Record<ChessRatingId, AssetKey> = {
      brilliant: 'rating_brilliant',
      great: 'rating_great',
      best: 'rating_best',
      excellent: 'rating_excellent',
      good: 'rating_good',
      book: 'rating_book',
      inaccuracy: 'rating_inaccuracy',
      mistake: 'rating_mistake',
      miss: 'rating_miss',
      blunder: 'rating_blunder',
    };

    this.play(cueMap[rating] ?? 'rating_good');

    if (rating === 'brilliant' && includeDuckSqueak) {
      window.setTimeout(() => this.play('duck_squeak'), 260);
    }
  }
}

export const sfx = new SfxEngine();
