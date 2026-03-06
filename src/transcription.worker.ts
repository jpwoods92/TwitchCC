// src/transcription.worker.ts
import {
  pipeline,
  AutomaticSpeechRecognitionPipeline,
  AutomaticSpeechRecognitionOutput,
  env,
} from "@huggingface/transformers";
import { ExtensionMessage } from "./types";

// Set the path to the WASM files
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.wasmPaths = "/models/";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const BUILD_TARGET = (import.meta as any).env?.VITE_BUILD_TARGET || "chrome";
const DEVICE = BUILD_TARGET === "firefox" ? "wasm" : "webgpu";
// fp16 is optimal for WebGPU; q8 (8-bit quantized) is optimal for WASM.
const DTYPE = BUILD_TARGET === "firefox" ? "q8" : "fp32";

// --- Constants ---
const SAMPLE_RATE = 16000;
const CHUNK_DURATION_SECONDS = 5;
const OVERLAP_SECONDS = 1;
const SAMPLES_PER_CHUNK = SAMPLE_RATE * CHUNK_DURATION_SECONDS;
const SAMPLES_PER_OVERLAP = SAMPLE_RATE * OVERLAP_SECONDS;

function ensureFloat32Array(data: unknown): Float32Array {
  if (data instanceof Float32Array) {
    return data;
  }
  if (typeof data === "object" && data !== null) {
    return Float32Array.from(Object.values(data));
  }
  console.error("Worker: Received unexpected audio data format.", data);
  return new Float32Array(0);
}

class TranscriptionService {
  private pipeline: AutomaticSpeechRecognitionPipeline | null = null;
  public isReady = false;
  public isProcessing = false;
  private pcmBuffer: Float32Array = new Float32Array(0);
  private overlapBuffer: Float32Array = new Float32Array(0);

  async init(model: string): Promise<void> {
    if (this.pipeline) return;

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.pipeline = await (pipeline as any)(
        "automatic-speech-recognition",
        model,
        {
          device: DEVICE,
          dtype: DTYPE,
        },
      );

      this.isReady = true;
      self.postMessage({ type: "TRANSCRIPTION_READY" });
    } catch (error) {
      console.error("Worker: Pipeline initialization failed", error);
    }
  }

  public handleAudioData(audioData: Float32Array): void {
    const grown = new Float32Array(this.pcmBuffer.length + audioData.length);
    grown.set(this.pcmBuffer, 0);
    grown.set(audioData, this.pcmBuffer.length);
    this.pcmBuffer = grown;

    if (
      this.isReady &&
      !this.isProcessing &&
      this.pcmBuffer.length >= SAMPLES_PER_CHUNK
    ) {
      const chunk = this.pcmBuffer.slice(0, SAMPLES_PER_CHUNK);
      this.pcmBuffer = this.pcmBuffer.slice(SAMPLES_PER_CHUNK);
      this.processAudio(chunk);
    }
  }

  private async processAudio(audioChunk: Float32Array): Promise<void> {
    if (!this.pipeline) {
      console.warn("Worker: processAudio called without a pipeline.");
      return;
    }

    this.isProcessing = true;

    const combined = new Float32Array(
      this.overlapBuffer.length + audioChunk.length,
    );
    combined.set(this.overlapBuffer, 0);
    combined.set(audioChunk, this.overlapBuffer.length);

    this.overlapBuffer = audioChunk.slice(-SAMPLES_PER_OVERLAP);

    try {
      const result = (await this.pipeline(combined, {
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: false,
      })) as AutomaticSpeechRecognitionOutput;

      if (result?.text?.trim()) {
        self.postMessage({
          type: "TRANSCRIPTION_RESULT",
          text: result.text.trim(),
        });
      }
    } catch (error) {
      console.error("Worker: Transcription error", error);
    } finally {
      this.isProcessing = false;
      if (this.pcmBuffer.length >= SAMPLES_PER_CHUNK) {
        const next = this.pcmBuffer.slice(0, SAMPLES_PER_CHUNK);
        this.pcmBuffer = this.pcmBuffer.slice(SAMPLES_PER_CHUNK);
        this.processAudio(next);
      }
    }
  }
}

const transcriptionService = new TranscriptionService();

self.onmessage = async (event: MessageEvent<ExtensionMessage>) => {
  const message = event.data;
  if (message.type === "START_TRANSCRIPTION") {
    await transcriptionService.init(message.model);
  } else if (message.type === "audio-chunk") {
    const audioData = ensureFloat32Array(message.payload);
    transcriptionService.handleAudioData(audioData);
  }
};

// Signal to the background script that we are ready to receive a model.
self.postMessage({ type: "WORKER_READY" });
