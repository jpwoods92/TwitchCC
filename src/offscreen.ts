import browser from "webextension-polyfill";
import { ExtensionMessage } from "./types";
// @ts-expect-error ignore import error
import TranscriptionWorker from "./transcription.worker.ts?worker";

let transcriptionWorker: Worker | null = null;

function setupTranscriptionWorker() {
  if (transcriptionWorker) {
    return;
  }
  try {
    const w = new TranscriptionWorker() as Worker;
    transcriptionWorker = w;

    w.onmessage = (event: MessageEvent<ExtensionMessage>) => {
      // Relay messages from the worker to the background script
      browser.runtime.sendMessage(event.data);
    };

    w.onerror = (event: ErrorEvent) => {
      console.error("Worker error in offscreen document:", event.message);
    };
  } catch (e) {
    console.error("Failed to create worker in offscreen document:", e);
  }
}

browser.runtime.onMessage.addListener((message: unknown) => {
  const msg = message as ExtensionMessage;
  if (msg.type === "START_TRANSCRIPTION" || msg.type === "audio-chunk") {
    if (!transcriptionWorker) {
      setupTranscriptionWorker();
    }
    transcriptionWorker?.postMessage(msg);
  }
});
