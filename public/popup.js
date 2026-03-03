document.addEventListener("DOMContentLoaded", async () => {
  const modelSelect = document.getElementById("model-select");

  // Get the initial state from storage and set the UI accordingly
  const { selectedModel } = await chrome.storage.local.get("selectedModel");
  if (selectedModel) {
    modelSelect.value = selectedModel;
  }

  modelSelect.addEventListener("change", async () => {
    const newModel = modelSelect.value;
    await chrome.storage.local.set({ selectedModel: newModel });
  });
});
