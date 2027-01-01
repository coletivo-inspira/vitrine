// A posição é calculada depois de compactar. Só alteramos o rascunho no drop.
export function sortHandle(container, row, label, commit) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon-btn sort-grip';
  button.textContent = '⠿';
  button.title = 'Arraste para ordenar ou use as setas do teclado';
  button.setAttribute('aria-label', 'Arrastar ' + label);
  const category = row.classList.contains('category-block');
  const selector = category ? '.category-block' : '.item-block';
  button.addEventListener('keydown', event => {
    if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const down = event.key === 'ArrowDown';
    const rows = [...container.querySelectorAll(selector)];
    const target = rows[rows.indexOf(row) + (down ? 1 : -1)];
    if (target) commit(target, down);
  });
  button.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    event.stopPropagation();
    button.setPointerCapture(event.pointerId);
    const mode = category ? 'sorting-categories' : 'sorting-items';
    let active = false, target, after, frame, point = event;
    const begin = () => {
      if (active) return;
      active = true;
      const top = row.getBoundingClientRect().top;
      container.classList.add(mode);
      row.classList.add('sorting-source');
      row.scrollIntoView({block:'nearest'});
      const diff = row.getBoundingClientRect().top - top;
      if (diff < 0) window.scrollBy(0, diff);
      tick();
    };
    const timer = setTimeout(begin, 250);
    function tick() {
      const {clientX:x, clientY:y} = point;
      const hit = document.elementFromPoint(x, y);
      target?.classList.remove('drop-before','drop-after');
      target = container.contains(hit) ? hit.closest(selector) : null;
      if (!category && !target && container.contains(hit)) {
        target = hit.closest('.category-block');
        const first = target?.querySelector('.item-block');
        if (first && y < first.getBoundingClientRect().top) target = first;
      }
      if (target && target !== row) {
        const rect = target.getBoundingClientRect();
        after = y > rect.top + rect.height / 2;
        target.classList.add(after ? 'drop-after' : 'drop-before');
      }
      if (y < 60 || y > innerHeight - 60) {
        let parent = container;
        while (parent && !(parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY))) parent = parent.parentElement;
        (parent || window).scrollBy(0, y < 60 ? -10 : 10);
      }
      frame = requestAnimationFrame(tick);
    }
    button.onpointermove = e => {
      point = e;
      if (Math.hypot(e.clientX-event.clientX,e.clientY-event.clientY) > 6) begin();
    };
    function finish(e) {
      clearTimeout(timer);
      if (active && e.type === 'pointerup') {
        point = e;
        cancelAnimationFrame(frame);
        tick();
      }
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', escape);
      button.onpointermove = button.onpointerup = button.onlostpointercapture = button.onpointercancel = null;
      container.classList.remove(mode);
      row.classList.remove('sorting-source');
      if (target) target.classList.remove('drop-before','drop-after');
      const moved = Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) > 6;
      if (e.type === 'pointerup' && moved && target && target !== row) commit(target, after);
    }
    function escape(e) { if (e.key === 'Escape') finish(e); }
    document.addEventListener('keydown', escape);
    button.onpointerup = button.onlostpointercapture = button.onpointercancel = finish;
  });
  return button;
}
