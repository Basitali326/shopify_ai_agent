// Qiyafa AI Fitting Assistant — Azure infrastructure (UAE North).
//
// Shares the resource group with the existing ai-agent project and reuses:
//   - App Service plan  ASP-qiyafarg-9001 (Free F1, Linux)
//   - PostgreSQL server qiyafa-db (a separate database `qiyafa_shopify` is created on it)
// Creates:
//   - Web app (Node 22) for this Shopify app
//   - Storage account with `previews` and `tutorials` containers
//   - pgvector allow-listed on qiyafa-db (the existing databases are untouched)
//
// Front Door is not deployed yet: set mediaBaseUrl later to route media through a CDN.
//
// Deploy:
//   az deployment group what-if -g qiyafa-rg -f infra/main.bicep -p infra/main.parameters.json
//   az deployment group create  -g qiyafa-rg -f infra/main.bicep -p infra/main.parameters.json

targetScope = 'resourceGroup'

param location string = resourceGroup().location

@description('Existing App Service plan to host the web app on.')
param existingPlanName string = 'ASP-qiyafarg-9001'

@description('Existing PostgreSQL Flexible Server to create the database on.')
param existingPostgresServerName string = 'qiyafa-db'

param postgresAdminUser string = 'qiyafa_admin'

@secure()
@description('Admin password of the existing PostgreSQL server.')
param postgresAdminPassword string

param databaseName string = 'qiyafa_shopify'

@description('Set true on Basic (B1) or higher plans; Free F1 does not support Always On.')
param alwaysOn bool = false

// ----- App secrets: leave empty until you have them, then redeploy. -----
@secure()
param shopifyApiKey string = ''
@secure()
param shopifyApiSecret string = ''
@secure()
param anthropicApiKey string = ''
@secure()
param voyageApiKey string = ''
param azureOpenAIEndpoint string = ''
@secure()
param azureOpenAIApiKey string = ''
param smtpHost string = ''
param smtpUser string = ''
@secure()
param smtpPass string = ''
param mailFrom string = 'no-reply@qiyafa.com'

@description('Optional CDN / Front Door base URL for media. Empty = serve straight from Blob Storage.')
param mediaBaseUrl string = ''

@description('Custom app URL (e.g. a Front Door or custom domain). Empty = the web app default hostname.')
param appUrlOverride string = ''

var suffix = uniqueString(resourceGroup().id, 'qiyafa-shopify')
var webAppName = 'qiyafa-shopify-${suffix}'
var storageName = take('qiyafamedia${suffix}', 24)
var scopes = 'read_products,write_draft_orders,read_customers,write_customers'

// ---------------- Existing resources ----------------
resource plan 'Microsoft.Web/serverfarms@2023-12-01' existing = {
  name: existingPlanName
}

resource pg 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' existing = {
  name: existingPostgresServerName
}

// pgvector must be allow-listed before `CREATE EXTENSION vector` can run.
// The server had no extensions allow-listed, so this adds VECTOR only.
resource pgExtensions 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2024-08-01' = {
  parent: pg
  name: 'azure.extensions'
  properties: { value: 'VECTOR', source: 'user-override' }
}

resource pgDb 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: pg
  name: databaseName
  properties: { charset: 'UTF8', collation: 'en_US.utf8' }
  dependsOn: [pgExtensions]
}

// ---------------- Blob Storage ----------------
resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: true // preview images + tutorial videos are public storefront media
    supportsHttpsTrafficOnly: true
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    cors: {
      corsRules: [
        {
          allowedOrigins: ['*']
          allowedMethods: ['GET', 'HEAD']
          allowedHeaders: ['*']
          exposedHeaders: ['*']
          maxAgeInSeconds: 3600
        }
      ]
    }
  }
}

resource previews 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'previews'
  properties: { publicAccess: 'Blob' }
}

resource tutorials 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'tutorials'
  properties: { publicAccess: 'Blob' }
}

// ---------------- Web app ----------------
resource web 'Microsoft.Web/sites@2023-12-01' = {
  name: webAppName
  location: location
  kind: 'app,linux'
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    siteConfig: {
      linuxFxVersion: 'NODE|22-lts'
      alwaysOn: alwaysOn
      http20Enabled: true
      minTlsVersion: '1.2'
      ftpsState: 'Disabled'
      appCommandLine: 'sh startup.sh'
    }
  }
}

var appUrl = empty(appUrlOverride) ? 'https://${web.properties.defaultHostName}' : appUrlOverride

// Note: this resource replaces ALL app settings on each deploy. Keep every
// setting here (secrets come from the gitignored main.parameters.json).
resource webSettings 'Microsoft.Web/sites/config@2023-12-01' = {
  parent: web
  name: 'appsettings'
  properties: {
    NODE_ENV: 'production'
    SCM_DO_BUILD_DURING_DEPLOYMENT: 'false'
    SHOPIFY_APP_URL: appUrl
    SHOPIFY_API_KEY: shopifyApiKey
    SHOPIFY_API_SECRET: shopifyApiSecret
    SCOPES: scopes
    DATABASE_URL: 'postgresql://${postgresAdminUser}:${uriComponent(postgresAdminPassword)}@${pg.properties.fullyQualifiedDomainName}:5432/${databaseName}?sslmode=require&connection_limit=5'
    ANTHROPIC_API_KEY: anthropicApiKey
    CLAUDE_MODEL: 'claude-opus-5-5'
    CLAUDE_EFFORT: 'low'
    EMBEDDING_PROVIDER: empty(voyageApiKey) && !empty(azureOpenAIEndpoint) ? 'azure-openai' : 'voyage'
    VOYAGE_API_KEY: voyageApiKey
    IMAGE_PROVIDER: empty(azureOpenAIEndpoint) ? 'none' : 'azure-openai'
    AZURE_OPENAI_ENDPOINT: azureOpenAIEndpoint
    AZURE_OPENAI_API_KEY: azureOpenAIApiKey
    // Key-based access: the deploying account cannot create role assignments
    // (Contributor role). With Owner rights, switch to managed identity +
    // AZURE_STORAGE_ACCOUNT and a Storage Blob Data Contributor role assignment.
    AZURE_STORAGE_CONNECTION_STRING: 'DefaultEndpointsProtocol=https;AccountName=${storage.name};AccountKey=${storage.listKeys().keys[0].value};EndpointSuffix=${environment().suffixes.storage}'
    CDN_BASE_URL: mediaBaseUrl
    SMTP_HOST: smtpHost
    SMTP_USER: smtpUser
    SMTP_PASS: smtpPass
    MAIL_FROM: mailFrom
  }
}

output webAppName string = web.name
output appUrl string = appUrl
output storageAccount string = storage.name
output databaseHost string = pg.properties.fullyQualifiedDomainName
output databaseName string = databaseName
