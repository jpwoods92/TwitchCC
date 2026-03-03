// src/background.ts
/**
 * Background script for the TwitchCC extension.
 *
 * This script orchestrates the creation of the offscreen document and
 * relays messages between the content script and the offscreen document
 * for transcription.
 */

// --- Global State ---
let captureTabId: number | null = null;
const DEFAULT_MODEL = "Xenova/whisper-tiny";

// --- Offscreen Document Management ---
async function hasOffscreenDocument(): Promise<boolean> {
  const offscreenUrl = chrome.runtime.getURL("offscreen.html");
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [offscreenUrl],
  });
  return existingContexts.length > 0;
}

async function setupOffscreenDocument(): Promise<void> {
  if (await hasOffscreenDocument()) {
    // If it exists, we can assume it's ready or will be soon.
    // The offscreen script will send TRANSCRIPTION_READY when it's initialized.
  } else {
    await chrome.offscreen.createDocument({
      url: chrome.runtime.getURL("offscreen.html"),
      reasons: [chrome.offscreen.Reason.USER_MEDIA],
      justification: "To process tab audio for transcription.",
    });
  }
}

// --- Tab Audio Capture Logic ---
async function startCapture() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab || !tab.id || !tab.url || !tab.url.includes("twitch.tv")) {
    console.warn("Not a valid Twitch tab. Cannot start capture.");
    await chrome.storage.local.set({ isCapturing: false });
    return;
  }

  captureTabId = tab.id;

  // The offscreen document needs to be running before we can process audio.
  await setupOffscreenDocument();

  // Now, tell the content script to start its capture process.
  // The offscreen document will buffer any audio it receives before it's ready.
  chrome.tabs.sendMessage(captureTabId, {
    type: "START_CONTENT_CAPTURE",
  });
}

async function stopCapture() {
  // 1. Close the offscreen document
  if (await hasOffscreenDocument()) {
    await chrome.offscreen.closeDocument();
  }

  // 2. Notify the content script to stop and remove the UI
  if (captureTabId) {
    chrome.tabs
      .sendMessage(captureTabId, { type: "STOP_CAPTIONS" })
      .catch((e) => console.error("Error sending STOP_CAPTIONS:", e));
    captureTabId = null;
  }
}

// --- Message Handling ---
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  switch (message.type) {
    case "START_CAPTURE":
      startCapture().then(() => sendResponse(true));
      return true; // Keep message channel open for async response

    case "STOP_CAPTURE":
      stopCapture().then(() => sendResponse(true));
      return true;

    case "OFFSCREEN_READY":
      chrome.storage.local.get("selectedModel", ({ selectedModel }) => {
        console.log({ selectedModel });
        chrome.runtime.sendMessage({
          type: "START_TRANSCRIPTION",
          model: selectedModel || DEFAULT_MODEL,
        });
      });
      break;

    case "audio-chunk":
      // Forward audio data from content script to the offscreen document
      chrome.runtime
        .sendMessage({
          type: "audio-chunk",
          payload: message.payload,
        })
        .catch((e) => console.error("Error sending audio to offscreen:", e));
      break;

    case "TRANSCRIPTION_RESULT":
      if (captureTabId && message.text) {
        chrome.tabs
          .sendMessage(captureTabId, {
            type: "TRANSCRIPTION_RESULT",
            text: message.text,
          })
          .catch((e) =>
            console.error("Error sending transcription result:", e),
          );
      }
      break;
  }
  return false;
});

// --- Lifecycle Event Listeners ---
chrome.runtime.onStartup.addListener(() => {
  chrome.storage.local.set({ isCapturing: false });
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({ isCapturing: false });
});

// Clean up if the captured tab is closed or navigates away
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === captureTabId) {
    chrome.storage.local.set({ isCapturing: false });
    stopCapture();
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === captureTabId && changeInfo.url) {
    chrome.storage.local.set({ isCapturing: false });
    stopCapture();
  }
});
