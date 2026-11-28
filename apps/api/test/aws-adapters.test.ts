import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { loadAwsSecrets } from "../src/core/aws/secrets.js";
import { originVerify } from "../src/core/http/origin-verify.js";
import { photosRoute } from "../src/core/http/photos.routes.js";
import { S3Storage } from "../src/core/storage/s3-storage.js";

// Hermetic: ignore any local AWS emulator endpoint configured in the shell.
delete process.env.AWS_ENDPOINT_URL;
delete process.env.AWS_ENDPOINT_URL_S3;
process.env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS = "true"; // e.g. endpoint_url in ~/.aws/config

const storage = new S3Storage({
  bucket: "photos-bucket",
  region: "eu-north-1",
  forcePathStyle: false,
  accessKeyId: "AKIDEXAMPLE", // dummy: presigning is local, no AWS call is made
  secretAccessKey: "dummy-secret-for-tests",
  apiPublicUrl: "https://app.example.com",
  linkSigningKey: "k".repeat(64),
  presignTtlSeconds: 300,
});
const KEY = "items/0b7e3c1a-1111-4222-8333-444455556666/abcd-ef01.webp";

describe("S3Storage private-bucket photo links", () => {
  it("builds a signed /api/photos link instead of a bucket URL", () => {
    const url = new URL(storage.publicUrl(KEY));
    expect(url.origin + url.pathname).toBe(`https://app.example.com/api/photos/${KEY}`);
    expect(storage.verifyLink(KEY, url.searchParams.get("exp")!, url.searchParams.get("sig")!)).toBe(true);
  });

  it("rejects tampered keys, signatures and expired links", () => {
    const url = new URL(storage.publicUrl(KEY));
    const exp = url.searchParams.get("exp")!;
    const sig = url.searchParams.get("sig")!;
    expect(storage.verifyLink(KEY.replace("abcd", "zzzz"), exp, sig)).toBe(false);
    expect(storage.verifyLink(KEY, exp, sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A"))).toBe(false);
    expect(storage.verifyLink(KEY, String(Number(exp) + 3600), sig)).toBe(false);
    expect(storage.verifyLink(KEY, "1000", sig)).toBe(false);
    expect(storage.verifyLink(KEY, undefined, undefined)).toBe(false);
  });

  it("route redirects valid links to a short-lived presigned S3 URL and refuses bad ones", async () => {
    const app = express().use("/api/photos", photosRoute(storage));
    const link = new URL(storage.publicUrl(KEY));

    const ok = await request(app).get(link.pathname + link.search);
    expect(ok.status).toBe(302);
    const target = new URL(ok.headers.location!);
    expect(target.host).toBe("photos-bucket.s3.eu-north-1.amazonaws.com");
    expect(target.pathname).toBe(`/${KEY}`);
    expect(target.searchParams.get("X-Amz-Expires")).toBe("300");

    const bad = await request(app).get(link.pathname + "?exp=9999999999&sig=forged");
    expect(bad.status).toBe(403);
  });
});

describe("originVerify", () => {
  const app = express()
    .use(originVerify("s".repeat(40)))
    .get("/x", (_req, res) => res.send("ok"));

  it("allows requests carrying the CloudFront header", async () => {
    await request(app).get("/x").set("X-Origin-Verify", "s".repeat(40)).expect(200);
  });

  it("blocks direct access", async () => {
    await request(app).get("/x").expect(403);
    await request(app).get("/x").set("X-Origin-Verify", "wrong").expect(403);
  });
});

vi.mock("@aws-sdk/client-secrets-manager", () => {
  const secrets: Record<string, string> = {
    "arn:db": JSON.stringify({ username: "app_admin", password: "p@ss/w:rd?" }),
    "arn:app": JSON.stringify({ JWT_ACCESS_SECRET: "j".repeat(64), ORIGIN_VERIFY_SECRET: "o".repeat(40) }),
  };
  return {
    SecretsManagerClient: class {
      send(cmd: { input: { SecretId: string } }) {
        return Promise.resolve({ SecretString: secrets[cmd.input.SecretId] });
      }
    },
    GetSecretValueCommand: class {
      constructor(readonly input: { SecretId: string }) {}
    },
  };
});

describe("loadAwsSecrets", () => {
  it("does nothing without secret ARNs (local development)", async () => {
    const env: NodeJS.ProcessEnv = { DATABASE_URL: "postgresql://local" };
    expect(await loadAwsSecrets(env)).toEqual([]);
    expect(env.DATABASE_URL).toBe("postgresql://local");
  });

  it("builds an escaped TLS DATABASE_URL and loads app secrets without overriding explicit vars", async () => {
    const env: NodeJS.ProcessEnv = {
      DB_SECRET_ARN: "arn:db",
      APP_SECRET_ARN: "arn:app",
      DB_HOST: "db.internal",
      DB_PORT: "5432",
      DB_NAME: "borrowbox",
      ORIGIN_VERIFY_SECRET: "explicit-value-wins",
    };
    const loaded = await loadAwsSecrets(env);
    expect(loaded).toEqual(["DATABASE_URL", "JWT_ACCESS_SECRET"]);
    const url = new URL(env.DATABASE_URL!);
    expect(decodeURIComponent(url.password)).toBe("p@ss/w:rd?");
    expect(url.host).toBe("db.internal:5432");
    expect(url.searchParams.get("sslmode")).toBe("require");
    expect(env.ORIGIN_VERIFY_SECRET).toBe("explicit-value-wins");
  });
});
