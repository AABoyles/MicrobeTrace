// @ts-check
// Collapsible sections and dismissable alerts, in place of Bootstrap's Collapse and Alert
// (#565). The markup stays what Bootstrap's CSS and the tests know: a control with
// data-bs-toggle="collapse" and a data-bs-target (or href) naming a `.collapse`
// element, which is open while it has `.show`; the control has `.collapsed` and
// aria-expanded="false" while it is shut. A data-bs-parent names an accordion: opening
// one section shuts its siblings with the same parent. There is no sliding, as the page
// respects reduced motion and nothing relied on the height transition.
// A control with data-bs-dismiss="alert" removes the alert it is in.

/**
 * The element a toggle names, which is a selector in its data-bs-target or its href
 * (views.js renames both with the view's instance suffix)
 * @param {Element} toggle
 * @returns {Element | null}
 */
function targetOf(toggle) {
  const selector = toggle.getAttribute('data-bs-target') || toggle.getAttribute('href');
  if (!selector || selector === '#') return null;
  try {
    return document.querySelector(selector);
  } catch {
    return null;
  }
}

/** Every control that opens or shuts a section, so aria-expanded and .collapsed follow it */
function togglesOf(target) {
  const out = [];
  for (const toggle of document.querySelectorAll('[data-bs-toggle="collapse"]')) {
    if (targetOf(toggle) === target) out.push(toggle);
  }
  return out;
}

/**
 * Opens or shuts a section, and keeps its controls in step
 * @param {Element} target the `.collapse` element
 * @param {boolean} open
 */
export function setCollapse(target, open) {
  // A section that starts out as a plain `.show` (the loading dialog's details) needs
  // `.collapse` to be hidden when it is shut
  target.classList.add('collapse');
  if (open) {
    const parent = target.getAttribute('data-bs-parent');
    if (parent) {
      for (const other of document.querySelectorAll('.collapse.show[data-bs-parent]')) {
        if (other !== target && other.getAttribute('data-bs-parent') === parent) setCollapse(other, false);
      }
    }
  }
  target.classList.toggle('show', open);
  for (const toggle of togglesOf(target)) {
    toggle.classList.toggle('collapsed', !open);
    toggle.setAttribute('aria-expanded', String(open));
  }
  target.dispatchEvent(new CustomEvent(open ? 'collapse-show' : 'collapse-hide', { bubbles: true }));
}

/** Wires the collapse controls and the alerts' close buttons in env.document (once, from index.js); takes MT like every installer, though it needs none of it (#615) */
export function installCollapse(MT, env) {
  const document = env.document;
  document.addEventListener('click', e => {
    const origin = /** @type {Element} */ (e.target);
    if (!origin.closest) return;
    const toggle = origin.closest('[data-bs-toggle="collapse"]');
    if (toggle) {
      // (A link that names its target with href must not navigate)
      if (toggle.tagName === 'A') e.preventDefault();
      const target = targetOf(toggle);
      if (target) setCollapse(target, !target.classList.contains('show'));
      return;
    }
    const dismiss = origin.closest('[data-bs-dismiss="alert"]');
    if (dismiss) {
      const alert = dismiss.closest('.alert');
      if (alert) alert.remove();
    }
  });
}
