import browser from "webextension-polyfill";
import { ExtensionMessage } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const BUILD_TARGET = (import.meta as any).env?.VITE_BUILD_TARGET || "chrome";

// src/content.ts

// --- Globals ---
let captionOverlay: HTMLDivElement | null = null;
let clearCaptionTimer: number | null = null;
let observer: MutationObserver | null = null;
let isCaptionsActive = false;
let isCapturePending = false;
let ccButton: HTMLButtonElement | null = null;

// Audio processing globals
let videoElement: HTMLVideoElement | null = null;
let stream: MediaStream | null = null;
let audioContext: AudioContext | null = null;
let source: MediaStreamAudioSourceNode | null = null;
let highPassFilter: BiquadFilterNode | null = null;
let lowPassFilter: BiquadFilterNode | null = null;
let workletNode: AudioWorkletNode | null = null;
let workletModuleLoaded = false;

// --- Core Functions ---

/**
 * Injects the Font Awesome stylesheet into the document head.
 */
function injectFontAwesome() {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href =
    "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css";
  document.head.appendChild(link);
}

/**
 * Injects custom styles for the button into the document head.
 */
function injectCustomStyles() {
  const style = document.createElement("style");
  style.textContent = `
    .player-button:hover {
      background-color: rgba(255, 255, 255, 0.13) !important;
    }
    #twitchcc-caption-overlay::-webkit-scrollbar {
      display: none;
    }
  `;
  document.head.appendChild(style);
}

/**
 * Creates and injects the caption overlay into the video player's container.
 * @param {HTMLElement} playerContainer - The container of the Twitch video player.
 */
function createCaptionOverlay(playerContainer: HTMLElement) {
  if (captionOverlay) return;

  captionOverlay = document.createElement("div");
  captionOverlay.id = "twitchcc-caption-overlay";

  Object.assign(captionOverlay.style, {
    position: "absolute",
    bottom: "4%",
    left: "50%",
    transform: "translateX(-50%)",
    width: "80%",
    maxHeight: "6em",
    overflowY: "scroll",
    scrollbarWidth: "none",
    padding: "10px 20px",
    backgroundColor: "rgba(0, 0, 0, 0.7)",
    color: "#FFFFFF",
    fontFamily: "Verdana, Geneva, Tahoma, sans-serif",
    fontSize: "18px",
    fontWeight: "bold",
    textAlign: "center",
    borderRadius: "8px",
    zIndex: "9999",
    pointerEvents: "none",
    opacity: "0",
    transition: "opacity 0.3s ease",
    lineHeight: "1.4",
    wordBreak: "break-word",
    boxSizing: "border-box",
  });

  playerContainer.appendChild(captionOverlay);
}

/**
 * Updates the caption text and manages the fade-out timer.
 * @param {string} text - The new transcription text.
 */
