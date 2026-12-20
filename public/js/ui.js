// The sprite and icon names are local. API strings are always inserted as text.
export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS(svg.namespaceURI, "use");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", "/icons/ui.svg#" + name);
  svg.append(use);
  return svg;
}

export function focusOn(node, scroll = true) {
  if (!node) return;
  if (!node.matches("a, button, input, textarea, select")) node.tabIndex = -1;
  node.focus({ preventScroll: true });
  if (scroll) node.scrollIntoView({ block: "nearest" });
}

export function action(label, onClick, className = "btn btn-secondary", symbol) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  if (symbol) button.append(icon(symbol));
  button.append(label);
  button.addEventListener("click", onClick);
  return button;
}

export function stateBox(title, message, symbol, actions = [], error = false) {
  const box = document.createElement("div");
  box.className = error ? "state state-error" : "state";
  if (error) box.setAttribute("role", "alert");
  const sign = document.createElement("span");
  sign.className = "state__icon";
  sign.append(icon(symbol));
  const heading = document.createElement("h3");
  heading.textContent = title;
  box.append(sign, heading);
  if (message) {
    const line = document.createElement("p");
    line.textContent = message;
    box.append(line);
  }
  if (actions.length) {
    const row = document.createElement("div");
    row.className = "actions";
    row.append(...actions);
    box.append(row);
  }
  return box;
}
