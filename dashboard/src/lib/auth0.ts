import { Auth0Client } from "@auth0/nextjs-auth0/server";

export const auth0 = new Auth0Client({
  domain: process.env.AUTH0_DOMAIN ?? "",
  clientId: process.env.AUTH0_CLIENT_ID ?? "",
  clientSecret: process.env.AUTH0_CLIENT_SECRET ?? "",
  appBaseUrl: process.env.APP_BASE_URL ?? "http://localhost:3000",
  authorizationParameters: {
    audience: process.env.AUTH0_AUDIENCE ?? "",
    scope: process.env.AUTH0_SCOPE ?? "openid profile email offline_access",
  },
});
