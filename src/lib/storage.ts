import { randomUUID } from "node:crypto";
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const allowedTypes: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

let client: S3Client | undefined;

function getStorage(): { client: S3Client; bucket: string } {
  const { S3_ENDPOINT, S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
  if (!S3_ENDPOINT || !S3_BUCKET || !S3_REGION || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
    throw new Error("S3-compatible object storage is not configured");
  }
  if (!client) {
    client = new S3Client({
      endpoint: S3_ENDPOINT,
      region: S3_REGION,
      forcePathStyle: true,
      credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
    });
  }
  return { client, bucket: S3_BUCKET };
}

export async function createUploadUrl(
  tenantId: string,
  fileName: string,
  mimeType: string,
  fileSizeBytes: number,
): Promise<{ upload_url: string; file_key: string; expires_in: number }> {
  const extension = allowedTypes[mimeType];
  if (!extension) throw new Error("Only JPEG, PNG, WebP, or PDF attachments are allowed.");
  if (!Number.isInteger(fileSizeBytes) || fileSizeBytes < 1 || fileSizeBytes > MAX_FILE_BYTES) {
    throw new Error("Receipt files must be between 1 byte and 5 MB.");
  }
  const safeName = fileName.replace(/[^\w.-]/g, "_").replace(/\.\.+/g, ".").slice(0, 180) || `receipt.${extension}`;
  const fileKey = `tenants/${tenantId}/receipts/${randomUUID()}-${safeName}`;
  const storage = getStorage();
  const command = new PutObjectCommand({
    Bucket: storage.bucket,
    Key: fileKey,
    ContentType: mimeType,
    ContentLength: fileSizeBytes,
  });
  const uploadUrl = await getSignedUrl(storage.client, command, { expiresIn: 300 });
  return { upload_url: uploadUrl, file_key: fileKey, expires_in: 300 };
}

export async function inspectUploadedFile(
  tenantId: string,
  fileKey: string,
): Promise<{ file_name: string; mime_type: string; file_size_bytes: number }> {
  if (!fileKey.startsWith(`tenants/${tenantId}/receipts/`) || fileKey.includes("..")) {
    throw new Error("Attachment key is outside the active workspace.");
  }
  const storage = getStorage();
  const result = await storage.client.send(new HeadObjectCommand({ Bucket: storage.bucket, Key: fileKey }));
  const mimeType = result.ContentType?.split(";")[0] ?? "";
  if (!allowedTypes[mimeType]) throw new Error("The uploaded attachment has an unsupported file type.");
  if (!result.ContentLength || result.ContentLength < 1 || result.ContentLength > MAX_FILE_BYTES) {
    throw new Error("The uploaded attachment must be between 1 byte and 5 MB.");
  }
  return {
    file_name: fileKey.split("/").pop() ?? "receipt",
    mime_type: mimeType,
    file_size_bytes: result.ContentLength,
  };
}

export async function createDownloadUrl(tenantId: string, fileKey: string): Promise<string> {
  if (!fileKey.startsWith(`tenants/${tenantId}/receipts/`) || fileKey.includes("..")) {
    throw new Error("Attachment key is outside the active workspace.");
  }
  const storage = getStorage();
  return getSignedUrl(
    storage.client,
    new GetObjectCommand({ Bucket: storage.bucket, Key: fileKey }),
    { expiresIn: 60 },
  );
}
