// @ts-check
// Asking the user to allow one tool call (#667: split from src/webmcp.js).
//
// A small dialog of its own (Bootstrap's markup and Modal) asks the user to
// allow one tool call. Only a real click or key press counts: an Allow clicked
// by script (isTrusted false) is ignored. Requests wait their turn. Escape,
// Don't Allow, turning WebMCP off, the agent giving up (its signal), or ten
// minutes passing, all decline. The core says whether WebMCP is still on
// (isOn), and calls declineAll when it is turned off.

import { html } from '../../trusted.js';

const CONFIRM_TIMEOUT = 10 * 60 * 1000;
let queue = Promise.resolve();
const pending = new Set(); // functions that decline the request showing

export function declineAll() { Array.from(pending).forEach(decline => decline()); }

// The arguments, readable and short: long strings (file contents) are cut
export function describeArgs(args) {
  let text;
  try {
    text = JSON.stringify(args, (key, value) => typeof value === 'string' && value.length > 200 ?
      value.slice(0, 200) + '... (' + value.length.toLocaleString() + ' characters)' : value, 2);
  } catch { text = String(args); }
  return text && text.length > 2000 ? text.slice(0, 2000) + '\n...' : text || '{}';
}

let dialog = null;
function confirmDialog() {
  if (dialog && dialog.isConnected) return dialog;
  // (A <dialog>, opened over any other: the last one opened is on top, #490)
  dialog = document.createElement('dialog');
  dialog.id = 'webmcp-confirm';
  dialog.className = 'modal';
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-labelledby', 'webmcp-confirm-title');
  dialog.setAttribute('aria-describedby', 'webmcp-confirm-message');
  dialog.append(html`<div class="modal-dialog" role="document"><div class="modal-content">
    <div class="modal-header"><h2 class="modal-title h5" id="webmcp-confirm-title">Allow an AI agent to do this?</h2></div>
    <div class="modal-body">
    <p>An AI agent using MicrobeTrace Classic through WebMCP wants to run <code id="webmcp-confirm-tool"></code>:</p>
    <p id="webmcp-confirm-message" class="fw-semibold"></p>
    <details><summary>What the agent sent</summary><pre id="webmcp-confirm-args" class="small mb-0"></pre></details>
    <p class="small text-muted mt-3 mb-0">Allow it only if you asked the agent for this. Text inside data files can try to give agents instructions. You can turn agent access off in Settings &gt; AI Agents.</p>
    </div>
    <div class="modal-footer">
    <button type="button" class="btn btn-secondary" id="webmcp-confirm-deny">Don't Allow</button>
    <button type="button" class="btn btn-primary" id="webmcp-confirm-allow">Allow</button>
    </div></div></div>`);
  // (Set on the element, not in a style attribute, which the CSP's style-src refuses, #488)
  Object.assign(dialog.querySelector('#webmcp-confirm-args').style, { whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: '12rem', overflow: 'auto' });
  document.body.appendChild(dialog);
  return dialog;
}

function ask(tool, message, args, signal, isOn) {
  return new Promise(resolve => {
    if (!isOn() || (signal && signal.aborted)) return resolve(false);
    const el = confirmDialog();
    const modal = self.MT.dialog(el, { backdrop: 'static', keyboard: true });
    el.querySelector('#webmcp-confirm-tool').textContent = tool.name;
    el.querySelector('#webmcp-confirm-message').textContent = message;
    el.querySelector('#webmcp-confirm-args').textContent = describeArgs(args);
    const allow = el.querySelector('#webmcp-confirm-allow'), deny = el.querySelector('#webmcp-confirm-deny');
    let done = false;
    const finish = allowed => {
      if (done) return;
      done = true;
      pending.delete(decline);
      clearTimeout(timer);
      allow.removeEventListener('click', onAllow);
      deny.removeEventListener('click', onDeny);
      el.removeEventListener('dialog-hidden', onHidden);
      if (signal) signal.removeEventListener('abort', decline);
      modal.hide();
      resolve(allowed);
    };
    const decline = () => finish(false);
    const onAllow = event => { if (event.isTrusted) finish(true); };
    const onDeny = event => { if (event.isTrusted) finish(false); };
    const onHidden = () => finish(false); // Escape
    const timer = setTimeout(decline, CONFIRM_TIMEOUT);
    pending.add(decline);
    allow.addEventListener('click', onAllow);
    deny.addEventListener('click', onDeny);
    if (signal) signal.addEventListener('abort', decline);
    el.addEventListener('dialog-shown', () => deny.focus(), { once: true }); // the safe choice first
    modal.show();
    // (Listened for once it is open: asked again while the last answer's dialog is still
    // fading out, show() ends that one first, and its dialog-hidden is not this answer)
    el.addEventListener('dialog-hidden', onHidden);
  });
}

// Asks the user, one request at a time. Resolves true if they allowed it; false at once if
// WebMCP is off (isOn() false) by the time the request's turn comes.
export function askUser(tool, message, args, signal, isOn) {
  const answer = queue.then(() => ask(tool, message, args, signal, isOn));
  queue = answer.catch(() => {});
  return answer;
}
