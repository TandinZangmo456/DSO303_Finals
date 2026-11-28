import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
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
  /** Where browsers fetch objects from: a CDN or a public bucket URL. */
  publicBaseUrl: string;
}

/**
 * Production adapter for any S3-compatible object store. Objects are
 * content-addressed by random keys and never modified, so they can be cached
 * forever by a CDN.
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

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    assertSafeKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: "public, max-age=31536000, immutable",
      }),
    );
  }

  async delete(key: string): Promise<void> {
    assertSafeKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }));
  }

  publicUrl(key: string): string {
    return `${this.config.publicBaseUrl.replace(/\/$/, "")}/${key}`;
  }
}
