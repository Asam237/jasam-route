export interface Segment {
  blob: Blob;
  startedAt: number;
  durationMs: number;
  mimeType: string;
  /** Numéro du segment dans le contrôle ; toujours renseigné par l'enregistreur. */
  idx?: number;
  interruptedAfter?: "reload";
}

export type RecordedSegment = Segment & { idx: number };

export interface StartOptions {
  /** Segments déjà enregistrés pour ce contrôle (reprise après rechargement). */
  segments?: RecordedSegment[];
  /** Premier numéro libre, quand des segments plus récents ne sont plus en mémoire. */
  nextIdx?: number;
}

/** Intervalle des fragments : la perte maximale au rechargement. */
export const FRAGMENT_MS = 5_000;

export type RecorderState = "idle" | "starting" | "recording" | "interrupted" | "error";

export interface RecorderOptions {
  segmentMs: number;
  maxSegments: number;
  bitrate: number;
}

const DEFAULTS: RecorderOptions = { segmentMs: 30_000, maxSegments: 10, bitrate: 24_000 };

export function pickMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
}

export function extensionFor(mime: string): string {
  if (mime.includes("mp4") || mime.includes("aac")) return "m4a";
  if (mime.includes("ogg")) return "ogg";
  return "webm";
}

export function isRecordingSupported(): boolean {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
}

/**
 * Enregistre en boucle : un MediaRecorder est arrêté puis relancé à chaque segment, pour que chaque
 * fichier soit lisible seul. On garde les `maxSegments` derniers en mémoire (5 min par défaut).
 */
export class LoopRecorder {
  private readonly opts: RecorderOptions;
  private stream: MediaStream | null = null;
  private rec: MediaRecorder | null = null;
  private wakeLock: WakeLockSentinel | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private buffer: RecordedSegment[] = [];
  private nextIdx = 0;
  private running = false;
  private mimeType = "";
  private pendingCut: ((s: Segment | null) => void) | null = null;
  private segmentListeners = new Set<(s: RecordedSegment) => void>();
  private progressListeners = new Set<(s: RecordedSegment) => void>();
  private stateListeners = new Set<(s: RecorderState) => void>();
  private _state: RecorderState = "idle";
  private _startedAt = 0;

  constructor(opts: Partial<RecorderOptions> = {}) {
    this.opts = { ...DEFAULTS, ...opts };
  }

  get state() {
    return this._state;
  }
  get startedAt() {
    return this._startedAt;
  }
  get wakeLockActive() {
    return !!this.wakeLock && !this.wakeLock.released;
  }

  onSegment(l: (s: RecordedSegment) => void) {
    this.segmentListeners.add(l);
    return () => this.segmentListeners.delete(l);
  }
  /** Segment en cours, tel qu'il est à chaque fragment reçu (même `idx` que le segment final). */
  onProgress(l: (s: RecordedSegment) => void) {
    this.progressListeners.add(l);
    return () => this.progressListeners.delete(l);
  }
  onState(l: (s: RecorderState) => void) {
    this.stateListeners.add(l);
    return () => this.stateListeners.delete(l);
  }

  private setState(s: RecorderState) {
    this._state = s;
    this.stateListeners.forEach((l) => l(s));
  }

  async start(options: StartOptions = {}): Promise<void> {
    if (this.running) return;
    if (!isRecordingSupported()) throw Object.assign(new Error("Enregistrement non supporté"), { name: "NotSupportedError" });
    this.setState("starting");
    this.mimeType = pickMimeType();
    try {
      await this.acquireStream();
    } catch (err) {
      this.setState("error");
      throw err;
    }
    this.running = true;
    const previous = [...(options.segments ?? [])].sort((a, b) => a.idx - b.idx);
    this.buffer = previous.slice(-this.opts.maxSegments);
    this.nextIdx = Math.max(options.nextIdx ?? 0, previous.length ? previous[previous.length - 1].idx + 1 : 0);
    this._startedAt = Date.now();
    await this.acquireWakeLock();
    document.addEventListener("visibilitychange", this.onVisibility);
    this.recordOne();
    this.setState("recording");
  }

