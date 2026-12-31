// Crisp Iconsax-aligned 24x24 rounded-stroke inline SVG icons (zero external icon runtime).

export type IconName =
  | 'menu'
  | 'camera'
  | 'wrench'
  | 'map'
  | 'sun'
  | 'radio'
  | 'gallery'
  | 'globe'
  | 'volume'
  | 'volumeOff'
  | 'settings'
  | 'arrowLeft'
  | 'arrowRight'
  | 'close'
  | 'flag'
  | 'bag';

interface IconShape {
  paths?: readonly string[];
  circles?: ReadonlyArray<readonly [number, number, number]>;
}

// Iconsax-style rounded linear geometry (24x24 viewBox, 1.75px stroke).
const ICONS: Readonly<Record<IconName, IconShape>> = {
  menu: {
    paths: ['M4 7h16', 'M4 12h16', 'M4 17h11'],
  },
  camera: {
    paths: [
      'M6.76 22h10.48c2.76 0 3.86-1.69 3.99-3.75l.52-8.26A3.75 3.75 0 0 0 18 6c-.61 0-1.17-.35-1.45-.89l-.72-1.45A3.3 3.3 0 0 0 13.15 2h-2.29a3.3 3.3 0 0 0-2.69 1.66l-.72 1.45C7.17 5.65 6.61 6 6 6a3.75 3.75 0 0 0-3.75 3.99l.52 8.26C2.9 20.31 4 22 6.76 22Z',
      'M10.5 8h3',
    ],
    circles: [[12, 14.2, 3.2]],
  },
  wrench: {
    paths: [
      'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.1-3.1a5.5 5.5 0 0 1-7.4 7.4l-6.6 6.6a2.1 2.1 0 0 1-3-3l6.6-6.6a5.5 5.5 0 0 1 7.4-7.4l-3.1 3.1Z',
    ],
  },
  map: {
    paths: [
      'M2.29 7.78v9.73c0 1.9 1.35 2.68 2.99 1.74l2.35-1.34c.51-.29 1.36-.32 1.89-.05l5.25 2.63c.53.26 1.38.24 1.89-.05l4.33-2.48c.55-.32 1.01-1.1 1.01-1.74V6.49c0-1.9-1.35-2.68-2.99-1.74l-2.35 1.34c-.51.29-1.36.32-1.89.05L9.52 3.51c-.53-.26-1.38-.24-1.89.05L3.3 6.04c-.56.32-1.01 1.1-1.01 1.74Z',
      'M8.56 4v13',
      'M15.73 6.62V20',
    ],
  },
  sun: {
    paths: [
      'M12 2.5v2',
      'M12 19.5v2',
      'M4.93 4.93l1.42 1.42',
      'M17.65 17.65l1.42 1.42',
      'M2.5 12h2',
      'M19.5 12h2',
      'M4.93 19.07l1.42-1.42',
      'M17.65 6.35l1.42-1.42',
    ],
    circles: [[12, 12, 4.2]],
  },
  radio: {
    paths: [
      'M4.5 9.5h15A2.5 2.5 0 0 1 22 12v6.5a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 18.5V12a2.5 2.5 0 0 1 2.5-2.5Z',
      'M7 9.5 16.5 3.5',
      'M14.5 13.5h4',
      'M14.5 17h4',
    ],
    circles: [[8.5, 15.25, 2.3]],
  },
  gallery: {
    paths: [
      'M9 22h6c5 0 7-2 7-7V9c0-5-2-7-7-7H9C4 2 2 4 2 9v6c0 5 2 7 7 7Z',
      'M2.67 18.95l4.93-3.31c.79-.53 1.93-.47 2.64.14l.33.29c.78.67 2.04.67 2.82 0l4.16-3.57c.78-.67 2.04-.67 2.82 0L22 13.9',
    ],
    circles: [[9, 8.2, 1.8]],
  },
  globe: {
    paths: [
      'M2.5 12h19',
      'M12 2.5a14.5 14.5 0 0 1 3.8 9.5 14.5 14.5 0 0 1-3.8 9.5 14.5 14.5 0 0 1-3.8-9.5A14.5 14.5 0 0 1 12 2.5Z',
    ],
    circles: [[12, 12, 9.5]],
  },
  volume: {
    paths: [
      'M3 10v4a1.5 1.5 0 0 0 1.5 1.5H7l4.4 3.4c.9.7 2.1.06 2.1-1.08V6.18c0-1.14-1.2-1.78-2.1-1.08L7 8.5H4.5A1.5 1.5 0 0 0 3 10Z',
      'M17.2 8.8a5 5 0 0 1 0 6.4',
      'M19.8 6.2a8.5 8.5 0 0 1 0 11.6',
    ],
  },
  volumeOff: {
    paths: [
      'M3 10v4a1.5 1.5 0 0 0 1.5 1.5H7l4.4 3.4c.9.7 2.1.06 2.1-1.08V6.18c0-1.14-1.2-1.78-2.1-1.08L7 8.5H4.5A1.5 1.5 0 0 0 3 10Z',
      'M21.5 9.2l-5.6 5.6',
      'M15.9 9.2l5.6 5.6',
    ],
  },
  settings: {
    paths: [
      'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z',
      'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z',
    ],
  },
  arrowLeft: {
    paths: ['M15 19.92 8.48 13.4a1.99 1.99 0 0 1 0-2.8L15 4.08'],
  },
  arrowRight: {
    paths: ['M8.91 19.92 15.43 13.4a1.99 1.99 0 0 0 0-2.8L8.91 4.08'],
  },
  close: {
    paths: ['M6 6l12 12', 'M18 6 6 18'],
  },
  flag: {
    paths: [
      'M5.15 2v20',
      'M5.15 4h11.2c2.7 0 3.3 1.5 1.4 3.4l-1.2 1.2c-.8.8-.8 2.1 0 2.8l1.2 1.2c1.9 1.9 1.2 3.4-1.4 3.4H5.15',
    ],
  },
  bag: {
    paths: [
      'M7.5 7.67V6.7c0-2.25 1.81-4.46 4.06-4.67a4.5 4.5 0 0 1 4.94 4.48v1.38',
      'M9 22h6c4.02 0 4.74-1.61 4.95-3.57l.75-6C20.97 9.99 20.27 8 16 8H8c-4.27 0-4.97 1.99-4.7 4.43l.75 6C4.26 20.39 4.98 22 9 22Z',
    ],
  },
};

const SVG_NS = 'http://www.w3.org/2000/svg';

// Builds a crisp decorative SVG icon element using safe DOM creation (zero innerHTML).
export function createIcon(name: IconName, size = 16, className = 'rkl-icon'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);

  const shape = ICONS[name];
  if (shape.paths) {
    for (const d of shape.paths) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
  }
  if (shape.circles) {
    for (const [cx, cy, r] of shape.circles) {
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('cx', String(cx));
      c.setAttribute('cy', String(cy));
      c.setAttribute('r', String(r));
      svg.appendChild(c);
    }
  }
  return svg;
}
