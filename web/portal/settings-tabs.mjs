/** Keep native details and their lazy loaders intact when changing topics. */
export function createSettingsTabs(root, navigate) {
  const list = root?.querySelector?.('.settings-tabs');
  if (!list) return;
  const entries = [...list.querySelectorAll('[role="tab"]')].map(tab => ({
    tab,
    panel: root.ownerDocument.getElementById(tab.getAttribute('aria-controls'))
  }));
  let active;
  function updateScrollHint() {
    list.classList.toggle('has-more', list.scrollWidth - list.clientWidth - list.scrollLeft > 1);
  }
  list.addEventListener('scroll', updateScrollHint, { passive: true });
  new ResizeObserver(updateScrollHint).observe(list);

  function show(topic) {
    const visible = entries.filter(({ tab, panel }) => {
      tab.hidden = !panel.querySelector(':scope > .config-section:not([hidden])');
      return !tab.hidden;
    });
    active = visible.find(({ tab }) => tab.dataset.topic === topic) ?? visible[0];
    list.hidden = !active;
    for (const entry of entries) {
      const selected = entry === active;
      entry.panel.hidden = !selected;
      entry.tab.tabIndex = selected ? 0 : -1;
      entry.tab.setAttribute('aria-selected', String(selected));
      if (selected) {
        for (const section of entry.panel.children) {
          if (!section.hidden && section.id !== 'publication-history') section.open = true;
        }
      }
    }
    if (active && list.scrollWidth > list.clientWidth) {
      const { left, width } = active.tab.getBoundingClientRect();
      list.scrollLeft += left - list.getBoundingClientRect().left + (width - list.clientWidth) / 2;
    }
    updateScrollHint();
  }

  list.addEventListener('click', event => {
    const tab = event.target.closest('[role="tab"]');
    if (tab && tab !== active?.tab) navigate(tab.dataset.topic);
  });
  root.addEventListener('click', event => {
    const summary = event.target.closest('.settings-panel > details.config-section:not(#publication-history) > summary');
    if (summary && !event.target.closest('button, a, input, select, textarea')) {
      event.preventDefault();
    }
  });
  list.addEventListener('keydown', event => {
    const tabs = entries.map(entry => entry.tab).filter(tab => !tab.hidden);
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    const next = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1
    }[event.key];
    if (!Number.isInteger(next)) return;
    event.preventDefault();
    tabs[next].focus({ preventScroll: true });
    navigate(tabs[next].dataset.topic);
  });

  const observer = new MutationObserver(() => {
    if (!root.hidden) show(active?.tab.dataset.topic);
  });
  for (const section of root.querySelectorAll('.config-section')) {
    observer.observe(section, { attributes: true, attributeFilter: ['hidden'] });
  }
  return { show };
}
