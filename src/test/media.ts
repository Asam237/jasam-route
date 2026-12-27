/** Faux micro et faux MediaRecorder pilotables. */

export type StopBehaviour = "normal" | "silent" | "throws";

export class FakeTrack {
  readyState: "live" | "ended" = "live";
  onended: (() => void) | null = null;

  stop() {
    this.readyState = "ended";
  }

  /** Coupure imposée par le système (appel entrant, autre application). */
  interrupt() {
    this.readyState = "ended";
    this.onended?.();
  }
}

export class FakeStream {
  readonly track = new FakeTrack();
  get active() {
    return this.track.readyState === "live";
  }
  getTracks() {
    return [this.track];
  }
  getAudioTracks() {
    return [this.track];
  }
}

export class FakeMedia {
  supportedTypes = ["audio/webm;codecs=opus", "audio/webm"];
  /** Nom de l'erreur renvoyée par getUserMedia (ex. NotAllowedError), ou null. */
  userMediaError: string | null = null;
  stopBehaviour: StopBehaviour = "normal";
  readonly streams: FakeStream[] = [];
  readonly recorders: FakeRecorder[] = [];
  private produced = 0;

  getUserMedia = async (): Promise<FakeStream> => {
    if (this.userMediaError) throw Object.assign(new Error(this.userMediaError), { name: this.userMediaError });
    const stream = new FakeStream();
    this.streams.push(stream);
    return stream;
  };

  /** Contenu distinct et lisible pour chaque segment : « segment-1 », « segment-2 »… */
  nextContent() {
    this.produced += 1;
    return `segment-${this.produced}`;
  }

  /** Classe à installer à la place de MediaRecorder. */
  recorderClass() {
    const media = this;
    return class extends FakeRecorder {
      static isTypeSupported = (type: string) => media.supportedTypes.includes(type);
      constructor(stream: FakeStream, options: { mimeType?: string } = {}) {
        super(media, stream, options.mimeType ?? "audio/webm");
        media.recorders.push(this);
      }
    };
  }
}

export class FakeRecorder {
  state: "inactive" | "recording" = "inactive";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  timeslice: number | undefined;

  constructor(
    private readonly media: FakeMedia,
    readonly stream: FakeStream,
    readonly mimeType: string,
  ) {}

  start(timeslice?: number) {
    this.timeslice = timeslice;
    this.state = "recording";
  }

  /** Fragment livré en cours d'enregistrement (intervalle écoulé ou requestData). */
  emit(text: string) {
    this.ondataavailable?.({ data: new Blob([text], { type: this.mimeType }) });
  }

  requestData() {
    queueMicrotask(() => this.emit("(vidage)"));
  }

  stop() {
    if (this.media.stopBehaviour === "throws") {
      throw Object.assign(new Error("stop impossible"), { name: "InvalidStateError" });
    }
    this.state = "inactive";
    if (this.media.stopBehaviour === "silent") return;
    const data = new Blob([this.media.nextContent()], { type: this.mimeType });
    // Comme dans un navigateur, les événements arrivent après le retour de stop().
    queueMicrotask(() => {
      this.ondataavailable?.({ data });
      this.onstop?.();
    });
  }
}
