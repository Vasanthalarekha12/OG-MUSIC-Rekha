/**
 * MARUDHAM OG MUSIC — Title-Card Audio Engine
 * One warm A major chord that swells in with the logo and fades away.
 *
 * Isolated AudioContext: does not interfere with the main PlayerContext / AudioEngine.
 */

export class TitleCardAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private isPlaying = false;
  private isMuted = false;
  private cleanupTimer: number | null = null;

  public isAutoplayBlocked = false;

  private getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    return this.ctx;
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(muted ? 0 : 0.85, this.ctx.currentTime);
    }
  }

  public async play(onEnded?: () => void): Promise<boolean> {
    if (this.isPlaying) return true;

    const ctx = this.getAudioContext();
    if (!ctx) return false;

    // Check autoplay state
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch (err) {
        this.isAutoplayBlocked = true;
        return false;
      }
    }

    if (ctx.state !== 'running') {
      this.isAutoplayBlocked = true;
      return false;
    }

    // Another call may have started the chord while this one waited for resume()
    if (this.isPlaying) return true;

    this.isAutoplayBlocked = false;
    this.isPlaying = true;

    try {
      const now = ctx.currentTime;
      const duration = 3;

      // Master Gain
      const master = ctx.createGain();
      master.gain.setValueAtTime(this.isMuted ? 0 : 0.88, now);
      master.connect(ctx.destination);
      this.masterGain = master;

      const freqs = [110.0, 220.0, 277.18, 329.63, 440.0, 659.25];
      freqs.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = i === 0 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq, now);

        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.14 / (i + 1), now + 0.6);
        g.gain.setValueAtTime(0.14 / (i + 1), now + 1.6);
        g.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        osc.connect(g);
        g.connect(master);
        osc.start(now);
        osc.stop(now + duration);
      });

      this.cleanupTimer = window.setTimeout(() => {
        this.stop();
        onEnded?.();
      }, duration * 1000);

      return true;
    } catch (e) {
      console.warn('Error starting title-card audio:', e);
      this.isPlaying = false;
      return false;
    }
  }

  public stop(fadeSeconds = 0.08) {
    if (this.cleanupTimer) {
      clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    if (this.masterGain && this.ctx && this.ctx.state !== 'closed') {
      try {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
        this.masterGain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSeconds);
      } catch (e) {}
    }
    this.isPlaying = false;
  }

  public destroy() {
    this.stop();
    if (this.ctx && this.ctx.state !== 'closed') {
      try {
        this.ctx.close();
      } catch (e) {}
      this.ctx = null;
    }
  }
}

export const titleCardAudio = new TitleCardAudioEngine();
