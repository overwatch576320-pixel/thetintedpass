import fs from "node:fs";
import path from "node:path";
import { ROUTE_SEO, SITE_NAME, SITE_URL, DEFAULT_OG_IMAGE } from "../src/data/seoConfig.js";

const DIST = path.resolve(process.cwd(), "dist");
const baseHtmlPath = path.join(DIST, "index.html");

if (!fs.existsSync(baseHtmlPath)) {
  throw new Error("dist/index.html not found. Run vite build first.");
}

const baseHtml = fs.readFileSync(baseHtmlPath, "utf8");

function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function buildNoscriptHtml(meta) {
  return `
      <noscript>
        <main style="max-width:760px;margin:40px auto;padding:20px;font-family:system-ui,sans-serif;line-height:1.6;">
          <h1>${escapeHtml(meta.h1)}</h1>
          <p>${escapeHtml(meta.summary)}</p>
          <p>${escapeHtml(meta.description)}</p>
          <nav aria-label="Primary links">
            <a href="/">Home</a> ·
            <a href="/journey">Ladakh Art Tours</a> ·
            <a href="/journey/first-light">First Light (10 Days)</a> ·
            <a href="/journey/heartland">Heartland Passage (13 Days)</a> ·
            <a href="/journey/beyond-the-blue">Beyond the Blue (14 Days)</a> ·
            <a href="/journey/grand-traverse">Grand Traverse (15 Days)</a> ·
            <a href="/explore-ladakh">Explore Ladakh Map</a> ·
            <a href="/art-experience">Art Experience</a> ·
            <a href="/philosophy">Philosophy</a> ·
            <a href="/contact">Contact</a>
          </nav>
        </main>
      </noscript>
    `;
}

function injectRouteMetadata(html, routePath, meta) {
  const canonicalUrl = `${SITE_URL}${meta.canonicalPath}`;
  const isAdmin = routePath === "/admin";

  let out = html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(meta.title)}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="description" content="${escapeHtml(meta.description)}" />`
    )
    .replace(
      /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="robots" content="${escapeHtml(meta.robots)}" />`
    )
    .replace(
      /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
      `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:title" content="${escapeHtml(meta.title)}" />`
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:description" content="${escapeHtml(meta.description)}" />`
    )
    .replace(
      /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`
    )
    .replace(
      /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:image" content="${escapeHtml(DEFAULT_OG_IMAGE)}" />`
    )
    .replace(
      /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:title" content="${escapeHtml(meta.title)}" />`
    )
    .replace(
      /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:description" content="${escapeHtml(meta.description)}" />`
    );

  if (isAdmin) {
    const adminTags = [
      '    <link rel="manifest" href="/admin-manifest.webmanifest" data-ttp-admin-pwa="true" />',
      '    <link rel="apple-touch-icon" href="/admin-icon-512.png" data-ttp-admin-pwa="true" />',
      '    <meta name="mobile-web-app-capable" content="yes" data-ttp-admin-pwa="true" />',
      '    <meta name="apple-mobile-web-app-capable" content="yes" data-ttp-admin-pwa="true" />',
      '    <meta name="apple-mobile-web-app-title" content="TTP Studio" data-ttp-admin-pwa="true" />',
    ].join("\n");
    out = out.replace("</head>", `${adminTags}\n  </head>`);
  } else {
    out = out.replace('<div id="root"></div>', `<div id="root">${buildNoscriptHtml(meta)}</div>`);
  }

  return out;
}

// 1. Enrich root dist/index.html with semantic <noscript> fallback
fs.writeFileSync(baseHtmlPath, injectRouteMetadata(baseHtml, "/", ROUTE_SEO["/"]), "utf8");

// 2. Generate HTTP-200 clean-URL static HTML pages for GitHub Pages (plus alias routes)
const aliasRoutes = {
  "/journeys/first-light": ROUTE_SEO["/journey/first-light"],
  "/journeys/heartland": ROUTE_SEO["/journey/heartland"],
  "/journeys/beyond-the-blue": ROUTE_SEO["/journey/beyond-the-blue"],
  "/journeys/grand-traverse": ROUTE_SEO["/journey/grand-traverse"],
};

const allStaticRoutes = { ...ROUTE_SEO, ...aliasRoutes };

for (const [routePath, meta] of Object.entries(allStaticRoutes)) {
  if (routePath === "/") continue;
  const relFile = `${routePath.replace(/^\/+/, "")}.html`;
  const targetPath = path.join(DIST, relFile);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, injectRouteMetadata(baseHtml, routePath, meta), "utf8");
}

// 3. Generate GitHub Pages SPA 404 fallback
fs.writeFileSync(path.join(DIST, "404.html"), fs.readFileSync(baseHtmlPath, "utf8"), "utf8");

console.log(
  `[SEO] Generated ${Object.keys(allStaticRoutes).length} pre-rendered route pages + 404 fallback for ${SITE_NAME}.`
);
