import { useMemo, useState } from "react";
import { Check, Folder, Image as ImageIcon, Search, X } from "lucide-react";
import { IMAGEKIT_FOLDER_OPTIONS } from "../../lib/adminStudioApi";

/**
 * Reusable Media Library Picker modal powered by Phase 2B D1 Media Assets.
 * Lets the admin browse, search, filter by ImageKit folder, preview before selecting,
 * and return `{ url, mediaId, title }` to Book covers or Sketchbook pages.
 */
export default function MediaPickerModal({
  isOpen,
  onClose,
  onSelect,
  mediaAssets = [],
  defaultFolder = "all",
  title = "Select Image from Media Library",
  currentUrl = "",
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [folderFilter, setFolderFilter] = useState(defaultFolder || "all");
  const [previewAsset, setPreviewAsset] = useState(null);

  const activeAssets = useMemo(
    () => (Array.isArray(mediaAssets) ? mediaAssets.filter((a) => a.status === "active") : []),
    [mediaAssets]
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeAssets.filter((asset) => {
      if (folderFilter !== "all" && asset.folder !== folderFilter) return false;
      if (!q) return true;
      return [asset.title, asset.originalFilename, asset.folder, asset.description, asset.url]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [activeAssets, folderFilter, searchQuery]);

  if (!isOpen) return null;

  const chosen = previewAsset || filtered.find((a) => a.url === currentUrl) || filtered[0] || null;

  return (
    <div className="tp-modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="tp-modal-sheet" style={{ maxWidth: "820px" }}>
        <div className="tp-sheet-handle" aria-hidden="true" />
        <div className="tp-modal-header">
          <div>
            <div className="tp-studio-brand-eyebrow">PHASE 2B D1 MEDIA LIBRARY</div>
            <h3 className="tp-card-title">{title}</h3>
          </div>
          <button type="button" className="tp-btn" onClick={onClose} aria-label="Close media picker">
            <X size={16} />
          </button>
        </div>

        <div className="tp-modal-body" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <div className="tp-grid-2">
            <div style={{ position: "relative" }}>
              <Search
                size={14}
                style={{
                  position: "absolute",
                  left: "11px",
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "var(--studio-ink-muted)",
                }}
              />
              <input
                type="text"
                className="tp-input"
                style={{ paddingLeft: "32px" }}
                placeholder="Search registered ImageKit assets..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <select
              className="tp-select"
              value={folderFilter}
              onChange={(e) => setFolderFilter(e.target.value)}
              aria-label="Filter media picker by folder"
            >
              <option value="all">All ImageKit Folders ({activeAssets.length})</option>
              {IMAGEKIT_FOLDER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.value}
                </option>
              ))}
            </select>
          </div>

          {chosen && (
            <div
              className="tp-card"
              style={{
                padding: "12px",
                background: "var(--studio-surface-soft)",
                display: "flex",
                gap: "14px",
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              <div
                style={{
                  width: "120px",
                  height: "84px",
                  borderRadius: "8px",
                  overflow: "hidden",
                  border: "1px solid var(--studio-border)",
                  background: "var(--studio-surface)",
                  flexShrink: 0,
                }}
              >
                <img
                  src={chosen.url}
                  alt={chosen.title}
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
              </div>
              <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                <div className="tp-studio-brand-eyebrow">SELECTED PREVIEW</div>
                <div style={{ fontSize: "14px", fontWeight: 600, wordBreak: "break-word" }}>
                  {chosen.title}
                </div>
                <div className="tp-field-hint">
                  <Folder size={11} style={{ verticalAlign: "middle", marginRight: "4px" }} />
                  {chosen.folder || "Unfiled"}
                  {chosen.width && chosen.height ? ` · ${chosen.width}×${chosen.height}` : ""}
                </div>
              </div>
              <button
                type="button"
                className="tp-btn tp-btn-primary"
                onClick={() => {
                  onSelect({ url: chosen.url, mediaId: chosen.id, title: chosen.title });
                  onClose();
                }}
              >
                <Check size={14} />
                Use Selected Image
              </button>
            </div>
          )}

          {filtered.length === 0 ? (
            <div
              style={{
                padding: "30px 16px",
                textAlign: "center",
                border: "1px dashed var(--studio-border-strong)",
                borderRadius: "10px",
              }}
            >
              <ImageIcon size={24} color="var(--studio-ink-muted)" />
              <div style={{ fontSize: "13px", fontWeight: 600, marginTop: "8px" }}>
                No matching active Media Library assets
              </div>
              <p className="tp-card-desc" style={{ margin: "4px 0 0 0" }}>
                Upload an image or register an ImageKit URL in the Media Library section first, or
                clear filters above.
              </p>
            </div>
          ) : (
            <div
              className="tp-grid-auto"
              style={{ gridTemplateColumns: "repeat(auto-fill, minmax(155px, 1fr))", maxHeight: "340px", overflowY: "auto", padding: "2px" }}
            >
              {filtered.map((asset) => {
                const isSelected = chosen?.id === asset.id;
                return (
                  <button
                    key={asset.id}
                    type="button"
                    data-picker-asset-id={asset.id}
                    onClick={() => setPreviewAsset(asset)}
                    onDoubleClick={() => {
                      onSelect({ url: asset.url, mediaId: asset.id, title: asset.title });
                      onClose();
                    }}
                    className="tp-card"
                    style={{
                      padding: "10px",
                      textAlign: "left",
                      cursor: "pointer",
                      background: isSelected ? "var(--studio-surface)" : "var(--studio-surface-soft)",
                      boxShadow: isSelected ? "0 0 0 2px var(--studio-ink)" : "none",
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
                    }}
                  >
                    <div className="tp-image-preview-frame" style={{ aspectRatio: "4 / 3" }}>
                      <img src={asset.url} alt={asset.title} />
                    </div>
                    <div
                      style={{
                        fontSize: "11.5px",
                        fontWeight: 600,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {asset.title}
                    </div>
                    <div className="tp-field-hint" style={{ fontSize: "10px" }}>
                      {asset.folder || "library"}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
