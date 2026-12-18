let region;
let sequence = 0;

function getRegion() {
  if (region?.isConnected) return region;
  region = document.createElement('div');
  region.className = 'carnix-toast-region';
  region.setAttribute('aria-label', 'Notifications');
  document.body.append(region);
  return region;
}

/** Show short, accessible feedback for a completed or failed user action. */
export function notify(message, { type = 'success', duration = 3600 } = {}) {
  if (!message || typeof document === 'undefined' || !document.body) return;
  const host = getRegion();
  const toast = document.createElement('div');
  const id = ++sequence;
  toast.className = `carnix-toast carnix-toast-${type}`;
  toast.dataset.toastId = String(id);
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const text = document.createElement('span');
  text.className = 'carnix-toast-text';
  text.textContent = String(message);
  const dismiss = document.createElement('button');
  dismiss.className = 'carnix-toast-dismiss';
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', 'Dismiss notification');
  dismiss.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#close"/></svg>';
  dismiss.addEventListener('click', () => toast.remove(), { once: true });
  toast.append(text, dismiss);
  host.append(toast);
  window.setTimeout(() => toast.remove(), Math.max(1800, duration));
}
