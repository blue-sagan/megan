(function (root) {
  function getServiceDetail(mode) {
    return mode === "cloudflare"
      ? "Cloudflare Worker connected"
      : "Local approval engine connected";
  }

  function appApprovalMessage(mode) {
    return mode === "cloudflare"
      ? "Approved. The cloud Windows companion is not connected yet, so no app was launched."
      : "Approved. The Windows companion may now launch the selected app.";
  }

  root.MelyqraServiceMode = Object.freeze({
    getServiceDetail,
    appApprovalMessage
  });
})(window);
