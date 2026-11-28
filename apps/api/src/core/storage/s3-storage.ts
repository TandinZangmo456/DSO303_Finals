import { createHmac, timingSafeEqual } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { assertSafeKey, type FileStorage } from "./file-storage.js";

export interface S3StorageConfig {
  bucket: string;
  region: string;
  /** For non-AWS providers (MinIO, Cloudflare R2, ...). Omit for AWS S3. */
  endpoint?: string;
  forcePathStyle: boolean;
  /** Omit both to use the SDK's default credential chain (e.g. an attached IAM role). */
  accessKeyId?: string;
  secretAccessKey?: string;
  /**
   * Public bucket / CDN mode: browsers fetch objects directly from here.
   * Omit for a PRIVATE bucket: photo URLs then point at the API's
   * /api/photos route, which redirects to a short-lived presigned URL.
   */
  publicBaseUrl?: string;
  /** Private mode: the API's own public URL (where /api/photos lives). */
  apiPublicUrl: string;
  /** Private mode: key for signing /api/photos links (HMAC-SHA256). */
  linkSigningKey: string;
  /** Lifetime of the S3 presigned URL. */
  presignTtlSeconds: number;
}

// Photo links in API responses stay valid for 1-2 hours: the expiry is rounded
// up to the next full hour, so the same photo gets the SAME URL for a while and
// the browser can cache it (a URL that changed on every request never would).
const LINK_WINDOW_SECONDS = 3600;

/**
 * Adapter for any S3-compatible object store.
 *
 * Private-bucket flow (what we use on AWS):
 *   1. An authenticated API response contains /api/photos/<key>?exp=..&sig=..
 *      where sig = HMAC(key|exp). Only someone who could load that response
 *      gets a valid link, and it expires.
 *   2. GET /api/photos/<key> checks the signature and expiry, then 302-redirects
 *      to an S3 *presigned* GET URL valid for presignTtlSeconds.
 *   3. The browser downloads the image straight from S3. The bucket itself
 *      stays fully private (Block Public Access on).
 * (Two layers because <img> requests can't carry our Bearer token.)
 */
export class S3Storage implements FileStorage {
  private readonly client: S3Client;

  constructor(private readonly config: S3StorageConfig) {
    this.client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: config.forcePathStyle,
      credentials:
        config.accessKeyId && config.secretAccessKey
          ? { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey }
          : undefined,
    });
  }

  get isPrivate(): boolean {
    return !this.config.publicBaseUrl;
  }

  /** Origin browsers load presigned photos from (for the Content-Security-Policy). */
  get objectOrigin(): string {
    if (this.config.endpoint) return new URL(this.config.endpoint).origin;
    return `https://${this.config.bucket}.s3.${this.config.region}.amazonaws.com`;
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    assertSafeKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: "private, max-age=31536000, immutable",
      }),
    );
  }

  async delete(key: string): Promise<void> {
    assertSafeKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }));
  }

  publicUrl(key: string): string {
    if (this.config.publicBaseUrl) return `${this.config.publicBaseUrl.replace(/\/$/, "")}/${key}`;
    const exp = (Math.floor(Date.now() / 1000 / LINK_WINDOW_SECONDS) + 2) * LINK_WINDOW_SECONDS;
    return `${this.config.apiPublicUrl}/api/photos/${key}?exp=${exp}&sig=${this.sign(key, exp)}`;
  }

  /** Validates a /api/photos link. Returns false for bad, tampered or expired links. */
  verifyLink(key: string, exp: string | undefined, sig: string | undefined): boolean {
    const expNum = Number(exp);
    if (!sig || !Number.isInteger(expNum) || expNum < Date.now() / 1000) return false;
    const expected = Buffer.from(this.sign(key, expNum));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  /** Short-lived S3 presigned GET URL (signed locally with the instance role's credentials). */
  async presignedGetUrl(key: string): Promise<string> {
    assertSafeKey(key);
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.config.bucket, Key: key }), {
      expiresIn: this.config.presignTtlSeconds,
    });
  }

  private sign(key: string, exp: number): string {
    return createHmac("sha256", this.config.linkSigningKey).update(`${key}|${exp}`).digest("base64url");
  }
}
