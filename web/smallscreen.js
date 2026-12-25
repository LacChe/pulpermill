// The two controls only a narrow screen shows (style.css decides when): the button that opens and closes the header, and the
// picklist that stands in for the card tabs and the chapter tabs. The picklist copies the tabs and presses them, so the tabs stay
// the one place that knows what can be chosen.

export function mountHeaderToggle(toggle, header) {
  toggle.addEventListener("click", () => toggle.setAttribute("aria-expanded", String(header.classList.toggle("open"))));
}

export function mountTabPick(select, { workspace, cards, chapters }) {
  const tabs = () => [...(workspace.dataset.column === "cards" ? cards : chapters).querySelectorAll("button")];
  const draw = () => {
    const nodes = tabs();
    select.hidden = !nodes.length;
    select.replaceChildren(...nodes.map((node, index) => {
      const option = new Option(node.textContent, String(index), false, node.hasAttribute("aria-current"));
      option.disabled = node.disabled;
      return option;
    }));
  };
  select.addEventListener("change", () => tabs()[Number(select.value)].click());
  const watcher = new MutationObserver(draw);
  for (const nav of [cards, chapters]) watcher.observe(nav, { subtree: true, childList: true, characterData: true });
  watcher.observe(workspace, { attributes: true, attributeFilter: ["data-column"] });
  draw();
}
