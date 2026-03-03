document.addEventListener("DOMContentLoaded", async () => {
  const toggle = document.getElementById("caption-toggle");
  const statusDiv = document.getElementById("status");

  // Get the initial state from storage and set the UI accordingly
  const { isCapturing } = await chrome.storage.local.get("isCapturing");
  updateUI(isCapturing);

  // Listen for clicks on the toggle switch
  toggle.addEventListener("change", async () => {
    const { isCapturing: currentStatus } =
      await chrome.storage.local.get("isCapturing");
    const newStatus = !currentStatus;

    if (newStatus) {
      // Send a message to the background script to start capturing
      chrome.runtime.sendMessage({ type: "START_CAPTURE" });
    } else {
      // Send a message to the background script to stop capturing
      chrome.runtime.sendMessage({ type: "STOP_CAPTURE" });
    }

    // Update storage and UI
    await chrome.storage.local.set({ isCapturing: newStatus });
    updateUI(newStatus);
  });

  // Listen for changes in storage from other parts of the extension
  chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace === "local" && changes.isCapturing) {
      updateUI(changes.isCapturing.newValue);
    }
  });

  function updateUI(isCapturing) {
    toggle.checked = isCapturing;
    if (isCapturing) {
      statusDiv.textContent = "Running";
      statusDiv.className = "status-running";
    } else {
      statusDiv.textContent = "Stopped";
      statusDiv.className = "status-stopped";
    }
  }
});
