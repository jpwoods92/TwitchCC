import {
  pipeline,
  AutomaticSpeechRecognitionPipeline,
  ProgressInfo,
} from "@huggingface/transformers";

// --- UI Elements ---
const fileInput = document.getElementById("audio-file") as HTMLInputElement;
const transcribeBtn = document.getElementById(
  "transcribe-btn",
) as HTMLButtonElement;
const outputEl = document.getElementById("output") as HTMLTextAreaElement;
const statusEl = document.getElementById("status") as HTMLParagraphElement;
const loaderEl = document.getElementById("loader") as HTMLDivElement;
const perfEl = document.getElementById("perf") as HTMLDivElement;

// --- State ---
let recognizer: AutomaticSpeechRecognitionPipeline | null = null;
let isModelLoading = false;

statusEl.textContent = "Awaiting model initialization...";

// --- Model Loading ---
async function initializeRecognizer() {
  if (recognizer) return;
  if (isModelLoading) return;

  isModelLoading = true;
  loaderEl.style.display = "block";
  statusEl.textContent =
    "Loading model weights... (this may take a few minutes)";

  try {
    // Check for WebGPU support
    if (!navigator.gpu) {
      throw new Error(
        "WebGPU not supported on this browser. See console for troubleshooting.",
      );
    }

    const device = "webgpu";
    const model = "Xenova/whisper-tiny.en";

    statusEl.textContent = `Initializing pipeline with ${model} on ${device}...`;
    const startTime = performance.now();

    const asrPipeline = await pipeline("automatic-speech-recognition", model, {
      device: device,
      dtype: "auto", // Use f16 for faster inference
      progress_callback: (progress: ProgressInfo) => {
        switch (progress.status) {
          case "progress": {
            const roundedProgress = Math.round(progress.progress);
            statusEl.textContent = `Loading model: ${progress.file} (${roundedProgress}%)`;
            break;
          }
          case "download": {
            statusEl.textContent = `Downloading model: ${progress.file}`;
            break;
          }
          case "initiate":
            statusEl.textContent = "Initiating model download...";
            break;
        }
      },
    });
    recognizer = asrPipeline as AutomaticSpeechRecognitionPipeline;

    const endTime = performance.now();
    const loadTime = ((endTime - startTime) / 1000).toFixed(2);

    perfEl.innerHTML = `<b>Model Load Time:</b> ${loadTime} seconds`;
    statusEl.textContent = "Model loaded successfully. Ready to transcribe.";
  } catch (error) {
    console.error("Model initialization failed:", error);
    statusEl.textContent =
      "Error: Could not load model. See console for details.";
    if (error instanceof Error && error.message.includes("WebGPU")) {
      console.warn(`TROUBLESHOOTING: To use WebGPU on Linux Chrome/Chromium, try launching the browser from your terminal with the following flags:
\`google-chrome-stable --enable-features=Vulkan,UseSkiaRenderer --use-vulkan=native\`
Ensure your NVIDIA drivers are up to date.`);
    }
  } finally {
    isModelLoading = false;
    loaderEl.style.display = "none";
    transcribeBtn.disabled = !recognizer;
  }
}

// --- Audio Processing & Transcription ---
async function transcribeAudio() {
  if (!fileInput.files || fileInput.files.length === 0) {
    alert("Please select an audio file first.");
    return;
  }
  if (!recognizer) {
    alert("Recognizer not initialized. Please wait.");
    return;
  }

  transcribeBtn.disabled = true;
  loaderEl.style.display = "block";
  statusEl.textContent = "Processing audio file...";

  try {
    const file = fileInput.files[0];
    const arrayBuffer = await file.arrayBuffer();

    // Use the Web Audio API to decode the audio and get it in the expected format
    const audioContext = new AudioContext({
      sampleRate: 16000, // Whisper models expect 16kHz audio
    });
    const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
    const audioData = audioBuffer.getChannelData(0);

    statusEl.textContent = "Running inference...";
    const startTime = performance.now();

    const output = await recognizer(audioData);

    const endTime = performance.now();
    const inferenceTime = ((endTime - startTime) / 1000).toFixed(2);

    if (typeof output === "string") {
      outputEl.value = output;
    } else if (Array.isArray(output)) {
      outputEl.value = output
        .map((chunk) => chunk.text)
        .join(" ")
        .trim();
    } else if (output && typeof output.text === "string") {
      outputEl.value = output.text.trim();
    } else {
      outputEl.value = "[ No transcription result ]";
    }

    perfEl.innerHTML += `<br><b>Inference Time:</b> ${inferenceTime} seconds`;
    statusEl.textContent = "Transcription complete.";
  } catch (error) {
    console.error("Transcription failed:", error);
    statusEl.textContent =
      "Error during transcription. See console for details.";
  } finally {
    loaderEl.style.display = "none";
    transcribeBtn.disabled = false;
  }
}

// --- Event Listeners ---
transcribeBtn.addEventListener("click", transcribeAudio);

// Initialize the model as soon as the script loads
initializeRecognizer();
