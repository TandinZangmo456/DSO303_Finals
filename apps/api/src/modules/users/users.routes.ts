import { Router, type RequestHandler } from "express";
import { notFound } from "../../core/errors.js";
import { parse } from "../../core/validation.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { updateProfileSchema, userIdParamsSchema } from "./users.schemas.js";
import type { TelegramLinkService } from "./telegram-link.service.js";
import type { UsersService } from "./users.types.js";

export function usersRoutes(users: UsersService, telegram: TelegramLinkService, authenticate: RequestHandler): Router {
  const router = Router();
  router.use(authenticate);

  // Telegram linking (see telegram-link.service.ts)
  router.get("/me/telegram", async (req, res) => {
    res.json(await telegram.status(requireAuth(req).userId));
  });
  router.post("/me/telegram/link", async (req, res) => {
    res.status(201).json(telegram.createLink(requireAuth(req).userId));
  });
  router.delete("/me/telegram", async (req, res) => {
    await telegram.unlink(requireAuth(req).userId);
    res.status(204).end();
  });

  router.get("/me", async (req, res) => {
    const { userId } = requireAuth(req);
    const profile = await users.getProfile(userId);
    if (!profile) throw notFound("User");
    res.json({ user: profile });
  });

  router.patch("/me", async (req, res) => {
    const { userId } = requireAuth(req);
    const patch = parse(updateProfileSchema, req.body);
    const user = await users.updateProfile(userId, patch);
    res.json({ user });
  });

  // Public profile basics. Trust stats: GET /api/users/:id/trust (reviews module).
  router.get("/:id", async (req, res) => {
    const { id } = parse(userIdParamsSchema, req.params);
    const user = await users.getPublicUser(id);
    if (!user) throw notFound("User");
    res.json({ user });
  });

  return router;
}
