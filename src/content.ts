// src/content.ts

console.log("Content script injected into Twitch page.");

// --- Types ---
type ContentMessage = {
  target: "offscreen" | "background";
  source: "content-script";
  type: "audio-chunk" | "content-script-ready";
  payload: Float32Array;
};

async function startRecording() {
  console.log("startRecording function called");
  const videoElement = document.querySelector("video");
  if (!videoElement) {
    console.log("No video element found.");
    return;
  }
  videoElement.style.border = "5px solid red";

  // Ensure the video is playing and has audio.
  if (videoElement.paused) {
    console.log("Video is paused. Waiting for it to play.");
    // We could add a listener here to wait for the video to play.
    return;
  }

  // Attempt to unmute the video if it's muted.
  if (videoElement.muted) {
    videoElement.muted = false;
    console.log("Video was muted. Unmuting now.");
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stream = (videoElement as any).captureStream();
  const audioContext = new AudioContext();
  const source = audioContext.createMediaStreamSource(stream);
  console.log("Stream created.");

  try {
    // Load the AudioWorklet processor
    await audioContext.audioWorklet.addModule(
      chrome.runtime.getURL("processor.js"),
    );
    const workletNode = new AudioWorkletNode(
      audioContext,
      "audio-chunk-processor",
    );

    workletNode.port.onmessage = (event) => {
      if (event.data.type === "audio-data") {
        const message: ContentMessage = {
          target: "background",
          source: "content-script",
          type: "audio-chunk",
          payload: event.data.pcmData,
        };
        chrome.runtime.sendMessage(message);
      } else if (event.data.type === "debug") {
        console.log("Debug message from processor:", event.data.message);
      }
    };

    source.connect(workletNode);
    workletNode.connect(audioContext.destination); // Connect to output to keep it processing

    console.log("AudioWorkletProcessor is set up and running.");
  } catch (error) {
    console.error("Error setting up AudioWorkletProcessor:", error);
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "start-recording") {
    startRecording();
  }
});

// Let the background script know that the content script is ready.
chrome.runtime.sendMessage({
  target: "background",
  source: "content-script",
  type: "content-script-ready",
} as ContentMessage);
