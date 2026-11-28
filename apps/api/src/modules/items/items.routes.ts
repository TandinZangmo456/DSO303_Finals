import { Router, type RequestHandler } from "express";
import multer from "multer";
import { AppError } from "../../core/errors.js";
import { parse } from "../../core/validation.js";
import { requireAuth } from "../auth/auth.middleware.js";
import {
  createItemSchema,
  itemIdParamsSchema,
  photoParamsSchema,
  reorderPhotosSchema,
  updateItemSchema,
} from "./items.schemas.js";
import type { CatalogService, ItemsService } from "./items.types.js";

const ALLOWED_UPLOAD_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function itemsRoutes(
  items: ItemsService,
  authenticate: RequestHandler,
  limits: { maxPhotoMb: number; maxPhotosPerItem: number },
): Router {
  const router = Router();
  router.use(authenticate);

  // Files are held in memory (never written to the API's disk), size- and
  // count-limited before they're fully read. The declared MIME type is a
  // first filter only; processPhoto() checks the actual bytes.
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: Math.round(limits.maxPhotoMb * 1024 * 1024),
      files: limits.maxPhotosPerItem,
      fields: 0,
    },
    fileFilter: (_req, file, cb) => {
      if (ALLOWED_UPLOAD_TYPES.has(file.mimetype)) cb(null, true);
      else cb(new AppError(400, "UNSUPPORTED_FILE_TYPE", "Only JPEG, PNG and WebP images are allowed"));
    },
  });

  router.post("/", async (req, res) => {
    const { userId } = requireAuth(req);
    const input = parse(createItemSchema, req.body);
    const item = await items.create(userId, input);
    res.status(201).location(`/api/items/${item.id}`).json({ item });
  });

  router.get("/mine", async (req, res) => {
    const { userId } = requireAuth(req);
    res.json({ items: await items.listMine(userId) });
  });

  router.get("/:id", async (req, res) => {
    const { id } = parse(itemIdParamsSchema, req.params);
    res.json({ item: await items.get(id, requireAuth(req)) });
  });

  router.patch("/:id", async (req, res) => {
    const { id } = parse(itemIdParamsSchema, req.params);
    const patch = parse(updateItemSchema, req.body);
    res.json({ item: await items.update(id, requireAuth(req), patch) });
  });

  router.delete("/:id", async (req, res) => {
    const { id } = parse(itemIdParamsSchema, req.params);
    await items.remove(id, requireAuth(req));
    res.status(204).end();
  });

  router.post("/:id/photos", upload.array("photos"), async (req, res) => {
    const { id } = parse(itemIdParamsSchema, req.params);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const photos = await items.addPhotos(id, requireAuth(req), files.map((f) => f.buffer));
    res.status(201).json({ photos });
  });

  router.put("/:id/photos/order", async (req, res) => {
    const { id } = parse(itemIdParamsSchema, req.params);
    const { photoIds } = parse(reorderPhotosSchema, req.body);
    res.json({ photos: await items.reorderPhotos(id, requireAuth(req), photoIds) });
  });

  router.delete("/:id/photos/:photoId", async (req, res) => {
    const { id, photoId } = parse(photoParamsSchema, req.params);
    await items.deletePhoto(id, photoId, requireAuth(req));
    res.status(204).end();
  });

  return router;
}

/** Public reference data used by listing forms and search filters. */
export function catalogRoutes(catalog: CatalogService, authenticate: RequestHandler): Router {
  // Mounted at /api, so authenticate is applied per route (router.use would
  // also catch unknown /api/* paths and turn their 404 into a 401).
  const router = Router();
  router.get("/categories", authenticate, async (_req, res) => {
    const rows = await catalog.listCategories();
    res.json({ categories: rows.map(({ isActive: _a, ...c }) => c) });
  });
  router.get("/pickup-locations", authenticate, async (_req, res) => {
    const rows = await catalog.listPickupLocations();
    res.json({ pickupLocations: rows.map(({ isActive: _a, ...p }) => p) });
  });
  return router;
}
