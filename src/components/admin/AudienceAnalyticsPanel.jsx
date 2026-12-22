import { Compass, Globe, Laptop, RefreshCw, Share2, Smartphone, Sparkles, TrendingUp } from "lucide-react";

function buildSmoothCurve(points) {
  if (!points.length) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const midX = (p0.x + p1.x) / 2;
    d += ` C ${midX} ${p0.y}, ${midX} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  return d;
}

function countryBadge(code) {
  if (!code || code === "Unknown") return "GL";
  return String(code).slice(0, 2).toUpperCase();
}

export default function AudienceAnalyticsPanel({
  analytics,
  loading = false,
  error = null,
  selectedDays = 30,
  onChangeDays,
  onRefresh,
  backendStatus,
}) {
  const data = analytics || {};
  const summary = data.summary || {
    totalViews: 0,
    uniqueVisitors: 0,
    viewsToday: 0,
    uniqueToday: 0,
    enquiriesInPeriod: 0,
    conversionRatePct: 0,
  };
  const dailySeries = Array.isArray(data.dailySeries) ? data.dailySeries : [];
  const topCountries = Array.isArray(data.topCountries) ? data.topCountries : [];
  const topCities = Array.isArray(data.topCities) ? data.topCities : [];
  const topPages = Array.isArray(data.topPages) ? data.topPages : [];
  const topReferrers = Array.isArray(data.topReferrers) ? data.topReferrers : [];
  const deviceSplit = Array.isArray(data.deviceSplit) ? data.deviceSplit : [];
  const expeditionDemand = Array.isArray(data.expeditionDemand) ? data.expeditionDemand : [];

  // Traffic curve SVG geometry
  const chartSeries = dailySeries.slice(-Math.min(dailySeries.length, 30));
  const maxViews = Math.max(2, ...chartSeries.map((d) => d.views || 0));
  const chartW = 360;
  const chartH = 128;
  const padX = 14;
  const padTop = 16;
  const padBot = 24;
  const plotW = chartW - padX * 2;
  const plotH = chartH - padTop - padBot;

  const linePoints = chartSeries.map((pt, idx) => {
    const x = padX + (idx / Math.max(1, chartSeries.length - 1)) * plotW;
    const y = padTop + plotH - ((pt.views || 0) / maxViews) * plotH;
    return { ...pt, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });
  const linePath = buildSmoothCurve(linePoints);
  const areaPath = linePoints.length
    ? `${linePath} L ${linePoints[linePoints.length - 1].x} ${chartH - padBot} L ${linePoints[0].x} ${chartH - padBot} Z`
    : "";
  const peakPoint =
    linePoints.reduce((best, pt) => ((pt.views || 0) >= (best?.views || 0) ? pt : best), linePoints[0]) ||
    null;

  // Device Donut SVG
  const deviceTotal = Math.max(
    1,
    deviceSplit.reduce((acc, item) => acc + (item.views || 0), 0)
  );
  const deviceColors = { mobile: "#E86838", desktop: "#3B82F6", tablet: "#10B981" };
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  let runningOffset = 0;
  const deviceArcs = deviceSplit
    .filter((d) => d.views > 0)
    .map((d) => {
      const length = (d.views / deviceTotal) * circumference;
      const gap = deviceSplit.filter((s) => s.views > 0).length > 1 ? 6 : 0;
      const arc = {
        ...d,
        color: deviceColors[d.device] || "#3B82F6",
        dashArray: `${Math.max(2, length - gap)} ${circumference}`,
        dashOffset: -runningOffset,
      };
      runningOffset += length;
      return arc;
    });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      {/* Business Header & Period Switcher */}
      <section className="tp-card tp-atelier-obsidian">
        <div className="tp-card-header" style={{ marginBottom: "14px" }}>
          <div style={{ minWidth: 0, flex: "1 1 280px" }}>
            <div
              className="tp-studio-brand-eyebrow"
              style={{ color: "var(--studio-ice)", letterSpacing: "0.16em", marginBottom: "6px" }}
            >
              FIRST-PARTY CLOUDFLARE EDGE TELEMETRY
            </div>
            <h2 className="tp-card-title" style={{ color: "#FAF8F5", fontSize: "clamp(24px, 4.5vw, 30px)" }}>
              Audience, Countries &amp; Business Reach
            </h2>
            <p className="tp-card-desc" style={{ color: "rgba(250, 248, 245, 0.72)", marginTop: "6px" }}>
              Live public website visits, Cloudflare country detection, top pages, and customer conversion
              into enquiries—stored privately in D1 with zero cookies or raw IPs.
            </p>
          </div>
          <span className={`tp-pill ${backendStatus?.backendConnected ? "dark-glass" : "danger"}`}>
            {backendStatus?.backendConnected ? "Edge Analytics Active" : "Worker Offline"}
          </span>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "10px",
            flexWrap: "wrap",
          }}
        >
          <div className="tp-subtabs" style={{ paddingBottom: 0 }}>
            {[
              { id: 7, label: "7 Days" },
              { id: 30, label: "30 Days" },
              { id: 90, label: "90 Days" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`tp-subtab-btn ${selectedDays === tab.id ? "active" : ""}`}
                onClick={() => onChangeDays?.(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="tp-btn tp-btn-glass-dark"
            disabled={loading}
            onClick={() => onRefresh?.(selectedDays)}
          >
            <RefreshCw size={13} className={loading ? "spin" : ""} />
            {loading ? "Refreshing..." : "Refresh Stats"}
          </button>
        </div>
      </section>

      {error && (
        <section
          className="tp-card"
          role="alert"
          style={{
            background: "var(--studio-crimson-bg)",
            borderColor: "#fecaca",
            color: "var(--studio-crimson)",
          }}
        >
          {error}
        </section>
      )}

      {/* 4 Headline Business KPI Tiles */}
      <section className="tp-kpi-grid">
        {[
          {
            label: `Total Visits (${selectedDays}d)`,
            value: summary.totalViews,
            sub: `${summary.viewsToday} today`,
            tone: "info",
          },
          {
            label: `Unique Visitors (${selectedDays}d)`,
            value: summary.uniqueVisitors,
            sub: `${summary.uniqueToday} today`,
            tone: "success",
          },
          {
            label: `Enquiries (${selectedDays}d)`,
            value: summary.enquiriesInPeriod,
            sub: "Submitted leads",
            tone: "coral",
          },
          {
            label: "Lead Conversion",
            value: `${summary.conversionRatePct}%`,
            sub: "Enquiries / Unique",
            tone: "neutral",
          },
        ].map((kpi) => (
          <article key={kpi.label} className="tp-card" style={{ padding: "14px 16px" }}>
            <div className="tp-field-hint" style={{ textTransform: "uppercase", letterSpacing: "0.08em" }}>
              {kpi.label}
            </div>
            <div
              style={{
                fontFamily: "var(--font-display)",
                fontSize: "28px",
                fontWeight: 700,
                letterSpacing: "-0.03em",
                color: "var(--studio-ink)",
                margin: "6px 0 4px",
                lineHeight: 1,
              }}
            >
              {kpi.value}
            </div>
            <span className={`tp-pill ${kpi.tone}`}>{kpi.sub}</span>
          </article>
        ))}
      </section>

      {/* Main Charts: Visitor Traffic Curve + Countries Breakdown */}
      <div className="tp-telemetry-grid">
        {/* Daily Traffic Trajectory */}
        <article className="tp-card tp-chart-card">
          <div className="tp-chart-header">
            <div>
              <div className="tp-studio-brand-eyebrow" style={{ color: "var(--studio-cobalt)" }}>
                01 // VISITOR VELOCITY
              </div>
              <h3 className="tp-card-title" style={{ fontSize: "22px" }}>
                Daily Page Views
              </h3>
            </div>
            <span className="tp-pill info">
              <TrendingUp size={11} />
              {summary.totalViews} views
            </span>
          </div>

          <div className="tp-chart-svg-wrap">
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className="tp-chart-svg"
              role="img"
              aria-label="Website traffic chart"
            >
              <defs>
                <linearGradient id="tpTrafficBlueGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#2352E8" stopOpacity="0.34" />
                  <stop offset="85%" stopColor="#2352E8" stopOpacity="0.03" />
                  <stop offset="100%" stopColor="#2352E8" stopOpacity="0" />
                </linearGradient>
              </defs>

              {[0, 0.5, 1].map((ratio) => {
                const y = padTop + ratio * plotH;
                return (
                  <line
                    key={ratio}
                    x1={padX}
                    y1={y}
                    x2={chartW - padX}
                    y2={y}
                    stroke="var(--studio-chart-grid, rgba(18, 19, 22, 0.08))"
                    strokeDasharray="2 3"
                    strokeWidth="1"
                  />
                );
              })}

              {areaPath && <path d={areaPath} fill="url(#tpTrafficBlueGrad)" />}
              {linePath && (
                <path
                  d={linePath}
                  fill="none"
                  stroke="#3B82F6"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {peakPoint && (
                <g>
                  <circle cx={peakPoint.x} cy={peakPoint.y} r="7" fill="rgba(59, 130, 246, 0.25)" />
                  <circle cx={peakPoint.x} cy={peakPoint.y} r="3.8" fill="#3B82F6" stroke="#FAF8F5" strokeWidth="1.5" />
                </g>
              )}

              {linePoints.length > 1 && (
                <>
                  <text x={padX} y={chartH - 6} fontSize="9" fontFamily="var(--font-mono)" fill="var(--studio-ink-muted)">
                    {linePoints[0].date.slice(5)}
                  </text>
                  <text
                    x={chartW - padX}
                    y={chartH - 6}
                    textAnchor="end"
                    fontSize="9"
                    fontFamily="var(--font-mono)"
                    fill="var(--studio-ink-muted)"
                  >
                    {linePoints[linePoints.length - 1].date.slice(5)}
                  </text>
                </>
              )}
            </svg>
          </div>

          <div className="tp-dotted-row">
            <span className="tp-dotted-label">Peak Single Day</span>
            <span className="tp-dotted-leader" aria-hidden="true" />
            <span className="tp-dotted-val">
              {peakPoint ? `${peakPoint.views} views (${peakPoint.date.slice(5)})` : "No visits yet"}
            </span>
          </div>
        </article>

        {/* Visitor Device Split (Obsidian Radial Ring) */}
        <article className="tp-card tp-atelier-obsidian tp-chart-card">
          <div className="tp-chart-header">
            <div>
              <div className="tp-studio-brand-eyebrow" style={{ color: "var(--studio-ice)" }}>
                02 // DEVICE MIX
              </div>
              <h3 className="tp-card-title" style={{ color: "#FAF8F5", fontSize: "22px" }}>
                Mobile vs Desktop
              </h3>
            </div>
            <span className="tp-pill dark-glass">
              <Smartphone size={11} />
              {summary.uniqueVisitors} visitors
            </span>
          </div>

          <div className="tp-radial-layout">
            <div className="tp-radial-ring-box">
              <svg viewBox="0 0 120 120" className="tp-radial-svg" role="img" aria-label="Device breakdown ring">
                <circle cx="60" cy="60" r={radius} fill="none" stroke="rgba(255, 255, 255, 0.09)" strokeWidth="12" />
                <g transform="rotate(-90 60 60)">
                  {deviceArcs.map((arc) => (
                    <circle
                      key={arc.device}
                      cx="60"
                      cy="60"
                      r={radius}
                      fill="none"
                      stroke={arc.color}
                      strokeWidth="12"
                      strokeLinecap="round"
                      strokeDasharray={arc.dashArray}
                      strokeDashoffset={arc.dashOffset}
                    />
                  ))}
                </g>
              </svg>
              <div className="tp-radial-center">
                <span className="tp-radial-num">{summary.totalViews}</span>
                <span className="tp-radial-sub">VIEWS</span>
              </div>
            </div>

            <div className="tp-radial-legend">
              {(deviceSplit.length > 0
                ? deviceSplit
                : [
                    { device: "mobile", label: "Mobile", views: 0, sharePct: 0 },
                    { device: "desktop", label: "Desktop", views: 0, sharePct: 0 },
                  ]
              ).map((item) => (
                <div key={item.device} className="tp-dotted-row dark">
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "7px" }}>
                    <span
                      style={{
                        width: "8px",
                        height: "8px",
                        borderRadius: "50%",
                        background: deviceColors[item.device] || "#3B82F6",
                        flexShrink: 0,
                      }}
                    />
                    <span className="tp-dotted-label dark">{item.label}</span>
                  </span>
                  <span className="tp-dotted-leader dark" aria-hidden="true" />
                  <span className="tp-dotted-val dark">
                    {item.views} ({item.sharePct}%)
                  </span>
                </div>
              ))}
            </div>
          </div>
        </article>
      </div>

      {/* Visitor Countries & Cities + Page Interest */}
      <div className="tp-grid-2">
        {/* Top Countries */}
        <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div className="tp-card-header" style={{ marginBottom: "2px" }}>
            <div>
              <div className="tp-studio-brand-eyebrow">GEOGRAPHY // CLOUDFLARE EDGE</div>
              <h3 className="tp-card-title" style={{ fontSize: "21px" }}>
                Visitors by Country
              </h3>
            </div>
            <Globe size={17} color="var(--studio-earth)" />
          </div>

          {topCountries.length === 0 ? (
            <p className="tp-card-desc">
              No public visitor traffic recorded in this period yet. Once visitors browse the live site,
              their country breakdown will populate here automatically.
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {topCountries.map((row) => (
                <div key={row.country} style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
                  <div className="tp-dotted-row">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "7px" }}>
                      <span
                        className="tp-pill neutral"
                        style={{ padding: "2px 6px", fontSize: "9.5px", fontWeight: 700 }}
                      >
                        {countryBadge(row.country)}
                      </span>
                      <span className="tp-dotted-label">{row.name}</span>
                    </span>
                    <span className="tp-dotted-leader" aria-hidden="true" />
                    <span className="tp-dotted-val">
                      {row.views} views · {row.sharePct}%
                    </span>
                  </div>
                  <div className="tp-bar-track" style={{ height: "7px" }}>
                    <div className="tp-bar-fill-coral" style={{ width: `${Math.max(4, row.sharePct)}%` }} />
                  </div>
                </div>
              ))}

              {topCities.length > 0 && (
                <div style={{ marginTop: "6px", display: "flex", gap: "6px", flexWrap: "wrap" }}>
                  {topCities.map((c) => (
                    <span key={`${c.city}-${c.country}`} className="tp-pill neutral">
                      {c.city}, {c.country} ({c.views})
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Top Pages & Traffic Sources */}
        <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <div className="tp-card-header" style={{ marginBottom: 0 }}>
            <div>
              <div className="tp-studio-brand-eyebrow">ENGAGEMENT // TOP PAGES</div>
              <h3 className="tp-card-title" style={{ fontSize: "21px" }}>
                Most Visited Pages
              </h3>
            </div>
            <Compass size={17} color="var(--studio-earth)" />
          </div>

          {topPages.length === 0 ? (
            <p className="tp-card-desc">No page view data recorded in this period yet.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "9px" }}>
              {topPages.map((pg) => (
                <div key={pg.path} style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <div className="tp-dotted-row">
                    <span className="tp-dotted-label">{pg.label}</span>
                    <span className="tp-dotted-leader" aria-hidden="true" />
                    <span className="tp-dotted-val">
                      {pg.views} ({pg.sharePct}%)
                    </span>
                  </div>
                  <div className="tp-bar-track" style={{ height: "7px" }}>
                    <div className="tp-bar-fill-cobalt" style={{ width: `${Math.max(4, pg.sharePct)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}

          {topReferrers.length > 0 && (
            <div style={{ borderTop: "1px solid var(--studio-border)", paddingTop: "12px" }}>
              <div className="tp-studio-brand-eyebrow" style={{ marginBottom: "8px" }}>
                <Share2 size={10} style={{ verticalAlign: "-1px", marginRight: "5px" }} />
                TRAFFIC SOURCES
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                {topReferrers.map((ref) => (
                  <div key={ref.source} className="tp-dotted-row">
                    <span className="tp-dotted-label">{ref.label}</span>
                    <span className="tp-dotted-leader" aria-hidden="true" />
                    <span className="tp-dotted-val">
                      {ref.views} ({ref.sharePct}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Expedition Demand from Enquiries */}
      <section className="tp-card">
        <div className="tp-card-header" style={{ marginBottom: "10px" }}>
          <div>
            <div className="tp-studio-brand-eyebrow">BUSINESS DEMAND // EXPEDITION ENQUIRIES</div>
            <h3 className="tp-card-title" style={{ fontSize: "21px" }}>
              Most Requested Journeys
            </h3>
          </div>
          <Sparkles size={17} color="var(--studio-coral)" />
        </div>

        {expeditionDemand.length === 0 ? (
          <p className="tp-card-desc">
            No enquiries submitted in D1 yet. As travellers submit contact enquiries for specific
            expeditions, demand rankings will appear here.
          </p>
        ) : (
          <div className="tp-quick-grid">
            {expeditionDemand.map((item) => (
              <div key={item.expedition} className="tp-meter-block">
                <div className="tp-meter-head">
                  <span className="tp-meter-title">{item.expedition}</span>
                  <span className="tp-pill coral">{item.count} leads</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