function updateCaptionText(text: string) {
  if (!captionOverlay) return;

  // Skip Whisper annotations like (Music), [Applause], (inaudible), etc.
  const trimmed = text.trim();
  if (
    (trimmed.startsWith("(") && trimmed.endsWith(")")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    return;
  }

  // Twitch's React renderer can replace the player container, orphaning the
  // overlay. Re-attach it to the current video parent if it got detached.
  if (!captionOverlay.isConnected) {
    const video = document.querySelector("video");
    if (video?.parentElement) {
      video.parentElement.appendChild(captionOverlay);
    } else {
      return;
    }
  }

  if (clearCaptionTimer) clearTimeout(clearCaptionTimer);

  // Append new text with a space separator
  captionOverlay.textContent += (captionOverlay.textContent ? " " : "") + text;
  captionOverlay.style.opacity = "1";
  // Scroll to the latest text
  captionOverlay.scrollTop = captionOverlay.scrollHeight;

  // After 10 seconds of silence, fade out then wipe the text
  clearCaptionTimer = window.setTimeout(() => {
    if (captionOverlay) {
      captionOverlay.style.opacity = "0";
      window.setTimeout(() => {
        if (captionOverlay) captionOverlay.textContent = "";
      }, 300); // after fade transition
    }
    clearCaptionTimer = null;
  }, 10000);
}

/**
 * Creates the CC button and injects it into the Twitch player controls.
 */
function createCCButton() {
  const controlsParent = document.querySelector(
    ".player-controls__right-control-group",
  );
  if (!controlsParent) {
    // If the controls are not found, retry after a short delay.
    setTimeout(createCCButton, 500);
    return;
  }

  ccButton = document.createElement("button");
  ccButton.classList.add("player-button");

  ccButton.innerHTML = `<i class="fa-regular fa-closed-captioning" style="color:white;"></i>`;
  ccButton.style.fontSize = "24px";
  ccButton.setAttribute("aria-label", "Toggle Closed Captions");
  ccButton.title = "Closed Captions";

  ccButton.style.height = "3rem";
  ccButton.style.borderRadius = "0.4rem";
  ccButton.style.display = "flex";
  ccButton.style.padding = "0.5rem";

  ccButton.addEventListener("click", async () => {
    const { isCapturing: currentStatus } =
      await browser.storage.local.get("isCapturing");
    const newStatus = !currentStatus;
    browser.storage.local.set({ isCapturing: newStatus });
  });

  controlsParent.prepend(ccButton);
  updateButtonState(isCaptionsActive);
}

function updateButtonState(isCapturing: boolean) {
  if (ccButton) {
    const icon = ccButton.querySelector("i");
    if (isCapturing) {
      ccButton.classList.add("player-button--active");
      if (icon) {
        icon.classList.remove("fa-regular");
        icon.classList.add("fa-solid");
      }
    } else {
      ccButton.classList.remove("player-button--active");
      if (icon) {
        icon.classList.remove("fa-solid");
        icon.classList.add("fa-regular");
      }
    }
  }
}

/**
 * Starts capturing audio from the video element and processing it.
 */
async function startContentCapture() {
  if (workletNode) {
    console.warn("TwitchCC: Audio capture already in progress.");
    return;
  }

  // On Firefox, audioContext and source may be kept alive across toggle cycles
  // to preserve the mozCaptureStream playback path. Reuse them if present.
  if (!audioContext) {
    if (!videoElement) {
      console.error("TwitchCC: Video element not found. Cannot start capture.");
      return;
    }

    const video =
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (videoElement as any).wrappedJSObject ?? (videoElement as any);
    const capturedStream: MediaStream | undefined =
      video.captureStream?.() ?? video.mozCaptureStream?.();
    if (!capturedStream) {
      console.error(
        "TwitchCC: captureStream is not supported in this browser.",
      );
      return;
    }
    stream = capturedStream;
    audioContext = new AudioContext({ sampleRate: 48000 });
    source = audioContext.createMediaStreamSource(stream as MediaStream);

    // Resume automatically if the browser suspends the context (e.g. tab focus change).
    audioContext.addEventListener("statechange", () => {
      if (audioContext?.state === "suspended") {
        audioContext.resume().catch(() => {});
      }
    });

    // Firefox's captureStream/mozCaptureStream routes audio away from the
    // speakers into the MediaStream. Reconnect source (unfiltered) to
    // destination to restore playback without affecting the transcription chain.
    if (BUILD_TARGET === "firefox") {
      source.connect(audioContext.destination);
    }
  }

  if (!workletModuleLoaded) {
    try {
      await audioContext.audioWorklet.addModule(
        browser.runtime.getURL("processor.js"),
      );
      workletModuleLoaded = true;
    } catch (e) {
      console.error("TwitchCC: Failed to load audio worklet:", e);
      return;
    }
  }

  workletNode = new AudioWorkletNode(audioContext, "audio-chunk-processor");

  workletNode.port.onmessage = (event) => {
    if (event.data.type === "audio-data") {
      browser.runtime.sendMessage({
        type: "audio-chunk",
        payload: event.data.pcmData,
      });
    }
  };

  // Voice isolation: bandpass to the speech frequency range (80 Hz–8 kHz).
  // Applied before the worklet so Whisper receives cleaner audio.
  highPassFilter = audioContext.createBiquadFilter();
  highPassFilter.type = "highpass";
  highPassFilter.frequency.value = 80;

  lowPassFilter = audioContext.createBiquadFilter();
  lowPassFilter.type = "lowpass";
  lowPassFilter.frequency.value = 8000;

  source!.connect(highPassFilter);
  highPassFilter.connect(lowPassFilter);
  lowPassFilter.connect(workletNode);
}

/**
 * Removes the caption overlay and cleans up all audio resources.
 */
function cleanup() {
  if (observer) {
    observer.disconnect();
    observer = null;
  }
  if (captionOverlay) {
    captionOverlay.remove();
    captionOverlay = null;
  }
  if (clearCaptionTimer) {
    clearTimeout(clearCaptionTimer);
    clearCaptionTimer = null;
  }

  // Stop audio processing
  if (workletNode) {
    workletNode.port.onmessage = null;
    workletNode.disconnect();
    workletNode = null;
  }
  if (lowPassFilter) {
    lowPassFilter.disconnect();
    lowPassFilter = null;
  }
  if (highPassFilter) {
    // On Firefox, source has two connections: highPassFilter (transcription) and
    // destination (playback). Disconnect only the highPassFilter connection so
    // the source → destination playback path stays intact.
    if (BUILD_TARGET === "firefox" && source) {
      source.disconnect(highPassFilter);
    }
    highPassFilter.disconnect();
    highPassFilter = null;
  }

  if (BUILD_TARGET === "firefox") {
    // Keep audioContext, source, and stream alive. mozCaptureStream diverts
    // audio away from the video element's native output; our AudioContext's
    // source → destination connection is the only playback path, so closing
    // it would permanently silence the video.
  } else {
    if (source) {
      source.disconnect();
      source = null;
    }
    if (audioContext && audioContext.state !== "closed") {
      audioContext.close();
      audioContext = null;
    }
    if (stream) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pageStream = (stream as any).wrappedJSObject ?? (stream as any);
      pageStream.getTracks().forEach((track: MediaStreamTrack) => track.stop());
      stream = null;
    }
    workletModuleLoaded = false;
  }
  videoElement = null;
  isCaptionsActive = false;
  isCapturePending = false;
  browser.runtime.onMessage.removeListener(handleMessages);
}

