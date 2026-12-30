import { buildPrintCss, resolvePageGeometry } from './geometry';
import type { PdfConfig } from './types';

export type CodeTarget = 'browser' | 'node' | 'express' | 'css';

export function generateUsageCode(config: PdfConfig, target: CodeTarget): string {
  const geometry = resolvePageGeometry(config);

  const sizeBlock =
    config.format === 'Custom'
      ? `  format: 'Custom',\n  width: ${config.width},\n  height: ${config.height},\n  unit: '${config.unit}',`
      : `  format: '${config.format}',\n  orientation: '${config.orientation}',`;

  const marginLine =
    config.margins.top === config.margins.right &&
    config.margins.top === config.margins.bottom &&
    config.margins.top === config.margins.left
      ? `  margins: ${config.margins.top},`
      : `  margins: { top: ${config.margins.top}, right: ${config.margins.right}, bottom: ${config.margins.bottom}, left: ${config.margins.left} },`;

  const headerBlock = config.header.enabled
    ? `  header: {\n    left: '${config.header.left}',\n    right: '${config.header.right}',\n    heightMm: ${config.header.heightMm},\n    showOnFirstPage: ${config.header.showOnFirstPage},\n  },`
    : `  header: false,`;

  const footerBlock = config.footer.enabled
    ? `  footer: {\n    left: '${config.footer.left}',\n    right: '${config.footer.right}',\n    heightMm: ${config.footer.heightMm},\n    showOnFirstPage: ${config.footer.showOnFirstPage},\n  },`
    : `  footer: false,`;

  if (target === 'css') {
    return buildPrintCss(config, geometry);
  }

  if (target === 'node') {
    return `import { writeFile } from 'node:fs/promises';
import { generatePdf, isPdfError } from 'luma-pdf/node';

try {
  const result = await generatePdf({
    html: '<html><body><h1>${config.metadata.title}</h1></body></html>',
    page: {
${sizeBlock}
${marginLine}
    },
${headerBlock}
${footerBlock}
    pagination: {
      avoidBreakInside: ${config.pagination.avoidBreakInside},
      repeatTableHeaders: ${config.pagination.repeatTableHeaders},
      keepHeadingsWithNext: ${config.pagination.keepHeadingsWithNext},
      scale: ${config.pagination.scale},
      printBackgrounds: ${config.pagination.printBackgrounds},
    },
    output: 'buffer',
  });

  await writeFile('${config.filename}', result.buffer);
  console.log(\`Saved \${result.pageCount} page(s), \${result.byteSize} bytes\`);
} catch (error) {
  if (isPdfError(error)) {
    console.error(\`[\${error.code}] \${error.message}\`, error.suggestion);
  }
}`;
  }

  if (target === 'express') {
    return `import express from 'express';
import { generatePdf, isPdfError } from 'luma-pdf/node';

const app = express();
app.use(express.json({ limit: '5mb' }));

app.post('/api/export-pdf', async (req, res) => {
  try {
    const result = await generatePdf({
      html: req.body.html,
      page: {
${sizeBlock}
${marginLine}
      },
      pagination: {
        avoidBreakInside: ${config.pagination.avoidBreakInside},
        repeatTableHeaders: ${config.pagination.repeatTableHeaders},
        keepHeadingsWithNext: ${config.pagination.keepHeadingsWithNext},
        printBackgrounds: ${config.pagination.printBackgrounds},
      },
      output: 'buffer',
    });

    res
      .status(200)
      .setHeader('Content-Type', 'application/pdf')
      .setHeader('Content-Disposition', 'attachment; filename="${config.filename}"')
      .setHeader('X-PDF-Pages', String(result.pageCount))
      .send(result.buffer);
  } catch (error) {
    if (isPdfError(error)) {
      res.status(error.code === 'VALIDATION_FAILED' ? 400 : 500).json(error.toJSON());
      return;
    }
    res.status(500).json({ error: 'Unexpected PDF generation error' });
  }
});`;
  }

  return `import { createPdf, isPdfError } from 'luma-pdf';

const pdf = createPdf({
  page: {
${sizeBlock}
${marginLine}
  },
${headerBlock}
${footerBlock}
  pagination: {
    avoidBreakInside: ${config.pagination.avoidBreakInside},
    repeatTableHeaders: ${config.pagination.repeatTableHeaders},
    keepHeadingsWithNext: ${config.pagination.keepHeadingsWithNext},
    scale: ${config.pagination.scale},
    printBackgrounds: ${config.pagination.printBackgrounds},
    exactCssPage: ${config.pagination.exactCssPage},
  },
  metadata: {
    title: '${config.metadata.title}',
    author: '${config.metadata.author}',
  },
});

try {
  const result = await pdf.fromElement('#invoice-root', {
    output: '${config.output === 'buffer' ? 'blob' : config.output}',
    filename: '${config.filename}',
  });
  console.log(\`Exported \${result.pageCount} page(s)\`);
} catch (error) {
  if (isPdfError(error)) {
    console.error(error.code, error.message, error.suggestion);
  }
}`;
}
