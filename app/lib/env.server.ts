// Central place for runtime configuration. All secrets come from environment
// variables (local: .env, Azure: App Service settings / Key Vault references).

function optional(name: string, fallback = ""): string {
  return process.env[name] ?? fallback;
}

export const env = {
  // Claude (chat)
  claudeModel: optional("CLAUDE_MODEL", "claude-opus-5-5"),
  claudeEffort: optional("CLAUDE_EFFORT", "low") as
    | "low"
    | "medium"
    | "high"
    | "xhigh"
    | "max",

  // Embeddings for the knowledge base: "voyage" | "azure-openai" | "openai"
  embeddingProvider: optional("EMBEDDING_PROVIDER", "voyage"),
  embeddingModel: optional("EMBEDDING_MODEL", "voyage-3.5"),
  embeddingDimensions: 1024, // must match vector(1024) in prisma/schema.prisma
  voyageApiKey: optional("VOYAGE_API_KEY"),

  // Image generation for modification previews: "azure-openai" | "openai" | "none"
  imageProvider: optional("IMAGE_PROVIDER", "azure-openai"),
  imageModel: optional("IMAGE_MODEL", "gpt-image-1"),

  // Azure OpenAI (used when a provider above is "azure-openai")
  azureOpenAIEndpoint: optional("AZURE_OPENAI_ENDPOINT"),
  azureOpenAIKey: optional("AZURE_OPENAI_API_KEY"),
  azureOpenAIApiVersion: optional("AZURE_OPENAI_API_VERSION", "2025-04-01-preview"),
  azureOpenAIImageDeployment: optional("AZURE_OPENAI_IMAGE_DEPLOYMENT", "gpt-image-1"),
  azureOpenAIEmbeddingDeployment: optional(
    "AZURE_OPENAI_EMBEDDING_DEPLOYMENT",
    "text-embedding-3-small",
  ),
  openAIKey: optional("OPENAI_API_KEY"),

  // Azure Blob Storage
  blobConnectionString: optional("AZURE_STORAGE_CONNECTION_STRING"),
  blobAccountName: optional("AZURE_STORAGE_ACCOUNT"), // used with managed identity
  blobContainerImages: optional("AZURE_STORAGE_CONTAINER_IMAGES", "previews"),
  blobContainerVideos: optional("AZURE_STORAGE_CONTAINER_VIDEOS", "tutorials"),
  cdnBaseUrl: optional("CDN_BASE_URL"), // Azure Front Door endpoint, optional

  // Email (SMTP — e.g. Azure Communication Services SMTP, Office 365, SendGrid)
  smtpHost: optional("SMTP_HOST"),
  smtpPort: Number(optional("SMTP_PORT", "587")),
  smtpUser: optional("SMTP_USER"),
  smtpPass: optional("SMTP_PASS"),
  mailFrom: optional("MAIL_FROM", "no-reply@qiyafa.com"),

  appUrl: optional("SHOPIFY_APP_URL"),
};
