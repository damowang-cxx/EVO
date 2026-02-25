export class AudioAmp {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private data: Uint8Array<ArrayBuffer> | null = null;
  private amp = 0;
  private connectedElement: HTMLAudioElement | null = null;

  attack = 0.35;
  release = 0.92;

  async connectAudioElement(audioEl: HTMLAudioElement): Promise<void> {
    if (this.connectedElement === audioEl && this.analyser) {
      if (this.ctx?.state === "suspended") {
        await this.ctx.resume();
      }
      return;
    }

    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) {
        throw new Error("Web Audio API is not supported in this environment.");
      }
      this.ctx = new Ctor();
    }

    if (this.ctx.state === "suspended") {
      await this.ctx.resume();
    }

    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }

    this.source = this.ctx.createMediaElementSource(audioEl);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;

    this.source.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);

    this.data = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
    this.connectedElement = audioEl;
  }

  update(): number {
    if (!this.analyser || !this.data) {
      return 0;
    }

    this.analyser.getByteTimeDomainData(this.data);

    let sum = 0;
    for (let i = 0; i < this.data.length; i += 1) {
      const v = (this.data[i] - 128) / 128;
      sum += v * v;
    }

    const rms = Math.sqrt(sum / this.data.length);
    const target = Math.min(1, Math.max(0, (rms - 0.02) * 6.0));

    if (target > this.amp) {
      this.amp = this.amp * this.attack + target * (1 - this.attack);
    } else {
      this.amp = this.amp * this.release + target * (1 - this.release);
    }

    return this.amp;
  }

  async resume(): Promise<void> {
    if (this.ctx && this.ctx.state === "suspended") {
      await this.ctx.resume();
    }
  }

  dispose(): void {
    this.source?.disconnect();
    this.analyser?.disconnect();
    this.source = null;
    this.analyser = null;
    this.data = null;
    this.connectedElement = null;
  }
}
