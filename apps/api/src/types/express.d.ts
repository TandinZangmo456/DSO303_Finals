import type { AuthContext } from "../modules/auth/auth.middleware.js";

declare module "express-serve-static-core" {
  interface Request {
    /** Set by the authenticate middleware. */
    auth?: AuthContext;
  }
}

export {};
