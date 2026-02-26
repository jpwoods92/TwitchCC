// src/background.js

/**
 * The background script is the extension's central nervous system.
 * It manages the lifecycle of the offscreen document and acts as a router
 * for messages between different parts of the extension.
 *
 * It cannot directly interact with the DOM of web pages.
 */

console.log("Background service worker started.");

/**
 * A helper function to create the offscreen document if one doesn't already exist.
 * This is async because `chrome.offscreen.createDocument` is a promise.
 */
async function createOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL("offscreen.html");

  // Check if an offscreen document is already active.
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [offscreenUrl],
  });

  if (existingContexts.length > 0) {
    console.log("Background: Offscreen document already exists.");
    return;
  }

  // Create an offscreen document.
  // The 'reasons' parameter is required and explains why the offscreen document is needed.
  // 'USER_MEDIA' is chosen here as we will eventually need to capture audio.
  console.log("Background: Creating offscreen document...");
  await chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["USER_MEDIA"],
    justification: "To process audio from Twitch streams using WebGPU.",
  });
  console.log("Background: Offscreen document created successfully.");
}

/**
 * The main message handler for the extension.
 * It receives messages from the content script and the offscreen document.
 *
 * @param {object} message - The message object sent.
 * @param {chrome.runtime.MessageSender} sender - Info about the script that sent the message.
 * @param {function} sendResponse - A function to send a one-time response.
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // This listener is the central router. It only handles messages targeted
  // explicitly to the 'background' script to prevent loops.
  if (message.target !== "background") {
    return;
  }

  console.log("Background: Received targeted message:", message);

  // Handle the initial ping from the content script
  if (message.type === "init-ping") {
    // A content script has started and wants to connect to the offscreen document.
    (async () => {
      await createOffscreenDocument();

      // Forward a 'ping' message to the offscreen document,
      // adding the sender's tab ID so the response can be routed back.
      console.log("Background: Forwarding 'ping' to offscreen document.");
      chrome.runtime.sendMessage({
        target: "offscreen",
        type: "ping",
        data: message.data,
        tabId: sender.tab.id,
      });
    })();
    return; // No synchronous response
  }

  // Handle the pong from the offscreen document
  if (message.type === "pong") {
    // The offscreen document has responded.
    // Forward the 'pong' back to the correct content script.
    if (message.tabId) {
      console.log(
        `Background: Forwarding 'pong' to content script in tab ${message.tabId}.`,
      );
      chrome.tabs.sendMessage(message.tabId, {
        target: "content",
        type: "pong",
        data: message.data,
      });
    } else {
      console.error(
        "Background: Received 'pong' from offscreen document without a tabId.",
      );
    }
    return; // No synchronous response
  }
});
