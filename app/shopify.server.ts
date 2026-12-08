import "@shopify/shopify-app-react-router/adapters/node";
import {
  ApiVersion,
  AppDistribution,
  BillingInterval,
  shopifyApp,
} from "@shopify/shopify-app-react-router/server";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import prisma from "./db.server";

import { PLAN_GROWTH, PLAN_PRO } from "./lib/plans";

export { PLAN_GROWTH, PLAN_PRO };

const shopify = shopifyApp({
  apiKey: process.env.SHOPIFY_API_KEY,
  apiSecretKey: process.env.SHOPIFY_API_SECRET || "",
  apiVersion: ApiVersion.October26,
  scopes: process.env.SCOPES?.split(","),
  appUrl: process.env.SHOPIFY_APP_URL || "",
  authPathPrefix: "/auth",
  sessionStorage: new PrismaSessionStorage(prisma),
  distribution: AppDistribution.AppStore,
  billing: {
    [PLAN_GROWTH]: {
      lineItems: [{ amount: 29, currencyCode: "USD", interval: BillingInterval.Every30Days }],
      trialDays: 14,
    },
    [PLAN_PRO]: {
      lineItems: [{ amount: 79, currencyCode: "USD", interval: BillingInterval.Every30Days }],
      trialDays: 14,
    },
  },
  hooks: {
    afterAuth: async ({ session, admin }) => {
      // First install (or reinstall): create tenant row and pull the catalog.
      const { ensureShop } = await import("./lib/tenant.server");
      const { syncAllProducts } = await import("./lib/shopify/catalog.server");
      await ensureShop(session.shop);
      syncAllProducts(session.shop, admin.graphql).catch((e) =>
        console.error(`[install] product sync failed for ${session.shop}`, e),
      );
    },
  },
  future: {
    expiringOfflineAccessTokens: true,
  },
  ...(process.env.SHOP_CUSTOM_DOMAIN
    ? { customShopDomains: [process.env.SHOP_CUSTOM_DOMAIN] }
    : {}),
});

export default shopify;
export const apiVersion = ApiVersion.October26;
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
export const authenticate = shopify.authenticate;
export const unauthenticated = shopify.unauthenticated;
export const login = shopify.login;
export const registerWebhooks = shopify.registerWebhooks;
export const sessionStorage = shopify.sessionStorage;
