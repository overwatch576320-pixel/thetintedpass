import { errorResponse, jsonResponse } from "../utils/response.js";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

const PAGE_LABELS = {
  "/": "Homepage",
  "/philosophy": "Our Philosophy",
  "/journeys": "Ladakh Journeys",
  "/explore": "Explore Ladakh Map",
  "/contact": "Contact & Enquiries",
};

const regionFormatter =
  typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function"
    ? new Intl.DisplayNames(["en"], { type: "region" })
    : null;

function resolveCountryName(code) {
  if (!code || code === "Unknown") return "Unknown";
  if (/^[A-Z]{2}$/.test(code) && regionFormatter) {
    try {
      return regionFormatter.of(code) || code;
    } catch {
      return code;
    }
  }
  return code;
}

function resolvePageLabel(path) {
  if (PAGE_LABELS[path]) return PAGE_LABELS[path];
  if (path.startsWith("/journeys/")) return `Journey: ${path.slice("/journeys/".length)}`;
  return path;
}

function parseDaysParam(raw) {
  const num = Number(raw);
  if (num === 7 || num === 30 || num === 90) return num;
  return 30;
}

/**
 * Admin Audience & Business Analytics (`GET /api/admin/analytics?days=7|30|90`).
 * Protected by server-side `requireAdmin`.
 */
