// src/content.ts

// --- Globals ---
let captionOverlay: HTMLDivElement | null = null;
let textNode: Text | null = null;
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
let workletNode: AudioWorkletNode | null = null;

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
  textNode = document.createTextNode("");
  captionOverlay.appendChild(textNode);

  // Styling...
  Object.assign(captionOverlay.style, {
    position: "absolute",
    bottom: "2%",
    left: "50%",
    transform: "translateX(-50%)",
    width: "auto",
    maxWidth: "80%",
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
  });

  playerContainer.appendChild(captionOverlay);
}

/**
 * Updates the caption text and manages the fade-out timer.
 * @param {string} text - The new transcription text.
 */
function updateCaptionText(text: string) {
  if (!captionOverlay || !textNode) return;

  if (clearCaptionTimer) clearTimeout(clearCaptionTimer);

  textNode.textContent = text;
  captionOverlay.style.opacity = "1";

  clearCaptionTimer = window.setTimeout(() => {
    if (captionOverlay) captionOverlay.style.opacity = "0";
    clearCaptionTimer = null;
  }, 4000);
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
      await chrome.storage.local.get("isCapturing");
    const newStatus = !currentStatus;
    chrome.storage.local.set({ isCapturing: newStatus });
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
  if (!videoElement) {
    console.error("TwitchCC: Video element not found. Cannot start capture.");
    return;
  }
  if (audioContext) {
    console.warn("TwitchCC: Audio capture already in progress.");
    return;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const video = videoElement as any;
  stream = video.captureStream();
  audioContext = new AudioContext({ sampleRate: 48000 });
  source = audioContext.createMediaStreamSource(stream as MediaStream);

  try {
    const workletURL = chrome.runtime.getURL("processor.js");
    await audioContext.audioWorklet.addModule(workletURL);
    workletNode = new AudioWorkletNode(audioContext, "audio-chunk-processor");
  } catch (e) {
    console.error("TwitchCC: Failed to load audio worklet:", e);
    return;
  }

  workletNode.port.onmessage = (event) => {
    if (event.data.type === "audio-data") {
      chrome.runtime.sendMessage({
        type: "audio-chunk",
        payload: event.data.pcmData,
      });
    }
  };

  source.connect(workletNode);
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
  if (source) {
    source.disconnect();
    source = null;
  }
  if (audioContext && audioContext.state !== "closed") {
    audioContext.close();
    audioContext = null;
  }
  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
  }
  videoElement = null;
  isCaptionsActive = false;
  isCapturePending = false;
  chrome.runtime.onMessage.removeListener(handleMessages);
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
function handleMessages(message: { type: string; text?: string }) {
  switch (message.type) {
    case "START_CONTENT_CAPTURE":
      if (videoElement) {
        startContentCapture();
      } else {
        isCapturePending = true;
      }
      break;
    case "TRANSCRIPTION_RESULT":
      if (isCaptionsActive && message.text) {
        if (captionOverlay) {
          updateCaptionText(message.text);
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
  chrome.runtime.onMessage.addListener(handleMessages);
  observeForVideoPlayer();
}

injectFontAwesome();
injectCustomStyles();
createCCButton();

chrome.storage.local.get("isCapturing", ({ isCapturing }) => {
  if (isCapturing) {
    initialize();
  }
  updateButtonState(isCapturing as boolean);
});

chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace === "local" && changes.isCapturing) {
    const { newValue } = changes.isCapturing;
    if (newValue) {
      chrome.runtime.sendMessage({ type: "START_CAPTURE" });
      initialize();
    } else {
      chrome.runtime.sendMessage({ type: "STOP_CAPTURE" });
    }
    updateButtonState(newValue as boolean);
  }
});
