# Qiyafa AI Fitting Assistant

A Shopify app that adds an AI fitting assistant to product pages: it answers questions on fit, fabric,
sizing, care and accessibility from your brand knowledge, takes adaptive modification requests (hidden
shoulder zip, magnetic closures, seated-fit cut), shows AI preview images and how-to-wear videos, creates
draft orders for pre-orders, and captures fit-request leads. English + Arabic (RTL), WCAG 2.2 AA.

## Architecture

| Part | Where | What |
|---|---|---|
| Backend + admin | `app/` (React Router, Node 22, TypeScript) | Shopify auth/sessions/scopes, billing, webhooks, admin dashboard |
| AI chat | `app/lib/chat/` | Claude (`claude-opus-5-5`) streaming tool loop; tools in `tools.server.ts` |
| Knowledge base | `app/lib/knowledge.server.ts` | Postgres + pgvector semantic search over brand docs and pre-written answers |
| Media | `app/lib/storage/blob.server.ts` | Preview images and tutorial videos in Azure Blob Storage, served via Front Door |
| Storefront widget | `extensions/qiyafa-widget/` | Theme app extension (app embed); vanilla JS, no dependencies |
| Database | `prisma/schema.prisma` | Multi-tenant: every table is scoped by `shop` |
| Infrastructure | `infra/main.bicep` | App Service, PostgreSQL Flexible Server, Storage, Front Door, App Insights (UAE North) |
| CI/CD | `.github/workflows/deploy.yml` | Push to `main` → build → deploy to App Service (→ optional `shopify app deploy`) |

### Request flow

1. The widget calls `https://{store}/apps/qiyafa/session` (Shopify **App Proxy**, HMAC-verified) and gets a
   conversation id + a short-lived signed token.
2. Chat messages stream from `POST {app}/api/chat` (Server-Sent Events) using that token. App Proxy
   buffers responses, so streaming goes direct; everything else (`/preorder`, `/contact`, `/rate`) goes
   through the App Proxy.
3. Claude calls tools: `search_knowledge`, `get_product`, `list_modification_options`, `show_tutorial`,
   `generate_preview`, `create_modification_request`, `open_contact_form`. Tools that show something emit
   UI cards to the widget.
4. A pre-order is only turned into a **draft order** when the shopper presses Confirm on the card.
5. The contact form saves a lead, creates/tags a Shopify customer (`fit-request`), and emails the merchant.

## Local development

Prerequisites: Node 22+, Docker (for local Postgres), a Shopify Partner account and dev store.

```powershell
npm install
copy .env.example .env      # then fill in keys
docker compose up -d        # Postgres 16 + pgvector on localhost:5432
npx prisma migrate deploy
npm run dev                 # shopify app dev: tunnels, installs on your dev store
```

Then in the dev store admin: Online Store → Themes → Customize → App embeds → enable
**Qiyafa Fitting Assistant**.

## Deploying to Azure

Resource group `qiyafa-rg` (UAE North) is shared with the `ai-agent` project. The template
`infra/main.bicep` reuses its Free F1 plan `ASP-qiyafarg-9001` and PostgreSQL server `qiyafa-db`, and
creates the web app `qiyafa-shopify-6on6cvr5tz4iu`, the storage account `qiyafamedia6on6cvr5tz4iu` and
the database `qiyafa_shopify` (pgvector enabled).

```powershell
copy infra\main.parameters.example.json infra\main.parameters.json   # fill in secrets (gitignored)
az deployment group what-if -g qiyafa-rg -f infra/main.bicep -p '@infra/main.parameters.json'
az deployment group create  -g qiyafa-rg -f infra/main.bicep -p '@infra/main.parameters.json'
```

The template owns **all** app settings of the web app: add keys to `main.parameters.json` and redeploy
rather than editing settings in the portal.

Code deploys from GitHub Actions on every push to `main`, using the repository secret
`AZURE_WEBAPP_PUBLISH_PROFILE` (portal → web app → Download publish profile).

App URL: https://qiyafa-shopify-6on6cvr5tz4iu.azurewebsites.net — use it as `application_url` in
`shopify.app.toml`.

## AI providers

- **Chat:** Claude via `@anthropic-ai/sdk`. Model `CLAUDE_MODEL` (default `claude-opus-5-5`), effort
  `CLAUDE_EFFORT` (default `low` for snappy storefront replies). Server-side refusal fallbacks are enabled.
- **Embeddings:** `EMBEDDING_PROVIDER` = `voyage` (default), `azure-openai` or `openai`. Vectors are
  1024-dimensional; changing the size requires a migration.
- **Preview images:** `IMAGE_PROVIDER` = `azure-openai` (default), `openai` or `none`.

## App Store readiness

- Mandatory compliance webhooks: `app/routes/webhooks.compliance.tsx`
- Billing plans (Free / Growth / Pro): `app/lib/plans.ts`, `app/routes/app.billing.tsx`
- The app reads customer data (contact leads), so request **protected customer data** access in the
  Partner dashboard before submitting.
