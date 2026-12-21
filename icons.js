// Inline SVG icons, 24×24 grid, stroked with currentColor (styled via `.ic` in styles.css).
const svg = (body) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  swim: svg(`<circle cx="17.5" cy="6.5" r="2"/><path d="M3.5 12.5 8 9l3.5 2.5L15 10"/>
    <path d="M2 17c1.7 0 2.5-1.3 3.3-1.3s1.6 1.3 3.4 1.3 2.5-1.3 3.3-1.3 1.6 1.3 3.3 1.3 2.5-1.3 3.4-1.3 1.6 1.3 3.3 1.3"/>`),
  bike: svg(`<circle cx="5.5" cy="16.5" r="3.5"/><circle cx="18.5" cy="16.5" r="3.5"/>
    <path d="M5.5 16.5H11L9 9h7l2.5 7.5M9 9l2 7.5M16 9l-1-3h2.5M7.5 7h3"/>`),
  run: svg(`<circle cx="15.5" cy="4.5" r="2"/><path d="M7 10.5 10 8h3.5l2.5 3.5h3M13.5 8 11 14l3.5 2.5-1 4.5M11 14l-2.5 3.5H5"/>`),
  strength: svg(`<path d="M6.5 7v10M17.5 7v10M3.5 10v4M20.5 10v4M6.5 12h11"/>`),
  brick: svg(`<circle cx="7" cy="12" r="4.5"/><circle cx="7" cy="12" r=".6" fill="currentColor"/><path d="M14 12h7M18 8.5l3.5 3.5-3.5 3.5"/>`),
  rest: svg(`<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>`),
  race: svg(`<path d="M5 21V3.5"/><path d="M5 4h14v9H5"/>
    <path d="M5 4h3.5v4.5H5zM12 4h3.5v4.5H12zM8.5 8.5H12V13H8.5zM15.5 8.5H19V13h-3.5z" fill="currentColor" stroke="none"/>`),
  ai: svg(`<path d="M10 4.5 11.8 10a2 2 0 0 0 1.2 1.2l5.5 1.8-5.5 1.8a2 2 0 0 0-1.2 1.2L10 21.5 8.2 16A2 2 0 0 0 7 14.8L1.5 13 7 11.2A2 2 0 0 0 8.2 10Z"/>
    <path d="m19 2 .9 2.6 2.6.9-2.6.9L19 9l-.9-2.6-2.6-.9 2.6-.9Z" fill="currentColor" stroke="none"/>`),
  done: svg(`<path d="m5 12.5 4.5 4.5L19 7.5"/>`),
  skip: svg(`<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>`),
  refresh: svg(`<path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v4.5h-4.5"/>`),
  today: svg(`<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 10h17"/><circle cx="12" cy="15.2" r="1.8" fill="currentColor"/>`),
  week: svg(`<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 10h17M7.5 14h9M7.5 17h6"/>`),
  month: svg(`<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 10h17"/>
    <path d="M7.5 13.5h.01M12 13.5h.01M16.5 13.5h.01M7.5 17h.01M12 17h.01M16.5 17h.01" stroke-width="2.6"/>`),
};
