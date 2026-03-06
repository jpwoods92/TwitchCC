// src/processor.ts

// Declaration for AudioWorkletProcessor since it's not in the default TS lib
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: AudioWorkletNodeOptions);
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean;
}

declare function registerProcessor(
  name: string,
  processorCtor: new (
    options?: AudioWorkletNodeOptions,
  ) => AudioWorkletProcessor,
): void;

// The AudioWorklet global scope exposes `sampleRate` as a global variable.
declare const sampleRate: number;

const TARGET_SAMPLE_RATE = 16000;

/**
 * Downsamples a mono Float32Array from `inputSampleRate` to `TARGET_SAMPLE_RATE`
 * using linear interpolation. This is fast enough to run in the AudioWorklet thread.
 */
function downsample(
  input: Float32Array,
  inputSampleRate: number,
): Float32Array {
  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    return input;
  }
  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.floor(input.length / ratio);
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    // Linear interpolation between the two nearest input samples
    const srcIndex = i * ratio;
    const lower = Math.floor(srcIndex);
    const upper = Math.min(lower + 1, input.length - 1);
    const frac = srcIndex - lower;
    output[i] = input[lower] * (1 - frac) + input[upper] * frac;
  }
  return output;
}

/**
 * An AudioWorkletProcessor that captures audio, mixes it to mono,
 * downsamples it to 16kHz (as required by Whisper), and forwards the
 * result to the main thread.
 */
class AudioChunkProcessor extends AudioWorkletProcessor {
  private hasProcessed: boolean;

  constructor() {
    super();
    this.hasProcessed = false;
  }

  process(
    inputs: Float32Array[][],
    _outputs: Float32Array[][],
    _parameters: Record<string, Float32Array>,
  ): boolean {
    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }

    // Mix all channels down to mono
    const numChannels = input.length;
    const frameLength = input[0].length;
    let mono: Float32Array;

    if (numChannels === 1) {
      // Single channel — use directly (do not transfer, we need to downsample it)
      mono = input[0].slice();
    } else {
      // Average all channels together
      mono = new Float32Array(frameLength);
      for (let ch = 0; ch < numChannels; ch++) {
        for (let i = 0; i < frameLength; i++) {
          mono[i] += input[ch][i];
        }
      }
      for (let i = 0; i < frameLength; i++) {
        mono[i] /= numChannels;
      }
    }

    // Downsample from the AudioContext's native rate to 16kHz
    const resampled = downsample(mono, sampleRate);

    if (!this.hasProcessed) {
      this.port.postMessage({
        type: "debug",
        message: `AudioWorkletProcessor running. Native rate: ${sampleRate}Hz → resampling to ${TARGET_SAMPLE_RATE}Hz. Ratio: ${(sampleRate / TARGET_SAMPLE_RATE).toFixed(3)}`,
      });
      this.hasProcessed = true;
    }

    // Transfer ownership of the buffer for efficiency
    this.port.postMessage({ type: "audio-data", pcmData: resampled }, [
      resampled.buffer,
    ]);

    return true;
  }
}

registerProcessor("audio-chunk-processor", AudioChunkProcessor);
