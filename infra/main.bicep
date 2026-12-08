// Qiyafa AI Fitting Assistant — Azure infrastructure (UAE North).
// App Service (Linux, Node 22) + PostgreSQL Flexible Server (pgvector)
// + Blob Storage (preview images, tutorial videos) + Front Door + App Insights.
//
// Deploy:  az deployment group create -g <rg> -f infra/main.bicep -p infra/main.parameters.json

targetScope = 'resourceGroup'

@description('Short name used as a prefix for every resource (lowercase letters/numbers).')
@minLength(3)
@maxLength(12)
param appName string = 'qiyafa'

param location string = 'uaenorth'

@description('PostgreSQL administrator login.')
param postgresAdminUser string = 'qiyafaadmin'

@secure()
@description('PostgreSQL administrator password.')
param postgresAdminPassword string

@secure()
param shopifyApiKey string

@secure()
param shopifyApiSecret string

@secure()
param anthropicApiKey string

@secure()
@description('Voyage AI key for embeddings (leave empty if using Azure OpenAI embeddings).')
param voyageApiKey string = ''

@description('Azure OpenAI endpoint for preview images (e.g. https://myaoai.openai.azure.com).')
param azureOpenAIEndpoint string = ''

@secure()
param azureOpenAIApiKey string = ''

@secure()
param smtpPass string = ''
param smtpHost string = ''
param smtpUser string = ''
param mailFrom string = 'no-reply@qiyafa.com'

param appServiceSku string = 'P1v3'

var suffix = uniqueString(resourceGroup().id)
var webAppName = '${appName}-app-${suffix}'
var pgName = '${appName}-pg-${suffix}'
var storageName = take('${appName}st${suffix}', 24)
var dbName = 'qiyafa'
var scopes = 'read_products,write_draft_orders,read_customers,write_customers'

// ---------------- Monitoring ----------------
resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${appName}-logs-${suffix}'
  location: location
  properties: { sku: { name: 'PerGB2018' }, retentionInDays: 30 }
}

resource insights 'Microsoft.Insights/components@2020-02-02' = {
  name: '${appName}-ai-${suffix}'
  location: location
  kind: 'web'
  properties: { Application_Type: 'web', WorkspaceResourceId: logs.id }
}

// ---------------- PostgreSQL + pgvector ----------------
resource pg 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: pgName
  location: location
  sku: { name: 'Standard_B2s', tier: 'Burstable' }
  properties: {
    version: '16'
    administratorLogin: postgresAdminUser
    administratorLoginPassword: postgresAdminPassword
    storage: { storageSizeGB: 32, autoGrow: 'Enabled' }
    backup: { backupRetentionDays: 7, geoRedundantBackup: 'Disabled' }
    highAvailability: { mode: 'Disabled' }
    network: { publicNetworkAccess: 'Enabled' }
  }
}

// pgvector must be allow-listed before `CREATE EXTENSION vector` can run.
resource pgExtensions 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2024-08-01' = {
  parent: pg
  name: 'azure.extensions'
  properties: { value: 'VECTOR', source: 'user-override' }
}

resource pgDb 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: pg
  name: dbName
  properties: { charset: 'UTF8', collation: 'en_US.utf8' }
  dependsOn: [pgExtensions]
}

// Allows connections from Azure services (App Service outbound IPs).
resource pgAllowAzure 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2024-08-01' = {
  parent: pg
  name: 'AllowAzureServices'
  properties: { startIpAddress: '0.0.0.0', endIpAddress: '0.0.0.0' }
}

// ---------------- Blob Storage ----------------
resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: true // preview images + videos are public media for the storefront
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

// ---------------- App Service ----------------
resource plan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: '${appName}-plan-${suffix}'
  location: location
  kind: 'linux'
  sku: { name: appServiceSku }
  properties: { reserved: true }
}

resource frontDoor 'Microsoft.Cdn/profiles@2024-02-01' = {
  name: '${appName}-fd-${suffix}'
  location: 'global'
  sku: { name: 'Standard_AzureFrontDoor' }
}

resource appEndpoint 'Microsoft.Cdn/profiles/afdEndpoints@2024-02-01' = {
  parent: frontDoor
  name: '${appName}-app-${suffix}'
  location: 'global'
  properties: { enabledState: 'Enabled' }
}

resource mediaEndpoint 'Microsoft.Cdn/profiles/afdEndpoints@2024-02-01' = {
  parent: frontDoor
  name: '${appName}-media-${suffix}'
  location: 'global'
  properties: { enabledState: 'Enabled' }
}

var appPublicUrl = 'https://${appEndpoint.properties.hostName}'
var mediaPublicUrl = 'https://${mediaEndpoint.properties.hostName}'

