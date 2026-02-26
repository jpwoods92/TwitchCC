// src/content.js

/**
 * This script is injected into all Twitch pages as defined in the manifest.
 * Its role is to interact with the web page's DOM and to communicate
 * with the background script.
 */

console.log("Content script injected into Twitch page.");

/**
 * Sends an initial test message to the background script to kick off the process.
 * In a real-world application, this might be triggered by a user clicking a button
 * or another event on the page.
 *
 * The message includes a 'target' to be routed to the offscreen document,
 * and the 'tabId' so the response knows where to come back to.
 */
function sendInitialMessage() {
  console.log("Content Script: Sending initial 'ping' message to background.");
  chrome.runtime.sendMessage({
    target: "background", // The message is for the background script
    type: "init-ping",
    data: "Hello from the Twitch page!",
  });
}

// We can't get the tabId directly in a content script.
// A common workaround is to send a message to the background script
// and have it reply with the sender's tab information.
// But for this pipeline, it's simpler to just listen for the pong.
// The background script will get the tab ID from the `sender` object.

/**
 * Listens for messages sent from other parts of the extension, specifically
 * the 'pong' response coming back from the offscreen document via the background script.
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // We only care about messages targeted to the 'content' script.
  if (message.target !== "content") {
    return;
  }

  if (message.type === "pong") {
    console.log("Content Script: Received pong!", message.data);
    // At this point, the full communication loop is verified:
    // Content -> Background -> Offscreen -> Background -> Content
  }
});

// When the content script is first injected, send the test message.
// A short delay can sometimes help ensure all listeners are set up,
// though it's not strictly necessary here.
setTimeout(sendInitialMessage, 1000);
