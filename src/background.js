// src/background.js
/**
 * Background script for the TwitchCC extension.
 *
 * This script manages the tab capture stream and communicates with the
 * offscreen document. It is designed to prevent a race condition where
 * the stream ID is sent before the offscreen document is ready to listen.
 */

console.log("Background service worker started.");

// Holds the stream ID for the last captured tab.
let capturedStreamId = null;

// A function to setup the offscreen document
async function setupOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL("offscreen.html");
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [offscreenUrl],
  });

  if (existingContexts.length > 0) {
    console.log("Background: Offscreen document already exists.");
    return;
  }

  console.log("Background: Creating offscreen document...");
  await chrome.offscreen.createDocument({
    url: offscreenUrl,
    reasons: ["USER_MEDIA"],
    justification: "To process tab audio with Web Audio API.",
  });
}

// 1. When the user clicks the action icon, get the stream ID and ensure the
//    offscreen document is running.
chrome.action.onClicked.addListener(async (tab) => {
  console.log(`Background: Action clicked for tab: ${tab.id}`);
  try {
    capturedStreamId = await chrome.tabCapture.getMediaStreamId({
      targetTabId: tab.id,
    });
    console.log(`Background: Captured stream ID: ${capturedStreamId}`);
    await setupOffscreenDocument();
  } catch (error) {
    console.error(
      "Background: Error capturing stream or setting up document.",
      error,
    );
    capturedStreamId = null;
  }
});

// 2. Listen for a message from the offscreen document asking for the stream ID.
//    This avoids the race condition of sending the ID before the offscreen
//    document is ready.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.target !== "background") return;

  if (message.type === "request-media-stream") {
    if (capturedStreamId) {
      console.log(
        "Background: Received request, sending stream ID to offscreen.",
      );
      sendResponse({ streamId: capturedStreamId });
    } else {
      console.error(
        "Background: Received request, but no stream ID is available.",
      );
      sendResponse({ streamId: null });
    }
  }
  // Return true to indicate that we will send a response asynchronously.
  // Although in this specific 'if' block the call is synchronous, it's good practice
  // if you ever need to make it async.
  return true;
});
