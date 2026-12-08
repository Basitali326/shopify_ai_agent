import { BlobServiceClient, type ContainerClient } from "@azure/storage-blob";
import { DefaultAzureCredential } from "@azure/identity";
import { randomUUID } from "node:crypto";
import { env } from "../env.server";

let service: BlobServiceClient | null = null;

function getService(): BlobServiceClient {
  if (service) return service;
  if (env.blobConnectionString) {
    service = BlobServiceClient.fromConnectionString(env.blobConnectionString);
  } else if (env.blobAccountName) {
    // Production on Azure App Service: managed identity, no keys in config.
    service = new BlobServiceClient(
      `https://${env.blobAccountName}.blob.core.windows.net`,
      new DefaultAzureCredential(),
    );
  } else {
    throw new Error(
      "Azure Blob Storage is not configured: set AZURE_STORAGE_CONNECTION_STRING or AZURE_STORAGE_ACCOUNT",
    );
  }
  return service;
}

async function container(name: string): Promise<ContainerClient> {
  const c = getService().getContainerClient(name);
  // Containers are created by the Bicep template; this is a safety net for local dev.
  await c.createIfNotExists({ access: "blob" });
  return c;
}

/** Rewrite a blob URL to go through Azure Front Door when CDN_BASE_URL is set. */
export function publicUrl(blobUrl: string): string {
  if (!env.cdnBaseUrl) return blobUrl;
  const u = new URL(blobUrl);
  return `${env.cdnBaseUrl.replace(/\/$/, "")}${u.pathname}`;
}

export async function uploadBuffer(opts: {
  kind: "image" | "video" | "captions";
  shop: string;
  data: Buffer;
  contentType: string;
  extension: string;
}): Promise<string> {
  const name =
    opts.kind === "image" ? env.blobContainerImages : env.blobContainerVideos;
  const c = await container(name);
  // Tenant prefix keeps each store's media separate.
  const blobName = `${opts.shop}/${new Date().toISOString().slice(0, 10)}/${randomUUID()}.${opts.extension}`;
  const blob = c.getBlockBlobClient(blobName);
  await blob.uploadData(opts.data, {
    blobHTTPHeaders: {
      blobContentType: opts.contentType,
      blobCacheControl: "public, max-age=31536000, immutable",
    },
  });
  return publicUrl(blob.url);
}
