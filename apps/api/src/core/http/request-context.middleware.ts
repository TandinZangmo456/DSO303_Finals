import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { runWithContext } from "../request-context.js";

const HEADER = "x-request-id";
const SAFE_ID = /^[A-Za-z0-9._:-]{8,64}$/;

/**
 * Accepts an incoming X-Request-Id (e.g. from a load balancer or the web
 * client) if it looks safe, otherwise generates one. Echoes it back in the
 * response and makes it available to everything that runs for this request.
 */
export const requestContext: RequestHandler = (req, res, next) => {
  const incoming = req.header(HEADER);
  const correlationId = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader(HEADER, correlationId);
  runWithContext({ correlationId }, () => next());
};