/**
 * Observes the DOM for the appearance of the Twitch video element.
 */
function observeForVideoPlayer() {
  if (videoElement) return;

  observer = new MutationObserver((_mutations, obs) => {
    const video = document.querySelector("video");

    if (video && video.parentElement) {
      videoElement = video;
      createCaptionOverlay(video.parentElement);
      obs.disconnect();
      observer = null;

      // If a capture was requested before the element was ready, start it now.
      if (isCapturePending) {
        startContentCapture();
        isCapturePending = false;
      }
    }
  });

  observer.observe(document.body, { childList: true, subtree: true });
}

// --- Message Handling ---
function handleMessages(message: unknown) {
  const BROWSER_MESSAGE = message as ExtensionMessage;
  switch (BROWSER_MESSAGE.type) {
    case "START_CONTENT_CAPTURE":
      if (videoElement) {
        startContentCapture();
      } else {
        isCapturePending = true;
      }
      break;
    case "TRANSCRIPTION_RESULT":
      if (isCaptionsActive && BROWSER_MESSAGE.text) {
        if (captionOverlay) {
          updateCaptionText(BROWSER_MESSAGE.text);
        }
      }
      break;
    case "STOP_CAPTIONS":
      cleanup();
      break;
  }
}

// --- Initialization ---
function initialize() {
  if (isCaptionsActive) return;

  isCaptionsActive = true;
  browser.runtime.onMessage.addListener(handleMessages);
  observeForVideoPlayer();
}

injectFontAwesome();
injectCustomStyles();
createCCButton();

browser.storage.local.get("isCapturing").then(({ isCapturing }) => {
  if (isCapturing) {
    initialize();
    // Re-send START_CAPTURE so the background re-establishes the worker/offscreen
    // document and learns this tab's ID after a page refresh.
    browser.runtime.sendMessage({ type: "START_CAPTURE" });
  }
  updateButtonState(isCapturing as boolean);
});

browser.storage.onChanged.addListener((changes, namespace) => {
  if (namespace === "local" && changes.isCapturing) {
    const { newValue } = changes.isCapturing;
    if (newValue) {
      browser.runtime.sendMessage({ type: "START_CAPTURE" });
      initialize();
    } else {
      browser.runtime.sendMessage({ type: "STOP_CAPTURE" });
    }
    updateButtonState(newValue as boolean);
  }
});
