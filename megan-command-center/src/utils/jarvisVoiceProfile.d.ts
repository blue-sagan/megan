export type KokoroBritishVoiceId = "bm_george" | "bm_fable" | "bm_daniel" | "bm_lewis";

export declare const DEFAULT_JARVIS_VOICE: KokoroBritishVoiceId;

export declare const KOKORO_VOICE_OPTIONS: readonly Readonly<{
  id: KokoroBritishVoiceId;
  label: string;
}>[];

export declare function normalizeJarvisVoice(value: unknown): KokoroBritishVoiceId;
