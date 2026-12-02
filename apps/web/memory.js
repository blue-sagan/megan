const memoryForm = document.getElementById('memory-form');
const memoryList = document.getElementById('memory-list');
const memoryCount = document.getElementById('memory-count');
const memorySave = document.getElementById('memory-save');

async function memoryRequest(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.detail || 'Memory request failed.');
  }

  return data;
}

function showMemoryMessage(message, isError = false) {
  const notice = document.createElement('p');
  notice.className = isError ? 'memory-error' : 'memory-notice';
  notice.textContent = message;
  memoryList.prepend(notice);
}

function renderMemories(memories) {
  memoryList.replaceChildren();
  memoryCount.textContent = `${memories.length} saved`;

  if (!memories.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';

    const heading = document.createElement('strong');
    heading.textContent = 'No saved memories yet';

    const description = document.createElement('p');
    description.textContent = 'Add a preference or useful fact above.';

    empty.append(heading, description);
    memoryList.append(empty);
    return;
  }

  memories.forEach(memory => {
    const item = document.createElement('article');
    item.className = 'memory-item';

    const details = document.createElement('div');
    details.className = 'memory-details';

    const category = document.createElement('span');
    category.className = 'memory-category';
    category.textContent = memory.category;

    const content = document.createElement('p');
    content.textContent = memory.content;

    const date = document.createElement('small');
    date.textContent = new Date(memory.created_at).toLocaleString();

    details.append(category, content, date);

    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'secondary-button memory-delete';
    deleteButton.textContent = 'Delete';

    deleteButton.addEventListener('click', async () => {
      if (!window.confirm('Delete this saved memory?')) return;

      deleteButton.disabled = true;

      try {
        await memoryRequest(
          `/api/memories/${encodeURIComponent(memory.id)}`,
          { method: 'DELETE' }
        );
        await loadMemories();
      } catch (error) {
        showMemoryMessage(error.message, true);
        deleteButton.disabled = false;
      }
    });

    item.append(details, deleteButton);
    memoryList.append(item);
  });
}

async function loadMemories() {
  try {
    const memories = await memoryRequest('/api/memories');
    renderMemories(memories);
  } catch (error) {
    memoryList.replaceChildren();
    showMemoryMessage(error.message, true);
  }
}

memoryForm.addEventListener('submit', async event => {
  event.preventDefault();

  const category = document.getElementById('memory-category').value.trim();
  const content = document.getElementById('memory-content').value.trim();

  if (!category || !content) return;

  memorySave.disabled = true;
  memorySave.textContent = 'Saving...';

  try {
    await memoryRequest('/api/memories', {
      method: 'POST',
      body: JSON.stringify({ category, content })
    });

    memoryForm.reset();
    await loadMemories();
    showMemoryMessage('Memory saved successfully.');
  } catch (error) {
    showMemoryMessage(error.message, true);
  } finally {
    memorySave.disabled = false;
    memorySave.textContent = 'Save memory';
  }
});

loadMemories();