# luma-pdf

Zero-dependency universal TypeScript HTML-to-PDF engine for browser and Node.js with selectable vector text, embedded SVG & logo support, exact `@page` sizing, and smart page breaks.

- **Playground & Docs:** https://ashokgfsd.github.io/luma-pdf/
- **Repository:** https://github.com/AshokGfsd/luma-pdf
- **License:** MIT

## Install

```bash
npm install luma-pdf
```

Optional Node.js headless rendering peer dependency:

```bash
npm install playwright
```

## Features

- Pure TypeScript PDF 1.4 writer with selectable vector text
- Native inline SVG vector paths, image embedding, and CSS background images
- Exact `@page` dimensions, orientation, and margin boxes
- Row-safe pagination with repeating `<thead>` headers
- Zero runtime dependencies
