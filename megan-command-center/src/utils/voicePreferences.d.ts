import type { KokoroBritishVoiceId } from "./jarvisVoiceProfile.js";

export declare function readVoiceReplyPreference(
  userId: string | null | undefined,
  storage?: Pick<Storage, "getItem"> | null
): boolean;

export declare function writeVoiceReplyPreference(
  userId: string | null | undefined,
  enabled: boolean,
  storage?: Pick<Storage, "setItem"> | null
): void;

export declare function readMicrophonePreference(
  userId: string | null | undefined,
  storage?: Pick<Storage, "getItem"> | null
): boolean;

export declare function writeMicrophonePreference(
  userId: string | null | undefined,
  enabled: boolean,
  storage?: Pick<Storage, "setItem"> | null
): void;

export declare function readJarvisVoicePreference(
  userId: string | null | undefined,
  storage?: Pick<Storage, "getItem"> | null
 ): KokoroBritishVoiceId;

export declare function writeJarvisVoicePreference(
  userId: string | null | undefined,
  voice: KokoroBritishVoiceId,
  storage?: Pick<Storage, "setItem"> | null
): void;
