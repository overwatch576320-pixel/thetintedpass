import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  validateSketchbookDocument,
  validateWebsiteContentDocument,
} from "../src/utils/contentSchema.js";

const WORKER_ROOT = path.resolve(import.meta.dirname, "..");
const REPO_ROOT = path.resolve(WORKER_ROOT, "..");

// Exact baseline slot definitions from `src/data/assets.js`.
// Bundled Vite JPEG defaults stay referenced by the frontend when `src` is null,
// avoiding stale build-hashed `/assets/*.jpg` URLs inside D1.
const DEFAULT_ASSET_SLOTS = {
  homeLandscape: {
    id: "homeLandscape",
    title: "Home Mountain Landscape",
    page: "Home",
    placeholderColor: "#b8e6ee",
    placeholderBorder: "none",
    borderRadius: "0px",
    aspectRatio: "16 / 9",
    src: null,
    alt: "Trans-Himalayan mountain landscape slot",
  },
  philosophyManifesto: {
    id: "philosophyManifesto",
    title: "Philosophy Chapter 01 — The Manifesto",
    page: "Philosophy",
    placeholderColor: "#adefea",
    placeholderBorder: "none",
    borderRadius: "8px",
    aspectRatio: "473 / 248",
    src: null,
    alt: "Plein air easel and watercolor study before Ladakh monastery",
  },
  philosophyPleinAir: {
    id: "philosophyPleinAir",
    title: "Philosophy Chapter 02 — Plein Air Stillness",
    page: "Philosophy",
    placeholderColor: "#9ee6de",
    placeholderBorder: "none",
    borderRadius: "8px",
    aspectRatio: "473 / 248",
    src: null,
    alt: "Plein air easel with watercolor study beside a mountain stream and grazing sheep in Ladakh",
  },
  philosophyPigments: {
    id: "philosophyPigments",
    title: "Philosophy Chapter 03 — Mineral Pigments",
    page: "Philosophy",
    placeholderColor: "#93ded6",
    placeholderBorder: "none",
    borderRadius: "8px",
    aspectRatio: "473 / 248",
    src: null,
    alt: "Himalayan mineral pigment mulling slot",
  },
  philosophyJournal: {
    id: "philosophyJournal",
    title: "Philosophy Chapter 04 — The Bound Journal",
    page: "Philosophy",
    placeholderColor: "#89d6cd",
    placeholderBorder: "none",
    borderRadius: "8px",
    aspectRatio: "473 / 248",
    src: null,
    alt: "Accordion travel journal binding slot",
  },
  journeyExp1: {
    id: "journeyExp1",
    title: "Expedition 01 — The First Light",
    page: "Journey",
    placeholderColor: "#93ded6",
    placeholderBorder: "none",
    borderRadius: "8px",
    aspectRatio: "219 / 213",
    src: null,
    alt: "The First Light card preview",
  },
  journeyExp2: {
    id: "journeyExp2",
    title: "Expedition 02 — The Heartland Passage",
    page: "Journey",
    placeholderColor: "#adefea",
    placeholderBorder: "none",
    borderRadius: "8px",
    aspectRatio: "219 / 213",
    src: null,
    alt: "The Heartland Passage card preview",
  },
  journeyExp3: {
    id: "journeyExp3",
    title: "Expedition 03 — Beyond the Blue",
    page: "Journey",
    placeholderColor: "#97e1df",
    placeholderBorder: "none",
    borderRadius: "8px",
    aspectRatio: "219 / 213",
    src: null,
    alt: "Beyond the Blue card preview",
  },
  journeyExp4: {
    id: "journeyExp4",
    title: "Expedition 04 — The Grand Traverse",
    page: "Journey",
    placeholderColor: "#7ed6cf",
    placeholderBorder: "none",
    borderRadius: "8px",
    aspectRatio: "219 / 213",
    src: null,
    alt: "The Grand Traverse card preview",
  },
  journeyDetailCover: {
    id: "journeyDetailCover",
    title: "Journey Detail Selected View Visual",
    page: "Journey Detail",
    placeholderColor: "#adefea",
    placeholderBorder: "none",
    borderRadius: "8px",
    aspectRatio: "471 / 291",
    src: null,
    alt: "Selected expedition landscape slot",
  },
  exploreMapArea: {
    id: "exploreMapArea",
    title: "Topographic Map Canvas",
    page: "Explore Ladakh",
    placeholderColor: "#ffffff",
    placeholderBorder: "1px solid rgba(226, 232, 240, 0.85)",
    borderRadius: "12px",
    aspectRatio: "446 / 307",
    src: null,
    alt: "Ladakh cartographic map slot",
  },
  exploreStationCover1: {
    id: "exploreStationCover1",
    title: "Station Feature Visual 1 (Leh / Central)",
    page: "Explore Ladakh",
    placeholderColor: "#adefea",
    placeholderBorder: "none",
    borderRadius: "14px",
    aspectRatio: "230 / 145",
    src: null,
    alt: "Station landscape visual 1",
  },
  exploreStationCover2: {
    id: "exploreStationCover2",
    title: "Station Feature Visual 2 (Atelier / Timeline)",
    page: "Explore Ladakh",
    placeholderColor: "#adefea",
    placeholderBorder: "none",
    borderRadius: "14px",
    aspectRatio: "230 / 145",
    src: null,
    alt: "Station landscape visual 2",
  },
  artExperienceHero: {
    id: "artExperienceHero",
    title: "Art Experience Studio Visual",
    page: "Art Experience",
    placeholderColor: "#adefea",
    placeholderBorder: "none",
    borderRadius: "14px",
    aspectRatio: "470 / 240",
    src: null,
    alt: "Art practice visual slot",
  },
  contactAtelierBanner: {
    id: "contactAtelierBanner",
    title: "Atelier Studio Badge Visual",
    page: "Contact",
    placeholderColor: "#adefea",
    placeholderBorder: "none",
    borderRadius: "12px",
    aspectRatio: "320 / 160",
    src: null,
    alt: "Atelier contact visual slot",
  },
};

