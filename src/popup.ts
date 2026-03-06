import "./popup.css";
import browser from "webextension-polyfill";

document.addEventListener("DOMContentLoaded", async () => {
  const modelSelect = document.getElementById(
    "model-select",
  ) as HTMLSelectElement;

  // Get the initial state from storage and set the UI accordingly
  const { selectedModel } = await browser.storage.local.get("selectedModel");
  if (selectedModel) {
    modelSelect.value = selectedModel as string;
  }

  modelSelect.addEventListener("change", async () => {
    const newModel = modelSelect.value;
    await browser.storage.local.set({ selectedModel: newModel });
  });
});
