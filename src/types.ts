export type ExtensionMessage =
  | {
      type: "START_CAPTURE";
    }
  | {
      type: "STOP_CAPTURE";
    }
  | {
      type: "WORKER_READY";
    }
  | {
      type: "START_TRANSCRIPTION";
      model: string;
    }
  | {
      type: "audio-chunk";
      payload: Float32Array;
    }
  | {
      type: "TRANSCRIPTION_RESULT";
      text: string;
    }
  | {
      type: "TRANSCRIPTION_READY";
    }
  | {
      type: "START_CONTENT_CAPTURE";
    }
  | {
      type: "STOP_CAPTIONS";
    }
  | {
      type: "debug";
      message: string;
    };
