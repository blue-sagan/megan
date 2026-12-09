(() => {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.getRegistration("/")
    .then((registration) => registration ? registration.update() : undefined)
    .catch(() => {});
})();
