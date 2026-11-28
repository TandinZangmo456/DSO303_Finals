import type { ErrorRequestHandler, RequestHandler } from "express";
import type { Logger } from "pino";
import { AppError } from "../errors.js";
import { getCorrelationId } from "../request-context.js";

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
};

/**
 * Single place that turns errors into JSON responses. Known AppErrors keep
 * their status/code; anything else becomes a generic 500 so internals (stack
 * traces, SQL) never leak to clients. The correlation id is included so a
 * user-reported error can be matched to server logs.
 */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, _req, res, _next) => {
    const correlationId = getCorrelationId();

    if (err instanceof AppError) {
      if (err.status >= 500) logger.error({ err }, err.message);
      res.status(err.status).json({
        error: { code: err.code, message: err.message, details: err.details, correlationId },
      });
      return;
    }

    // Malformed JSON body from express.json()
    if (err?.type === "entity.parse.failed") {
      res.status(400).json({ error: { code: "INVALID_JSON", message: "Malformed JSON body", correlationId } });
      return;
    }
    if (err?.type === "entity.too.large") {
      res.status(413).json({ error: { code: "PAYLOAD_TOO_LARGE", message: "Request body too large", correlationId } });
      return;
    }

    // Upload limits enforced by multer
    if (err?.name === "MulterError") {
      const tooLarge = err.code === "LIMIT_FILE_SIZE";
      res.status(tooLarge ? 413 : 400).json({
        error: {
          code: tooLarge ? "FILE_TOO_LARGE" : err.code === "LIMIT_FILE_COUNT" ? "TOO_MANY_PHOTOS" : "INVALID_UPLOAD",
          message: err.message,
          correlationId,
        },
      });
      return;
    }

    // Other client errors raised by Express middleware (e.g. static file not found)
    if (typeof err?.status === "number" && err.status >= 400 && err.status < 500) {
      res.status(err.status).json({ error: { code: err.status === 404 ? "NOT_FOUND" : "BAD_REQUEST", message: "Request failed", correlationId } });
      return;
    }

    logger.error({ err }, "Unhandled error");
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong", correlationId },
    });
  };
}
