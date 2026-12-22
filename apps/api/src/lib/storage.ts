import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { getEnv } from "../env.js";

/**
 * File storage abstraction.
 *  - local: files under UPLOAD_DIR (default for dev / single-instance deploys)
 *  - s3: S3-compatible bucket via AWS SDK v3 (dynamically imported so the
 *        local path has no hard dependency on bucket configuration)
 */
export interface StoredFile {
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

function safeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "upload";
}

export async function saveFile(params: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  prefix: string;
}): Promise<StoredFile> {
  const env = getEnv();
  const key = `${params.prefix}/${crypto.randomUUID()}-${safeFileName(params.fileName)}`;

  if (env.STORAGE_DRIVER === "s3") {
    if (!env.S3_BUCKET) throw new Error("STORAGE_DRIVER=s3 but S3_BUCKET is not set");
    const { S3Client, PutObjectCommand } = await import("@aws-sdk/client-s3");
    const client = new S3Client({
      region: env.S3_REGION ?? "us-east-1",
      endpoint: env.S3_ENDPOINT || undefined,
      credentials: env.S3_ACCESS_KEY_ID
        ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? "" }
        : undefined,
      forcePathStyle: Boolean(env.S3_ENDPOINT),
    });
    await client.send(
      new PutObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: key,
        Body: params.buffer,
        ContentType: params.mimeType,
      }),
    );
  } else {
    const dir = path.resolve(process.cwd(), env.UPLOAD_DIR, params.prefix);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.resolve(process.cwd(), env.UPLOAD_DIR, key), params.buffer);
  }

  return {
    storageKey: key,
    fileName: params.fileName,
    mimeType: params.mimeType,
    sizeBytes: params.buffer.length,
  };
}

export async function readFile(storageKey: string): Promise<Buffer> {
  const env = getEnv();
  if (env.STORAGE_DRIVER === "s3") {
    if (!env.S3_BUCKET) throw new Error("STORAGE_DRIVER=s3 but S3_BUCKET is not set");
    const { S3Client, GetObjectCommand } = await import("@aws-sdk/client-s3");
    const client = new S3Client({
      region: env.S3_REGION ?? "us-east-1",
      endpoint: env.S3_ENDPOINT || undefined,
      credentials: env.S3_ACCESS_KEY_ID
        ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? "" }
        : undefined,
      forcePathStyle: Boolean(env.S3_ENDPOINT),
    });
    const res = await client.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: storageKey }));
    if (!res.Body) throw new Error("Object not found in storage");
    return Buffer.from(await res.Body.transformToByteArray());
  }
  return fs.readFile(path.resolve(process.cwd(), env.UPLOAD_DIR, storageKey));
}
