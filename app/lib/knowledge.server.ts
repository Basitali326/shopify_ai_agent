// Knowledge base: chunk + embed brand content into pgvector, and search it.
import db from "../db.server";
import { embed } from "./ai/providers.server";

const CHUNK_CHARS = 1200;
const CHUNK_OVERLAP = 150;

export function chunkText(text: string): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (clean.length <= CHUNK_CHARS) return clean ? [clean] : [];
  const paragraphs = clean.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = "";
  for (const p of paragraphs) {
    if ((current + "\n\n" + p).length > CHUNK_CHARS && current) {
      chunks.push(current);
      current = current.slice(-CHUNK_OVERLAP) + "\n\n" + p;
    } else {
      current = current ? current + "\n\n" + p : p;
    }
    while (current.length > CHUNK_CHARS * 1.5) {
      chunks.push(current.slice(0, CHUNK_CHARS));
      current = current.slice(CHUNK_CHARS - CHUNK_OVERLAP);
    }
  }
  if (current.trim()) chunks.push(current);
  return chunks;
}

const toVector = (v: number[]) => `[${v.join(",")}]`;

/** (Re)index one knowledge document. Call after create/update. */
export async function indexKnowledgeDoc(docId: string) {
  const doc = await db.knowledgeDoc.findUniqueOrThrow({ where: { id: docId } });
  const pieces = chunkText(`${doc.title}\n\n${doc.content}`);
  const vectors = await embed(pieces, "document");

  await db.$transaction(async (tx) => {
    await tx.knowledgeChunk.deleteMany({ where: { docId } });
    for (let i = 0; i < pieces.length; i++) {
      const chunk = await tx.knowledgeChunk.create({
        data: { shop: doc.shop, docId, content: pieces[i] },
      });
      await tx.$executeRaw`UPDATE "KnowledgeChunk" SET embedding = ${toVector(vectors[i])}::vector WHERE id = ${chunk.id}`;
    }
  });
}

export async function indexCannedAnswer(id: string) {
  const a = await db.cannedAnswer.findUniqueOrThrow({ where: { id } });
  const [v] = await embed([a.question], "document");
  await db.$executeRaw`UPDATE "CannedAnswer" SET embedding = ${toVector(v)}::vector WHERE id = ${id}`;
}

export type KnowledgeHit = {
  source: "knowledge" | "canned_answer";
  title: string;
  content: string;
  score: number;
};

/** Semantic search over this shop's knowledge and pre-written answers. */
export async function searchKnowledge(
  shop: string,
  query: string,
  opts: { productId?: string | null; limit?: number } = {},
): Promise<KnowledgeHit[]> {
  const limit = opts.limit ?? 5;
  const [q] = await embed([query], "query");
  const vec = toVector(q);

  const canned = await db.$queryRaw<
    { question: string; answer: string; score: number }[]
  >`
    SELECT question, answer, 1 - (embedding <=> ${vec}::vector) AS score
    FROM "CannedAnswer"
    WHERE shop = ${shop} AND embedding IS NOT NULL
      AND ("productId" IS NULL OR "productId" = ${opts.productId ?? null})
    ORDER BY embedding <=> ${vec}::vector
    LIMIT 3`;

  const chunks = await db.$queryRaw<
    { title: string; content: string; score: number }[]
  >`
    SELECT d.title, c.content, 1 - (c.embedding <=> ${vec}::vector) AS score
    FROM "KnowledgeChunk" c JOIN "KnowledgeDoc" d ON d.id = c."docId"
    WHERE c.shop = ${shop} AND c.embedding IS NOT NULL
      AND (d."productId" IS NULL OR d."productId" = ${opts.productId ?? null})
    ORDER BY c.embedding <=> ${vec}::vector
    LIMIT ${limit}`;

  return [
    ...canned
      .filter((c) => c.score > 0.75) // only confident matches for verbatim answers
      .map((c) => ({
        source: "canned_answer" as const,
        title: c.question,
        content: c.answer,
        score: Number(c.score),
      })),
    ...chunks.map((c) => ({
      source: "knowledge" as const,
      title: c.title,
      content: c.content,
      score: Number(c.score),
    })),
  ];
}
