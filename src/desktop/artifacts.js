export const SCREENSHOT_ARTIFACT_BUCKET = "megan-execution-artifacts";
export const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;

const JPEG_DATA_URL_PREFIX = "data:image/jpeg;base64,";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function screenshotObjectPath(userId, jobId, artifactId = null) {
  const owner = String(userId || "");
  const job = String(jobId || "");
  const artifact = artifactId === null ? null : String(artifactId);
  if (!UUID.test(owner) || !UUID.test(job) || (artifact !== null && !UUID.test(artifact))) {
    throw new Error("Invalid screenshot owner or task identifier.");
  }
  return owner + "/" + job + "/" + (artifact ? artifact + ".jpg" : "screenshot.jpg");
}

/**
 * Decode and validate the single JPEG screenshot returned by the enrolled
 * Windows agent. The data URL is treated as untrusted device input.
 */
export function decodeScreenshotArtifact(artifact, evidence = {}) {
  if (!artifact || artifact.type !== "image") {
    throw new Error("A screenshot image is required.");
  }
  if (String(artifact.mime || "").toLowerCase() !== "image/jpeg") {
    throw new Error("Only JPEG screenshots are accepted.");
  }
  const dataUrl = String(artifact.data_url || "");
  if (!dataUrl.startsWith(JPEG_DATA_URL_PREFIX)) {
    throw new Error("The screenshot must be a JPEG base64 data URL.");
  }
  const encoded = dataUrl.slice(JPEG_DATA_URL_PREFIX.length);
  const maximumEncodedLength = Math.ceil(MAX_SCREENSHOT_BYTES / 3) * 4;
  if (!encoded || encoded.length > maximumEncodedLength) {
    throw new Error("The screenshot is empty or too large.");
  }
  if (encoded.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw new Error("The screenshot contains invalid base64 data.");
  }

  let binary;
  try { binary = atob(encoded); }
  catch { throw new Error("The screenshot contains invalid base64 data."); }
  if (!binary.length || binary.length > MAX_SCREENSHOT_BYTES) {
    throw new Error("The screenshot is empty or too large.");
  }
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 ||
      bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) {
    throw new Error("The screenshot does not have a valid JPEG signature.");
  }

  const width = Number(evidence.width);
  const height = Number(evidence.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) ||
      width < 1 || height < 1 || width > 8192 || height > 8192) {
    throw new Error("The screenshot display dimensions are invalid.");
  }
  if (evidence.bytes !== undefined && Number(evidence.bytes) !== bytes.byteLength) {
    throw new Error("The screenshot byte count does not match the uploaded image.");
  }

  return {
    bytes,
    mimeType: "image/jpeg",
    byteSize: bytes.byteLength,
    width,
    height
  };
}
