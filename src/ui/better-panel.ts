/**
 * The „Zkus to lépe“ panel: a message and a few buttons under the status line. Rebuilt only
 * when its content changes, so a redraw (analysis progress, engine ready) never swallows a tap.
 */
import type { BetterAction, BetterView } from '../better-move';

export function renderBetterPanel(container: HTMLElement, view: BetterView | null, onAction: (action: BetterAction) => void): void {
  container.hidden = view === null;
  const signature = view === null ? '' : JSON.stringify([view.message, view.buttons]);
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  if (view === null) {
    container.replaceChildren();
    return;
  }
  const message = document.createElement('p');
  message.className = 'better-msg';
  message.setAttribute('role', 'status');
  message.textContent = view.message;
  const row = document.createElement('div');
  row.className = 'puzzle-row';
  row.append(
    ...view.buttons.map(({ action, label }) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `better-${action}`;
      b.textContent = label;
      b.addEventListener('click', () => onAction(action));
      return b;
    }),
  );
  container.replaceChildren(message, row);
}
