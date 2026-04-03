/**
 * Auth0 Post-Login Action — OpenClaw Airlock
 * PRD §14.3 — "Post-Login Action: Inject Custom Claims"
 *
 * SETUP INSTRUCTIONS:
 * 1. In your Auth0 Dashboard → Actions → Library, create a new action.
 * 2. Choose "Login / Post Login" as the trigger.
 * 3. Paste this code and deploy.
 * 4. In your Auth0 Dashboard → Actions → Flows → Login, drag this action
 *    into the flow between "Start" and "Complete".
 *
 * WHAT THIS DOES:
 * Injects two custom claims into every access token issued by Auth0:
 *
 *   https://openclaw-airlock.com/agent_authorized: true
 *     ↳ The Airlock backend verifies this claim to confirm the token came
 *       from a real Auth0 session (not a forged JWT).
 *
 *   https://openclaw-airlock.com/user_id: "<auth0|user_sub>"
 *     ↳ Used by the Airlock to associate token vault exchanges and audit
 *       log entries with the specific Auth0 user identity.
 *
 * NAMESPACE:
 * Auth0 requires custom claims to use a namespaced URL to avoid conflicts
 * with standard OIDC claims. "https://openclaw-airlock.com/" is the
 * namespace used throughout this project.
 *
 * STEP-UP RE-AUTH NOTE:
 * When the user clicks "Re-authenticate & Approve" in the dashboard,
 * the Airlock redirects to Auth0 with prompt=login. Auth0 runs this
 * action again, ensuring the fresh access token still carries the
 * agent_authorized claim. The Airlock backend uses this fresh token
 * (passed as subject_token) for the Token Vault exchange.
 */
exports.onExecutePostLogin = async (event, api) => {
  // Inject the Airlock authorization marker.
  // The Airlock backend (express-oauth2-jwt-bearer) checks for this claim
  // in addition to the standard audience and issuer validation.
  api.accessToken.setCustomClaim(
    "https://openclaw-airlock.com/agent_authorized",
    true
  );

  // Inject the Auth0 user ID so the Airlock can correlate this token
  // with audit log entries and Token Vault exchange requests without
  // calling the Auth0 Management API on every request.
  api.accessToken.setCustomClaim(
    "https://openclaw-airlock.com/user_id",
    event.user.user_id
  );

  // Optional: inject the user's email for human-readable audit trail entries.
  // Remove this if you do not want PII in the access token.
  if (event.user.email) {
    api.accessToken.setCustomClaim(
      "https://openclaw-airlock.com/user_email",
      event.user.email
    );
  }

  // Optional: block login entirely if the user has not been explicitly
  // authorized to use the Airlock (useful for restricting to a team).
  // Uncomment and set ALLOWED_EMAILS in Action Secrets if desired:
  //
  // const allowedEmails = (event.secrets.ALLOWED_EMAILS ?? "").split(",").map(s => s.trim());
  // if (allowedEmails.length && !allowedEmails.includes(event.user.email)) {
  //   api.access.deny("You are not authorized to use OpenClaw Airlock.");
  //   return;
  // }
};
