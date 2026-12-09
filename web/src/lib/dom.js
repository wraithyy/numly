// Small DOM helpers shared by components that drive CSS animations imperatively.

export const vibrate = pattern => {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // unsupported
  }
};

/** Re-run a one-shot CSS animation class even if it is already applied. */
export function restartAnimation(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

// Dialogs grow out of the control that opened them and shrink back into it when closed.
// A dialog the app opens by itself (first-visit help, a friend link) just appears.
let lastClick = null;
addEventListener('click', e => (lastClick = { el: e.target.closest?.('button, a, label, summary'), at: e.timeStamp }), true);
const origin = new WeakMap();
const wired = new WeakSet();
const still = () => !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches;
const shown = el => Boolean(el?.isConnected && el.getClientRects().length);

/** Swap `a` for `b` under one shared view-transition-name; `change` makes the swap happen. */
function morph(a, b, change) {
  a.style.viewTransitionName = 'dialog';
  const vt = document.startViewTransition({
    update: () => {
      a.style.viewTransitionName = '';
      b.style.viewTransitionName = 'dialog';
      change();
    },
    types: ['dialog'],
  });
  // A transition started right after this one skips it: the swap still happens, only without the animation.
  vt.ready.catch(() => {});
  vt.finished.finally(() => (b.style.viewTransitionName = ''));
  return vt.updateCallbackDone;
}

function close(dialog, value) {
  const el = origin.get(dialog);
  if (still() || !shown(el)) return dialog.close(value);
  morph(dialog, el, () => dialog.close(value));
}

/** showModal(), morphing from the button just clicked; its Close button and Escape morph back. Resolves once open. */
export function openDialog(dialog) {
  if (dialog.open) return;
  const recent = lastClick && performance.now() - lastClick.at < 1000 ? lastClick.el : null;
  lastClick = null;
  if (!wired.has(dialog)) {
    wired.add(dialog);
    dialog.addEventListener('submit', e => {
      if (e.target.method !== 'dialog' || e.target.closest('dialog') !== dialog) return;
      e.preventDefault();
      close(dialog, e.submitter?.value);
    });
    // Not cancelable when the browser closes it anyway (Escape pressed twice without a click between).
    dialog.addEventListener('cancel', e => {
      if (!e.cancelable) return;
      e.preventDefault();
      close(dialog);
    });
  }
  if (still() || !shown(recent) || dialog.contains(recent)) {
    origin.delete(dialog);
    return dialog.showModal();
  }
  origin.set(dialog, recent);
  return morph(recent, dialog, () => dialog.showModal());
}
