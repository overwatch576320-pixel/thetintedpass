import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Eye, RotateCcw, Save } from "lucide-react";
import {
  CONTACT_CUSTOM_TEXT_DEFAULTS,
  CONTACT_EDITOR_GROUPS,
} from "../../data/contactDefaults";

const PAGE_SECTIONS = [
  { id: "home", label: "01 Homepage" },
  { id: "philosophy", label: "02 Philosophy" },
  { id: "journeys", label: "03 Journeys" },
  { id: "explore", label: "04 Explore Ladakh" },
  { id: "contact", label: "05 Contact" },
];

function CollapsiblePreviewPane({ eyebrow, children }) {
  const [mobileExpanded, setMobileExpanded] = useState(false);

  return (
    <aside className="tp-preview-pane">
      <div className="tp-preview-pane-bar">
        <span className="tp-studio-brand-eyebrow">{eyebrow}</span>
        <button
          type="button"
          className="tp-btn tp-preview-toggle-btn"
          aria-expanded={mobileExpanded}
          onClick={() => setMobileExpanded((prev) => !prev)}
        >
          <Eye size={13} />
          <span>{mobileExpanded ? "Hide Preview" : "Show Preview"}</span>
          {mobileExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>
      </div>
      <div className={`tp-preview-pane-body ${mobileExpanded ? "is-open" : ""}`}>
        {children}
      </div>
    </aside>
  );
}

function AssetSlotRow({ slot, updateAsset, resetAsset, triggerNotice }) {
  const [urlDraft, setUrlDraft] = useState(slot?.src || "");
  useEffect(() => {
    setUrlDraft(slot?.src || "");
  }, [slot?.src]);
  if (!slot) return null;

  return (
    <div className="tp-asset-slot-card">
      <div className="tp-asset-slot-header">
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: "13.5px", fontWeight: 600, wordBreak: "break-word" }}>{slot.title}</div>
          <div className="tp-field-hint">
            Slot ID: {slot.id} · Ratio: {slot.aspectRatio}
          </div>
        </div>
        {slot.src && (
          <button
            type="button"
            className="tp-btn tp-btn-danger tp-asset-revert-desktop"
            onClick={() => {
              resetAsset(slot.id);
              setUrlDraft("");
              triggerNotice(`Reverted slot '${slot.title}' to default.`);
            }}
          >
            <RotateCcw size={13} />
            Revert
          </button>
        )}
      </div>

      <div className="tp-image-preview-frame" style={{ aspectRatio: "16 / 9", background: slot.placeholderColor }}>
        {slot.src ? (
          <img src={slot.src} alt={slot.alt || slot.title} decoding="async" />
        ) : (
          <span className="tp-pill">Placeholder ({slot.placeholderColor})</span>
        )}
      </div>

      <div className="tp-asset-slot-actions">
        <input
          type="url"
          inputMode="url"
          className="tp-input tp-asset-url-input"
          placeholder="Paste ImageKit or HTTPS image URL..."
          value={urlDraft}
          onChange={(e) => setUrlDraft(e.target.value)}
        />
        <div className="tp-asset-action-btns">
          <button
            type="button"
            className="tp-btn tp-btn-primary"
            onClick={() => {
              const candidate = urlDraft.trim();
              if (candidate && !candidate.startsWith("https://") && !candidate.startsWith("/")) {
                triggerNotice(
                  "Only https:// ImageKit URLs or uploads via Media Library are allowed.",
                  "error"
                );
                return;
              }
              updateAsset(slot.id, { src: candidate || null });
              triggerNotice(`Updated image URL for '${slot.title}' in local draft.`);
            }}
          >
            Apply Image
          </button>
          {slot.src && (
            <button
              type="button"
              className="tp-btn tp-btn-danger tp-asset-revert-mobile"
              onClick={() => {
                resetAsset(slot.id);
                setUrlDraft("");
                triggerNotice(`Reverted slot '${slot.title}' to default.`);
              }}
            >
              <RotateCcw size={13} />
              Revert
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function WebsiteContentEditor({
  activeSection,
  onSelectSection,
  content,
  hasUnsavedChanges,
  isSavingDraft,
  updateFullContent,
  updateAsset,
  resetAsset,
  onSaveDraft,
  triggerNotice,
}) {
  const [selectedExpIdx, setSelectedExpIdx] = useState(0);
  const [selectedLandmarkIdx, setSelectedLandmarkIdx] = useState(0);

  const expeditions = Array.isArray(content.expeditions) ? content.expeditions : [];
  const landmarks = Array.isArray(content.landmarks) ? content.landmarks : [];
  const assets = content.assets || {};

  const currentExp = expeditions[selectedExpIdx] || expeditions[0] || null;
  const currentLandmark = landmarks[selectedLandmarkIdx] || landmarks[0] || null;

  const patchField = (key, value) => {
    updateFullContent({ [key]: value });
  };

  const updateExpeditionField = (index, field, value) => {
    const next = expeditions.map((exp, idx) => (idx === index ? { ...exp, [field]: value } : exp));
    updateFullContent({ expeditions: next });
  };

  const moveExpedition = (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= expeditions.length) return;
    const copy = [...expeditions];
    [copy[index], copy[target]] = [copy[target], copy[index]];
    updateFullContent({ expeditions: copy });
    setSelectedExpIdx(target);
    triggerNotice("Updated expedition card order in local draft.");
  };

  const updateLandmarkField = (index, field, value) => {
    const next = landmarks.map((item, idx) => (idx === index ? { ...item, [field]: value } : item));
    updateFullContent({ landmarks: next });
  };

  return (
    <div className="tp-content-editor">
      {/* Page Selector Pills */}
      <div className="tp-content-subtabs-bar">
        <div className="tp-subtabs" role="tablist" aria-label="Website Page Sections">
          {PAGE_SECTIONS.map((sec) => (
            <button
              key={sec.id}
              type="button"
              role="tab"
              aria-selected={activeSection === sec.id}
              className={`tp-subtab-btn ${activeSection === sec.id ? "active" : ""}`}
              onClick={() => onSelectSection(sec.id)}
            >
              {sec.label}
            </button>
          ))}
        </div>
      </div>

      {/* 1. HOMEPAGE WORKSPACE */}
      {activeSection === "home" && (
        <div className="tp-split-workspace">
          <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            <div className="tp-card-header" style={{ marginBottom: 0 }}>
              <div>
                <h2 className="tp-card-title">Homepage Editorial Content</h2>
                <p className="tp-card-desc">
                  Fields rendered directly by <code>Home.jsx</code> and the global frame.
                </p>
              </div>
              <span className={`tp-pill ${hasUnsavedChanges ? "warning" : "neutral"}`}>
                {hasUnsavedChanges ? "Unsaved Draft Changes" : "Synced with D1 Draft"}
              </span>
            </div>

            <div className="tp-field-group">
              <label className="tp-label">Hero Main Heading</label>
              <span className="tp-field-hint">
                Add a newline to customize custom two-line display breaks; single-line uses styled split.
              </span>
              <textarea
                className="tp-textarea"
                style={{ minHeight: "72px" }}
                value={content.heroHeading || ""}
                onChange={(e) => patchField("heroHeading", e.target.value)}
              />
            </div>

            <div className="tp-field-group">
              <label className="tp-label">Hero Introductory Paragraph</label>
              <textarea
                className="tp-textarea"
                value={content.heroParagraph || ""}
                onChange={(e) => patchField("heroParagraph", e.target.value)}
              />
            </div>

            <div className="tp-grid-2">
              <div className="tp-field-group">
                <label className="tp-label">Top Seasonal Badge</label>
                <input
                  type="text"
                  className="tp-input"
                  value={content.seasonalLabel || ""}
                  onChange={(e) => patchField("seasonalLabel", e.target.value)}
                />
              </div>

              <div className="tp-field-group">
                <label className="tp-label">Bottom Geo Coordinate Strip</label>
                <input
                  type="text"
                  className="tp-input"
                  value={content.geoStrip || ""}
                  onChange={(e) => patchField("geoStrip", e.target.value)}
                />
              </div>
            </div>

            <AssetSlotRow
              slot={assets.homeLandscape}
              updateAsset={updateAsset}
              resetAsset={resetAsset}
              triggerNotice={triggerNotice}
            />
          </section>

          <CollapsiblePreviewPane eyebrow="Homepage preview">
            <div
              style={{
                background: "var(--studio-surface-soft)",
                borderRadius: "16px",
                padding: "16px",
              }}
            >
              <div className="tp-field-hint" style={{ marginBottom: "6px" }}>
                {content.seasonalLabel || "ATELIER SEASON 2026"}
              </div>
              <h3 style={{ fontFamily: "var(--font-serif)", fontSize: "24px", margin: "0 0 8px 0" }}>
                {content.heroHeading || "Beyond Generic Sightseeing"}
              </h3>
              <p style={{ fontSize: "12.5px", lineHeight: 1.55, color: "var(--studio-ink-muted)", margin: 0 }}>
                {content.heroParagraph}
              </p>
            </div>
          </CollapsiblePreviewPane>
        </div>
      )}

      {/* 2. PHILOSOPHY WORKSPACE */}
      {activeSection === "philosophy" && (
        <div className="tp-split-workspace">
          <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            <div className="tp-card-header" style={{ marginBottom: 0 }}>
              <div>
                <h2 className="tp-card-title">Philosophy Page Content</h2>
                <p className="tp-card-desc">
                  Controls thesis headings, intro copy, and all four Philosophy chapter image slots.
                </p>
              </div>
            </div>

            <div className="tp-field-group">
              <label className="tp-label">Atelier Thesis Headline</label>
              <input
                type="text"
                className="tp-input"
                value={content.philosophyHeadline || ""}
                onChange={(e) => patchField("philosophyHeadline", e.target.value)}
              />
            </div>

            <div className="tp-field-group">
              <label className="tp-label">Thesis Lead Paragraph</label>
              <textarea
                className="tp-textarea"
                value={content.philosophyIntro || ""}
                onChange={(e) => patchField("philosophyIntro", e.target.value)}
              />
            </div>

            <div className="tp-grid-2">
              <div className="tp-field-group">
                <label className="tp-label">Manifesto Chapter Heading</label>
                <input
                  type="text"
                  className="tp-input"
                  value={content.manifestoHeading || ""}
                  onChange={(e) => patchField("manifestoHeading", e.target.value)}
                />
              </div>
            </div>

            <div className="tp-field-group">
              <label className="tp-label">Manifesto Chapter Excerpt</label>
              <textarea
                className="tp-textarea"
                value={content.manifestoBody || ""}
                onChange={(e) => patchField("manifestoBody", e.target.value)}
              />
            </div>

            <div className="tp-grid-2">
              <AssetSlotRow
                slot={assets.philosophyManifesto}
                updateAsset={updateAsset}
                resetAsset={resetAsset}
                triggerNotice={triggerNotice}
              />
              <AssetSlotRow
                slot={assets.philosophyPleinAir}
                updateAsset={updateAsset}
                resetAsset={resetAsset}
                triggerNotice={triggerNotice}
              />
              <AssetSlotRow
                slot={assets.philosophyPigments}
                updateAsset={updateAsset}
                resetAsset={resetAsset}
                triggerNotice={triggerNotice}
              />
              <AssetSlotRow
                slot={assets.philosophyJournal}
                updateAsset={updateAsset}
                resetAsset={resetAsset}
                triggerNotice={triggerNotice}
              />
            </div>
          </section>

          <CollapsiblePreviewPane eyebrow="Philosophy preview">
            <div
              style={{
                background: "var(--studio-surface-soft)",
                borderRadius: "16px",
                padding: "16px",
              }}
            >
              <h3 style={{ fontFamily: "var(--font-serif)", fontSize: "22px", margin: "0 0 8px 0" }}>
                {content.philosophyHeadline}
              </h3>
              <p style={{ fontSize: "12.5px", lineHeight: 1.55, color: "var(--studio-ink-muted)", margin: "0 0 12px 0" }}>
                {content.philosophyIntro}
              </p>
              <div className="tp-field-hint">{content.manifestoHeading}</div>
              <p style={{ fontSize: "12px", lineHeight: 1.5, margin: "4px 0 0 0" }}>
                {content.manifestoBody}
              </p>
            </div>
          </CollapsiblePreviewPane>
        </div>
      )}

      {/* 3. JOURNEYS WORKSPACE */}
      {activeSection === "journeys" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <h2 className="tp-card-title">Journeys Overview Header</h2>
            <div className="tp-grid-2">
              <div className="tp-field-group">
                <label className="tp-label">Journeys Page Heading</label>
                <input
                  type="text"
                  className="tp-input"
                  value={content.journeyHeading || ""}
                  onChange={(e) => patchField("journeyHeading", e.target.value)}
                />
              </div>
              <div className="tp-field-group">
                <label className="tp-label">Journeys Intro Paragraph</label>
                <input
                  type="text"
                  className="tp-input"
                  value={content.journeyIntro || ""}
                  onChange={(e) => patchField("journeyIntro", e.target.value)}
                />
              </div>
            </div>
          </section>

          <div className="tp-split-workspace">
            <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <div className="tp-card-header" style={{ marginBottom: 0 }}>
                <div>
                  <h3 className="tp-card-title">Expedition Cards &amp; Ordering</h3>
                  <p className="tp-card-desc">
                    Select one of the {expeditions.length} curated expeditions to edit details or reorder.
                  </p>
                </div>
              </div>

              <div className="tp-subtabs">
                {expeditions.map((exp, idx) => (
                  <button
                    key={exp.id}
                    type="button"
                    className={`tp-subtab-btn ${selectedExpIdx === idx ? "active" : ""}`}
                    onClick={() => setSelectedExpIdx(idx)}
                  >
                    0{idx + 1} · {exp.title}
                  </button>
                ))}
              </div>

              {currentExp && (
                <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                  <div className="tp-reorder-row">
                    <button
                      type="button"
                      className="tp-btn"
                      disabled={selectedExpIdx === 0}
                      onClick={() => moveExpedition(selectedExpIdx, -1)}
                    >
                      <ArrowUp size={13} />
                      Move Earlier
                    </button>
                    <button
                      type="button"
                      className="tp-btn"
                      disabled={selectedExpIdx >= expeditions.length - 1}
                      onClick={() => moveExpedition(selectedExpIdx, 1)}
                    >
                      <ArrowDown size={13} />
                      Move Later
                    </button>
                  </div>

                  <div className="tp-grid-2">
                    <div className="tp-field-group">
                      <label className="tp-label">Expedition Title</label>
                      <input
                        type="text"
                        className="tp-input"
                        value={currentExp.title || ""}
                        onChange={(e) => updateExpeditionField(selectedExpIdx, "title", e.target.value)}
                      />
                    </div>
                    <div className="tp-field-group">
                      <label className="tp-label">Route Subtitle</label>
                      <input
                        type="text"
                        className="tp-input"
                        value={currentExp.subtitle || ""}
                        onChange={(e) =>
                          updateExpeditionField(selectedExpIdx, "subtitle", e.target.value)
                        }
                      />
                    </div>
                    <div className="tp-field-group">
                      <label className="tp-label">Duration Label</label>
                      <input
                        type="text"
                        className="tp-input"
                        value={currentExp.length || ""}
                        onChange={(e) => updateExpeditionField(selectedExpIdx, "length", e.target.value)}
                      />
                    </div>
                    <div className="tp-field-group">
                      <label className="tp-label">Maximum Altitude</label>
                      <input
                        type="text"
                        className="tp-input"
                        value={currentExp.maxAltitude || ""}
                        onChange={(e) =>
                          updateExpeditionField(selectedExpIdx, "maxAltitude", e.target.value)
                        }
                      />
                    </div>
                  </div>

                  <div className="tp-field-group">
                    <label className="tp-label">Tagline</label>
                    <input
                      type="text"
                      className="tp-input"
                      value={currentExp.tagline || ""}
                      onChange={(e) => updateExpeditionField(selectedExpIdx, "tagline", e.target.value)}
                    />
                  </div>

                  <div className="tp-field-group">
                    <label className="tp-label">Expedition Highlight</label>
                    <textarea
                      className="tp-textarea"
                      value={currentExp.highlight || ""}
                      onChange={(e) =>
                        updateExpeditionField(selectedExpIdx, "highlight", e.target.value)
                      }
                    />
                  </div>
                </div>
              )}
            </section>

            <aside className="tp-preview-pane">
              <span className="tp-studio-brand-eyebrow">EXPEDITION VISUAL SLOTS</span>
              <AssetSlotRow
                slot={assets[`journeyExp${selectedExpIdx + 1}`] || assets.journeyExp1}
                updateAsset={updateAsset}
                resetAsset={resetAsset}
                triggerNotice={triggerNotice}
              />
              <AssetSlotRow
                slot={assets.journeyDetailCover}
                updateAsset={updateAsset}
                resetAsset={resetAsset}
                triggerNotice={triggerNotice}
              />
            </aside>
          </div>
        </div>
      )}

      {/* 4. EXPLORE LADAKH WORKSPACE */}
      {activeSection === "explore" && (
        <div className="tp-split-workspace">
          <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <h2 className="tp-card-title">Explore Ladakh Cartography Content</h2>

            <div className="tp-field-group">
              <label className="tp-label">Map Page Heading</label>
              <input
                type="text"
                className="tp-input"
                value={content.exploreHeading || ""}
                onChange={(e) => patchField("exploreHeading", e.target.value)}
              />
            </div>

            <div className="tp-field-group">
              <label className="tp-label">Map Intro Copy</label>
              <textarea
                className="tp-textarea"
                value={content.exploreIntro || ""}
                onChange={(e) => patchField("exploreIntro", e.target.value)}
              />
            </div>

            <hr style={{ border: "none", borderTop: "1px solid var(--studio-border)" }} />

            <h3 className="tp-card-title" style={{ fontSize: "17px" }}>
              Station Dossiers ({landmarks.length})
            </h3>

            <div className="tp-subtabs">
              {landmarks.map((lm, idx) => (
                <button
                  key={lm.id}
                  type="button"
                  className={`tp-subtab-btn ${selectedLandmarkIdx === idx ? "active" : ""}`}
                  onClick={() => setSelectedLandmarkIdx(idx)}
                >
                  {lm.name}
                </button>
              ))}
            </div>

            {currentLandmark && (
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                <div className="tp-grid-2">
                  <div className="tp-field-group">
                    <label className="tp-label">Station Name</label>
                    <input
                      type="text"
                      className="tp-input"
                      value={currentLandmark.name || ""}
                      onChange={(e) =>
                        updateLandmarkField(selectedLandmarkIdx, "name", e.target.value)
                      }
                    />
                  </div>
                  <div className="tp-field-group">
                    <label className="tp-label">Altitude</label>
                    <input
                      type="text"
                      className="tp-input"
                      value={currentLandmark.altitude || ""}
                      onChange={(e) =>
                        updateLandmarkField(selectedLandmarkIdx, "altitude", e.target.value)
                      }
                    />
                  </div>
                </div>

                <div className="tp-field-group">
                  <label className="tp-label">Historic Figure &amp; Chronicler</label>
                  <input
                    type="text"
                    className="tp-input"
                    value={currentLandmark.historicFigure || ""}
                    onChange={(e) =>
                      updateLandmarkField(selectedLandmarkIdx, "historicFigure", e.target.value)
                    }
                  />
                </div>

                <div className="tp-field-group">
                  <label className="tp-label">Artistic Practice Focus</label>
                  <textarea
                    className="tp-textarea"
                    value={currentLandmark.practiceFocus || ""}
                    onChange={(e) =>
                      updateLandmarkField(selectedLandmarkIdx, "practiceFocus", e.target.value)
                    }
                  />
                </div>
              </div>
            )}
          </section>

          <aside className="tp-preview-pane">
            <span className="tp-studio-brand-eyebrow">CARTOGRAPHY VISUAL SLOTS</span>
            <AssetSlotRow
              slot={assets.exploreMapArea}
              updateAsset={updateAsset}
              resetAsset={resetAsset}
              triggerNotice={triggerNotice}
            />
            <AssetSlotRow
              slot={assets.exploreStationCover1}
              updateAsset={updateAsset}
              resetAsset={resetAsset}
              triggerNotice={triggerNotice}
            />
            <AssetSlotRow
              slot={assets.exploreStationCover2}
              updateAsset={updateAsset}
              resetAsset={resetAsset}
              triggerNotice={triggerNotice}
            />
          </aside>
        </div>
      )}

      {/* 5. CONTACT WORKSPACE */}
      {activeSection === "contact" && (
        <div className="tp-split-workspace">
          <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <h2 className="tp-card-title">Contact Page Copy &amp; Coordinates</h2>

            <div className="tp-field-group">
              <label className="tp-label">Contact Heading</label>
              <input
                type="text"
                className="tp-input"
                value={content.contactHeading || ""}
                onChange={(e) => patchField("contactHeading", e.target.value)}
              />
            </div>

            <div className="tp-field-group">
              <label className="tp-label">Contact Intro Paragraph</label>
              <textarea
                className="tp-textarea"
                value={content.contactIntro || ""}
                onChange={(e) => patchField("contactIntro", e.target.value)}
              />
            </div>

            <div className="tp-grid-2">
              <div className="tp-field-group">
                <label className="tp-label">Public Email</label>
                <input
                  type="email"
                  className="tp-input"
                  value={content.contactEmail || ""}
                  onChange={(e) => patchField("contactEmail", e.target.value)}
                />
              </div>
              <div className="tp-field-group">
                <label className="tp-label">Public Phone</label>
                <input
                  type="text"
                  className="tp-input"
                  value={content.contactPhone || ""}
                  onChange={(e) => patchField("contactPhone", e.target.value)}
                />
              </div>
              <div className="tp-field-group">
                <label className="tp-label">WhatsApp Number</label>
                <input
                  type="text"
                  className="tp-input"
                  value={content.whatsappNumber || ""}
                  onChange={(e) => patchField("whatsappNumber", e.target.value)}
                />
              </div>
              <div className="tp-field-group">
                <label className="tp-label">Atelier Address</label>
                <input
                  type="text"
                  className="tp-input"
                  value={content.contactAddress || ""}
                  onChange={(e) => patchField("contactAddress", e.target.value)}
                />
              </div>
              <div className="tp-field-group" style={{ gridColumn: "1 / -1" }}>
                <label className="tp-label">Custom WhatsApp URL (optional override)</label>
                <input
                  type="url"
                  className="tp-input"
                  placeholder="Leave empty to auto-generate from WhatsApp Number above"
                  value={content.whatsappLink || ""}
                  onChange={(e) => patchField("whatsappLink", e.target.value)}
                />
              </div>
            </div>

            {CONTACT_EDITOR_GROUPS.map((group) => {
              const halfFields = group.fields.filter((f) => f.half);
              const fullFields = group.fields.filter((f) => !f.half);
              const body = (
                <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "10px" }}>
                  {halfFields.length > 0 && (
                    <div className="tp-grid-2">
                      {halfFields.map((f) => (
                        <div key={f.key} className="tp-field-group">
                          <label className="tp-label">{f.label}</label>
                          <input
                            type="text"
                            className="tp-input"
                            placeholder={CONTACT_CUSTOM_TEXT_DEFAULTS[f.key] || ""}
                            value={content[f.key] || ""}
                            onChange={(e) => patchField(f.key, e.target.value)}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                  {fullFields.map((f) => (
                    <div key={f.key} className="tp-field-group">
                      <label className="tp-label">{f.label}</label>
                      <input
                        type="text"
                        className="tp-input"
                        placeholder={CONTACT_CUSTOM_TEXT_DEFAULTS[f.key] || ""}
                        value={content[f.key] || ""}
                        onChange={(e) => patchField(f.key, e.target.value)}
                      />
                    </div>
                  ))}
                </div>
              );

              if (group.collapsible) {
                return (
                  <details
                    key={group.title}
                    style={{
                      borderTop: "1px solid var(--studio-border)",
                      paddingTop: "14px",
                      marginTop: "2px",
                    }}
                  >
                    <summary
                      className="tp-bento-label"
                      style={{ cursor: "pointer", userSelect: "none" }}
                    >
                      {group.title}
                    </summary>
                    {body}
                  </details>
                );
              }

              return (
                <div
                  key={group.title}
                  style={{
                    borderTop: "1px solid var(--studio-border)",
                    paddingTop: "14px",
                    marginTop: "2px",
                  }}
                >
                  <div className="tp-bento-label">{group.title}</div>
                  {body}
                </div>
              );
            })}

            <AssetSlotRow
              slot={assets.contactAtelierBanner}
              updateAsset={updateAsset}
              resetAsset={resetAsset}
              triggerNotice={triggerNotice}
            />
          </section>

          <CollapsiblePreviewPane eyebrow="Contact preview">
            <div
              style={{
                background: "var(--studio-surface-soft)",
                borderRadius: "16px",
                padding: "16px",
                display: "flex",
                flexDirection: "column",
                gap: "10px",
              }}
            >
              <h3 style={{ fontFamily: "var(--font-serif)", fontSize: "22px", margin: 0 }}>
                {content.contactHeading || "Begin Your Journey"}
              </h3>
              <p style={{ fontSize: "12.5px", color: "var(--studio-ink-muted)", margin: 0 }}>
                {content.contactIntro}
              </p>
              <div
                style={{
                  background: "rgba(223, 241, 253, 0.94)",
                  color: "#0e1e2e",
                  borderRadius: "14px",
                  padding: "12px 14px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                  <span style={{ fontSize: "11.5px", color: "#4c6479", fontWeight: 500 }}>
                    {content.contactCohortLabel || "Cohort capacity"}
                  </span>
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 500,
                      background: "#ffffff",
                      color: "#0e1e2e",
                      padding: "2px 8px",
                      borderRadius: "999px",
                    }}
                  >
                    ● {content.contactCohortStatus || "2026 Open"}
                  </span>
                </div>
                <div style={{ fontSize: "24px", fontWeight: 300, lineHeight: 1.05 }}>
                  {content.contactCohortCount || "6–10"}{" "}
                  <span style={{ fontSize: "12px", color: "#4c6479" }}>
                    {content.contactCohortUnit || "artists"}
                  </span>
                </div>
              </div>
              <div style={{ fontSize: "12px", paddingTop: "2px", overflowWrap: "anywhere" }}>
                <strong>Form Header:</strong> {content.contactFormTitle || "Send an enquiry"} ({content.contactFormBadge || "Private dossier"})
                <br />
                <strong>Email:</strong> {content.contactEmail}
                <br />
                <strong>Phone:</strong> {content.contactPhone}
                <br />
                <strong>WhatsApp:</strong> {content.whatsappNumber}
                <br />
                <strong>Address:</strong> {content.contactAddress}
              </div>
            </div>
          </CollapsiblePreviewPane>
        </div>
      )}

      <div className="tp-content-desktop-save">
        <button
          type="button"
          className="tp-btn tp-btn-primary"
          disabled={isSavingDraft}
          onClick={() => onSaveDraft()}
        >
          <Save size={14} />
          {isSavingDraft ? "Saving Draft..." : "Save Draft to D1"}
        </button>
      </div>
    </div>
  );
}
