// src/processor.js

/**
 * An AudioWorkletProcessor for capturing and forwarding raw PCM audio data.
 * This processor is designed to run in a separate thread to avoid blocking
 * the main thread. It converts audio to mono and sends it as a Float32Array.
 */
class AudioChunkProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // A flag to ensure we only send the debug message once.
    this.hasProcessed = false;
  }

  /**
   * The process method is called for every block of audio data.
   * @param {Float32Array[][]} inputs - An array of inputs, each with an array of channels.
   * @param {Float32Array[][]} outputs - An array of outputs. Not used here.
   * @param {object} parameters - Custom parameters for the processor. Not used here.
   * @returns {boolean} - Must return true to keep the processor alive.
   */
  process(inputs, outputs, parameters) {
    // Robustly check for input data.
    const input = inputs[0];
    if (!input || input.length === 0) {
      return true; // No input to process.
    }

    const channelData = input[0];
    if (!channelData || channelData.length === 0) {
      return true; // No data on the first channel.
    }

    // --- HEARTBEAT ---
    // On the very first successful processing, send a debug message.
    // This confirms the entire audio pipeline is working up to this point.
    if (!this.hasProcessed) {
      this.port.postMessage({
        type: "debug",
        message:
          "AudioWorkletProcessor has successfully processed its first audio chunk.",
      });
      this.hasProcessed = true;
    }

    // Post the raw PCM data (Float32Array) back to the main thread (offscreen.js).
    // The second argument transfers ownership of the ArrayBuffer, which is efficient.
    this.port.postMessage({ type: "audio-data", pcmData: channelData }, [
      channelData.buffer,
    ]);

    return true; // Keep the processor running.
  }
}

// Register the processor.
registerProcessor("audio-chunk-processor", AudioChunkProcessor);
