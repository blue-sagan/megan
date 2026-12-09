export declare function readVoiceReplyPreference(
  userId: string | null | undefined,
  storage?: Pick<Storage, "getItem"> | null
): boolean;

export declare function writeVoiceReplyPreference(
  userId: string | null | undefined,
  enabled: boolean,
  storage?: Pick<Storage, "setItem"> | null
): void;
