import browser from "webextension-polyfill";
import { ExtensionMessage } from "./types";
// @ts-expect-error ignore import error
import TranscriptionWorker from "./transcription.worker.ts?worker";

/**
 * Background script for the TwitchCC extension.
 *
 * This script orchestrates the creation of the transcription environment
 * (a Web Worker, either directly or via an offscreen document) and relays
 * messages between the content script and the transcription service.
 */

// --- Global State ---
let captureTabId: number | null = null;
let worker: Worker | null = null; // Hold a reference to the Firefox worker
const DEFAULT_MODEL = "Xenova/whisper-tiny.en";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const BUILD_TARGET = (import.meta as any).env?.VITE_BUILD_TARGET || "chrome";

// --- Transcription Environment Management ---

async function setupTranscriptionEnvironment() {
  if (BUILD_TARGET === "chrome") {
    await setupOffscreenDocument();
  } else {
    setupTranscriptionWorker();
  }
}

async function setupOffscreenDocument() {
  if (await chrome.offscreen.hasDocument()) {
    return;
  }
  await chrome.offscreen.createDocument({
    url: browser.runtime.getURL("offscreen.html"),
    reasons: [chrome.offscreen.Reason.WORKERS],
    justification:
      "The extension needs to run a Web Worker for audio transcription.",
  });
}

function setupTranscriptionWorker() {
  // This function is now only for Firefox
  if (worker) {
    return;
  }

  const w = new TranscriptionWorker() as Worker;
  worker = w;

  // Listen for messages from the worker.
  w.onmessage = (event: MessageEvent<ExtensionMessage>) => {
    handleWorkerMessage(event.data);
  };
}

function handleWorkerMessage(message: ExtensionMessage) {
  switch (message.type) {
    case "TRANSCRIPTION_RESULT":
      if (captureTabId && message.text) {
        browser.tabs.sendMessage(captureTabId, {
          type: "TRANSCRIPTION_RESULT",
          text: message.text,
        });
      }
      break;
    case "WORKER_READY":
    case "TRANSCRIPTION_READY":
      browser.storage.local.get("selectedModel").then(({ selectedModel }) => {
        const message: ExtensionMessage = {
          type: "START_TRANSCRIPTION",
          model: (selectedModel as string) || DEFAULT_MODEL,
        };
        sendMessageToWorker(message);
      });
      break;
  }
}

function sendMessageToWorker(message: ExtensionMessage) {
  if (BUILD_TARGET === "chrome") {
    browser.runtime.sendMessage(message);
  } else {
    // Firefox - direct message to worker
    if (worker) {
      worker.postMessage(message);
    }
  }
}

// --- Tab Audio Capture Logic ---
async function startCapture() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });

  if (!tab || !tab.id || !tab.url || !tab.url.includes("twitch.tv")) {
    console.warn("Not a valid Twitch tab. Cannot start capture.");
    await browser.storage.local.set({ isCapturing: false });
    return;
  }

  captureTabId = tab.id;

  await setupTranscriptionEnvironment();

  // Tell the content script to start its capture process.
  browser.tabs.sendMessage(captureTabId, {
    type: "START_CONTENT_CAPTURE",
  });
}

async function stopCapture() {
  // 1. Terminate the transcription environment
  if (BUILD_TARGET === "chrome") {
    if (await chrome.offscreen.hasDocument()) {
      await chrome.offscreen.closeDocument();
    }
  } else {
    // Terminate the worker in Firefox
    if (worker) {
      worker.terminate();
      worker = null;
    }
  }

  // 2. Notify the content script to stop and remove the UI
  if (captureTabId) {
    browser.tabs
      .sendMessage(captureTabId, { type: "STOP_CAPTIONS" })
      .catch((e) => console.error("Error sending STOP_CAPTIONS:", e));
    captureTabId = null;
  }
}

// --- Message Handling ---
browser.runtime.onMessage.addListener(async (message: unknown) => {
  const BROWSER_MESSAGE = message as ExtensionMessage;

  // Messages from the content script
  if (BROWSER_MESSAGE.type === "START_CAPTURE") {
    await startCapture();
    return;
  }
  if (BROWSER_MESSAGE.type === "STOP_CAPTURE") {
    await stopCapture();
    return;
  }
  if (BROWSER_MESSAGE.type === "audio-chunk") {
    sendMessageToWorker(BROWSER_MESSAGE);
    return;
  }

  // Messages from the offscreen document/worker
  handleWorkerMessage(BROWSER_MESSAGE);
});

// --- Lifecycle Event Listeners ---
browser.runtime.onStartup.addListener(() => {
  browser.storage.local.set({ isCapturing: false });
});

browser.runtime.onInstalled.addListener(() => {
  browser.storage.local.set({ isCapturing: false });
});

// Clean up if the captured tab is closed or navigates away
browser.tabs.onRemoved.addListener((tabId) => {
  if (tabId === captureTabId) {
    stopCapture();
    browser.storage.local.set({ isCapturing: false });
  }
});

browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === captureTabId && changeInfo.url) {
    stopCapture();
    browser.storage.local.set({ isCapturing: false });
  }
});
