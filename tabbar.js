/* Draggable tab bar highlight, based on Framework7 (src/core/components/toolbar/tabbar-highlight.js at 98e6fa4).
The touch handling is Framework7's. The motion is ours: one spring per frame moves the pill, the lens and the cut-out in
the labels together. (CSS transitions drifted apart on iPhone, and jumped when a tap changed their target midway.)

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

const LENS = 0.25; // how much the pill grows, and magnifies, while held

// The pill's position (in tabs: 0 = first) and lift (0 = resting, 1 = held), drawn from these numbers alone.
const createPill = (el) => {
  const pillEl = el.querySelector('.tab-link-highlight');
  const rowEl = el.querySelector('.lens-row');
  const linksEl = el.querySelector('.tab-links');
  const count = rowEl.children.length;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const at = { v: 0, speed: 0, to: 0 };
  const lift = { v: 0, speed: 0, to: 0 };
  let raf = 0;
  let last = 0;
  let placed = false;
  let dragSince = 0; // 0 = not following a finger

  const draw = () => {
    const scale = 1 + LENS * lift.v;
    pillEl.style.transform = `translateX(${at.v * 100}%)`;
    rowEl.style.transform = `translateX(${(-at.v * 100) / count}%)`; // stays over the real labels
    pillEl.style.setProperty('--lift', Math.min(Math.max(lift.v, 0), 1));
    pillEl.style.setProperty('--scale', scale);
    // The real labels are cut away where the lens is, or they would show behind its larger copy.
    const mid = ((at.v + 0.5) / count) * 100;
    const half = `(${50 / count}% - 4px) * ${scale}`;
    linksEl.style.setProperty('--from', `calc(${mid}% - ${half})`);
    linksEl.style.setProperty('--to', `calc(${mid}% + ${half})`);
  };

  const pull = (s, stiffness, damping, dt) => {
    s.speed += ((s.to - s.v) * stiffness - s.speed * damping) * dt;
    s.v += s.speed * dt;
  };
  const resting = (s) => Math.abs(s.to - s.v) < 0.001 && Math.abs(s.speed) < 0.01;

  const step = (now) => {
    // A slow frame (the page redraws on a tap) must not make the pill skip ahead.
    const dt = Math.min(now - last, 24) / 1000;
    last = now;
    // Under a finger the spring tightens over the first moments, so the pill glides to the finger, then sticks to it.
    const grip = dragSince ? Math.min((now - dragSince) / 200, 1) : 0;
    const w = 19 + grip * 46;
    for (let i = 0; i < 6; i += 1) {
      pull(at, w * w, 2 * (0.86 + grip * 0.14) * w, dt / 6);
      pull(lift, 560, 38, dt / 6);
    }
    if (resting(at) && resting(lift) && !dragSince) {
      at.v = at.to; lift.v = lift.to; at.speed = 0; lift.speed = 0;
      raf = 0;
    } else raf = requestAnimationFrame(step);
    draw();
  };
  const run = () => {
    if (calm.matches || !placed) {
      at.v = at.to; lift.v = calm.matches ? 0 : lift.to; at.speed = 0;
      placed = true;
      draw();
    } else if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(step);
    }
  };

  return {
    held: false,
    show(i) { dragSince = 0; at.to = i; run(); },
    follow(u) { dragSince ||= performance.now(); at.to = u; run(); },
    hold(on) { this.held = on; lift.to = on ? 1 : 0; if (!on) dragSince = 0; run(); },
  };
};

export const initTabbarHighlight = (el) => {
  const pill = createPill(el);
  const linkEls = [...el.querySelectorAll('.tab-link')];
  let touched = false;
  let moved = false;
  let startX = 0;
  let rect = null;
  let activeIndex = 0;
  let newActiveIndex = 0;

  const onPointer = (e) => {
    if (e.type === 'touchstart') {
      e.preventDefault(); // iOS keeps its own gestures off the bar, so it doesn't cancel the drag
    }
    if (e.pointerType !== 'touch') return;

    if (e.type === 'pointerdown') {
      if (touched) return;
      touched = true;
      moved = false;
      startX = e.clientX;
      rect = el.getBoundingClientRect();
      activeIndex = linkEls.findIndex((link) => link.classList.contains('tab-link-active'));
      newActiveIndex = Math.min(Math.max(Math.floor(((e.clientX - rect.left) / rect.width) * linkEls.length), 0), linkEls.length - 1);
      pill.hold(true);
      pill.show(newActiveIndex); // a tap goes straight to the tab, not to where in it the finger is
    }
    if (e.type === 'pointermove') {
      if (!touched) return;
      if (Math.abs(e.clientX - startX) > 8) moved = true;
      if (!moved) return;
      const u = Math.min(Math.max(((e.clientX - rect.left) / rect.width) * linkEls.length - 0.5, 0), linkEls.length - 1);
      newActiveIndex = Math.round(u);
      pill.follow(u);
    }
    if (e.type === 'pointerup') {
      if (!touched) return;
      touched = false;
      pill.hold(false);
      pill.show(newActiveIndex);
      // Dragged back to where it started: keep the day or week shown.
      if (activeIndex !== newActiveIndex || !moved) linkEls[newActiveIndex].click();
    }
    if (e.type === 'pointercancel') {
      if (!touched) return;
      touched = false;
      pill.hold(false);
      pill.show(activeIndex);
    }
  };
  el.addEventListener('touchstart', onPointer, { passive: false });
  el.addEventListener('pointerdown', onPointer);
  document.addEventListener('pointermove', onPointer);
  document.addEventListener('pointerup', onPointer);
  document.addEventListener('pointercancel', onPointer);

  // The app shows tab number i now.
  return (i) => { if (!pill.held) pill.show(i); };
};
