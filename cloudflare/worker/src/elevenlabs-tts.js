export const ARCHER_VOICE_ID = "Fahco4VZzobUeiPqni1S";
export const MEGAN_DEFAULT_VOICE_ID = "wiF43F1vngB3iRFsbWhJ";
export const APPROVED_ELEVENLABS_VOICES = Object.freeze({
  "wiF43F1vngB3iRFsbWhJ": "Nathaniel - Natural, Stylish Assistant",
  "sIivXWc5MTlPIP3kJXhg": "Hayes M - Calm British AI Customer Care",
  "KLON7Nwan8mJxpF2R8Yw": "Frederick Surrey Conversational",
  "P6bTNc9ZMZitpFPNJFbo": "Cedric M - Slow Burn, Expressive Conversational Voice",
  "Fahco4VZzobUeiPqni1S": "Archer",
  "VsQmyFHffusQDewmHB5v": "Edward Sterling",
  "s87qk6FXMZ7DioZFB0a8": "Alden"
});
export const MAX_SPEECH_TEXT_LENGTH = 4000;

export async function synthesizeSpeech({ text, voiceId = MEGAN_DEFAULT_VOICE_ID, apiKey, fetchImpl = fetch }) {
  if (!Object.hasOwn(APPROVED_ELEVENLABS_VOICES, voiceId)) {
    throw Object.assign(new Error("That ElevenLabs voice is not approved for Megan."), { status: 400 });
  }
  const input = typeof text === "string" ? text.trim() : "";
  if (!input) throw Object.assign(new Error("Speech text is required."), { status: 422 });
  if (input.length > MAX_SPEECH_TEXT_LENGTH) {
    throw Object.assign(new Error("Speech text is too long. Split it into shorter phrases."), { status: 413 });
  }
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw Object.assign(new Error("ElevenLabs speech is not configured. Megan will use the local voice fallback."), { status: 503 });
  }

  let upstream;
  try {
    upstream = await fetchImpl(
      "https://api.elevenlabs.io/v1/text-to-speech/" + voiceId + "?output_format=mp3_44100_128",
      {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json",
          "Accept": "audio/mpeg"
        },
        body: JSON.stringify({
          text: input,
          model_id: "eleven_multilingual_v2",
          voice_settings: {
            stability: 0.55,
            similarity_boost: 0.8,
            style: 0.2,
            use_speaker_boost: true
          }
        })
      }
    );
  } catch {
    throw Object.assign(new Error("ElevenLabs could not be reached. Megan will use the local voice fallback."), { status: 502 });
  }

  if (!upstream.ok) {
    const status = upstream.status === 401 || upstream.status === 403 ? 503 : 502;
    throw Object.assign(new Error("ElevenLabs speech generation failed. Megan will use the local voice fallback."), { status });
  }
  const contentType = upstream.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("audio/")) {
    throw Object.assign(new Error("ElevenLabs returned an invalid audio response."), { status: 502 });
  }
  const audio = await upstream.arrayBuffer();
  if (!audio.byteLength || audio.byteLength > 8 * 1024 * 1024) {
    throw Object.assign(new Error("ElevenLabs returned empty or oversized audio."), { status: 502 });
  }
  return new Response(audio, {
    status: 200,
    headers: {
      "Content-Type": "audio/mpeg",
      "Content-Length": String(audio.byteLength),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

export async function synthesizeArcherSpeech(options) { return synthesizeSpeech({ ...options, voiceId: ARCHER_VOICE_ID }); }

export async function checkElevenLabsConnection({ apiKey, fetchImpl = fetch }) {
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    return { configured: false, connected: false, message: "ElevenLabs API key is missing from Cloudflare Worker secrets." };
  }
  try {
    const response = await fetchImpl("https://api.elevenlabs.io/v1/user", {
      method: "GET",
      headers: { "xi-api-key": apiKey, "Accept": "application/json" }
    });
    if (response.ok) {
      return { configured: true, connected: true, message: "ElevenLabs connection is ready." };
    }
    if (response.status === 401 || response.status === 403) {
      return { configured: true, connected: false, message: "ElevenLabs rejected the API key. Check that the key is active and has text-to-speech access." };
    }
    if (response.status === 429) {
      return { configured: true, connected: false, message: "ElevenLabs rate limit reached. Try the connection test again shortly." };
    }
    return { configured: true, connected: false, message: "ElevenLabs connection check failed (HTTP " + response.status + ")." };
  } catch {
    return { configured: true, connected: false, message: "Could not reach ElevenLabs. Check the provider status and try again." };
  }
}