export async function buildCuratedSeedDocuments() {
  const siteData = await import(pathToFileURL(path.join(REPO_ROOT, "src/data/siteData.js")).href);
  const bookCollectionMod = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/data/bookCollection.js")).href
  );
  const defaultSketchbookMod = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/data/defaultSketchbook.js")).href
  );

  const legacySketchbook = defaultSketchbookMod.defaultSketchbookConfig;
  const normalizePages = (pagesList) =>
    (Array.isArray(pagesList) ? pagesList : []).map((page) => ({
      ...page,
      published: page?.published === true,
    }));

  const books = bookCollectionMod.homepageBookSlides.map((book, index) => ({
    ...book,
    displayOrder: index + 1,
    published: true,
    coverImage: index === 0 ? legacySketchbook.coverImage || null : null,
    pages: normalizePages(book.pages),
  }));

  const contentDoc = {
    seasonalLabel: "ATELIER SEASON 2026",
    geoStrip: "LADAKH, TRANS-HIMALAYAS · 34°09′09″ N, 77°34′30″ E · 3,500M - 5,360M",
    headerWordmark: "TTHE TINTED PASS",
    heroHeading: "Beyond Generic Sightseeing",
    heroParagraph:
      "Curated, art-led expeditions across the mountain sanctuaries, ancient mural monasteries, and ultramarine salt lakes of Ladakh. We explore with sketchbooks, sable brushes, and pure Himalayan mineral pigments.",
    philosophyHeadline: "Art is the Antidote for Life",
    philosophyIntro:
      "We do not travel to conquer the passes; we travel to paint them, to listen to the silence of 1,000-year-old mud-brick monasteries, and to leave with a bound book of our own seeing.",
    manifestoHeading: "THE MANIFESTO",
    manifestoBody:
      "Most Himalayan travel is measured in kilometres rushed and summits counted. We measure it in hours spent sitting quietly with an open sketchbook, studying the geometry of prayer flags, and grinding natural mineral pigments beside ancient apricot groves.",
    journeyHeading: "Four Trans-Himalayan Journeys-",
    journeyIntro:
      "Carefully paced itineraries with authentic monastic access, low-altitude village stays, and dedicated daily creative hours. Capped at 6 to 10 participants per cohort.",
    exploreHeading: "Topography of the Trans-Himalayas",
    exploreIntro:
      "An interactive cartographic exploration of Ladakh’s mountain sanctuaries, high passes, and endorheic lakes. Select a route to trace its path across the terrain, or inspect individual stations for their historical figures and mineral pigments.",
    artHeading: "The Art of Seeing: Himalayan Studio Practice",
    artIntro:
      "An expedition is not only a passage through landscapes. It is an opportunity to slow down, observe, interpret and create with mineral pigments and sable brushes.",
    contactHeading: "Begin Your Journey",
    contactIntro:
      "Every journey begins with an open conversation. Cohorts are strictly limited to 6 to 10 participants to preserve monastic intimacy and individual studio mentoring.",
    contactEmail: "thetintedpass@gmail.com",
    contactPhone: "+91 7051490997",
    whatsappNumber: "+91 7051490997",
    instagramHandle: "@thetintedpass",
    contactAddress: "Old Town Heritage Precinct, Leh, Ladakh 194101",
    expeditions: siteData.journeyItineraries,
    landmarks: siteData.expeditionLandmarks,
    artPractices: siteData.artisticPractices,
    journalEntries: siteData.fieldNotesJournal,
    assets: DEFAULT_ASSET_SLOTS,
  };

  const sketchbookDoc = {
    enabled: legacySketchbook.enabled !== false,
    sectionEyebrow: "FIELD NOTES FROM THE HIMALAYAS",
    sectionHeading: "A Journal of Seeing",
    sectionIntro:
      "An interactive, tactile record of field sketches, mineral pigment washes, and high-altitude observations made along the passes.",
    bookTitle: legacySketchbook.bookTitle,
    bookSubtitle: legacySketchbook.bookSubtitle,
    coverEyebrow: "TRANS-HIMALAYAN ATELIER · 2026",
    coverColor: legacySketchbook.coverColor,
    coverImage: legacySketchbook.coverImage,
    books,
    pages: normalizePages(legacySketchbook.pages),
  };

  return { contentDoc, sketchbookDoc };
}

