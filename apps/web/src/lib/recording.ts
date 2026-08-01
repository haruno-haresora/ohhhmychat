export type MicrophoneFailure =
  | "secure-context-required"
  | "unsupported"
  | "permission-denied"
  | "device-busy"
  | "unavailable";

export class MicrophoneError extends Error {
  constructor(public readonly reason: MicrophoneFailure, message?: string) {
    super(message ?? reason);
    this.name = "MicrophoneError";
  }
}

export function recordingMimeType(mediaRecorder: typeof MediaRecorder) {
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/ogg;codecs=opus",
    "audio/mp4;codecs=mp4a.40.2",
    "audio/webm",
    "audio/mp4",
  ];
  return candidates.find((candidate) => mediaRecorder.isTypeSupported(candidate)) ?? "";
}

export function recordingExtension(mimeType: string) {
  if (mimeType.includes("ogg")) return "ogg";
  if (mimeType.includes("mp4")) return "m4a";
  return "webm";
}

export async function openMicrophone() {
  if (!window.isSecureContext) {
    throw new MicrophoneError("secure-context-required");
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new MicrophoneError("unsupported");
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") {
      throw new MicrophoneError("permission-denied", error instanceof Error ? error.message : undefined);
    }
    if (name === "NotReadableError" || name === "AbortError") {
      throw new MicrophoneError("device-busy", error instanceof Error ? error.message : undefined);
    }
    throw new MicrophoneError("unavailable", error instanceof Error ? error.message : undefined);
  }
}
