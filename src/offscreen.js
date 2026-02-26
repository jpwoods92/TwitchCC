// src/offscreen.js

/**
 * This script runs in the offscreen document to handle audio processing.
 * It requests a stream ID from the background script, captures the audio,
 * and uses a Web Audio API with an AudioWorklet to process the audio data
 * into 3-second PCM chunks.
 */

console.log("Offscreen script loaded.");

// --- Constants ---
const WHISPER_SAMPLE_RATE = 16000;
const CHUNK_DURATION_SECONDS = 3;
const SAMPLES_PER_CHUNK = WHISPER_SAMPLE_RATE * CHUNK_DURATION_SECONDS;

// --- State ---
let pcmBuffer = new Float32Array(0);
let isProcessing = false;
let audioContext; // Keep a reference to the AudioContext

// --- Initialization ---
console.log("Offscreen: Requesting media stream ID from background script.");
chrome.runtime.sendMessage(
  { target: "background", type: "request-media-stream" },
  (response) => {
    if (response && response.streamId) {
      console.log("Offscreen: Received stream ID. Starting capture.");
      startCapture(response.streamId);
    } else {
      console.error(
        "Offscreen: Failed to get a valid stream ID from the background script. The tab's audio may not have been captured yet.",
      );
    }
  },
);

/**
 * Starts the audio capture and processing.
 * @param {string} streamId - The media stream ID from chrome.tabCapture.
 */
async function startCapture(streamId) {
  if (audioContext) {
    console.log("Offscreen: Audio capture is already in progress.");
    return;
  }

  try {
    console.log("Offscreen: Entering startCapture try block.");
    // 1. Get the audio stream from the specified tab.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: "tab",
          chromeMediaSourceId: streamId,
        },
      },
    });

    // 2. Set up the Web Audio API context.
    audioContext = new AudioContext({
      sampleRate: WHISPER_SAMPLE_RATE,
    });

    // 3. Add our custom AudioWorkletProcessor.
    await audioContext.audioWorklet.addModule("processor.js");

    // 4. Create nodes.
    const source = audioContext.createMediaStreamSource(stream);
    const processorNode = new AudioWorkletNode(
      audioContext,
      "audio-chunk-processor",
    );

    // 5. Connect the audio graph.
    source.connect(processorNode);
    processorNode.connect(audioContext.destination);
    console.log("Offscreen: Audio graph connected.");

    // 6. Handle messages from the AudioWorkletProcessor.
    processorNode.port.onmessage = (event) => {
      if (event.data.type === "debug") {
        // --- HEARTBEAT LOG ---
        // This is the confirmation that the audio pipeline is fully working.
        console.log(
          `Offscreen: Received heartbeat from processor: ${event.data.message}`,
        );
        return;
      }

      // Handle audio data
      const newPcmData = event.data.pcmData;
      const newBuffer = new Float32Array(pcmBuffer.length + newPcmData.length);
      newBuffer.set(pcmBuffer, 0);
      newBuffer.set(newPcmData, pcmBuffer.length);
      pcmBuffer = newBuffer;

      if (pcmBuffer.length >= SAMPLES_PER_CHUNK && !isProcessing) {
        processChunk();
      }
    };

    stream.oninactive = () => {
      console.log(
        "Offscreen: Stream has become inactive. Closing AudioContext.",
      );
      if (audioContext) {
        audioContext.close();
        audioContext = null;
      }
    };
  } catch (error) {
    console.error("Offscreen: Full error starting audio capture:", error);
  }
}

/**
 * Processes a 3-second chunk of audio data.
 */
function processChunk() {
  isProcessing = true;
  const chunk = pcmBuffer.slice(0, SAMPLES_PER_CHUNK);
  pcmBuffer = pcmBuffer.slice(SAMPLES_PER_CHUNK);

  console.log(
    `Offscreen: Processed 3-sec audio chunk. Length: ${chunk.length}`,
  );

  isProcessing = false;

  if (pcmBuffer.length >= SAMPLES_PER_CHUNK) {
    setTimeout(processChunk, 0);
  }
}
