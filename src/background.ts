// src/background.ts
/**
 * Background script for the TwitchCC extension.
 *
 * This script now orchestrates the creation of the offscreen document
 * and relays audio data from the content script to the offscreen script.
 */

// --- Types ---
// A generic message type for all messages sent to the background script
type BackgroundMessage = {
  target: string;
  source: string;
  type: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
};

// Messages that the background script can send to the offscreen script
type OffscreenMessage = {
  target: "offscreen";
  source: "background-script";
  type: "audio-chunk";
  payload: Float32Array[];
};

console.log("Background service worker started.");

// --- Global State ---
let recordingTabId: number | null = null;
let offscreenReady = false;
let contentScriptReady = false;

// --- Offscreen Document Management ---
async function setupOffscreenDocument(): Promise<void> {
  const offscreenUrl = chrome.runtime.getURL("offscreen.html");
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [offscreenUrl],
  });

  if (existingContexts.length > 0) {
    console.log("Background: Offscreen document already exists.");
    offscreenReady = true;
    maybeStartRecording();
    return;
  }

  console.log("Background: Creating offscreen document...");
  await chrome.offscreen.createDocument({
    url: offscreenUrl,
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: "To process tab audio for transcription.",
  });
}

function maybeStartRecording() {
  if (offscreenReady && contentScriptReady && recordingTabId) {
    chrome.tabs.sendMessage(recordingTabId, { type: "start-recording" });
    recordingTabId = null; // Reset the tab ID
  }
}

// --- Message Handling ---
chrome.runtime.onMessage.addListener(
  (
    message: BackgroundMessage,
    _sender: chrome.runtime.MessageSender,
  ): boolean => {
    if (
      message.target !== "background" ||
      message.source === "background-script"
    ) {
      return false;
    }

    switch (message.type) {
      case "audio-chunk":
        if (message.source === "content-script") {
          chrome.runtime.sendMessage({
            target: "offscreen",
            source: "background-script",
            type: "audio-chunk",
            payload: message.payload,
          } as OffscreenMessage);
        }
        break;

      case "TRANSCRIPTION_RESULT":
        if (message.source === "offscreen-script") {
          console.log(
            "%cTwitchCC Transcription:",
            "color: #ff00ff; font-weight: bold;",
            message.text,
          );
        }
        break;

      case "TRANSCRIPTION_READY":
        if (message.source === "offscreen-script") {
          console.log("Background: Offscreen document is ready.");
          offscreenReady = true;
          maybeStartRecording();
        }
        break;

      case "content-script-ready":
        if (message.source === "content-script") {
          console.log("Background: Content script is ready.");
          contentScriptReady = true;
          maybeStartRecording();
        }
        break;
    }

    return false; // No asynchronous response is sent.
  },
);

// Listen for when the user clicks the extension icon
chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id && tab.url && tab.url.includes("twitch.tv")) {
    recordingTabId = tab.id;
    await setupOffscreenDocument();
    // The message to start recording will be sent when both the offscreen
    // document and the content script are ready.
  }
});
