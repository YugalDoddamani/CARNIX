const TOOLTIP_ID = 'carnix-delayed-tooltip';
let wired = false;
let activeTarget = null;
let showTimer = 0;
let hideTimer = 0;

function tooltipText(element) {
  return element?.closest?.('[data-tooltip]')?.dataset.tooltip?.trim() || '';
}

function hide() {
  window.clearTimeout(showTimer);
  window.clearTimeout(hideTimer);
  activeTarget?.removeAttribute('aria-describedby');
  activeTarget = null;
  document.getElementById(TOOLTIP_ID)?.remove();
}

function placeTooltip(target, tip) {
  const rect = target.getBoundingClientRect();
  const margin = 8;
  tip.style.left = `${Math.max(margin, Math.min(rect.left + rect.width / 2, window.innerWidth - margin))}px`;
  tip.style.top = `${Math.min(rect.bottom + 9, window.innerHeight - margin)}px`;
  tip.style.transform = 'translateX(-50%)';
  requestAnimationFrame(() => {
    const tipRect = tip.getBoundingClientRect();
    if (tipRect.right > window.innerWidth - margin) tip.style.left = `${window.innerWidth - margin - tipRect.width / 2}px`;
    if (tipRect.left < margin) tip.style.left = `${margin + tipRect.width / 2}px`;
    if (tipRect.bottom > window.innerHeight - margin) {
      tip.style.top = `${Math.max(margin, rect.top - tipRect.height - 9)}px`;
      tip.classList.add('is-above');
    }
  });
}

function show(target) {
  const text = tooltipText(target);
  if (!text || !target.isConnected) return;
  hide();
  const tip = document.createElement('div');
  tip.id = TOOLTIP_ID;
  tip.className = 'carnix-delayed-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.textContent = text;
  document.body.append(tip);
  activeTarget = target;
  target.setAttribute('aria-describedby', TOOLTIP_ID);
  placeTooltip(target, tip);
}

export function wireDelayedTooltips() {
  if (wired) return;
  wired = true;
  document.addEventListener('pointerover', event => {
    const target = event.target.closest?.('[data-tooltip]');
    if (!target || target.contains(event.relatedTarget)) return;
    window.clearTimeout(hideTimer);
    window.clearTimeout(showTimer);
    showTimer = window.setTimeout(() => show(target), 700);
  });
  document.addEventListener('pointerout', event => {
    const target = event.target.closest?.('[data-tooltip]');
    if (!target || target.contains(event.relatedTarget)) return;
    window.clearTimeout(showTimer);
    hideTimer = window.setTimeout(hide, 100);
  });
  document.addEventListener('focusin', event => {
    const target = event.target.closest?.('[data-tooltip]');
    if (!target) return;
    window.clearTimeout(showTimer);
    showTimer = window.setTimeout(() => show(target), 700);
  });
  document.addEventListener('focusout', event => {
    if (activeTarget === event.target || activeTarget?.contains(event.target)) hideTimer = window.setTimeout(hide, 100);
  });
  window.addEventListener('scroll', () => {
    if (!activeTarget) return;
    const tip = document.getElementById(TOOLTIP_ID);
    if (tip) placeTooltip(activeTarget, tip);
  }, true);
  window.addEventListener('resize', () => {
    if (!activeTarget) return;
    const tip = document.getElementById(TOOLTIP_ID);
    if (tip) placeTooltip(activeTarget, tip);
  });
}
