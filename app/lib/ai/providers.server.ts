// Pluggable embedding + image providers. Chat always uses Claude (see claude.server.ts);
// these are separate because Claude does not produce embeddings or images.
import OpenAI, { AzureOpenAI, toFile } from "openai";
import { env } from "../env.server";

function openAIClient(purpose: "image" | "embedding"): OpenAI {
  const provider =
    purpose === "image" ? env.imageProvider : env.embeddingProvider;
  if (provider === "azure-openai") {
    return new AzureOpenAI({
      endpoint: env.azureOpenAIEndpoint,
      apiKey: env.azureOpenAIKey,
      apiVersion: env.azureOpenAIApiVersion,
      deployment:
        purpose === "image"
          ? env.azureOpenAIImageDeployment
          : env.azureOpenAIEmbeddingDeployment,
    });
  }
  return new OpenAI({ apiKey: env.openAIKey });
}

// ---------------- Embeddings ----------------

export async function embed(
  texts: string[],
  inputType: "document" | "query",
): Promise<number[][]> {
  if (texts.length === 0) return [];

  if (env.embeddingProvider === "voyage") {
    const res = await fetch("https://api.voyageai.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.voyageApiKey}`,
      },
      body: JSON.stringify({
        model: env.embeddingModel,
        input: texts,
        input_type: inputType,
        output_dimension: env.embeddingDimensions,
      }),
    });
    if (!res.ok) throw new Error(`Voyage embeddings failed: ${res.status} ${await res.text()}`);
    const json = (await res.json()) as { data: { embedding: number[] }[] };
    return json.data.map((d) => d.embedding);
  }

  const client = openAIClient("embedding");
  const res = await client.embeddings.create({
    model:
      env.embeddingProvider === "azure-openai"
        ? env.azureOpenAIEmbeddingDeployment
        : env.embeddingModel,
    input: texts,
    dimensions: env.embeddingDimensions,
  });
  return res.data.map((d) => d.embedding);
}

// ---------------- Images ----------------

/**
 * Generates a preview of a modified garment. When the product photo is
 * available we edit it (keeps the real garment); otherwise we generate.
 * Returns PNG bytes.
 */
export async function generateGarmentImage(opts: {
  prompt: string;
  sourceImageUrl?: string | null;
}): Promise<Buffer> {
  if (env.imageProvider === "none") {
    throw new Error("Image generation is disabled (IMAGE_PROVIDER=none)");
  }
  const client = openAIClient("image");
  const model =
    env.imageProvider === "azure-openai"
      ? env.azureOpenAIImageDeployment
      : env.imageModel;

  let b64: string | undefined;
  if (opts.sourceImageUrl) {
    const img = await fetch(opts.sourceImageUrl);
    if (!img.ok) throw new Error(`Could not load product image (${img.status})`);
    const file = await toFile(Buffer.from(await img.arrayBuffer()), "product.png", {
      type: img.headers.get("content-type") ?? "image/png",
    });
    const res = await client.images.edit({
      model,
      image: file,
      prompt: opts.prompt,
      size: "1024x1024",
    });
    b64 = res.data?.[0]?.b64_json;
  } else {
    const res = await client.images.generate({
      model,
      prompt: opts.prompt,
      size: "1024x1024",
    });
    b64 = res.data?.[0]?.b64_json;
  }
  if (!b64) throw new Error("Image model returned no image");
  return Buffer.from(b64, "base64");
}
