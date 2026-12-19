import { createMeganUrl } from "./links.js";

const KEY = "megan.edge.notes.v1";
const $ = (id) => document.getElementById(id);

function readNotes() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(value) ? value.slice(0, 100) : [];
  } catch {
    return [];
  }
}

function renderNotes() {
  const container = $("notes");
  container.replaceChildren();
  for (const note of readNotes()) {
    const row = document.createElement("div");
    row.className = "note-row";
    const label = document.createElement("span");
    label.textContent = note.title;
    const edit = document.createElement("button");
    edit.type = "button";
    edit.textContent = "EDIT";
    edit.addEventListener("click", () => {
      $("noteTitle").value = note.title;
      $("noteContent").value = note.content;
      $("noteTitle").dataset.id = note.id;
    });
    row.append(label, edit);
    container.append(row);
  }
}

document.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const actionButton = target.closest("[data-megan-action]");
  if (!actionButton) return;
  try {
    chrome.tabs.create({ url: createMeganUrl(actionButton.dataset.meganAction) });
  } catch {
    $("status").textContent = "That Megan shortcut is unavailable.";
  }
});

$("newNote").addEventListener("click", () => {
  $("noteTitle").value = "";
  $("noteContent").value = "";
  delete $("noteTitle").dataset.id;
  $("noteTitle").focus();
});

$("saveNote").addEventListener("click", () => {
  const title = $("noteTitle").value.trim();
  const content = $("noteContent").value;
  if (!title || !content.trim()) {
    $("status").textContent = "Add a title and content first.";
    return;
  }
  const notes = readNotes();
  const id = $("noteTitle").dataset.id || crypto.randomUUID();
  const previous = notes.find((note) => note.id === id);
  const next = {
    id,
    title,
    content,
    createdAt: previous?.createdAt || Date.now(),
    updatedAt: Date.now()
  };
  const updated = previous
    ? notes.map((note) => note.id === id ? next : note)
    : [next, ...notes].slice(0, 100);
  try {
    localStorage.setItem(KEY, JSON.stringify(updated));
    $("noteTitle").dataset.id = id;
    $("status").textContent = "Saved locally";
    renderNotes();
  } catch {
    $("status").textContent = "Could not save. Browser storage may be full.";
  }
});

renderNotes();
