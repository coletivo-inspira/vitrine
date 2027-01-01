export const ITEM_TYPES = Object.freeze([
  Object.freeze({
    mode: 'fixed',
    icon: '#icon-tag',
    title: 'Item à venda',
    selectLabel: 'Item à venda (preço fixo)',
    description: 'Preço fixo na vitrine'
  }),
  Object.freeze({
    mode: 'offer',
    icon: '#icon-gavel',
    title: 'Item de lance',
    selectLabel: 'Item de lance',
    description: 'Visitante propõe o valor'
  }),
  Object.freeze({
    mode: 'donation',
    icon: '#icon-heart-hand',
    title: 'Doação',
    selectLabel: 'Doação',
    description: 'Sem custo, com condições opcionais'
  }),
  Object.freeze({
    mode: 'trade',
    icon: '#icon-arrows-swap',
    title: 'Troca',
    selectLabel: 'Troca',
    description: 'Combinar troca pelo WhatsApp'
  }),
  Object.freeze({
    mode: 'quota',
    icon: '#icon-users-quota',
    title: 'Cotas de apoio',
    selectLabel: 'Cotas de apoio (sem sorteio)',
    description: 'Meta dividida em partes iguais, sem sorteio'
  })
]);

export function createItemTypeChoiceGrid(onSelect) {
  const grid = document.createElement('div');
  grid.className = 'item-type-grid';
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Opções de tipo de item');

  const buttons = ITEM_TYPES.map((type) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dropdown-item toolbar-mode-option item-type-choice';
    button.setAttribute('data-price-mode', type.mode);

    const row = document.createElement('span');
    row.className = 'toolbar-mode-row';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('class', 'toolbar-mode-icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', type.icon);
    svg.appendChild(use);

    const title = document.createElement('strong');
    title.textContent = type.title;
    row.append(svg, title);

    const description = document.createElement('span');
    description.textContent = type.description;

    button.append(row, description);
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      onSelect(type.mode);
    });
    return button;
  });

  grid.addEventListener('keydown', (event) => {
    const index = buttons.indexOf(document.activeElement);
    if (index < 0) return;
    let next = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      next = (index + 1) % buttons.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      next = (index - 1 + buttons.length) % buttons.length;
    }
    if (next >= 0) {
      event.preventDefault();
      buttons[next].focus();
    }
  });

  grid.append(...buttons);
  return grid;
}
