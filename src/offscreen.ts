// src/offscreen.ts

import {
  pipeline,
  AutomaticSpeechRecognitionPipeline,
  AutomaticSpeechRecognitionOutput,
  env,
} from "@huggingface/transformers";

// Set the path to the WASM files
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.wasmPaths = "/";
}

console.log("Offscreen script loaded as a module.");

// --- Types ---
type ExtensionMessage =
  | {
      target: "offscreen";
      source: "background-script";
      type: "audio-chunk";
      // Chrome serializes Float32Array to a plain object over sendMessage,
      // so we type the incoming payload as unknown and deserialize it manually.
      payload: unknown;
    }
  | {
      target: "background";
      source: "offscreen-script";
      type: "TRANSCRIPTION_RESULT";
      text: string;
    }
  | {
      target: "background";
      source: "offscreen-script";
      type: "TRANSCRIPTION_READY";
    };

// --- Constants ---
// All of these are now in true 16kHz sample counts, since processor.ts
// downsamples before sending.
const TRANSCRIPTION_MODEL = "Xenova/whisper-tiny.en";
const SAMPLE_RATE = 16000;
const CHUNK_DURATION_SECONDS = 5; // accumulate 5s before transcribing
const OVERLAP_SECONDS = 1; // keep 1s of context between chunks
const SAMPLES_PER_CHUNK = SAMPLE_RATE * CHUNK_DURATION_SECONDS; // 80,000
const SAMPLES_PER_OVERLAP = SAMPLE_RATE * OVERLAP_SECONDS; // 16,000

/**
 * Chrome serializes typed arrays to plain objects over runtime.sendMessage
 * (e.g. {"0": 0.1, "1": 0.2, ...}). This reconstructs the Float32Array.
 */
function deserializeFloat32Array(data: unknown): Float32Array {
  if (data instanceof Float32Array) {
    return data;
  }
  if (Array.isArray(data)) {
    return new Float32Array(data as number[]);
  }
  // Plain object with numeric string keys
  return Float32Array.from(Object.values(data as Record<string, number>));
}

class TranscriptionService {
  private pipeline: AutomaticSpeechRecognitionPipeline | null = null;
  public isReady = false;
  public isProcessing = false;

  // Rolling buffer of 16kHz PCM samples waiting to be processed
  private pcmBuffer: Float32Array = new Float32Array(0);
  // The last OVERLAP_SECONDS of the previous chunk, prepended for context
  private overlapBuffer: Float32Array = new Float32Array(0);

  async init(): Promise<void> {
    if (this.pipeline) return;

    console.log("Offscreen: Initializing transcription pipeline...");
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.pipeline = (await (pipeline as any)(
        "automatic-speech-recognition",
        TRANSCRIPTION_MODEL,
        { device: "webgpu", dtype: "auto" },
      )) as AutomaticSpeechRecognitionPipeline;

      this.isReady = true;
      console.log("Offscreen: Transcription pipeline ready!");
      chrome.runtime.sendMessage({
        target: "background",
        source: "offscreen-script",
        type: "TRANSCRIPTION_READY",
      } as ExtensionMessage);
    } catch (error) {
      console.error("Offscreen: Pipeline initialization failed", error);
    }
  }

  /**
   * Accepts a new chunk of 16kHz mono PCM audio, appends it to the rolling
   * buffer, and dispatches a transcription pass whenever we've accumulated
   * enough data and the previous pass has finished.
   */
  public handleAudioData(audioData: Float32Array): void {
    // Grow the buffer
    const grown = new Float32Array(this.pcmBuffer.length + audioData.length);
    grown.set(this.pcmBuffer, 0);
    grown.set(audioData, this.pcmBuffer.length);
    this.pcmBuffer = grown;

    // Keep draining the buffer in CHUNK-sized bites, but only if we're not
    // already mid-transcription (Whisper is not re-entrant here).
    if (!this.isProcessing && this.pcmBuffer.length >= SAMPLES_PER_CHUNK) {
      const chunk = this.pcmBuffer.slice(0, SAMPLES_PER_CHUNK);
      // Retain the remainder so we don't drop audio between chunks
      this.pcmBuffer = this.pcmBuffer.slice(SAMPLES_PER_CHUNK);
      this.processAudio(chunk);
    }
  }

  private async processAudio(audioChunk: Float32Array): Promise<void> {
    if (!this.isReady || !this.pipeline) {
      console.warn("Offscreen: Pipeline not ready, dropping chunk.");
      return;
    }

    this.isProcessing = true;

    // Prepend the overlap from the previous chunk for better context at seams
    const combined = new Float32Array(
      this.overlapBuffer.length + audioChunk.length,
    );
    combined.set(this.overlapBuffer, 0);
    combined.set(audioChunk, this.overlapBuffer.length);

    // Save the tail of this chunk for the next round
    this.overlapBuffer = audioChunk.slice(-SAMPLES_PER_OVERLAP);

    console.log(
      `Offscreen: Transcribing ${(combined.length / SAMPLE_RATE).toFixed(2)}s of audio...`,
    );

    try {
      const result = (await this.pipeline(combined, {
        // chunk_length_s / stride_length_s are for Whisper's own internal
        // long-form chunking — keep these generous so it doesn't fight with
        // our own chunking above.
        chunk_length_s: 30,
        stride_length_s: 5,
        // Return timestamps so Whisper knows to treat this as a clip, not
        // an open-ended stream — this reduces hallucinations significantly.
        return_timestamps: false,
      })) as AutomaticSpeechRecognitionOutput;

      if (result?.text?.trim()) {
        console.log(
          "%cTwitchCC:",
          "color: #9147ff; font-weight: bold;",
          result.text.trim(),
        );
        chrome.runtime.sendMessage({
          target: "background",
          source: "offscreen-script",
          type: "TRANSCRIPTION_RESULT",
          text: result.text.trim(),
        } as ExtensionMessage);
      }
    } catch (error) {
      console.error("Offscreen: Transcription error", error);
    } finally {
      this.isProcessing = false;

      // If more audio accumulated while we were processing, kick off another pass
      if (this.pcmBuffer.length >= SAMPLES_PER_CHUNK) {
        const next = this.pcmBuffer.slice(0, SAMPLES_PER_CHUNK);
        this.pcmBuffer = this.pcmBuffer.slice(SAMPLES_PER_CHUNK);
        this.processAudio(next);
      }
    }
  }
}

// --- Initialise ---
const transcriptionService = new TranscriptionService();
transcriptionService.init();

chrome.runtime.onMessage.addListener((message: ExtensionMessage) => {
  if (message.target === "offscreen" && message.type === "audio-chunk") {
    const audioData = deserializeFloat32Array(message.payload);
    transcriptionService.handleAudioData(audioData);
  }
});
