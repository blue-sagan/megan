import test from "node:test";
import assert from "node:assert/strict";
import { decodeScreenshotArtifact, screenshotObjectPath, MAX_SCREENSHOT_BYTES } from "../src/desktop/artifacts.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const JOB_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const jpeg = Buffer.from([0xff, 0xd8, 0x11, 0x22, 0x33, 0xff, 0xd9]);
const dataUrl = "data:image/jpeg;base64," + jpeg.toString("base64");

test("decodes a bounded JPEG screenshot and validates display metadata", () => {
  const result = decodeScreenshotArtifact(
    { type: "image", mime: "image/jpeg", data_url: dataUrl },
    { width: 1280, height: 720, bytes: jpeg.length }
  );
  assert.deepEqual([...result.bytes], [...jpeg]);
  assert.equal(result.mimeType, "image/jpeg");
  assert.equal(result.byteSize, jpeg.length);
  assert.equal(result.width, 1280);
  assert.equal(result.height, 720);
});

test("rejects non-image, unsupported MIME and non-JPEG content", () => {
  assert.throws(() => decodeScreenshotArtifact({ type: "document", mime: "image/jpeg", data_url: dataUrl }, { width: 10, height: 10 }), /screenshot image/i);
  assert.throws(() => decodeScreenshotArtifact({ type: "image", mime: "image/png", data_url: dataUrl }, { width: 10, height: 10 }), /jpeg/i);
  const notJpeg = "data:image/jpeg;base64," + Buffer.from("not an image").toString("base64");
  assert.throws(() => decodeScreenshotArtifact({ type: "image", mime: "image/jpeg", data_url: notJpeg }, { width: 10, height: 10 }), /jpeg signature/i);
});

test("rejects malformed base64, invalid dimensions and oversized screenshots", () => {
  assert.throws(() => decodeScreenshotArtifact({ type: "image", mime: "image/jpeg", data_url: "data:image/jpeg;base64,%%%=" }, { width: 10, height: 10 }), /base64/i);
  assert.throws(() => decodeScreenshotArtifact({ type: "image", mime: "image/jpeg", data_url: dataUrl }, { width: 0, height: 10 }), /dimensions/i);
  const tooLarge = "data:image/jpeg;base64," + "A".repeat(Math.ceil(MAX_SCREENSHOT_BYTES / 3) * 4 + 4);
  assert.throws(() => decodeScreenshotArtifact({ type: "image", mime: "image/jpeg", data_url: tooLarge }, { width: 10, height: 10 }), /too large/i);
});

test("screenshot storage object paths are confined to user and job UUIDs", () => {
  assert.equal(screenshotObjectPath(USER_ID, JOB_ID), USER_ID + "/" + JOB_ID + "/screenshot.jpg");
  assert.throws(() => screenshotObjectPath("../../other", JOB_ID), /invalid/i);
  assert.throws(() => screenshotObjectPath(USER_ID, "../other"), /invalid/i);
});