  private async acquireStream() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true },
    });
    this.stream.getAudioTracks().forEach((t) => {
      t.onended = () => {
        if (!this.running) return;
        this.setState("interrupted");
        if (document.visibilityState === "visible") void this.resume();
      };
    });
  }

  private async acquireWakeLock() {
    try {
      this.wakeLock = (await navigator.wakeLock?.request("screen")) ?? null;
    } catch {
      this.wakeLock = null; // batterie faible ou navigateur non compatible
    }
  }

  private recordOne = () => {
    if (!this.running || !this.stream) return;
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(this.stream, {
        ...(this.mimeType ? { mimeType: this.mimeType } : {}),
        audioBitsPerSecond: this.opts.bitrate,
      });
    } catch {
      this.setState("error");
      return;
    }
    const parts: Blob[] = [];
    const startedAt = Date.now();
    const idx = this.nextIdx++;
    const segment = (): RecordedSegment => {
      const type = rec.mimeType || this.mimeType || "audio/webm";
      return { idx, blob: new Blob(parts, { type }), startedAt, durationMs: Date.now() - startedAt, mimeType: type };
    };
    rec.ondataavailable = (e) => {
      if (!e.data || e.data.size === 0) return;
      parts.push(e.data);
      // Le dernier fragment arrive à l'arrêt : le segment final le remplace.
      if (rec.state !== "recording" || this.progressListeners.size === 0) return;
      const partial = segment();
      this.progressListeners.forEach((l) => l(partial));
    };
    rec.onstop = () => {
      if (this.rec === rec) clearTimeout(this.timer);
      const seg = parts.length ? segment() : null;
      if (seg) this.push(seg);
      const cut = this.pendingCut;
      this.pendingCut = null;
      cut?.(seg);
      // Un enregistreur déjà remplacé (reprise du micro) ne relance pas une seconde boucle.
      if (this.running && this.stream?.active && this.rec === rec) this.recordOne();
    };
    rec.onerror = () => {
      if (rec.state !== "inactive") rec.stop();
    };
    rec.start(FRAGMENT_MS);
    this.rec = rec;
    this.timer = setTimeout(() => {
      if (rec.state === "recording") rec.stop();
    }, this.opts.segmentMs);
  };

  private push(seg: RecordedSegment) {
    this.buffer.push(seg);
    while (this.buffer.length > this.opts.maxSegments) this.buffer.shift();
    this.segmentListeners.forEach((l) => l(seg));
  }

  /** Coupe le segment en cours pour obtenir tout de suite l'audio le plus récent. */
  cut(): Promise<Segment | null> {
    const rec = this.rec;
    if (!rec || rec.state !== "recording") return Promise.resolve(null);
    return new Promise((resolve) => {
      const fallback = setTimeout(() => {
        this.pendingCut = null;
        resolve(null);
      }, 3000);
      this.pendingCut = (s) => {
        clearTimeout(fallback);
        resolve(s);
      };
      rec.stop();
    });
  }

  /** Copie des segments actuellement en mémoire (les 5 dernières minutes). */
  snapshot(): RecordedSegment[] {
    return [...this.buffer];
  }

  private onVisibility = () => {
    if (!this.running) return;
    if (document.visibilityState === "visible") void this.resume();
    else this.flush();
  };

  /** Passage en arrière-plan : dernier moment fiable pour obtenir l'audio en cours. */
  private flush() {
    try {
      if (this.rec?.state === "recording") this.rec.requestData();
    } catch (err) {
      console.warn("[JASAM] requestData", err);
    }
  }

  private async resume() {
    if (!this.wakeLockActive) await this.acquireWakeLock();
    const live = this.stream?.getAudioTracks().some((t) => t.readyState === "live");
    if (live && this.rec?.state === "recording") {
      if (this._state !== "recording") this.setState("recording");
      return;
    }
    try {
      this.stream?.getTracks().forEach((t) => t.stop());
      await this.acquireStream();
      this.recordOne();
      this.setState("recording");
    } catch {
      this.setState("interrupted");
    }
  }

  /** Arrête tout et efface la boucle (la vie privée l'exige quand il n'y a pas eu de SOS). */
  stop() {
    this.running = false;
    clearTimeout(this.timer);
    document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.rec && this.rec.state !== "inactive") {
      this.rec.onstop = null;
      this.rec.ondataavailable = null;
      this.rec.stop();
    }
    this.rec = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
    this.buffer = [];
    this.segmentListeners.clear();
    this.progressListeners.clear();
    this.setState("idle");
  }
}
