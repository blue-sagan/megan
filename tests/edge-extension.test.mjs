import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const read=relative=>readFile(path.join(root,relative));
test("Edge extension declares a Manifest V3 side panel without broad host permissions",async()=>{const manifest=JSON.parse(await read("edge-extension/manifest.json"));assert.equal(manifest.manifest_version,3);assert.equal(manifest.side_panel.default_path,"sidepanel.html");assert.equal(manifest.action.default_title,"Open Megan AI Side Panel");assert.deepEqual(manifest.permissions,["sidePanel"]);assert.equal(manifest.host_permissions,undefined);});
test("Edge side panel assets and icons exist",async()=>{const manifest=JSON.parse(await read("edge-extension/manifest.json"));for(const file of [manifest.side_panel.default_path,manifest.background.service_worker,"sidepanel.js","sidepanel.css",...Object.values(manifest.icons).map(icon=>"edge-extension/"+icon)]){const full=file.startsWith("edge-extension/")?file:"edge-extension/"+file;const bytes=await read(full);assert.ok(bytes.length>0,full+" is empty");}});
test("Edge side panel uses textContent for user notes and opens the official Megan workspace",async()=>{const js=await readFile(path.join(root,"edge-extension/sidepanel.js"),"utf8");assert.match(js,/textContent\s*=\s*note\.title/);const links=await readFile(path.join(root,"edge-extension/links.js"),"utf8");assert.match(js,/createMeganUrl/);assert.match(links,/https:\/\/megan\.melyqratech\.site/);assert.doesNotMatch(js,/innerHTML\s*=/);});

test("Edge extension icons are valid PNGs with declared dimensions",async()=>{const manifest=JSON.parse(await read("edge-extension/manifest.json"));for(const [size,file] of Object.entries(manifest.icons)){const png=await read("edge-extension/"+file);assert.equal(png.subarray(0,8).toString("hex"),"89504e470d0a1a0a");assert.equal(png.readUInt32BE(16),Number(size));assert.equal(png.readUInt32BE(20),Number(size));}});
