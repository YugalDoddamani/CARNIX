let dialogCounter = 0;

function openDialog({
  title,
  message,
  kind = 'alert',
  confirmLabel = 'OK',
  cancelLabel = 'Cancel',
  placeholder = '',
  defaultValue = '',
  danger = false,
}) {
  return new Promise(resolve => {
    const id = `app-dialog-${++dialogCounter}`;
    const dialog = document.createElement('dialog');
    dialog.className = 'app-native-dialog';
    dialog.setAttribute('role', kind === 'confirm' ? 'alertdialog' : 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', `${id}-title`);
    dialog.setAttribute('aria-describedby', `${id}-message`);

    const content = document.createElement('div');
    content.className = 'app-dialog-content';
    const heading = document.createElement('h2');
    heading.id = `${id}-title`;
    heading.textContent = title;
    const body = document.createElement('p');
    body.id = `${id}-message`;
    body.textContent = message;
    content.append(heading, body);

    let input = null;
    if (kind === 'prompt') {
      input = document.createElement('input');
      input.className = 'app-dialog-input';
      input.type = 'text';
      input.value = defaultValue;
      input.placeholder = placeholder;
      input.setAttribute('aria-label', title);
      content.append(input);
    }

    const actions = document.createElement('div');
    actions.className = 'app-dialog-actions';
    if (kind !== 'alert') {
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'btn-ghost';
      cancel.textContent = cancelLabel;
      cancel.addEventListener('click', () => dialog.close());
      actions.append(cancel);
    }
    const confirm = document.createElement('button');
    confirm.type = 'button';
    confirm.className = danger ? 'btn-danger' : 'btn-primary';
    confirm.textContent = confirmLabel;
    confirm.addEventListener('click', () => {
      dialog.dataset.confirmed = 'true';
      if (input) dialog.dataset.value = input.value;
      dialog.close();
    });
    actions.append(confirm);
    content.append(actions);
    dialog.append(content);

    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
    if (input) input.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        confirm.click();
      }
    });
    dialog.addEventListener('close', () => {
      const confirmed = dialog.dataset.confirmed === 'true';
      const value = kind === 'confirm'
        ? confirmed
        : kind === 'prompt'
          ? (confirmed ? dialog.dataset.value : null)
          : undefined;
      dialog.remove();
      resolve(value);
    }, { once: true });

    document.body.append(dialog);
    dialog.showModal();
    (input || (kind === 'confirm' ? actions.querySelector('.btn-ghost') : confirm)).focus();
  });
}

export function showAlert(message, { title = 'Notice', confirmLabel = 'OK' } = {}) {
  return openDialog({ title, message: String(message ?? ''), confirmLabel });
}

export function showConfirm(message, {
  title = 'Please confirm',
  confirmLabel = 'Continue',
  cancelLabel = 'Cancel',
  danger = false,
} = {}) {
  return openDialog({ title, message: String(message ?? ''), kind: 'confirm', confirmLabel, cancelLabel, danger });
}

export function showPrompt(message, {
  title = 'Enter a value',
  confirmLabel = 'Continue',
  cancelLabel = 'Cancel',
  placeholder = '',
  defaultValue = '',
} = {}) {
  return openDialog({ title, message: String(message ?? ''), kind: 'prompt', confirmLabel, cancelLabel, placeholder, defaultValue });
}