export async function handleGetAdminAnalytics(request, env) {
  if (request.method !== "GET") {
    return errorResponse(405, "Method not allowed", request, env, {
      ...NO_STORE_HEADERS,
      Allow: "GET, OPTIONS",
    });
  }

  if (!env?.DB) {
    return errorResponse(503, "Database unavailable", request, env, NO_STORE_HEADERS);
  }

  const url = new URL(request.url);
  const days = parseDaysParam(url.searchParams.get("days"));

  const now = new Date();
  const sinceDate = new Date(now.getTime() - (days - 1) * 86400 * 1000);
  sinceDate.setUTCHours(0, 0, 0, 0);
  const sinceIso = sinceDate.toISOString();
  const todayUtcPrefix = now.toISOString().slice(0, 10);

  let totalsRow = { total_views: 0, unique_visitors: 0, views_today: 0, unique_today: 0 };
  let dailyRows = [];
  let countryRows = [];
  let pageRows = [];
  let referrerRows = [];
  let deviceRows = [];
  let cityRows = [];

  try {
    const [totalsRes, dailyRes, countryRes, pageRes, refRes, devRes, cityRes] = await Promise.all([
      env.DB.prepare(
        `SELECT
          COUNT(*) AS total_views,
          COUNT(DISTINCT visitor_day_key) AS unique_visitors,
          SUM(CASE WHEN substr(created_at, 1, 10) = ? THEN 1 ELSE 0 END) AS views_today,
          COUNT(DISTINCT CASE WHEN substr(created_at, 1, 10) = ? THEN visitor_day_key END) AS unique_today
         FROM page_views
         WHERE created_at >= ?`
      )
        .bind(todayUtcPrefix, todayUtcPrefix, sinceIso)
        .first(),
      env.DB.prepare(
        `SELECT
          substr(created_at, 1, 10) AS day,
          COUNT(*) AS views,
          COUNT(DISTINCT visitor_day_key) AS unique_visitors
         FROM page_views
         WHERE created_at >= ?
         GROUP BY day
         ORDER BY day ASC`
      )
        .bind(sinceIso)
        .all(),
      env.DB.prepare(
        `SELECT
          country,
          COUNT(*) AS views,
          COUNT(DISTINCT visitor_day_key) AS unique_visitors
         FROM page_views
         WHERE created_at >= ?
         GROUP BY country
         ORDER BY views DESC, country ASC
         LIMIT 12`
      )
        .bind(sinceIso)
        .all(),
      env.DB.prepare(
        `SELECT
          path,
          COUNT(*) AS views,
          COUNT(DISTINCT visitor_day_key) AS unique_visitors
         FROM page_views
         WHERE created_at >= ?
         GROUP BY path
         ORDER BY views DESC, path ASC
         LIMIT 12`
      )
        .bind(sinceIso)
        .all(),
      env.DB.prepare(
        `SELECT
          referrer_host AS source,
          COUNT(*) AS views
         FROM page_views
         WHERE created_at >= ?
         GROUP BY referrer_host
         ORDER BY views DESC, referrer_host ASC
         LIMIT 10`
      )
        .bind(sinceIso)
        .all(),
      env.DB.prepare(
        `SELECT
          device_type AS device,
          COUNT(*) AS views
         FROM page_views
         WHERE created_at >= ?
         GROUP BY device_type
         ORDER BY views DESC`
      )
        .bind(sinceIso)
        .all(),
      env.DB.prepare(
        `SELECT
          city,
          country,
          COUNT(*) AS views
         FROM page_views
         WHERE created_at >= ? AND city IS NOT NULL AND TRIM(city) != ''
         GROUP BY city, country
         ORDER BY views DESC
         LIMIT 8`
      )
        .bind(sinceIso)
        .all(),
    ]);

    totalsRow = totalsRes || totalsRow;
    dailyRows = dailyRes?.results || [];
    countryRows = countryRes?.results || [];
    pageRows = pageRes?.results || [];
    referrerRows = refRes?.results || [];
    deviceRows = devRes?.results || [];
    cityRows = cityRes?.results || [];
  } catch (err) {
    const msg = String(err?.message || "");
    if (!/no such table:\s*page_views/i.test(msg)) {
      return errorResponse(500, "Failed to query analytics", request, env, NO_STORE_HEADERS);
    }
  }

  // Enrich with real D1 business enquiry insights over the same window + overall expedition demand
  let enquiriesInPeriod = 0;
  let expeditionDemand = [];
  let enquiryCountries = [];

  try {
    const [enqPeriodRes, expRes, enqCountryRes] = await Promise.all([
      env.DB.prepare(`SELECT COUNT(*) AS count FROM enquiries WHERE created_at >= ?`)
        .bind(sinceIso)
        .first(),
      env.DB.prepare(
        `SELECT
          COALESCE(NULLIF(TRIM(expedition), ''), 'General / Custom Atelier') AS expedition,
          COUNT(*) AS count
         FROM enquiries
         GROUP BY COALESCE(NULLIF(TRIM(expedition), ''), 'General / Custom Atelier')
         ORDER BY count DESC
         LIMIT 8`
      ).all(),
      env.DB.prepare(
        `SELECT
          COALESCE(NULLIF(TRIM(country), ''), 'Not specified') AS country,
          COUNT(*) AS count
         FROM enquiries
         GROUP BY COALESCE(NULLIF(TRIM(country), ''), 'Not specified')
         ORDER BY count DESC
         LIMIT 8`
      ).all(),
    ]);
    enquiriesInPeriod = Number(enqPeriodRes?.count || 0);
    expeditionDemand = (expRes?.results || []).map((r) => ({
      expedition: String(r.expedition),
      count: Number(r.count || 0),
    }));
    enquiryCountries = (enqCountryRes?.results || []).map((r) => ({
      country: String(r.country),
      count: Number(r.count || 0),
    }));
  } catch {
    // Non-fatal if enquiries table is empty or unavailable
  }

  const totalViews = Number(totalsRow?.total_views || 0);
  const uniqueVisitors = Number(totalsRow?.unique_visitors || 0);
  const viewsToday = Number(totalsRow?.views_today || 0);
  const uniqueToday = Number(totalsRow?.unique_today || 0);
  const conversionRatePct =
    uniqueVisitors > 0 ? Number(((enquiriesInPeriod / uniqueVisitors) * 100).toFixed(1)) : 0;

  // Build continuous UTC daily series for smooth charting
  const dailyMap = new Map(
    dailyRows.map((row) => [
      String(row.day),
      { views: Number(row.views || 0), uniqueVisitors: Number(row.unique_visitors || 0) },
    ])
  );
  const dailySeries = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now.getTime() - i * 86400 * 1000);
    const key = d.toISOString().slice(0, 10);
    const entry = dailyMap.get(key) || { views: 0, uniqueVisitors: 0 };
    dailySeries.push({
      date: key,
      views: entry.views,
      uniqueVisitors: entry.uniqueVisitors,
    });
  }

  const safeDiv = Math.max(1, totalViews);

  return jsonResponse(
    {
      ok: true,
      days,
      generatedAt: now.toISOString(),
      summary: {
        totalViews,
        uniqueVisitors,
        viewsToday,
        uniqueToday,
        enquiriesInPeriod,
        conversionRatePct,
      },
      dailySeries,
      topCountries: countryRows.map((row) => ({
        country: String(row.country || "Unknown"),
        name: resolveCountryName(String(row.country || "Unknown")),
        views: Number(row.views || 0),
        uniqueVisitors: Number(row.unique_visitors || 0),
        sharePct: totalViews > 0 ? Number(((Number(row.views || 0) / safeDiv) * 100).toFixed(1)) : 0,
      })),
      topCities: cityRows.map((row) => ({
        city: String(row.city || ""),
        country: String(row.country || "Unknown"),
        countryName: resolveCountryName(String(row.country || "Unknown")),
        views: Number(row.views || 0),
      })),
      topPages: pageRows.map((row) => {
        const path = String(row.path || "/");
        const views = Number(row.views || 0);
        return {
          path,
          label: resolvePageLabel(path),
          views,
          uniqueVisitors: Number(row.unique_visitors || 0),
          sharePct: totalViews > 0 ? Number(((views / safeDiv) * 100).toFixed(1)) : 0,
        };
      }),
      topReferrers: referrerRows.map((row) => {
        const views = Number(row.views || 0);
        const source = String(row.source || "direct");
        return {
          source,
          label: source === "direct" ? "Direct / Shared Link" : source,
          views,
          sharePct: totalViews > 0 ? Number(((views / safeDiv) * 100).toFixed(1)) : 0,
        };
      }),
      deviceSplit: deviceRows.map((row) => {
        const views = Number(row.views || 0);
        const device = String(row.device || "desktop");
        return {
          device,
          label: device.charAt(0).toUpperCase() + device.slice(1),
          views,
          sharePct: totalViews > 0 ? Number(((views / safeDiv) * 100).toFixed(1)) : 0,
        };
      }),
      expeditionDemand,
      enquiryCountries,
    },
    {
      status: 200,
      request,
      env,
      headers: NO_STORE_HEADERS,
    }
  );
}
