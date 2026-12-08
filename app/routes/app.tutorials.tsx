// Upload how-to-wear videos (and optional WebVTT captions) to Azure Blob Storage.
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { uploadBuffer } from "../lib/storage/blob.server";

const MAX_VIDEO_MB = 200;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const [tutorials, products] = await Promise.all([
    db.tutorial.findMany({ where: { shop: session.shop }, include: { product: { select: { title: true } } }, orderBy: { createdAt: "desc" } }),
    db.product.findMany({ where: { shop: session.shop }, select: { id: true, title: true }, orderBy: { title: "asc" } }),
  ]);
  return { tutorials, products };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const f = await request.formData();
  const intent = String(f.get("intent"));

  if (intent === "delete") {
    await db.tutorial.delete({ where: { id: String(f.get("id")), shop } });
    return { ok: "Deleted." };
  }

  const title = String(f.get("title") ?? "").trim();
  const language = String(f.get("language") ?? "en");
  const productId = String(f.get("productId") ?? "") || null;
  const linkUrl = String(f.get("videoUrl") ?? "").trim();
  const video = f.get("video");
  const captions = f.get("captions");
  if (!title) return { error: "Title is required." };

  let videoUrl = linkUrl;
  if (video instanceof File && video.size > 0) {
    if (!video.type.startsWith("video/")) return { error: "Please upload a video file (MP4 recommended)." };
    if (video.size > MAX_VIDEO_MB * 1024 * 1024) return { error: `Video must be under ${MAX_VIDEO_MB} MB.` };
    videoUrl = await uploadBuffer({
      kind: "video",
      shop,
      data: Buffer.from(await video.arrayBuffer()),
      contentType: video.type,
      extension: video.name.split(".").pop()?.toLowerCase() || "mp4",
    });
  }
  if (!videoUrl) return { error: "Upload a video or paste a video URL." };

  let captionsUrl: string | null = null;
  if (captions instanceof File && captions.size > 0) {
    captionsUrl = await uploadBuffer({
      kind: "captions",
      shop,
      data: Buffer.from(await captions.arrayBuffer()),
      contentType: "text/vtt",
      extension: "vtt",
    });
  }

  await db.tutorial.create({ data: { shop, title, language, productId, videoUrl, captions: captionsUrl } });
  return { ok: captionsUrl ? "Video uploaded." : "Video uploaded. Tip: add WebVTT captions so deaf and hard-of-hearing shoppers can follow (WCAG 1.2.2)." };
};

export default function Tutorials() {
  const { tutorials, products } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const busy = useNavigation().state === "submitting";

  return (
    <s-page heading="Tutorial videos">
      {result && "ok" in result && <s-banner tone="success">{result.ok}</s-banner>}
      {result && "error" in result && <s-banner tone="critical">{result.error}</s-banner>}

      <s-section heading="Upload a how-to-wear video">
        <Form method="post" encType="multipart/form-data">
          <input type="hidden" name="intent" value="upload" />
          <s-stack direction="block" gap="base">
            <s-text-field label="Title" name="title" required />
            <s-select label="Product" name="productId">
              <s-option value="">General (all products)</s-option>
              {products.map((p) => <s-option key={p.id} value={p.id}>{p.title}</s-option>)}
            </s-select>
            <s-select label="Language" name="language">
              <s-option value="en">English</s-option>
              <s-option value="ar">Arabic</s-option>
            </s-select>
            <label htmlFor="video-file">Video file (MP4, max {MAX_VIDEO_MB} MB)</label>
            <input id="video-file" type="file" name="video" accept="video/*" />
            <s-text-field label="…or existing video URL" name="videoUrl" />
            <label htmlFor="captions-file">Captions (.vtt, recommended)</label>
            <input id="captions-file" type="file" name="captions" accept=".vtt,text/vtt" />
            <s-button type="submit" variant="primary" {...(busy ? { loading: true } : {})}>Upload</s-button>
          </s-stack>
        </Form>
      </s-section>

      <s-section heading={`Videos (${tutorials.length})`}>
        {tutorials.map((t) => (
          <s-box key={t.id} padding="base" borderWidth="base" borderRadius="base">
            <s-heading>{t.title}</s-heading>
            <s-paragraph>
              {t.product?.title ?? "All products"} · {t.language} · {t.captions ? "captioned" : "no captions"}
            </s-paragraph>
            <video src={t.videoUrl} controls preload="metadata" style={{ maxWidth: 320 }} aria-label={t.title}>
              <track kind="captions" src={t.captions ?? undefined} srcLang={t.language} default />
            </video>
            <Form method="post">
              <input type="hidden" name="intent" value="delete" />
              <input type="hidden" name="id" value={t.id} />
              <s-button type="submit" tone="critical" variant="tertiary">Delete</s-button>
            </Form>
          </s-box>
        ))}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (h) => boundary.headers(h);
