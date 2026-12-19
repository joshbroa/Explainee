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
  | 'rating_positive'
  | 'rating_caution'
  | 'rating_error';

/**
 * Synthesized Web Audio API SFX Engine for Explainee.
 * Zero external audio assets required; crisp Nordic-tactile cues with global mute and volume.
 */
class SfxEngine {
  private ctx: AudioContext | null = null;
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
    return this.ctx;
  }

  private playTone(
    ctx: AudioContext,
    opts: {
      freq: number;
      endFreq?: number;
      type?: OscillatorType;
      startOffset?: number;
      duration: number;
      gain?: number;
    },
  ): void {
    const now = ctx.currentTime + (opts.startOffset ?? 0);
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();

    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(opts.freq, now);
    if (opts.endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, opts.endFreq),
        now + opts.duration,
      );
    }

    const peak = Math.max(0.0001, (opts.gain ?? 0.14) * this.volume);
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(peak, now + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

    osc.connect(amp);
    amp.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + opts.duration + 0.02);
  }

  public play(cue: SfxCue): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    switch (cue) {
      case 'ui_click':
        this.playTone(ctx, {
          freq: 620,
          endFreq: 420,
          type: 'triangle',
          duration: 0.045,
          gain: 0.08,
        });
        break;

      case 'nav_switch':
        this.playTone(ctx, {
          freq: 480,
          endFreq: 560,
          type: 'sine',
          duration: 0.06,
          gain: 0.07,
        });
        break;

      case 'slide_step':
        this.playTone(ctx, {
          freq: 380,
          endFreq: 520,
          type: 'sine',
          duration: 0.09,
          gain: 0.08,
        });
        break;

      case 'timer_shift':
        this.playTone(ctx, {
          freq: 520,
          type: 'triangle',
          duration: 0.09,
          gain: 0.11,
        });
        this.playTone(ctx, {
          freq: 390,
          type: 'triangle',
          startOffset: 0.09,
          duration: 0.14,
          gain: 0.1,
        });
        break;

      case 'gem_clink':
        this.playTone(ctx, {
          freq: 1046.5,
          type: 'sine',
          duration: 0.09,
          gain: 0.12,
        });
        this.playTone(ctx, {
          freq: 1567.98,
          type: 'sine',
          startOffset: 0.06,
          duration: 0.16,
          gain: 0.11,
        });
        break;

      case 'rating_brilliant':
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
          this.playTone(ctx, {
            freq,
            type: 'triangle',
            startOffset: i * 0.055,
            duration: 0.26,
            gain: 0.13,
          });
        });
        break;

      case 'rating_great':
        [523.25, 659.25, 783.99].forEach((freq, i) => {
          this.playTone(ctx, {
            freq,
            type: 'sine',
            startOffset: i * 0.06,
            duration: 0.2,
            gain: 0.11,
          });
        });
        break;

      case 'rating_positive':
        this.playTone(ctx, {
          freq: 587.33,
          type: 'sine',
          duration: 0.11,
          gain: 0.1,
        });
        this.playTone(ctx, {
          freq: 783.99,
          type: 'sine',
          startOffset: 0.065,
          duration: 0.15,
          gain: 0.1,
        });
        break;

      case 'rating_caution':
        this.playTone(ctx, {
          freq: 440,
          endFreq: 392,
          type: 'triangle',
          duration: 0.16,
          gain: 0.09,
        });
        break;

      case 'rating_error':
        this.playTone(ctx, {
          freq: 311.13,
          type: 'sawtooth',
          duration: 0.12,
          gain: 0.06,
        });
        this.playTone(ctx, {
          freq: 233.08,
          type: 'sawtooth',
          startOffset: 0.1,
          duration: 0.2,
          gain: 0.06,
        });
        break;

      case 'chest_fanfare':
        [392.0, 493.88, 587.33, 783.99, 987.77].forEach((freq, i) => {
          this.playTone(ctx, {
            freq,
            type: 'triangle',
            startOffset: i * 0.075,
            duration: i === 4 ? 0.42 : 0.18,
            gain: 0.13,
          });
        });
        break;

      case 'level_up':
        [440, 554.37, 659.25, 880].forEach((freq, i) => {
          this.playTone(ctx, {
            freq,
            type: 'sine',
            startOffset: i * 0.08,
            duration: 0.3,
            gain: 0.13,
          });
        });
        break;

      case 'duck_squeak':
        this.playTone(ctx, {
          freq: 820,
          endFreq: 1380,
          type: 'sine',
          duration: 0.07,
          gain: 0.08,
        });
        this.playTone(ctx, {
          freq: 1380,
          endFreq: 940,
          type: 'sine',
          startOffset: 0.07,
          duration: 0.08,
          gain: 0.07,
        });
        break;
    }
  }

  public playChessRating(rating: ChessRatingId, includeDuckSqueak = false): void {
    switch (rating) {
      case 'brilliant':
        this.play('rating_brilliant');
        if (includeDuckSqueak) {
          window.setTimeout(() => this.play('duck_squeak'), 230);
        }
        break;
      case 'great':
        this.play('rating_great');
        break;
      case 'best':
      case 'excellent':
      case 'good':
      case 'book':
        this.play('rating_positive');
        break;
      case 'inaccuracy':
      case 'miss':
        this.play('rating_caution');
        break;
      case 'mistake':
      case 'blunder':
        this.play('rating_error');
        break;
    }
  }
}

export const sfx = new SfxEngine();
