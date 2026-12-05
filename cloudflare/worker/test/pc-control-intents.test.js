import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePcControlIntent } from "../src/pc-control-intents.js";

test("parses explicit Windows application, website and screenshot requests", () => {
  assert.deepEqual(parsePcControlIntent("Open Microsoft Word"), {
    kind:"launch_app", summary:"Launch Microsoft Word on Windows", details:"Requested from Megan chat.", payload:{app_id:"word"}
  });
  assert.equal(parsePcControlIntent("Open https://example.com").payload.url,"https://example.com");
  assert.equal(parsePcControlIntent("Take a screenshot").kind,"take_screenshot");
});

test("parses bounded Windows file and folder requests", () => {
  assert.deepEqual(parsePcControlIntent("List files in Downloads").payload,{path:"Downloads"});
  assert.deepEqual(parsePcControlIntent("Open Downloads folder").payload,{path:"Downloads"});
  assert.equal(parsePcControlIntent("Read file C:\\Users\\Munyi\\Documents\\notes.txt").kind,"read_file");
  assert.equal(parsePcControlIntent("Create folder Documents\\Reports").payload.path,"Documents\\Reports");
  assert.equal(parsePcControlIntent("Search for invoice in Downloads").kind,"search_files");
});

test("marks destructive PC actions as approval-required and ignores vague questions", () => {
  const deletion=parsePcControlIntent("Delete file C:\\Users\\Munyi\\Documents\\old.txt");
  assert.equal(deletion.kind,"delete_file");
  assert.match(deletion.details,/always requires explicit approval/i);
  const close=parsePcControlIntent("Close window Notepad");
  assert.equal(close.kind,"close_window");
  assert.equal(parsePcControlIntent("What can you do with my PC?"),null);
  assert.equal(parsePcControlIntent("How do I open Notepad?"),null);
  assert.equal(parsePcControlIntent("Do not delete file C:\\Users\\Munyi\\Documents\\old.txt"),null);
  assert.equal(parsePcControlIntent("Send a Slack message to #general"),null);
});

test("parses keyboard, mouse and audio operations", () => {
  assert.deepEqual(parsePcControlIntent("Press Ctrl+C").payload,{keys:["ctrl","c"]});
  assert.deepEqual(parsePcControlIntent("Click at 500, 300 right").payload,{x:500,y:300,button:"right"});
  assert.deepEqual(parsePcControlIntent("Set volume to 35%").payload,{level:35});
  assert.deepEqual(parsePcControlIntent("Scroll down").payload,{delta:-480});
});
