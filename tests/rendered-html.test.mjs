import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function withPreview(callback) {
  const port = 43_000 + (process.pid % 1_000);
  const preview = spawn("npm", ["run", "dev", "--", "--port", String(port)], {
    cwd: new URL("..", import.meta.url),
    env: { ...process.env, NO_COLOR: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  preview.stdout.on("data", (chunk) => { output += chunk; });
  preview.stderr.on("data", (chunk) => { output += chunk; });

  try {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      let response;
      try {
        response = await fetch(`http://localhost:${port}/`, {
          headers: { accept: "text/html" },
        });
      } catch {
        // The preview process is still starting.
      }
      if (response?.ok) return await callback(response, `http://localhost:${port}`);
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`Preview did not start in time.\n${output}`);
  } finally {
    preview.kill("SIGTERM");
  }
}

test("renders Njora locally without requiring authentication", async () => {
  await withPreview(async (response, baseUrl) => {
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");

    const html = await response.text();
    assert.match(html, /<title>Njora – Verstehe, was war\. Gestalte, was kommt\.<\/title>/i);
    assert.match(html, /Njora wird geladen/);
    assert.match(html, /<meta name="robots" content="noindex,\s*nofollow"/i);
    assert.match(html, /favicon\.png/);
    assert.match(html, /manifest\.webmanifest/);
    assert.match(html, /apple-touch-icon\.png/);
    assert.doesNotMatch(html, /<link rel="canonical"/);
    assert.doesNotMatch(html, /codex-preview|Klarbudget|Your site is taking shape/i);

    const accountResponse = await fetch(`${baseUrl}/api/account`, { headers: { accept: "application/json" } });
    assert.equal(accountResponse.status, 200);
    const account = await accountResponse.json();
    assert.equal(account.authenticated, true);
    assert.equal(account.user.local, true);

    const loginResponse = await fetch(`${baseUrl}/login`, { headers: { accept: "text/html" } });
    assert.equal(loginResponse.status, 200);
    const loginHtml = await loginResponse.text();
    const siteData = loginHtml.match(/<script type="application\/ld\+json">([^<]+)<\/script>/);
    assert.ok(siteData);
    const website = JSON.parse(siteData[1]);
    assert.equal(website["@type"], "WebSite");
    assert.equal(website.url, "https://njora.de/");
    assert.equal(website.name, "Njora");
    assert.match(loginHtml, /apps\.apple\.com\/de\/app\/njora\/id6832783048/);
    assert.match(loginHtml, /E-Mail-Adresse/);
    assert.match(loginHtml, /Konto erstellen/);
    assert.doesNotMatch(loginHtml, /Sign in with ChatGPT|signin-with-chatgpt/i);
    assert.doesNotMatch(loginHtml, /<html[^>]*class="native-app"/);

    const iosLogin = await fetch(`${baseUrl}/login`, {
      headers: { accept: "text/html", "user-agent": "Mozilla/5.0 Njora-iOS/1.0" },
    });
    assert.equal(iosLogin.status, 200);
    const iosLoginHtml = await iosLogin.text();
    assert.match(iosLoginHtml, /<html[^>]*class="native-app"/);
    assert.match(iosLoginHtml, /autocomplete="username"/i);

    const robots = await fetch(baseUrl + "/robots.txt");
    assert.equal(robots.status, 200);
    assert.match(await robots.text(), /^Sitemap: https:\/\/njora\.de\/sitemap\.xml$/m);
    const sitemap = await fetch(baseUrl + "/sitemap.xml");
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get("content-type"), /xml/);
    const urls = Array.from((await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g), match => match[1]);
    const paths = ["/", "/impressum", "/datenschutz", "/nutzungsbedingungen", "/support", "/kuendigen"];
    assert.deepEqual(urls.sort(), paths.map(path => "https://njora.de" + path).sort());
    const titles = new Set();
    const descriptions = new Set();
    for (const path of paths) {
      // localhost serves the app shell at /, the public page is also available at /login.
      const page = await fetch(baseUrl + (path === "/" ? "/login" : path), { headers: { accept: "text/html" } });
      assert.equal(page.status, 200);
      const body = await page.text();
      if (path !== "/kuendigen") assert.match(body, /Rheinland Solutions|Hilfe zu Njora/);
      const expected = "https://njora.de" + path;
      assert.equal(body.match(/<link rel="canonical" href="([^"]+)"/)?.[1], expected);
      assert.equal(body.match(/<meta property="og:url" content="([^"]+)"/)?.[1], expected);
      assert.equal(body.match(/<meta property="og:image" content="([^"]+)"/)?.[1], "https://njora.de/og.png");
      assert.match(body, /<meta name="robots" content="index,\s*follow/i);
      assert.doesNotMatch(body, /<meta name="robots" content="noindex/i);
      assert.equal(body.match(/<h1\b/g)?.length, 1);
      const title = body.match(/<title>([^<]+)<\/title>/)?.[1];
      const description = body.match(/<meta name="description" content="([^"]+)"/)?.[1];
      assert.ok(title && description);
      titles.add(title);
      descriptions.add(description);
    }
    assert.equal(titles.size, paths.length);
    assert.equal(descriptions.size, paths.length);
    for (const path of ["/freigaben", "/passwort-zuruecksetzen", "/email-bestaetigen", "/offline.html"]) {
      const page = await fetch(baseUrl + path, { headers: { accept: "text/html" } });
      assert.equal(page.status, 200);
      assert.match(await page.text(), /<meta name="robots" content="noindex/i);
    }

    const email = `auth-${process.pid}-${Date.now()}@example.invalid`;
    const password = "Test-Passwort-2026!";
    const authHeaders = { "Content-Type": "application/json", Origin: baseUrl };
    const registration = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ email, password }),
    });
    assert.equal(registration.status, 201);
    const registrationCookie = registration.headers.get("set-cookie") ?? "";
    assert.match(registrationCookie, /geldraum_session=/);
    assert.match(registrationCookie, /HttpOnly/i);
    assert.match(registrationCookie, /SameSite=Lax/i);

    const logout = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Origin: baseUrl, Cookie: registrationCookie.split(";", 1)[0] },
    });
    assert.equal(logout.status, 200);

    const invalidLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ email, password: "Falsches-Passwort!" }),
    });
    assert.equal(invalidLogin.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ email, password }),
    });
    assert.equal(login.status, 200);
    assert.equal((await login.json()).user.email, email);
    const loginCookie = login.headers.get("set-cookie") ?? "";
    assert.match(loginCookie, /geldraum_session=/);

    const profileResponse = await fetch(baseUrl + "/api/account", { headers: { Cookie: loginCookie.split(";", 1)[0] } });
    assert.equal(profileResponse.status, 200);
    assert.equal((await profileResponse.json()).user.email, email);

    const deletion = await fetch(`${baseUrl}/api/account`, {
      method: "DELETE",
      headers: { Origin: baseUrl, Cookie: loginCookie.split(";", 1)[0] },
    });
    assert.equal(deletion.status, 200);

    const missingPassword = await fetch(baseUrl + "/api/auth/verify-email", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ token: "invalid" }),
    });
    assert.equal(missingPassword.status, 400);
    assert.match((await missingPassword.json()).error, /Passwort/);

    const unavailableMail = await fetch(baseUrl + "/api/auth/forgot-password", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ email }),
    });
    assert.equal(unavailableMail.status, 503);

    const wrongPassword = () => fetch(baseUrl + "/api/auth/login", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ email, password: "Falsches-Passwort!" }),
    });
    await Promise.all(Array.from({ length: 5 }, wrongPassword));
    assert.equal((await wrongPassword()).status, 429);

    const manifestResponse = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestResponse.status, 200);
    const manifest = await manifestResponse.json();
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.orientation, undefined);

    const workerResponse = await fetch(`${baseUrl}/sw.js`);
    assert.equal(workerResponse.status, 200);
    const worker = await workerResponse.text();
    assert.match(worker, /caches\.open|addEventListener\("fetch"/);
    assert.match(worker, /url\.pathname\.startsWith\("\/api\/"\)/);
    assert.doesNotMatch(worker, /cache\.put\(request.*\/api\//s);

    const offlineResponse = await fetch(`${baseUrl}/offline.html`);
    assert.equal(offlineResponse.status, 200);
    assert.match(await offlineResponse.text(), /Deine Daten bleiben geschützt/);
  });
});

