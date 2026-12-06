(() => {
  const root = document.querySelector(".megan-hologram-shell");
  const hologram = document.getElementById("megan-hologram");
  const status = document.getElementById("dashboard-core-status");
  if (!root || !hologram) return;

  const states = new Set(["standby", "listening", "thinking", "speaking"]);
  const labels = {
    standby: "Megan hologram standing by",
    listening: "Megan hologram listening",
    thinking: "Megan hologram processing",
    speaking: "Megan hologram speaking"
  };
  const avatarStorageKey = "megan-hologram-avatar";
  const avatarChoices = Array.from(root.querySelectorAll("[data-avatar-choice]"));
  const avatarToggle = document.getElementById("hologram-avatar-toggle");
  const avatarMenu = document.getElementById("hologram-avatar-menu");

  function setState(value) {
    const state = states.has(value) ? value : "standby";
    hologram.dataset.coreState = state;
    hologram.setAttribute("aria-label", labels[state]);
    hologram.classList.toggle("is-speaking", state === "speaking");
    if (status) status.textContent = state.toUpperCase();
  }

  function setAvatar(value, persist = true) {
    const avatar = value === "male" ? "male" : "female";
    hologram.dataset.avatar = avatar;
    avatarChoices.forEach(choice => {
      const selected = choice.dataset.avatarChoice === avatar;
      choice.setAttribute("aria-pressed", String(selected));
    });
    if (persist) {
      try { localStorage.setItem(avatarStorageKey, avatar); } catch {}
    }
    window.dispatchEvent(new CustomEvent("megan:avatar-change", { detail: { avatar } }));
  }

  function closeAvatarMenu() {
    if (!avatarMenu || !avatarToggle) return;
    avatarMenu.hidden = true;
    avatarToggle.setAttribute("aria-expanded", "false");
  }

  if (avatarToggle && avatarMenu) {
    avatarToggle.addEventListener("click", () => {
      const open = avatarMenu.hidden;
      avatarMenu.hidden = !open;
      avatarToggle.setAttribute("aria-expanded", String(open));
    });
    avatarChoices.forEach(choice => {
      choice.addEventListener("click", () => {
        setAvatar(choice.dataset.avatarChoice);
        closeAvatarMenu();
      });
    });
    document.addEventListener("click", event => {
      if (!event.target.closest(".megan-avatar-settings")) closeAvatarMenu();
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") closeAvatarMenu();
    });
  }

  window.addEventListener("megan:voice-state", event => {
    setState(event.detail?.state);
  });

  let savedAvatar = "female";
  try {
    const stored = localStorage.getItem(avatarStorageKey);
    if (stored === "male" || stored === "female") savedAvatar = stored;
  } catch {}
  setAvatar(savedAvatar, false);
  setState("standby");
})();