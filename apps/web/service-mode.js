(function (root) {
  function getServiceDetail(mode) {
    return mode === "cloudflare"
      ? "Authenticated Cloudflare Worker connected"
      : "Megan's secure cloud service is unavailable";
  }
  root.MeganServiceMode = Object.freeze({ getServiceDetail });
})(window);
