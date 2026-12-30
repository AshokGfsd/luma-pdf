/**
 * Structured error hierarchy for luma-pdf.
 * Every error includes a stable machine-readable code and actionable suggestion.
 */

export type PdfErrorCode =
  | 'INVALID_CONFIG'
  | 'INVALID_DIMENSIONS'
  | 'INVALID_MARGINS'
  | 'VALIDATION_FAILED'
  | 'UNSUPPORTED_ENVIRONMENT'
  | 'RENDER_FAILED'
  | 'PAGINATION_OVERFLOW'
  | 'EXPORT_FAILED';

export interface PdfErrorOptions {
  code: PdfErrorCode;
  suggestion?: string;
  details?: Record<string, unknown>;
  cause?: unknown;
}

export class PdfError extends Error {
  public readonly code: PdfErrorCode;
  public readonly suggestion?: string;
  public readonly details?: Record<string, unknown>;
  public readonly timestamp: string;

  constructor(message: string, options: PdfErrorOptions) {
    super(message);
    this.name = 'PdfError';
    this.code = options.code;
    this.suggestion = options.suggestion;
    this.details = options.details;
    this.timestamp = new Date().toISOString();
    if (options.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
    Object.setPrototypeOf(this, new.target.prototype);
  }

  public toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      suggestion: this.suggestion,
      details: this.details,
      timestamp: this.timestamp,
    };
  }
}

export class PdfConfigError extends PdfError {
  constructor(
    message: string,
    options: Omit<PdfErrorOptions, 'code'> & { code?: PdfErrorCode } = {},
  ) {
    super(message, {
      code: options.code ?? 'INVALID_CONFIG',
      suggestion:
        options.suggestion ??
        'Verify page format, custom width/height values, unit strings, and margin bounds.',
      details: options.details,
      cause: options.cause,
    });
    this.name = 'PdfConfigError';
  }
}

export class PdfValidationError extends PdfError {
  constructor(message: string, details?: Record<string, unknown>, suggestion?: string) {
    super(message, {
      code: 'VALIDATION_FAILED',
      suggestion:
        suggestion ?? 'Provide non-empty HTML content or document blocks before exporting.',
      details,
    });
    this.name = 'PdfValidationError';
  }
}

export class PdfEnvironmentError extends PdfError {
  constructor(message: string, details?: Record<string, unknown>, suggestion?: string) {
    super(message, {
      code: 'UNSUPPORTED_ENVIRONMENT',
      suggestion:
        suggestion ??
        'Use output: "buffer" or "uint8array" in Node.js, or output: "blob" / "download" in browsers.',
      details,
    });
    this.name = 'PdfEnvironmentError';
  }
}

export class PdfRenderError extends PdfError {
  constructor(message: string, cause?: unknown, details?: Record<string, unknown>) {
    super(message, {
      code: 'RENDER_FAILED',
      suggestion:
        'Check for malformed HTML, unsupported external assets, or reduce document complexity.',
      details,
      cause,
    });
    this.name = 'PdfRenderError';
  }
}

export function isPdfError(value: unknown): value is PdfError {
  return value instanceof PdfError;
}
