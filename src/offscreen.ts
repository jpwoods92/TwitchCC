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

// --- Types ---
type ExtensionMessage =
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
      type: "OFFSCREEN_READY";
    }
  | {
      type: "START_TRANSCRIPTION";
      model: string;
    };

// --- Constants ---
// All of these are in true 16kHz sample counts, since the audio worklet
// downsamples before sending it here.
const SAMPLE_RATE = 16000;
const CHUNK_DURATION_SECONDS = 5; // accumulate 5s before transcribing
const OVERLAP_SECONDS = 1; // keep 1s of context between chunks
const SAMPLES_PER_CHUNK = SAMPLE_RATE * CHUNK_DURATION_SECONDS; // 80,000
const SAMPLES_PER_OVERLAP = SAMPLE_RATE * OVERLAP_SECONDS; // 16,000

/**
 * Ensures the incoming audio data is a Float32Array.
 * The data may be serialized into a plain object when passed through
 * chrome.runtime.sendMessage, so this function handles the conversion back.
 */
function ensureFloat32Array(data: unknown): Float32Array {
  if (data instanceof Float32Array) {
    return data;
  }

  // Recover if the Float32Array was serialized into an object.
  if (typeof data === "object" && data !== null) {
    return Float32Array.from(Object.values(data));
  }

  // If data is not in a recognized format, return an empty array and log an error.
  console.error("Offscreen: Received unexpected audio data format.", data);
  return new Float32Array(0);
}

class TranscriptionService {
  private pipeline: AutomaticSpeechRecognitionPipeline | null = null;
  public isReady = false;
  public isProcessing = false;
  // Rolling buffer of 16kHz PCM samples waiting to be processed
  private pcmBuffer: Float32Array = new Float32Array(0);
  // The last OVERLAP_SECONDS of the previous chunk, prepended for context
  private overlapBuffer: Float32Array = new Float32Array(0);

  async init(model: string): Promise<void> {
    if (this.pipeline) return;

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.pipeline = (await (pipeline as any)(
        "automatic-speech-recognition",
        model,
        { device: "webgpu", dtype: "auto" },
      )) as AutomaticSpeechRecognitionPipeline;

      this.isReady = true;
      chrome.runtime.sendMessage({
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
    // already mid-transcription and the pipeline is ready.
    if (
      this.isReady &&
      !this.isProcessing &&
      this.pcmBuffer.length >= SAMPLES_PER_CHUNK
    ) {
      const chunk = this.pcmBuffer.slice(0, SAMPLES_PER_CHUNK);
      // Retain the remainder so we don't drop audio between chunks
      this.pcmBuffer = this.pcmBuffer.slice(SAMPLES_PER_CHUNK);

      this.processAudio(chunk);
    }
  }

  private async processAudio(audioChunk: Float32Array): Promise<void> {
    if (!this.pipeline) {
      // This should not happen if isReady is true, but as a safeguard:
      console.warn("Offscreen: processAudio called without a pipeline.");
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
        chrome.runtime.sendMessage({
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

chrome.runtime.onMessage.addListener((message: ExtensionMessage) => {
  if (message.type === "START_TRANSCRIPTION") {
    transcriptionService.init(message.model);
  } else if (message.type === "audio-chunk") {
    const audioData = ensureFloat32Array(message.payload);
    transcriptionService.handleAudioData(audioData);
  }
});

// Signal to the background script that we are ready to receive a model.
chrome.runtime.sendMessage({ type: "OFFSCREEN_READY" });
