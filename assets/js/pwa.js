const installButton = document.getElementById("install-app");
let installPrompt = null;
let helpDialog;

const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  window.navigator.standalone === true;

const isAppleMobile = () =>
  /iPhone|iPad|iPod/i.test(window.navigator.userAgent) ||
  (window.navigator.platform === "MacIntel" &&
    window.navigator.maxTouchPoints > 1);

function ensureHelpDialog() {
  if (helpDialog) return helpDialog;
  helpDialog = document.createElement("dialog");
  helpDialog.className = "install-dialog";
  helpDialog.setAttribute("aria-labelledby", "install-dialog-title");
  helpDialog.innerHTML = `
    <div class="install-dialog-head">
      <div class="install-app-mark" aria-hidden="true"><img src="/assets/logo.webp" alt="" /></div>
      <button class="install-dialog-close" type="button" aria-label="Close install instructions"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#close"/></svg></button>
    </div>
    <span class="install-kicker">CARNIX · LAB WORKSPACE</span>
    <h2 id="install-dialog-title">Keep your lab close.</h2>
    <p class="install-dialog-lede">Add CARNIX to your home screen for a direct, app-like shortcut.</p>
    <ol class="install-steps"></ol>
    <p class="install-online-note">An internet connection is still required to sign in and load your live lab data.</p>
    <button class="btn-primary install-dialog-done" type="button">Got it</button>
  `;
  document.body.append(helpDialog);
  helpDialog
    .querySelectorAll(".install-dialog-close, .install-dialog-done")
    .forEach((button) => {
      button.addEventListener("click", () => helpDialog.close());
    });
  helpDialog.addEventListener("click", (event) => {
    if (event.target === helpDialog) helpDialog.close();
  });
  return helpDialog;
}

function showManualInstructions() {
  const dialog = ensureHelpDialog();
  const list = dialog.querySelector(".install-steps");
  if (isAppleMobile()) {
    const isSafari =
      /Safari/i.test(window.navigator.userAgent) &&
      !/CriOS|FxiOS|EdgiOS/i.test(window.navigator.userAgent);
    list.innerHTML = isSafari
      ? '<li>Tap the <strong>Share</strong> button <span class="install-share-glyph" aria-label="Share">↑</span> in Safari.</li><li>Scroll the share sheet and choose <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong> to save the CARNIX shortcut.</li>'
      : "<li>Open this page in <strong>Safari</strong>.</li><li>Tap <strong>Share</strong>, then choose <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong> to save the CARNIX shortcut.</li>";
  } else if (/Android/i.test(window.navigator.userAgent)) {
    list.innerHTML =
      "<li>Open the browser menu <strong>⋮</strong>.</li><li>Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li><li>Confirm to add CARNIX to your launcher.</li>";
  } else {
    list.innerHTML =
      "<li>Open your browser menu or address-bar install icon.</li><li>Choose <strong>Install CARNIX</strong> or <strong>Create shortcut</strong>.</li><li>Confirm to add the workspace to your device.</li>";
  }
  dialog.showModal();
}

if (installButton) {
  if (isStandalone()) installButton.hidden = true;

  installButton.addEventListener("click", async () => {
    if (isStandalone()) return;
    if (installPrompt) {
      const promptEvent = installPrompt;
      installPrompt = null;
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice?.outcome === "accepted") installButton.hidden = true;
      return;
    }
    showManualInstructions();
  });

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installPrompt = event;
  });

  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    installButton.hidden = true;
    helpDialog?.close();
  });
}

if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker
    .register("/sw.js?v=20261216-delivery-push", { scope: "/" })
    .catch(() => {
      // Add to Home Screen instructions remain available even if SW registration
      // is unavailable on this browser or blocked by a local development origin.
    });
}