test("keeps finance plans and market quotes behind password sessions", async () => {
  const [route, adminRoute, adminAuthRoute, quoteRoute, searchRoute, passwordAuth, loginRoute, registerRoute, logoutRoute, loginPage, page, layout, localHost, schema, viteConfig, authEmail, verifyRoute, resetRoute, resetPage, manifest, installCard, nativeSettings] = await Promise.all([
    readFile(new URL("../app/api/account/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/admin/testers/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/admin/auth/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/market/quotes/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/market/search/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/password-auth.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/auth/login/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/auth/register/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/auth/logout/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/login/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/local-host.ts", import.meta.url), "utf8"),
    readFile(new URL("../db/schema.ts", import.meta.url), "utf8"),
    readFile(new URL("../vite.config.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/auth-email.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/auth/verify-email/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/auth/reset-password/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/passwort-zuruecksetzen/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"),
    readFile(new URL("../app/install-app-card.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/native-settings-card.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(viteConfig, /readFileSync/);
  assert.match(viteConfig, /return \{ d1: "DB", r2: null \}/);
  assert.match(schema, /financePlans/);
  assert.match(schema, /revision/);
  assert.match(schema, /authCredentials/);
  assert.match(schema, /authSessions/);
  assert.match(schema, /authAttempts/);
  assert.match(schema, /authActionTokens/);
  assert.match(route, /getSessionIdentity\(request\)/);
  assert.match(route, /isLocalHostname\(hostname\)/);
  assert.match(route, /local: identity\.local/);
  assert.match(route, /identity\.emailMask/);
  assert.match(route, /user_activity/);
  assert.match(route, /WHERE user_id = \?/);
  assert.match(route, /body\.revision !== existing\.revision/);
  assert.match(route, /if \(!isSameOrigin\(request\)\)/);
  assert.doesNotMatch(route, /body\.(userId|email)/);
  assert.match(route, /isPlan\(body.plan\)/);
  assert.match(quoteRoute, /isRequestAuthenticated\(request\)/);
  assert.match(searchRoute, /isRequestAuthenticated\(request\)/);
  assert.match(quoteRoute, /body.symbols.length > 20/);
  assert.match(adminRoute, /GELDRAUM_ADMIN_TOKEN/);
  assert.match(adminRoute, /validToken\(provided, expected\)/);
  assert.match(adminRoute, /testerCode: `T-\$\{row\.user_id\.slice\(0, 10\)/);
  assert.doesNotMatch(adminRoute, /plan_json|display_name/);
  assert.match(adminAuthRoute, /GELDRAUM_ADMIN_USER_ID/);
  assert.match(adminAuthRoute, /verifyPasswordAccount/);
  assert.match(adminAuthRoute, /equalSecret\(result\.id, expectedUserId\)/);
  assert.match(passwordAuth, /bcryptHash/);
  assert.match(passwordAuth, /PASSWORD_COST = 11/);
  assert.match(passwordAuth, /PASSWORD_SCHEME = "bcrypt"/);
  assert.match(passwordAuth, /httpOnly: true/);
  assert.match(passwordAuth, /sameSite: "lax"/);
  assert.match(passwordAuth, /LOGIN_MAX_FAILURES = 5/);
  assert.match(passwordAuth, /auth_sessions/);
  assert.match(passwordAuth, /auth_action_tokens/);
  assert.match(passwordAuth, /email_verified_at/);
  assert.match(passwordAuth, /__Host-njora_session/);
  assert.match(passwordAuth, /LEGACY_SESSION_COOKIE/);
  assert.match(passwordAuth, /crypto\.getRandomValues\(new Uint8Array\(32\)\)/);
  assert.match(passwordAuth, /VERIFY_EMAIL_SECONDS = 60 \* 60 \* 24/);
  assert.match(passwordAuth, /RESET_PASSWORD_SECONDS = 60 \* 30/);
  assert.match(passwordAuth, /process\.env\.NODE_ENV === "production"/);
  assert.match(passwordAuth, /bcryptCompare/);
  assert.doesNotMatch(passwordAuth, /oai-authenticated-user|ChatGPT/);
  assert.match(loginRoute, /loginPasswordAccount/);
  assert.match(registerRoute, /registerPasswordAccount/);
  assert.match(registerRoute, /emailVerificationRequired/);
  assert.match(registerRoute, /authEmailConfigured/);
  assert.match(logoutRoute, /destroySession/);
  assert.match(loginPage, /autocomplete="current-password"|current-password/);
  assert.match(loginPage, /Mindestens 10 Zeichen/);
  assert.match(loginPage, /Passwort vergessen/);
  assert.match(loginPage, /Bestätigungs-E-Mail erneut senden/);
  assert.match(authEmail, /api\.resend\.com\/emails/);
  assert.match(authEmail, /Idempotency-Key/);
  assert.match(authEmail, /AUTH_PUBLIC_ORIGIN/);
  assert.match(verifyRoute, /confirmEmailVerification/);
  assert.match(verifyRoute, /export async function POST/);
  assert.match(resetRoute, /resetPasswordWithToken/);
  assert.match(resetPage, /useAuthLinkToken\(\)/);
  const authLink = await readFile(new URL("../app/auth-link.ts", import.meta.url), "utf8");
  assert.match(authLink, /history\.replaceState\(history\.state, "", location\.pathname \+ location\.search\)/);
  assert.match(localHost, /normalized === "localhost"/);
  assert.match(localHost, /normalized\.endsWith\("\.localhost"\)/);
  assert.match(localHost, /normalized === "127\.0\.0\.1"/);
  assert.match(localHost, /normalized === "\[::1\]"/);
  assert.doesNotMatch(localHost, /192\.168|10\.0\./);
  assert.match(page, /isLocalHostname\(window\.location\.hostname\)/);
  assert.match(page, /Keine Anmeldung erforderlich/);
  assert.match(installCard, /Als App auf dem iPhone/);
  assert.match(installCard, /Zum Home-Bildschirm/);
  assert.match(nativeSettings, /LocalNotifications\.schedule/);
  assert.match(page, /@capacitor\/share/);
  assert.match(page, /fetch\("\/api\/auth\/logout"/);
  assert.match(layout, /viewportFit: "cover"/);
  assert.match(layout, /appleWebApp: \{ capable: true/);
  assert.match(layout, /PwaRegistration/);
  assert.doesNotMatch(layout, /next\/font\/google/);
  assert.doesNotMatch(manifest, /"orientation"/);
  assert.match(page, /Diese lokalen Daten gehören mir|Gehört dieser Finanzplan dir/);
  assert.match(page, /Kurzer Fragebogen · etwa 3 Minuten/);
  assert.match(page, /Schritt \{onboardingStep \+ 1\} von/);
  assert.match(page, /Pflicht/);
  assert.match(page, /Optional/);
  assert.match(page, /Njora starten/);
  assert.match(page, /function onboardingIssue/);
  assert.match(page, /Depot & Ersparnisse/);
  assert.match(page, /Kurs in Euro/);
  assert.doesNotMatch(page + quoteRoute + searchRoute, /finance\.yahoo|loadDelayedQuotes|searchDelayed/);
  assert.doesNotMatch(page, /localStorage\.setItem/);
  assert.match(page, /Account und Finanzdaten löschen/);
  assert.doesNotMatch(page + loginPage + route + quoteRoute + searchRoute, /signin-with-chatgpt|signout-with-chatgpt|getChatGPTUser/);
});

test("provides a native Next.js build and server-only D1 adapter for Vercel", async () => {
  const [packageJson, vercelConfig, nextConfig, adapter, proxy, registerRoute, accountRoute, declarations, readme] = await Promise.all([
    readFile(new URL("../package.json", import.meta.url), "utf8"),
    readFile(new URL("../vercel.json", import.meta.url), "utf8"),
    readFile(new URL("../next.config.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/vercel/cloudflare-workers.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/vercel/proxy-api.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/auth/register/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/account/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../cloudflare-workers.d.ts", import.meta.url), "utf8"),
    readFile(new URL("../README.md", import.meta.url), "utf8"),
  ]);

  assert.match(packageJson, /"build:vercel":\s*"VERCEL=1 next build"/);
  assert.match(vercelConfig, /"framework":\s*"nextjs"/);
  assert.match(vercelConfig, /"buildCommand":\s*"npm run build:vercel"/);
  assert.match(nextConfig, /"cloudflare:workers":\s*"\.\/app\/vercel\/cloudflare-workers\.ts"/);
  assert.match(adapter, /import "server-only"/);
  assert.match(adapter, /api\.cloudflare\.com\/client\/v4\/accounts/);
  assert.match(adapter, /CLOUDFLARE_D1_API_TOKEN/);
  assert.match(adapter, /cache: "no-store"/);
  assert.doesNotMatch(adapter, /Bearer\s+[A-Za-z0-9_-]{20,}/);
  assert.match(proxy, /needsCloudflareBackendProxy/);
  assert.match(proxy, /DEFAULT_BACKEND_ORIGIN/);
  assert.match(proxy, /origin\.protocol !== "https:"/);
  assert.match(proxy, /incomingOrigin !== incomingUrl\.origin/);
  assert.match(proxy, /Incomplete Cloudflare D1 configuration/);
  assert.match(proxy, /contentLength > bodyLimit/);
  assert.match(proxy, /__Host-njora_session/);
  assert.match(proxy, /getSetCookie/);
  assert.match(registerRoute, /if \(needsCloudflareBackendProxy\(\)\) return proxyApiRequest\(request\)/);
  assert.match(accountRoute, /if \(needsCloudflareBackendProxy\(\)\) return proxyApiRequest\(request\)/);
  assert.match(declarations, /declare module "cloudflare:workers"/);
  assert.match(readme, /Deployment auf Vercel/);
  assert.match(readme, /D1 Read und D1 Write/);
  assert.match(readme, /automatisch serverseitig\s+an das bestehende Cloudflare-Backend/);
});

test("every account deletion confirmation offers subscription management even without a provider result", async () => {
  const [web, app, settings] = await Promise.all([
    "../app/page.tsx", "../ios/App/App/NjoraApp.swift", "../ios/App/App/NjoraEditors.swift",
  ].map(path => readFile(new URL(path, import.meta.url), "utf8")));
  const panel = web.match(/<details className="danger-zone">([\s\S]*?)<\/details>/)?.[1];
  assert.ok(panel);
  assert.match(panel, /!cloudUser\?\.local && <p>Ein Web-Abo endet sofort/);
  assert.match(panel, /https:\/\/apps\.apple\.com\/account\/subscriptions/);
  assert.doesNotMatch(panel, /billing\s*&&|billing\?*\.provider/);
  assert.match(panel, /Endgültig löschen/);
  assert.match(app, /\.accountDeletionDialog\(isPresented: \$confirmDelete\)/);
  assert.match(settings, /\.accountDeletionDialog\(isPresented: \$delete\)/);
  const dialog = app.match(/private struct AccountDeletionConfirmation[\s\S]*?\n\}/)?.[0];
  assert.ok(dialog);
  assert.match(dialog, /https:\/\/apps\.apple\.com\/account\/subscriptions/);
  assert.match(dialog, /App-Store-Abo läuft nach der Kontolöschung weiter/);
  assert.match(dialog, /role: \.destructive, action: delete/);
  assert.match(dialog, /role: \.cancel/);
});
