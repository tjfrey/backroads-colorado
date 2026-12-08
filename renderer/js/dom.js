// Small DOM helpers. `h()` builds elements without innerHTML so untrusted
// strings (OSM names, GPX contents, user notes) are always inserted as text.

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';
export function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, String(v));
  for (const c of children.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// Static, trusted SVG icon markup (only ever from this file).
const ICON_PATHS = {
  star: 'M10 1.8l2.47 5.2 5.7.68-4.2 3.93 1.1 5.64L10 14.46l-5.07 2.8 1.1-5.65L1.83 7.68l5.7-.68z',
  starOutline: 'M10 1.8l2.47 5.2 5.7.68-4.2 3.93 1.1 5.64L10 14.46l-5.07 2.8 1.1-5.65L1.83 7.68l5.7-.68zm0 3.5L8.5 8.4l-3.42.4 2.52 2.36-.66 3.38L10 12.86l3.05 1.68-.66-3.38 2.52-2.36-3.42-.4z',
  close: 'M5.05 4 10 8.95 14.95 4 16 5.05 11.05 10 16 14.95 14.95 16 10 11.05 5.05 16 4 14.95 8.95 10 4 5.05z',
  zoom: 'M8.5 3a5.5 5.5 0 0 1 4.38 8.83l4.15 4.14-1.06 1.06-4.14-4.15A5.5 5.5 0 1 1 8.5 3Zm.75 2.5h-1.5v2.25H5.5v1.5h2.25v2.25h1.5V9.25h2.25v-1.5H9.25z',
  edit: 'M13.6 2.6a2 2 0 0 1 2.8 0l1 1a2 2 0 0 1 0 2.8l-9.7 9.7-4.2 1.2 1.2-4.2zm-1 3.1L5.5 12.8l-.5 1.7 1.7-.5 7.1-7.1z',
  trash: 'M8 2h4l.5 1.5H16V5H4V3.5h3.5zM5 6.5h10l-.8 10.2a1.5 1.5 0 0 1-1.5 1.3H7.3a1.5 1.5 0 0 1-1.5-1.3zm3 2v7h1.5v-7zm2.5 0v7H12v-7z',
  eye: 'M10 4c4.2 0 7.3 3.1 8.5 6-1.2 2.9-4.3 6-8.5 6S2.7 12.9 1.5 10C2.7 7.1 5.8 4 10 4zm0 2.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zm0 2a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z',
  eyeOff: 'M3.1 2 18 16.9 16.9 18l-2.6-2.6A9 9 0 0 1 10 16.5c-4.2 0-7.3-3.1-8.5-6a10.6 10.6 0 0 1 3.3-4.3L2 3.1zm3.2 5.3A3.5 3.5 0 0 0 11.7 12.7l-1.2-1.2A1.5 1.5 0 0 1 8.5 9.5zM10 3.5c4.2 0 7.3 3.1 8.5 6.5a10 10 0 0 1-2.3 3.4l-2.7-2.7A3.5 3.5 0 0 0 9.3 6.5L7.1 4.3A8.6 8.6 0 0 1 10 3.5z',
  download: 'M10.75 2v9.19l3.22-3.22 1.06 1.06L10 14.06 4.97 9.03l1.06-1.06 3.22 3.22V2zM3 16.5h14V18H3z',
  copy: 'M7 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zm.5 1.5v9h8v-9zM3 6h1.5v10.5h9V18H4a1 1 0 0 1-1-1z',
  tent: 'M10 2.5 11 4l-.8.9L18 17h-3.2L10 9.5 5.2 17H2L9.8 4.9 9 4zM10 12.2 12.8 17H7.2z',
  backpack: 'M8 2h4v2h1.5A2.5 2.5 0 0 1 16 6.5V17a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6.5A2.5 2.5 0 0 1 6.5 4H8zm1.5 0v2h1V2zM6 10v3h8v-3z',
  cabin: 'M10 2 18 9h-2v9H4V9H2zm-2 9v7h4v-7z',
  route: 'M5 2a3 3 0 0 1 1 5.83V10a2 2 0 0 0 2 2h4a3.5 3.5 0 0 1 0 7H6.5v-1.5H12a2 2 0 0 0 0-4H8a3.5 3.5 0 0 1-3.5-3.5V7.83A3 3 0 0 1 5 2zm0 1.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM15 13.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z',
  share: 'M10 1.5l4 4-1.06 1.06-2.19-2.19V12h-1.5V4.37L7.06 6.56 6 5.5zM4 9h3v1.5H5.5v6h9v-6H13V9h3v9H4z',
};

export function icon(name, cls = '') {
  const el = svg('svg', { viewBox: '0 0 20 20', 'aria-hidden': 'true', class: cls });
  el.append(svg('path', { d: ICON_PATHS[name], fill: 'currentColor', 'fill-rule': 'evenodd' }));
  return el;
}

export function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function toast(message, { kind = 'info', action, timeout = 4500 } = {}) {
  const host = document.getElementById('toasts');
  const el = h('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, h('span', {}, message));
  if (action) el.append(h('button', { onclick: () => { action.run(); el.remove(); } }, action.label));
  host.append(el);
  setTimeout(() => el.remove(), timeout);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied to clipboard');
  } catch {
    toast('Could not copy to clipboard', { kind: 'error' });
  }
}
