import { createHash } from "node:crypto";
import type { Env } from "../../config/env.js";
import type { FileStorage } from "./file-storage.js";
import { LocalDiskStorage } from "./local-disk-storage.js";
import { S3Storage } from "./s3-storage.js";

export function createFileStorage(env: Env): FileStorage {
  if (env.STORAGE_DRIVER === "s3") {
    return new S3Storage({
      bucket: env.S3_BUCKET!,
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      publicBaseUrl: env.S3_PUBLIC_BASE_URL,
      apiPublicUrl: env.API_PUBLIC_URL,
      // Derived from the JWT secret with a fixed label, so it's a separate key
      // (a photo-link signature can never be used as a token signature) without
      // adding another secret to manage. Rotating the JWT secret rotates it too.
      linkSigningKey: createHash("sha256").update(`photo-links:${env.JWT_ACCESS_SECRET}`).digest("hex"),
      presignTtlSeconds: env.PHOTO_PRESIGN_TTL_SECONDS,
    });
  }
  return new LocalDiskStorage(env.UPLOAD_DIR, env.API_PUBLIC_URL);
}

export type { FileStorage } from "./file-storage.js";
export { LocalDiskStorage } from "./local-disk-storage.js";
export { S3Storage } from "./s3-storage.js";
