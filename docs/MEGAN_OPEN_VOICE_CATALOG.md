# Megan open-source voice catalog

Megan's dashboard includes 20 curated Kokoro-82M neural voices:

| Voice | Locale | Profile |
|---|---|---|
| Heart | American English | Warm, natural female |
| Bella | American English | Expressive female |
| Nicole | American English | Clear female |
| Kore | American English | Bright female |
| Sarah | American English | Conversational female |
| Aoede | American English | Smooth female |
| Fenrir | American English | Deep male |
| Michael | American English | Natural male |
| Puck | American English | Lively male |
| Onyx | American English | Low male |
| Liam | American English | Relaxed male |
| Echo | American English | Balanced male |
| Emma | British English | Warm female |
| Isabella | British English | Refined female |
| Alice | British English | Clear female |
| George | British English | Classic male |
| Fable | British English | Expressive male |
| Dora | Spanish | Female |
| Siwis | French | Female |
| Omega | Hindi | Male |

The selected voice IDs are defined in `apps/web/voice-core.js`. The voice weights and Kokoro model are Apache-2.0; the browser runtime is `kokoro-js` 1.2.1 (Apache-2.0). Model: [onnx-community/Kokoro-82M-v1.0-ONNX](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX). Runtime: [hexgrad/kokoro](https://github.com/hexgrad/kokoro).

## How it works

- Speech synthesis runs locally in the user's browser/device through WebGPU where available, with WebAssembly fallback.
- The model is downloaded from Hugging Face on first use and cached by the browser runtime. Allow roughly 80–100 MB for the first download; subsequent use reuses cached model files when the browser retains them.
- Generated speech is played locally. Megan does not send reply text to a hosted text-to-speech provider.
- Device-native voices remain available in the same selector. Kiswahili and other unsupported Kokoro languages use an installed device voice instead.
- The model is loaded only when speech is first requested, so the dashboard's initial load remains lightweight.

## Microphone / echo protection

When Megan starts speaking, the application disables the live microphone audio track before synthesis begins, stops and discards the in-progress recorder segment, and keeps capture disabled throughout playback. After playback, it waits 500 ms, re-enables the microphone and starts a fresh recording segment. This prevents Megan's own output from being submitted as a user command. Browser echo cancellation and noise suppression remain enabled as additional safeguards. Stop-speaking and session-stop actions cancel playback and avoid overlapping recorder sessions.

## Privacy and permissions

- The existing Cloudflare Whisper endpoint continues to receive user microphone recordings for speech-to-text.
- Kokoro speech generation runs on the device. It is not a voice-cloning feature and does not copy a real person's voice.
- Voice preferences are stored locally in the current browser/device profile, not in shared account memory.
- The application still requires microphone permission for voice input; typed chat remains available without it.
