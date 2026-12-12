import { itemUnitPriceCents, resolveItemChoice } from './item-options.mjs';

/** Edita uma escolha localmente. Fechar descarta as alterações. */
export function showItemConfiguration({
  item, idPrefix, components, quantity, minQuantity, allItems, initialChoice,
  renderOptions, formatPrice, onApply, restoreFocus
}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'sf-config-dialog';
  dialog.setAttribute('aria-labelledby', `${idPrefix}-configuration-title`);

  const heading = document.createElement('h2');
  heading.id = `${idPrefix}-configuration-title`;
  heading.textContent = item.name || 'Escolher opções';
  heading.tabIndex = -1;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'sf-secondary-button';
  close.textContent = 'Fechar';
  close.addEventListener('click', () => dialog.close());
  const header = document.createElement('header');
  header.className = 'sf-config-head';
  header.append(heading, close);

  const body = document.createElement('div');
  body.className = 'sf-config-body';
  if (components.photo && item.imageUrl) {
    const photo = document.createElement('img');
    photo.className = 'menu-item-photo';
    photo.src = item.imageUrl;
    photo.alt = '';
    photo.width = 640;
    photo.height = 360;
    body.appendChild(photo);
  }
  if (components.description && item.description) {
    const description = document.createElement('p');
    description.className = 'menu-item-description';
    description.textContent = item.description;
    body.appendChild(description);
  }
  const fields = document.createElement('div');
  body.appendChild(fields);

  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'whatsapp-order-button';
  const amount = document.createElement('span');
  amount.setAttribute('role', 'status');
  const footer = document.createElement('footer');
  footer.className = 'sf-config-actions';
  footer.append(amount, action);
  dialog.append(header, body, footer);

  let choice = initialChoice;
  const updateFields = () => {
    const focusedKey = document.activeElement?.dataset?.optionKey;
    fields.replaceChildren();
    renderOptions(fields, {
      choice,
      allItems,
      onChange: (patch) => {
        choice = resolveItemChoice(item, { ...choice, ...patch }, allItems);
        updateFields();
      }
    });
    if (focusedKey) {
      [...fields.querySelectorAll('[data-option-key]')]
        .find((field) => field.dataset.optionKey === focusedKey)?.focus({ preventScroll: true });
    }
    const nextQuantity = quantity || minQuantity;
    amount.textContent = components.price
      ? formatPrice(itemUnitPriceCents(item, choice, allItems) * nextQuantity) : '';
    action.textContent = quantity ? 'Salvar opções' : 'Adicionar ao carrinho';
  };
  dialog.addEventListener('close', () => {
    dialog.remove();
    restoreFocus();
  }, { once: true });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  action.addEventListener('click', () => {
    dialog.close();
    const { sizeId, halfWith, extraId } = choice;
    onApply({ sizeId, halfWith, extraId });
  });
  updateFields();
  document.body.appendChild(dialog);
  dialog.showModal();
  heading.focus();
}
