import test from "node:test";
import assert from "node:assert/strict";
import { normalizeNote, readNotes, sortNotes, writeNotes } from "../megan-command-center/src/utils/notesStore.js";
function memoryStorage(initial={}) { const values=new Map(Object.entries(initial)); return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),values}; }
test("notes require a title and non-empty content",()=>{assert.throws(()=>normalizeNote({title:"",content:"hello"}),/title/i);assert.throws(()=>normalizeNote({title:"Idea",content:"  "}),/content/i);});
test("note normalization trims titles and bounds content",()=>{const note=normalizeNote({title:"  Plan  ",content:"x".repeat(51000)},42);assert.equal(note.title,"Plan");assert.equal(note.content.length,50000);assert.equal(note.createdAt,42);assert.equal(note.updatedAt,42);});
test("notes sort pinned first and then newest first",()=>{const sorted=sortNotes([{id:"old",updatedAt:1},{id:"pin",pinned:true,updatedAt:0},{id:"new",updatedAt:9}]);assert.deepEqual(sorted.map(note=>note.id),["pin","new","old"]);});
test("notes persist in an account-scoped storage key and can be read back",()=>{const storage=memoryStorage();const note=normalizeNote({id:"n1",title:"Meeting",content:"Agenda"},10);writeNotes(storage,"megan.notes.v1.user-a",[note]);assert.equal(readNotes(storage,"megan.notes.v1.user-a")[0].content,"Agenda");assert.deepEqual(readNotes(storage,"megan.notes.v1.user-b"),[]);});
test("corrupt note storage safely returns an empty list",()=>{const storage=memoryStorage({notes:"{bad json"});assert.deepEqual(readNotes(storage,"notes"),[]);});
test("note storage enforces the maximum note count",()=>{const storage=memoryStorage();const notes=Array.from({length:101},(_,i)=>({id:String(i),title:"n",content:"c"}));assert.throws(()=>writeNotes(storage,"notes",notes),/up to 100 notes/i);});
