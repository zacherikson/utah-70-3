/* Draggable tab bar highlight from Framework7 (src/core/components/toolbar/tabbar-highlight.js at 98e6fa4).
Changes: no ssr-window import; a tap on the open tab also clicks it (it goes back to today); the pill is a lens
(place, trackHole): it carries its own bright copy of the labels, which grows with the pill.

The MIT License (MIT)

Copyright (c) 2014 Vladimir Kharlampidi

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
*/

// Moves the pill to x (px or %), and its copy of the labels the same distance back, so the copy stays exactly over the
// real labels. Both get the same transition, so they stay together while they move.
const place = (highlightEl, x, unit, timing = '') => {
  const rowEl = highlightEl.querySelector('.lens-row');
  highlightEl.style.transform = `translateX(${x}${unit})`;
  highlightEl.style.transitionTimingFunction = timing;
  if (!rowEl) return; // older cached index.html
  rowEl.style.transform = `translateX(${unit === '%' ? -x / rowEl.children.length : -x}${unit})`;
  rowEl.style.transitionTimingFunction = timing;
  trackHole(highlightEl);
};

// The real labels are cut away where the lens is, or they would show through behind the larger copy.
let holeRaf = 0;
let holeEnd = 0;
const trackHole = (highlightEl) => {
  holeEnd = performance.now() + 500; // longer than the longest transition
  if (holeRaf) return;
  const linksEl = highlightEl.parentElement.querySelector('.tab-links');
  const lensEl = highlightEl.querySelector('.lens');
  const step = () => {
    const pane = linksEl.getBoundingClientRect();
    const lens = lensEl.getBoundingClientRect();
    if (pane.width) {
      linksEl.style.setProperty('--from', `${((lens.left - pane.left) / pane.width) * 100}%`);
      linksEl.style.setProperty('--to', `${((lens.right - pane.left) / pane.width) * 100}%`);
    }
    holeRaf = performance.now() < holeEnd || highlightEl.classList.contains('tab-link-highlight-pressed')
      ? requestAnimationFrame(step) : 0;
  };
  step();
};

// Shows tab number i as the open one.
export const placeHighlight = (highlightEl, i) => place(highlightEl, i * 100, '%');

const startAnimation = (data) => {
  data.raf = requestAnimationFrame(() => {
    if (data.setTransform === null) return;
    const highlightEl = data.highlightEl;
    if (!highlightEl) return;
    place(highlightEl, data.setTransform, 'px', 'ease-out');
    data.setTransform = null;
  });
};

const stopAnimation = (data) => {
  cancelAnimationFrame(data.raf);
};

const setHighlightOnTouch = (data, e) => {
  const { rect, linkEls, highlightEl } = data;
  if (!highlightEl) return;
  const { clientX } = e;
  const highlightWidth = rect.width / linkEls.length;
  const leftOffset = clientX - rect.left - highlightWidth / 2;
  const minLeft = 0;
  const maxLeft = rect.width - highlightWidth;
  const translateX = Math.max(minLeft, Math.min(leftOffset, maxLeft));
  const linkCenters = [...linkEls].map((el, index) => {
    return index * highlightWidth + highlightWidth / 2;
  });

  const closestLinkCenter = linkCenters.reduce((prev, curr) => {
    const highlightCenter = translateX + highlightWidth / 2;
    return Math.abs(curr - highlightCenter) < Math.abs(prev - highlightCenter) ? curr : prev;
  }, linkCenters[0]);
  const closestLinkIndex = linkCenters.indexOf(closestLinkCenter);
  data.newActiveIndex = closestLinkIndex;
  highlightEl.classList.add('tab-link-highlight-pressed');

  data.setTransform = translateX;
  startAnimation(data);
};

const unsetHighlightOnTouch = (data) => {
  cancelAnimationFrame(data.raf);
  data.setTransform = null;
  const { highlightEl } = data;
  if (!highlightEl) return;
  highlightEl.classList.remove('tab-link-highlight-pressed');
  const { activeIndex, newActiveIndex, linkEls, moved } = data;
  if (activeIndex !== newActiveIndex || !moved) {
    linkEls[newActiveIndex].click();
  }
  placeHighlight(highlightEl, newActiveIndex);
};

export const initTabbarHighlight = (el) => {
  if (!el) return;
  if (el.classList.contains('tabbar-scrollable')) {
    return;
  }
  const highlightEl = el.querySelector('.tab-link-highlight');
  const toolbarPaneEl = el.querySelector('.toolbar-pane');
  if (!highlightEl || !toolbarPaneEl) return;
  const data = {
    el,
    highlightEl,
    touched: false,
    moved: false,
    rect: null,
    setTransform: null,
    raf: null,
  };
  el.f7ToolbarHighlightData = data;
  el.f7ToolbarOnPointer = (e) => {
    if (e.type === 'touchstart') {
      e.preventDefault();
    }
    if (e.pointerType !== 'touch') return;
    if (!el) return;

    if (e.type === 'pointerdown') {
      data.linkEls = el.querySelectorAll('.tab-link');
      data.activeIndex = [...data.linkEls].findIndex((link) =>
        link.classList.contains('tab-link-active'),
      );
      data.startX = e.clientX;
      data.moved = false;
      data.rect = toolbarPaneEl.getBoundingClientRect();
      data.touched = true;
      setHighlightOnTouch(data, e);
      startAnimation(data);
    }
    if (e.type === 'pointermove') {
      if (!data.touched) return;
      if (Math.abs(e.clientX - data.startX) > 8) data.moved = true;
      setHighlightOnTouch(data, e);
    }
    if (e.type === 'pointerup') {
      if (!data.touched) return;
      data.touched = false;
      unsetHighlightOnTouch(data);
      stopAnimation(data);
    }
    if (e.type === 'pointercancel') {
      if (!data.touched) return;
      data.touched = false;
      data.moved = false;
      data.setTransform = null;
      stopAnimation(data);
      if (highlightEl) {
        highlightEl.classList.remove('tab-link-highlight-pressed');
        placeHighlight(highlightEl, data.activeIndex);
      }
    }
  };
  el.addEventListener('touchstart', el.f7ToolbarOnPointer, { passive: false });
  el.addEventListener('pointerdown', el.f7ToolbarOnPointer, { passive: false });
  document.addEventListener('pointermove', el.f7ToolbarOnPointer, { passive: false });
  document.addEventListener('pointerup', el.f7ToolbarOnPointer, { passive: false });
  document.addEventListener('pointercancel', el.f7ToolbarOnPointer, { passive: false });
};

export const destroyTabbarHighlight = (el) => {
  if (!el || !el.f7ToolbarOnPointer) return;
  el.removeEventListener('touchstart', el.f7ToolbarOnPointer);
  el.removeEventListener('pointerdown', el.f7ToolbarOnPointer);
  document.removeEventListener('pointermove', el.f7ToolbarOnPointer);
  document.removeEventListener('pointerup', el.f7ToolbarOnPointer);
  document.removeEventListener('pointercancel', el.f7ToolbarOnPointer);
  el.f7ToolbarOnPointer = null;
  el.f7ToolbarHighlightData = null;
};