resource web 'Microsoft.Web/sites@2023-12-01' = {
  name: webAppName
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    siteConfig: {
      linuxFxVersion: 'NODE|22-lts'
      alwaysOn: true
      http20Enabled: true
      minTlsVersion: '1.2'
      ftpsState: 'Disabled'
      healthCheckPath: '/healthz'
      appCommandLine: 'npm run setup && npm run start'
      appSettings: [
        { name: 'NODE_ENV', value: 'production' }
        { name: 'PORT', value: '8080' }
        { name: 'WEBSITES_PORT', value: '8080' }
        { name: 'SCM_DO_BUILD_DURING_DEPLOYMENT', value: 'false' }
        { name: 'SHOPIFY_APP_URL', value: appPublicUrl }
        { name: 'SHOPIFY_API_KEY', value: shopifyApiKey }
        { name: 'SHOPIFY_API_SECRET', value: shopifyApiSecret }
        { name: 'SCOPES', value: scopes }
        { name: 'DATABASE_URL', value: 'postgresql://${postgresAdminUser}:${uriComponent(postgresAdminPassword)}@${pg.properties.fullyQualifiedDomainName}:5432/${dbName}?sslmode=require&connection_limit=10' }
        { name: 'ANTHROPIC_API_KEY', value: anthropicApiKey }
        { name: 'CLAUDE_MODEL', value: 'claude-opus-5-5' }
        { name: 'CLAUDE_EFFORT', value: 'low' }
        { name: 'EMBEDDING_PROVIDER', value: empty(voyageApiKey) ? 'azure-openai' : 'voyage' }
        { name: 'VOYAGE_API_KEY', value: voyageApiKey }
        { name: 'IMAGE_PROVIDER', value: empty(azureOpenAIEndpoint) ? 'none' : 'azure-openai' }
        { name: 'AZURE_OPENAI_ENDPOINT', value: azureOpenAIEndpoint }
        { name: 'AZURE_OPENAI_API_KEY', value: azureOpenAIApiKey }
        { name: 'AZURE_STORAGE_ACCOUNT', value: storage.name } // managed identity, no key
        { name: 'CDN_BASE_URL', value: mediaPublicUrl }
        { name: 'SMTP_HOST', value: smtpHost }
        { name: 'SMTP_USER', value: smtpUser }
        { name: 'SMTP_PASS', value: smtpPass }
        { name: 'MAIL_FROM', value: mailFrom }
        { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: insights.properties.ConnectionString }
      ]
    }
  }
}

// Web app identity may write blobs (Storage Blob Data Contributor).
resource blobRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, web.id, 'blob-contributor')
  scope: storage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'ba92f5b4-2d11-453d-a403-e96b0029c9fe')
    principalId: web.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

// ---------------- Front Door routing ----------------
resource appOrigins 'Microsoft.Cdn/profiles/originGroups@2024-02-01' = {
  parent: frontDoor
  name: 'app'
  properties: {
    loadBalancingSettings: { sampleSize: 4, successfulSamplesRequired: 3, additionalLatencyInMilliseconds: 50 }
    healthProbeSettings: { probePath: '/healthz', probeRequestType: 'GET', probeProtocol: 'Https', probeIntervalInSeconds: 60 }
  }
}

resource appOrigin 'Microsoft.Cdn/profiles/originGroups/origins@2024-02-01' = {
  parent: appOrigins
  name: 'appservice'
  properties: {
    hostName: web.properties.defaultHostName
    originHostHeader: web.properties.defaultHostName
    httpsPort: 443
    priority: 1
    weight: 1000
    enabledState: 'Enabled'
  }
}

resource appRoute 'Microsoft.Cdn/profiles/afdEndpoints/routes@2024-02-01' = {
  parent: appEndpoint
  name: 'app'
  properties: {
    originGroup: { id: appOrigins.id }
    supportedProtocols: ['Https']
    patternsToMatch: ['/*']
    forwardingProtocol: 'HttpsOnly'
    httpsRedirect: 'Enabled'
    linkToDefaultDomain: 'Enabled'
    // No caching: the app is dynamic and the chat endpoint streams.
  }
  dependsOn: [appOrigin]
}

resource mediaOrigins 'Microsoft.Cdn/profiles/originGroups@2024-02-01' = {
  parent: frontDoor
  name: 'media'
  properties: {
    loadBalancingSettings: { sampleSize: 4, successfulSamplesRequired: 3, additionalLatencyInMilliseconds: 50 }
  }
}

resource mediaOrigin 'Microsoft.Cdn/profiles/originGroups/origins@2024-02-01' = {
  parent: mediaOrigins
  name: 'blob'
  properties: {
    hostName: '${storage.name}.blob.${environment().suffixes.storage}'
    originHostHeader: '${storage.name}.blob.${environment().suffixes.storage}'
    httpsPort: 443
    priority: 1
    weight: 1000
    enabledState: 'Enabled'
  }
}

resource mediaRoute 'Microsoft.Cdn/profiles/afdEndpoints/routes@2024-02-01' = {
  parent: mediaEndpoint
  name: 'media'
  properties: {
    originGroup: { id: mediaOrigins.id }
    supportedProtocols: ['Https']
    patternsToMatch: ['/*']
    forwardingProtocol: 'HttpsOnly'
    httpsRedirect: 'Enabled'
    linkToDefaultDomain: 'Enabled'
    cacheConfiguration: {
      queryStringCachingBehavior: 'IgnoreQueryString'
      compressionSettings: { isCompressionEnabled: false }
    }
  }
  dependsOn: [mediaOrigin]
}

output webAppName string = web.name
output appUrl string = appPublicUrl
output mediaUrl string = mediaPublicUrl
output postgresHost string = pg.properties.fullyQualifiedDomainName
output storageAccount string = storage.name