function sqlString(value) {
  if (value === null || value === undefined) return "NULL";
  return `'${String(value).replace(/'/g, "''")}'`;
}

function runWranglerD1(args) {
  const wranglerJs = path.join(WORKER_ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
  const stdout = execFileSync(process.execPath, [wranglerJs, ...args], {
    cwd: WORKER_ROOT,
    env: {
      ...process.env,
      WRANGLER_SEND_METRICS: "false",
      WRANGLER_HIDE_BANNER: "true",
    },
    encoding: "utf8",
  });
  return stdout;
}

const PLACEHOLDER_DATABASE_ID = "00000000-0000-0000-0000-000000000000";
const DATABASE_NAME = "thetintedpass_db";

export function parseProductionDatabaseId(wranglerTomlText) {
  if (typeof wranglerTomlText !== "string" || !wranglerTomlText.trim()) {
    return null;
  }

  // Only examine the top-level / default `[...]` before `[env.` environment overrides.
  const defaultSection = wranglerTomlText.split(/^\[env\./m)[0] || "";
  const dbBlockMatch = defaultSection.match(/\[\[d1_databases\]\][\s\S]*?(?=\n\[|$)/);
  if (!dbBlockMatch) {
    return null;
  }

  const idMatch = dbBlockMatch[0].match(/^\s*database_id\s*=\s*"([^"]+)"/m);
  return idMatch ? idMatch[1].trim() : null;
}

export function parseSeedCliArgs(argv = [], wranglerTomlText = null) {
  let sawLocal = false;
  let sawRemote = false;
  let sawConfirmProductionSeed = false;

  for (const arg of argv) {
    if (arg === "--local") {
      sawLocal = true;
    } else if (arg === "--remote") {
      sawRemote = true;
    } else if (arg === "--confirm-production-seed") {
      sawConfirmProductionSeed = true;
    } else {
      throw new Error(`Unrecognized option "${arg}". Supported options: --local, --remote --confirm-production-seed.`);
    }
  }

  if (sawLocal && sawRemote) {
    throw new Error("Ambiguous target: pass either --local (default) or --remote, never both.");
  }

  if (sawConfirmProductionSeed && !sawRemote) {
    throw new Error("Ambiguous confirmation: --confirm-production-seed may only be used together with --remote.");
  }

  const target = sawRemote ? "remote" : "local";

  if (target === "remote") {
    if (!sawConfirmProductionSeed) {
      throw new Error(
        "Refusing to run remote seed without explicit --confirm-production-seed confirmation flag."
      );
    }

    const rawToml =
      typeof wranglerTomlText === "string"
        ? wranglerTomlText
        : fs.readFileSync(path.join(WORKER_ROOT, "wrangler.toml"), "utf8");
    const dbId = parseProductionDatabaseId(rawToml);
    if (!dbId || dbId === PLACEHOLDER_DATABASE_ID) {
      throw new Error(
        "Refusing to run remote seed: worker/wrangler.toml still has placeholder D1 database_id."
      );
    }
  }

  return {
    target,
    wranglerFlag: target === "remote" ? "--remote" : "--local",
    environment: target === "remote" ? "production" : "local",
    database: DATABASE_NAME,
  };
}

export async function executeSeed({
  argv = [],
  wranglerTomlText = null,
  runD1 = runWranglerD1,
  log = console.log,
} = {}) {
  const plan = parseSeedCliArgs(argv, wranglerTomlText);
  log(
    `[seed-defaults] Target environment=${plan.environment} mode=${plan.target} database=${plan.database}`
  );

  const { contentDoc, sketchbookDoc } = await buildCuratedSeedDocuments();

  const contentCheck = validateWebsiteContentDocument(contentDoc);
  if (!contentCheck.ok) {
    throw new Error(`Website content validation failed: ${contentCheck.error}`);
  }

  const sketchbookCheck = validateSketchbookDocument(sketchbookDoc);
  if (!sketchbookCheck.ok) {
    throw new Error(`Sketchbook validation failed: ${sketchbookCheck.error}`);
  }

  const existingJsonRaw = runD1([
    "d1",
    "execute",
    plan.database,
    plan.wranglerFlag,
    "--json",
    "--command",
    "SELECT key, version FROM site_content WHERE key IN ('content:published', 'content:draft', 'sketchbook:published', 'sketchbook:draft');",
  ]);

  const parsedOutput = JSON.parse(existingJsonRaw);
  const existingRows = parsedOutput?.[0]?.results || [];
  const existingKeys = new Set(existingRows.map((row) => row.key));

  const now = new Date().toISOString();
  const candidates = [
    { key: "content:published", json: contentCheck.json, publishedAt: now },
    { key: "content:draft", json: contentCheck.json, publishedAt: null },
    { key: "sketchbook:published", json: sketchbookCheck.json, publishedAt: now },
    { key: "sketchbook:draft", json: sketchbookCheck.json, publishedAt: null },
  ];

  const inserted = [];
  const skipped = [];
  const sqlStatements = [];

  for (const item of candidates) {
    if (existingKeys.has(item.key)) {
      skipped.push(item.key);
      continue;
    }

    sqlStatements.push(
      `INSERT OR IGNORE INTO site_content (key, value_json, version, updated_by, updated_by_email, updated_at, published_at) VALUES (${sqlString(
        item.key
      )}, ${sqlString(item.json)}, 1, NULL, 'seed-script', ${sqlString(now)}, ${sqlString(
        item.publishedAt
      )});`
    );
    inserted.push(item.key);
  }

  if (sqlStatements.length > 0) {
    const tmpSqlPath = path.join(os.tmpdir(), `ttp-seed-${Date.now()}.sql`);
    fs.writeFileSync(tmpSqlPath, sqlStatements.join("\n"), "utf8");
    try {
      runD1([
        "d1",
        "execute",
        plan.database,
        plan.wranglerFlag,
        `--file=${tmpSqlPath}`,
      ]);
    } finally {
      fs.rmSync(tmpSqlPath, { force: true });
    }
  }

  const summary = {
    ok: true,
    target: plan.target,
    environment: plan.environment,
    database: plan.database,
    inserted,
    skipped,
    sizesBytes: {
      content: contentCheck.bytes,
      sketchbook: sketchbookCheck.bytes,
    },
  };

  log(JSON.stringify(summary, null, 2));
  return summary;
}

async function main() {
  await executeSeed({ argv: process.argv.slice(2) });
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isDirectExecution) {
  main().catch((err) => {
    console.error("Seed failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
