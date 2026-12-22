import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Compass,
  FileText,
  Globe,
  Image as ImageIcon,
  Inbox,
  Map as MapIcon,
  Phone,
  Settings,
  Sparkles,
  UploadCloud,
} from "lucide-react";
import StudioTelemetryCharts from "./StudioTelemetryCharts";

function formatDisplayDate(iso) {
  if (!iso) return "Not yet recorded";
  try {
    return new Date(iso).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

export default function AdminDashboard({
  admin,
  content,
  sketchbook,
  analytics,
  enquiries,
  enquiriesSummary = { total: 0, new: 0, contacted: 0, resolved: 0 },
  backendStatus,
  draftMeta,
  publishedMeta,
  mediaSummary = { totalCount: 0, activeCount: 0, archivedCount: 0, referencedCount: 0 },
  hasUnsavedChanges,
  hasUnpublishedChanges,
  legacyImport,
  isImportingLegacy,
  onImportLegacyDraft,
  onDismissLegacyImport,
  onNavigate,
  onOpenPreview,
  onRefreshBackend,
}) {
  const assetList = Object.values(content?.assets || {});
  const configuredAssets = assetList.filter((slot) => Boolean(slot?.src)).length;
  const recentEnquiries = (enquiries || []).slice(0, 4);

  const quickSections = [
    {
      id: "content:home",
      title: "Homepage",
      desc: "Hero heading, atelier lead copy & mountain backdrop",
      icon: Globe,
    },
    {
      id: "content:philosophy",
      title: "Philosophy",
      desc: "Editorial thesis, manifesto & chapter photography",
      icon: Sparkles,
    },
    {
      id: "content:journeys",
      title: "Journeys",
      desc: "Four curated Ladakh itineraries & route photography",
      icon: Compass,
    },
    {
      id: "content:explore",
      title: "Explore Ladakh",
      desc: "Topographic map stations, elevations & historic notes",
      icon: MapIcon,
    },
    {
      id: "content:contact",
      title: "Contact",
      desc: "Atelier dispatch heading, WhatsApp & studio coordinates",
      icon: Phone,
    },
    {
      id: "sketchbook",
      title: "5-Book Sketchbook",
      desc: "Manage the five hardcover books & interior folios",
      icon: BookOpen,
    },
    {
      id: "media",
      title: "Media Library",
      desc: "Inspect slots, preview ImageKit URLs & assign images",
      icon: ImageIcon,
    },
    {
      id: "settings",
      title: "Website Settings",
      desc: "Brand email, phone, WhatsApp, season label & geo strip",
      icon: Settings,
    },
  ];

  const publishedVersion = publishedMeta?.exists
    ? publishedMeta.version
    : backendStatus.publishedVersion;
  const lastPublishedAt = publishedMeta?.publishedAt || backendStatus.lastPublishedAt;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      {/* Editorial Obsidian Showcase Hero */}
      <section className="tp-card tp-atelier-obsidian">
        <div className="tp-card-header" style={{ marginBottom: "14px" }}>
          <div style={{ minWidth: 0, flex: "1 1 320px" }}>
            <div
              className="tp-studio-brand-eyebrow"
              style={{ marginBottom: "8px", color: "var(--studio-ice)", letterSpacing: "0.18em" }}
            >
              ATELIER PUBLISHING WORKSPACE · PHONE &amp; DESKTOP
            </div>
            <h2
              className="tp-card-title"
              style={{
                fontSize: "clamp(26px, 5vw, 34px)",
                color: "#FAF8F5",
                letterSpacing: "-0.025em",
                lineHeight: 1.04,
              }}
            >
              Welcome back, {admin?.name || admin?.email || "Studio Director"}
            </h2>
            <p
              className="tp-card-desc"
              style={{ maxWidth: "620px", color: "rgba(250, 248, 245, 0.72)", marginTop: "8px" }}
            >
              Edit editorial copy, Ladakh itineraries, and ImageKit visuals for{" "}
              <strong style={{ color: "#FAF8F5" }}>The Tinted Pass</strong>. Drafts save safely to
              Cloudflare D1 and go live on publish.
            </p>
          </div>
          <div className="tp-hero-actions" style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button type="button" className="tp-btn tp-btn-glass-dark" onClick={onRefreshBackend}>
              Refresh Status
            </button>
            <button type="button" className="tp-btn tp-btn-coral" onClick={onOpenPreview}>
              Preview Draft
              <ArrowUpRight size={14} />
            </button>
          </div>
        </div>

        <div className="tp-dotted-row dark">
          <span className="tp-dotted-label dark" style={{ fontFamily: "var(--font-mono)", fontSize: "10.5px" }}>
            D1 PIPELINE
          </span>
          <span className="tp-dotted-leader dark" aria-hidden="true" />
          <span className="tp-dotted-val dark">
            {publishedVersion ? `Live v${publishedVersion}` : "Ready"} · {configuredAssets}/{assetList.length} Slots
          </span>
        </div>
      </section>

      {/* Non-destructive Legacy localStorage Import Card */}
      {legacyImport?.hasImportableChanges && (
        <section
          className="tp-card"
          style={{
            borderColor: "#f59e0b",
            background: "var(--studio-amber-bg)",
          }}
        >
          <div className="tp-card-header" style={{ marginBottom: "10px" }}>
            <div>
              <div className="tp-studio-brand-eyebrow" style={{ color: "var(--studio-amber)" }}>
                LEGACY BROWSER EDITS DETECTED
              </div>
              <h3 className="tp-card-title" style={{ fontSize: "19px" }}>
                Import Previous Local Edits into D1 Draft?
              </h3>
              <p className="tp-card-desc" style={{ color: "#78350f" }}>
                Your browser has older edits stored in <code>localStorage</code> that differ from
                the current D1 draft. Importing saves them only as a <strong>D1 Draft</strong>—your
                live published website will not change until you click Publish, and existing{" "}
                <code>localStorage</code> remains intact.
              </p>
            </div>
          </div>

          <div
            style={{
              background: "var(--studio-surface)",
              border: "1px solid #fde68a",
              borderRadius: "8px",
              padding: "10px 12px",
              fontSize: "12px",
              marginBottom: "12px",
            }}
          >
            <div>
              <strong>Changed fields detected:</strong>{" "}
              {legacyImport.changedKeys.join(", ")}
            </div>
            {legacyImport.excludedBase64Slots.length > 0 && (
              <div style={{ marginTop: "4px", color: "var(--studio-amber)" }}>
                <strong>Skipped local base64 image blobs:</strong>{" "}
                {legacyImport.excludedBase64Slots.join(", ")} (large inline data URIs are excluded
                from D1; use HTTPS/ImageKit URLs instead).
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="tp-btn tp-btn-primary"
              disabled={isImportingLegacy}
              onClick={onImportLegacyDraft}
            >
              <UploadCloud size={14} />
              {isImportingLegacy ? "Importing into D1 Draft..." : "Import Local Edits to D1 Draft"}
            </button>
            <button type="button" className="tp-btn" onClick={onDismissLegacyImport}>
              Dismiss for Now
            </button>
          </div>
        </section>
      )}

      {/* Publishing & Backend Status Grid */}
      <div className="tp-grid-3 tp-status-grid">
        <div className="tp-card">
          <div className="tp-card-header" style={{ marginBottom: "8px" }}>
            <h3 className="tp-card-title" style={{ fontSize: "19px" }}>
              Backend Connection
            </h3>
            <span className={`tp-pill ${backendStatus.backendConnected ? "success" : "danger"}`}>
              {backendStatus.backendConnected ? "Worker Connected" : "Worker Offline"}
            </span>
          </div>
          <p className="tp-card-desc">
            {backendStatus.backendConnected
              ? `Cloudflare Worker API responding · D1 status: ${backendStatus.databaseStatus}.`
              : "Worker backend is currently unreachable. Save and Publish require an active Worker connection."}
          </p>
        </div>

        <div className="tp-card">
          <div className="tp-card-header" style={{ marginBottom: "8px" }}>
            <h3 className="tp-card-title" style={{ fontSize: "19px" }}>
              Website Publishing Status
            </h3>
            <span
              className={`tp-pill ${
                publishedMeta?.exists || backendStatus.contentInitialized ? "success" : "neutral"
              }`}
            >
              {publishedVersion ? `Published v${publishedVersion}` : "Not Published"}
            </span>
          </div>
          <p className="tp-card-desc">
            <strong>Last published:</strong>{" "}
            {lastPublishedAt ? formatDisplayDate(lastPublishedAt) : "No publish timestamp yet"}
          </p>
        </div>

        <div className="tp-card">
          <div className="tp-card-header" style={{ marginBottom: "8px" }}>
            <h3 className="tp-card-title" style={{ fontSize: "19px" }}>
              Draft &amp; Sync Status
            </h3>
            <span
              className={`tp-pill ${
                hasUnsavedChanges || hasUnpublishedChanges ? "warning" : "success"
              }`}
            >
              {hasUnsavedChanges
                ? "Unsaved Editor Changes"
                : hasUnpublishedChanges
                ? "Unpublished Draft Ready"
                : "Draft Matches Published"}
            </span>
          </div>
          <p className="tp-card-desc">
            {draftMeta?.exists
              ? `D1 Draft v${draftMeta.version} · Saved ${formatDisplayDate(draftMeta.updatedAt)}`
              : "No D1 draft row saved yet. Click Save Draft to store your first D1 draft."}
          </p>
        </div>
      </div>

      {/* Illuminated Editorial Telemetry & Analytics Charts */}
      <StudioTelemetryCharts
        enquiries={enquiries}
        enquiriesSummary={enquiriesSummary}
        content={content}
        sketchbook={sketchbook}
      />

      {/* Business Reach & Visitor Countries Snapshot */}
      <section className="tp-card">
        <div className="tp-card-header" style={{ marginBottom: "12px" }}>
          <div>
            <div className="tp-studio-brand-eyebrow">BUSINESS REACH // VISITOR ANALYTICS</div>
            <h3 className="tp-card-title">Visitors, Countries &amp; Conversion</h3>
            <p className="tp-card-desc">
              {analytics?.summary
                ? `${analytics.summary.totalViews} visits (${analytics.summary.viewsToday} today) · ${analytics.summary.uniqueVisitors} unique visitors · ${analytics.summary.conversionRatePct}% lead conversion.`
                : "Live Cloudflare Edge traffic metrics & country breakdown from D1."}
            </p>
          </div>
          <button type="button" className="tp-btn" onClick={() => onNavigate("audience")}>
            <BarChart3 size={14} />
            Open Audience
          </button>
        </div>

        <div className="tp-kpi-grid">
          <div className="tp-meter-block">
            <span className="tp-field-hint">VISITS ({analytics?.days || 30}D)</span>
            <strong style={{ fontFamily: "var(--font-display)", fontSize: "22px" }}>
              {analytics?.summary?.totalViews ?? 0}
            </strong>
          </div>
          <div className="tp-meter-block">
            <span className="tp-field-hint">TODAY</span>
            <strong style={{ fontFamily: "var(--font-display)", fontSize: "22px" }}>
              {analytics?.summary?.viewsToday ?? 0}
            </strong>
          </div>
          <div className="tp-meter-block">
            <span className="tp-field-hint">TOP COUNTRY</span>
            <strong style={{ fontFamily: "var(--font-display)", fontSize: "18px" }}>
              {analytics?.topCountries?.[0]?.name || "—"}
            </strong>
          </div>
          <div className="tp-meter-block">
            <span className="tp-field-hint">CONVERSION</span>
            <strong style={{ fontFamily: "var(--font-display)", fontSize: "22px", color: "var(--studio-coral)" }}>
              {analytics?.summary?.conversionRatePct ?? 0}%
            </strong>
          </div>
        </div>
      </section>

      {/* Quick Links to Major Website Sections */}
      <section className="tp-card">
        <div className="tp-card-header">
          <div>
            <h3 className="tp-card-title">Edit Website Sections</h3>
            <p className="tp-card-desc">
              Jump directly to any page workspace, book volume, media slot, or global studio setting.
            </p>
          </div>
        </div>

        <div className="tp-quick-grid">
          {quickSections.map((section) => {
            const Icon = section.icon;
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => onNavigate(section.id)}
                className="tp-card tp-card-interactive"
                style={{
                  textAlign: "left",
                  cursor: "pointer",
                  padding: "14px",
                  background: "var(--studio-surface-soft)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "6px",
                    width: "100%",
                  }}
                >
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "7px",
                      fontWeight: 600,
                      fontSize: "13.5px",
                      color: "var(--studio-ink)",
                      minWidth: 0,
                    }}
                  >
                    <Icon size={15} color="var(--studio-earth)" style={{ flexShrink: 0 }} />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {section.title}
                    </span>
                  </span>
                  <ArrowRight size={13} color="var(--studio-ink-muted)" style={{ flexShrink: 0 }} />
                </div>
                <span
                  style={{
                    fontSize: "11.5px",
                    color: "var(--studio-ink-muted)",
                    lineHeight: 1.4,
                    display: "-webkit-box",
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                  }}
                >
                  {section.desc}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Bottom Split: Recent Enquiries & Media Library Overview */}
      <div className="tp-grid-2">
        <section className="tp-card">
          <div className="tp-card-header">
            <div>
              <h3 className="tp-card-title">Recent Enquiries</h3>
              <p className="tp-card-desc">
                {enquiriesSummary.total} total in D1 · {enquiriesSummary.new} new ·{" "}
                {enquiriesSummary.contacted} contacted · {enquiriesSummary.resolved} resolved.
              </p>
            </div>
            <button type="button" className="tp-btn" onClick={() => onNavigate("enquiries")}>
              <Inbox size={14} />
              Open Enquiries
            </button>
          </div>

          {recentEnquiries.length === 0 ? (
            <p className="tp-card-desc">No customer enquiries recorded in D1 yet.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {recentEnquiries.map((enq) => (
                <div
                  key={enq.id}
                  style={{
                    padding: "10px 12px",
                    borderRadius: "8px",
                    border: "1px solid var(--studio-border)",
                    background: "var(--studio-surface-soft)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "10px",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: "13px", fontWeight: 600 }}>{enq.name}</div>
                    <div
                      style={{
                        fontSize: "11.5px",
                        color: "var(--studio-ink-muted)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {enq.email} · {enq.expedition || "General Enquiry"}
                    </div>
                  </div>
                  <span
                    className={`tp-pill ${
                      enq.status === "new"
                        ? "warning"
                        : enq.status === "contacted"
                        ? "info"
                        : "success"
                    }`}
                  >
                    {enq.status === "new" ? "New" : enq.status === "contacted" ? "Contacted" : "Resolved"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="tp-card">
          <div className="tp-card-header">
            <div>
              <h3 className="tp-card-title">Media Library Overview</h3>
              <p className="tp-card-desc">
                {configuredAssets} of {assetList.length} website slots assigned in draft ·{" "}
                {mediaSummary.activeCount} active / {mediaSummary.archivedCount} archived D1 assets.
              </p>
            </div>
            <button type="button" className="tp-btn" onClick={() => onNavigate("media")}>
              <FileText size={14} />
              Open Media
            </button>
          </div>

          <div className="tp-media-overview-grid">
            {assetList.slice(0, 4).map((slot) => (
              <div
                key={slot.id}
                style={{
                  border: "1px solid var(--studio-border)",
                  borderRadius: "9px",
                  overflow: "hidden",
                  background: "var(--studio-surface-soft)",
                }}
              >
                <div
                  style={{
                    height: "76px",
                    background: slot.placeholderColor || "#adefea",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    overflow: "hidden",
                  }}
                >
                  {slot.src ? (
                    <img
                      src={slot.src}
                      alt={slot.alt || slot.title}
                      style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    />
                  ) : (
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: "9.5px",
                        color: "#334155",
                        background: "rgba(255,255,255,0.75)",
                        padding: "2px 6px",
                        borderRadius: "4px",
                      }}
                    >
                      Placeholder
                    </span>
                  )}
                </div>
                <div style={{ padding: "8px 10px" }}>
                  <div
                    style={{
                      fontSize: "11.5px",
                      fontWeight: 600,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {slot.title}
                  </div>
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: "9.5px", color: "var(--studio-ink-muted)" }}>
                    {slot.page}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
