import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertSafeKey, type FileStorage } from "./file-storage.js";

/**
 * DEVELOPMENT ONLY. Writes files under UPLOAD_DIR; the API serves them at
 * /files/<key>. Refused in production by config validation, because files on
 * one instance's disk would be missing on every other instance.
 */
export class LocalDiskStorage implements FileStorage {
  readonly root: string;

  constructor(
    uploadDir: string,
    private readonly publicBaseUrl: string,
  ) {
    this.root = path.resolve(uploadDir);
  }

  private resolve(key: string): string {
    assertSafeKey(key);
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error("Path escapes upload directory");
    return full;
  }

  async put(key: string, body: Buffer): Promise<void> {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, body);
  }

  async delete(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }

  publicUrl(key: string): string {
    return `${this.publicBaseUrl}/files/${key}`;
  }
}
