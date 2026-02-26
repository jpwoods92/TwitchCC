// src/offscreen.js

/**
 * This script runs in the hidden offscreen document.
 * It can use APIs that are not available in service workers,
 * such as DOM manipulation and, in the future, Web Audio or WebGPU.
 */

console.log("Offscreen script loaded.");

/**
 * Listens for messages from other parts of the extension (routed via the background script).
 *
 * @param {object} message - The message object sent.
 */
chrome.runtime.onMessage.addListener((message) => {
  // We only process messages specifically targeted to the 'offscreen' context.
  if (message.target !== "offscreen") {
    return;
  }

  console.log("Offscreen: Received message:", message);

  // Handle the 'ping' message from the content script.
  if (message.type === "ping") {
    console.log("Offscreen: Received 'ping'. Sending 'pong' back.");

    // Send a 'pong' message back to the background script, which will route it.
    chrome.runtime.sendMessage({
      target: "background", // The destination is the background script
      type: "pong",
      data: "Hello back from the offscreen document!",
      tabId: message.tabId, // Pass the tabId along for routing
    });
  }
});
