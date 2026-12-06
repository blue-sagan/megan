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

  function setState(value) {
    const state = states.has(value) ? value : "standby";
    hologram.dataset.coreState = state;
    hologram.setAttribute("aria-label", labels[state]);
    hologram.classList.toggle("is-speaking", state === "speaking");
    if (status) status.textContent = state.toUpperCase();
  }

  window.addEventListener("megan:voice-state", event => {
    setState(event.detail?.state);
  });

  setState("standby");
})();