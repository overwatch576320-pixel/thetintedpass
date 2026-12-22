import { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Check,
  Copy,
  Eye,
  Folder,
  Grid,
  Image as ImageIcon,
  Link2,
  List,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  IMAGEKIT_FOLDER_OPTIONS,
  MAX_MEDIA_UPLOAD_BYTES,
  registerAdminMediaUrl,
  updateAdminMediaMetadata,
  deleteAdminMediaPermanently,
  uploadAdminMediaFile,
  validateTrustedImageKitUrlClient,
} from "../../lib/adminStudioApi";
import { bookCollection } from "../../data/bookCollection";

const ALLOWED_CLIENT_MIME = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
const SECTION_FILTER_OPTIONS = [
  "All",
  "Unassigned",
  "Home",
  "Philosophy",
  "Journey",
  "Journey Detail",
  "Explore Ladakh",
  "Sketchbook",
];

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return iso;
  }
}

export default function MediaLibrary({
  content,
  mediaAssets = [],
  mediaSummary = { totalCount: 0, activeCount: 0, archivedCount: 0, referencedCount: 0 },
  mediaLoading = false,
  mediaError = null,
  onRefreshMedia,
  updateAsset,
  resetAsset,
  triggerNotice,
  onSessionInvalidated,
}) {
  const assetSlots = Object.values(content?.assets || {});
  const uploadSectionRef = useRef(null);
  const fileInputRef = useRef(null);

  // Active sub-workspace: D1 Library vs Slot Overview
  const [libraryTab, setLibraryTab] = useState("library");
  const [viewMode, setViewMode] = useState("grid");

  // Search & filters for D1 Media Library
  const [searchQuery, setSearchQuery] = useState("");
  const [folderFilter, setFolderFilter] = useState("all");
  const [sectionFilter, setSectionFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("all");

  // Replacement mode banner
  const [replaceTarget, setReplaceTarget] = useState(null); // { slotId, title, previousAsset }

  // Method 1: Direct ImageKit Upload
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadPreview, setUploadPreview] = useState(null); // { name, size, dimensions, objectUrl }
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadDescription, setUploadDescription] = useState("");
  const [uploadFolder, setUploadFolder] = useState("site/shared-images");
  const [uploadTargetSlot, setUploadTargetSlot] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  // Method 2: Paste Trusted ImageKit URL
  const [urlInput, setUrlInput] = useState("");
  const [urlTitle, setUrlTitle] = useState("");
  const [urlDescription, setUrlDescription] = useState("");
  const [urlFolder, setUrlFolder] = useState("site/shared-images");
  const [urlTargetSlot, setUrlTargetSlot] = useState("");
  const [urlDims, setUrlDims] = useState(null); // { width, height }
  const [urlError, setUrlError] = useState("");
  const [urlPreviewFailed, setUrlPreviewFailed] = useState(false);
  const [isRegisteringUrl, setIsRegisteringUrl] = useState(false);

  // Selected D1 Asset Inspector Modal
  const [selectedAssetId, setSelectedAssetId] = useState(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editFolder, setEditFolder] = useState("site/shared-images");
  const [assignSlotId, setAssignSlotId] = useState(assetSlots[0]?.id || "philosophyManifesto");
  const [isUpdatingAsset, setIsUpdatingAsset] = useState(false);
  const [confirmArchiveId, setConfirmArchiveId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [isDeletingAsset, setIsDeletingAsset] = useState(false);

  // Clipboard & Slots Overview helpers
  const [copiedKey, setCopiedKey] = useState(null);
  const [confirmSlotResetId, setConfirmSlotResetId] = useState(null);
  const [slotDimensions, setSlotDimensions] = useState({});

  const selectedAsset = useMemo(
    () => mediaAssets.find((item) => item.id === selectedAssetId) || null,
    [mediaAssets, selectedAssetId]
  );

  const openInspector = (asset) => {
    setSelectedAssetId(asset.id);
    setEditTitle(asset.title || asset.originalFilename || "");
    setEditDescription(asset.description || "");
    setEditFolder(asset.folder || "site/shared-images");
    setAssignSlotId(asset.slotId || assetSlots[0]?.id || "philosophyManifesto");
    setConfirmArchiveId(null);
    setConfirmDeleteId(null);
  };

  const closeInspector = () => {
    setSelectedAssetId(null);
    setConfirmArchiveId(null);
    setConfirmDeleteId(null);
  };

  const startReplaceFlow = ({ slotId, title, previousAsset = null }) => {
    setReplaceTarget({ slotId, title, previousAsset });
    setUploadTargetSlot(slotId || "");
    setUrlTargetSlot(slotId || "");
    closeInspector();
    if (uploadSectionRef.current?.scrollIntoView) {
      uploadSectionRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const handleCopy = async (key, text, label = "URL") => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
      triggerNotice(`${label} copied to clipboard.`, "info");
    } catch {
      triggerNotice("Could not access browser clipboard.", "error");
    }
  };

  // --- Method 1: Local File Selection & Client Pre-validation ---
  const clearSelectedFile = () => {
    if (uploadPreview?.objectUrl) {
      URL.revokeObjectURL(uploadPreview.objectUrl);
    }
    setSelectedFile(null);
    setUploadPreview(null);
    setUploadProgress(0);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleLocalFilePick = (file) => {
    if (!file) return;
    setUploadError("");

    const mime = String(file.type || "").toLowerCase();
    if (mime && !ALLOWED_CLIENT_MIME.has(mime)) {
      clearSelectedFile();
      setUploadError("Only JPEG, PNG, and WebP images are supported. SVG and scripts are blocked.");
      return;
    }

    if (file.size <= 0) {
      clearSelectedFile();
      setUploadError("The selected image file is empty.");
      return;
    }

    if (file.size > MAX_MEDIA_UPLOAD_BYTES) {
      clearSelectedFile();
      setUploadError("Image exceeds the 8 MB upload limit. Please compress it before uploading.");
      return;
    }

    if (uploadPreview?.objectUrl) {
      URL.revokeObjectURL(uploadPreview.objectUrl);
    }

    const objectUrl = URL.createObjectURL(file);
    const probe = new Image();
    probe.onload = () => {
      setSelectedFile(file);
      setUploadPreview({
        name: file.name,
        size: formatBytes(file.size),
        dimensions: `${probe.naturalWidth} × ${probe.naturalHeight}`,
        objectUrl,
      });
      if (!uploadTitle.trim()) {
        setUploadTitle(file.name.replace(/\.[^.]+$/, ""));
      }
    };
    probe.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      clearSelectedFile();
      setUploadError("The selected file could not be decoded as a valid image.");
    };
    probe.src = objectUrl;
  };

  const handleDirectUploadSubmit = async (e) => {
    e.preventDefault();
    if (isUploading) return;
    if (!selectedFile) {
      setUploadError("Please choose a JPEG, PNG, or WebP image file first.");
      return;
    }

    setUploadError("");
    setIsUploading(true);
    setUploadProgress(8);

    const res = await uploadAdminMediaFile({
      file: selectedFile,
      folder: uploadFolder,
      title: uploadTitle.trim(),
      description: uploadDescription.trim(),
      slotId: uploadTargetSlot,
      onProgress: (pct) => setUploadProgress(pct),
    });

    setIsUploading(false);

    if (res.authError) {
      onSessionInvalidated?.(res.error);
      return;
    }

    if (!res.ok) {
      setUploadProgress(0);
      setUploadError(res.error || "Failed to upload image.");
      triggerNotice(res.error || "Image upload failed.", "error");
      return;
    }

    const uploadedAsset = res.asset;
    if (uploadTargetSlot && uploadedAsset?.url) {
      updateAsset?.(uploadTargetSlot, { src: uploadedAsset.url });
    }

    await onRefreshMedia?.();

    const targetNote = uploadTargetSlot
      ? ` Assigned to draft slot '${uploadTargetSlot}'. Save Draft & Publish when ready (live published website remains unchanged until then).`
      : " Added to D1 Media Library.";

    triggerNotice(`Uploaded '${uploadedAsset?.title || selectedFile.name}' to ImageKit.${targetNote}`, "success");
    clearSelectedFile();
    setUploadTitle("");
    setUploadDescription("");
    setUploadTargetSlot("");
    setReplaceTarget(null);
    if (uploadedAsset?.id) {
      setLibraryTab("library");
    }
  };

  // --- Method 2: Paste Existing ImageKit URL ---
  const trimmedUrl = urlInput.trim();
  const urlValidation = useMemo(
    () => (trimmedUrl ? validateTrustedImageKitUrlClient(trimmedUrl) : { ok: false, error: "" }),
    [trimmedUrl]
  );

  const handleUrlChange = (val) => {
    setUrlInput(val);
    setUrlDims(null);
    setUrlPreviewFailed(false);
    const trimmed = val.trim();
    if (!trimmed) {
      setUrlError("");
      return;
    }
    const check = validateTrustedImageKitUrlClient(trimmed);
    setUrlError(check.ok ? "" : check.error);
  };

  const handleRegisterUrlSubmit = async (e) => {
    e.preventDefault();
    if (isRegisteringUrl) return;
    if (!urlValidation.ok) {
      setUrlError(urlValidation.error || "Enter a valid ImageKit HTTPS URL.");
      return;
    }

    setUrlError("");
    setIsRegisteringUrl(true);

    const res = await registerAdminMediaUrl({
      url: urlValidation.url,
      title: urlTitle.trim(),
      description: urlDescription.trim(),
      folder: urlFolder,
      slotId: urlTargetSlot || null,
      width: urlDims?.width || null,
      height: urlDims?.height || null,
    });

    setIsRegisteringUrl(false);

    if (res.authError) {
      onSessionInvalidated?.(res.error);
      return;
    }

    if (!res.ok) {
      setUrlError(res.error || "Unable to register ImageKit URL.");
      triggerNotice(res.error || "Failed to register ImageKit URL.", "error");
      return;
    }

    const asset = res.asset;
    if (urlTargetSlot && asset?.url) {
      updateAsset?.(urlTargetSlot, { src: asset.url });
    }

    await onRefreshMedia?.();

    const baseMessage = res.duplicate
      ? `Asset already exists in Media Library ('${asset?.title || "ImageKit Asset"}') — reused without duplicating.`
      : `Registered '${asset?.title || "ImageKit URL"}' in D1 Media Library.`;
    const slotSuffix = urlTargetSlot
      ? ` Assigned to draft slot '${urlTargetSlot}'. Click Save Draft & Publish when ready.`
      : "";

    triggerNotice(`${baseMessage}${slotSuffix}`, res.duplicate ? "info" : "success");
    setUrlInput("");
    setUrlTitle("");
    setUrlDescription("");
    setUrlDims(null);
    setUrlPreviewFailed(false);
    setUrlTargetSlot("");
    setReplaceTarget(null);
    setLibraryTab("library");
  };

  // --- Inspector Actions ---
  const handleSaveMetadata = async (e) => {
    e.preventDefault();
    if (!selectedAsset || isUpdatingAsset) return;
    setIsUpdatingAsset(true);
    const res = await updateAdminMediaMetadata(selectedAsset.id, {
      title: editTitle.trim(),
      description: editDescription.trim(),
      folder: editFolder,
    });
    setIsUpdatingAsset(false);

    if (res.authError) {
      onSessionInvalidated?.(res.error);
      return;
    }
    if (!res.ok) {
      triggerNotice(res.error || "Failed to update asset metadata.", "error");
      return;
    }
    await onRefreshMedia?.();
    triggerNotice("Updated media metadata in D1.", "success");
  };

  const handleAssignSelectedAssetToSlot = async () => {
    if (!selectedAsset || !assignSlotId || isUpdatingAsset) return;
    setIsUpdatingAsset(true);
    const res = await updateAdminMediaMetadata(selectedAsset.id, { slotId: assignSlotId });
    setIsUpdatingAsset(false);

    if (res.authError) {
      onSessionInvalidated?.(res.error);
      return;
    }
    if (!res.ok) {
      triggerNotice(res.error || "Could not update slot reference.", "error");
      return;
    }

    updateAsset?.(assignSlotId, { src: selectedAsset.url });
    await onRefreshMedia?.();
    triggerNotice(
      `Assigned '${selectedAsset.title}' to draft slot '${assignSlotId}'. Click Save Draft to persist to D1 (published website stays unchanged until Publish).`,
      "success"
    );
  };

  const handleToggleArchive = async (targetStatus) => {
    if (!selectedAsset || isUpdatingAsset) return;
    setIsUpdatingAsset(true);
    const res = await updateAdminMediaMetadata(selectedAsset.id, { status: targetStatus });
    setIsUpdatingAsset(false);
    setConfirmArchiveId(null);

    if (res.authError) {
      onSessionInvalidated?.(res.error);
      return;
    }
    if (!res.ok) {
      triggerNotice(res.error || "Failed to update asset status.", "error");
      return;
    }
    await onRefreshMedia?.();
    triggerNotice(
      targetStatus === "archived"
        ? `Archived '${selectedAsset.title}'. Existing references remain intact until replaced.`
        : `Restored '${selectedAsset.title}' to Active Media Library.`,
      "success"
    );
  };

  const handlePermanentDelete = async () => {
    if (!selectedAsset || isDeletingAsset) return;
    setIsDeletingAsset(true);
    const res = await deleteAdminMediaPermanently(selectedAsset.id);
    setIsDeletingAsset(false);
    setConfirmDeleteId(null);

    if (res.authError) {
      onSessionInvalidated?.(res.error);
      return;
    }
    if (!res.ok) {
      triggerNotice(res.error || "Unable to permanently delete image.", "error");
      await onRefreshMedia?.();
      return;
    }
    closeInspector();
    await onRefreshMedia?.();
    triggerNotice("Permanently deleted unreferenced image from D1 and ImageKit.", "success");
  };

  // --- Client-side filtering of D1 mediaAssets ---
  const filteredAssets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mediaAssets.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (folderFilter !== "all" && item.folder !== folderFilter) return false;
      if (sectionFilter !== "All" && item.section !== sectionFilter) return false;
      if (!q) return true;
      return [
        item.title,
        item.description,
        item.originalFilename,
        item.storedFilename,
        item.folder,
        item.slotId,
        item.url,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [mediaAssets, statusFilter, folderFilter, sectionFilter, searchQuery]);

  // --- Legacy / Curated Slot Overview (14 Website Slots + 5 Book Covers) ---
  const slotGalleryItems = useMemo(() => {
    const slotItems = assetSlots.map((slot) => ({
      kind: "slot",
      id: slot.id,
      title: slot.title || slot.id,
      section: slot.page || "Website",
      src: slot.src || null,
      placeholderColor: slot.placeholderColor || "#adefea",
      aspectRatio: slot.aspectRatio || "16 / 9",
    }));

    const bookCoverItems = bookCollection.map((book) => ({
      kind: "book-cover",
      id: `book-cover:${book.id}`,
      title: `${book.title} — Hardcover`,
      section: "5-Book Collection",
      src: book.cover || book.fallbackCover,
      placeholderColor: book.coverColor || "#54524d",
      aspectRatio: "210 / 297",
    }));

    return [...slotItems, ...bookCoverItems];
  }, [assetSlots]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      {/* Replacement Mode Notice */}
      {replaceTarget && (
        <section
          className="tp-card"
          style={{
            background: "var(--studio-amber-bg)",
            borderColor: "#f59e0b",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <div style={{ fontSize: "13px", color: "#78350f" }}>
            <strong>Replacing image for:</strong> {replaceTarget.title}. Upload a new file or
            paste a new ImageKit URL below — your previously published image remains safe on the live
            website until you save and publish your draft.
          </div>
          <button
            type="button"
            className="tp-btn"
            onClick={() => {
              setReplaceTarget(null);
              setUploadTargetSlot("");
              setUrlTargetSlot("");
            }}
          >
            Cancel Replace
          </button>
        </section>
      )}

      {/* Two Addition Methods Side by Side */}
      <div className="tp-grid-2" ref={uploadSectionRef}>
        {/* Method 1: Direct ImageKit Upload */}
        <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div className="tp-card-header" style={{ marginBottom: 0 }}>
            <div>
              <h2 className="tp-card-title" style={{ fontSize: "18px" }}>
                Method 1: Direct Upload to ImageKit
              </h2>
              <p className="tp-card-desc">
                Upload JPEG, PNG, or WebP (max 8 MB) from laptop or phone via Cloudflare Worker →
                ImageKit.
              </p>
            </div>
            <span className="tp-pill success">Worker → ImageKit</span>
          </div>

          <form
            onSubmit={handleDirectUploadSubmit}
            style={{ display: "flex", flexDirection: "column", gap: "10px" }}
          >
            <label
              style={{
                border: "1.5px dashed var(--studio-border-strong)",
                borderRadius: "10px",
                padding: "16px 12px",
                textAlign: "center",
                background: "var(--studio-surface-soft)",
                cursor: isUploading ? "wait" : "pointer",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <Upload size={20} color="var(--studio-earth)" />
              <span style={{ fontSize: "13px", fontWeight: 600 }}>
                {selectedFile ? selectedFile.name : "Choose JPEG, PNG, or WebP Image"}
              </span>
              <span className="tp-field-hint">
                Validated by file signature before upload · Private ImageKit key stays in Worker
                secrets.
              </span>
              <input
                ref={fileInputRef}
                id="media-direct-file-input"
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                disabled={isUploading}
                style={{ display: "none" }}
                onChange={(e) => handleLocalFilePick(e.target.files?.[0])}
              />
            </label>

            {uploadError && (
              <div
                role="alert"
                style={{
                  fontSize: "12px",
                  color: "var(--studio-crimson)",
                  background: "var(--studio-crimson-bg)",
                  border: "1px solid #fecaca",
                  borderRadius: "8px",
                  padding: "8px 10px",
                }}
              >
                {uploadError}
              </div>
            )}

            {uploadPreview && (
              <div
                style={{
                  border: "1px solid var(--studio-border)",
                  borderRadius: "10px",
                  padding: "10px",
                  background: "var(--studio-surface-soft)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                }}
              >
                <div className="tp-image-preview-frame" style={{ aspectRatio: "16 / 9" }}>
                  <img src={uploadPreview.objectUrl} alt={uploadPreview.name} />
                </div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "6px",
                    fontSize: "11.5px",
                    color: "var(--studio-ink-muted)",
                  }}
                >
                  <span>{uploadPreview.name}</span>
                  <span>
                    {uploadPreview.dimensions} · {uploadPreview.size}
                  </span>
                </div>
              </div>
            )}

            <div className="tp-grid-2">
              <div className="tp-field-group">
                <label className="tp-label" htmlFor="media-upload-folder">
                  ImageKit Folder
                </label>
                <select
                  id="media-upload-folder"
                  className="tp-select"
                  value={uploadFolder}
                  onChange={(e) => setUploadFolder(e.target.value)}
                >
                  {IMAGEKIT_FOLDER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="tp-field-group">
                <label className="tp-label" htmlFor="media-upload-slot">
                  Assign to Website Slot (Draft)
                </label>
                <select
                  id="media-upload-slot"
                  className="tp-select"
                  value={uploadTargetSlot}
                  onChange={(e) => setUploadTargetSlot(e.target.value)}
                >
                  <option value="">Library Only (Assign Later)</option>
                  {assetSlots.map((slot) => (
                    <option key={slot.id} value={slot.id}>
                      {slot.page} — {slot.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="tp-field-group">
              <label className="tp-label" htmlFor="media-upload-title">
                Image Title
              </label>
              <input
                id="media-upload-title"
                type="text"
                className="tp-input"
                maxLength={120}
                placeholder="e.g., Diskit Morning Valley Study"
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
              />
            </div>

            <div className="tp-field-group">
              <label className="tp-label" htmlFor="media-upload-desc">
                Description / Field Note (Optional)
              </label>
              <input
                id="media-upload-desc"
                type="text"
                className="tp-input"
                maxLength={500}
                placeholder="Short context or location note for studio organization"
                value={uploadDescription}
                onChange={(e) => setUploadDescription(e.target.value)}
              />
            </div>

            {isUploading && (
              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                <div
                  style={{
                    height: "7px",
                    borderRadius: "999px",
                    background: "var(--studio-surface-muted)",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${uploadProgress}%`,
                      height: "100%",
                      background: "var(--studio-cobalt)",
                      transition: "width 0.15s ease",
                    }}
                  />
                </div>
                <span className="tp-field-hint">Uploading & validating in ImageKit ({uploadProgress}%)...</span>
              </div>
            )}

            <button
              type="submit"
              className="tp-btn tp-btn-primary"
              disabled={!selectedFile || isUploading}
            >
              {isUploading ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
              {isUploading ? `Uploading (${uploadProgress}%)...` : "Upload to ImageKit"}
            </button>
          </form>
        </section>

        {/* Method 2: Register Existing ImageKit URL */}
        <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div className="tp-card-header" style={{ marginBottom: 0 }}>
            <div>
              <h2 className="tp-card-title" style={{ fontSize: "18px" }}>
                Method 2: Paste Existing ImageKit URL
              </h2>
              <p className="tp-card-desc">
                Register an existing <code>https://ik.imagekit.io/thetintedpass/...</code> URL in D1
                without duplicating existing assets.
              </p>
            </div>
            <span className="tp-pill success">Trusted HTTPS Only</span>
          </div>

          <form
            onSubmit={handleRegisterUrlSubmit}
            style={{ display: "flex", flexDirection: "column", gap: "10px" }}
          >
            <div className="tp-field-group">
              <label className="tp-label" htmlFor="media-url-input">
                Trusted ImageKit HTTPS URL
              </label>
              <div style={{ position: "relative" }}>
                <Link2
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
                  id="media-url-input"
                  type="text"
                  className="tp-input"
                  style={{ paddingLeft: "32px" }}
                  placeholder="https://ik.imagekit.io/thetintedpass/thetintedpass/site/shared-images/..."
                  value={urlInput}
                  onChange={(e) => handleUrlChange(e.target.value)}
                />
              </div>
              {urlError && (
                <span style={{ fontSize: "11.5px", color: "var(--studio-crimson)" }}>
                  {urlError}
                </span>
              )}
            </div>

            {urlValidation.ok && (
              <div className="tp-image-preview-frame" style={{ aspectRatio: "16 / 9" }}>
                <img
                  src={urlValidation.url}
                  alt="ImageKit URL Preview"
                  onLoad={(e) => {
                    setUrlPreviewFailed(false);
                    setUrlDims({
                      width: e.currentTarget.naturalWidth,
                      height: e.currentTarget.naturalHeight,
                    });
                  }}
                  onError={() => {
                    setUrlPreviewFailed(true);
                    setUrlDims(null);
                  }}
                />
                {urlDims && (
                  <span
                    className="tp-pill"
                    style={{ position: "absolute", right: "8px", bottom: "8px" }}
                  >
                    {urlDims.width} × {urlDims.height}
                  </span>
                )}
              </div>
            )}

            {urlPreviewFailed && (
              <div className="tp-field-hint" style={{ color: "var(--studio-amber)" }}>
                Browser preview did not load directly (check URL or offline mode); Worker will
                still enforce trusted host validation.
              </div>
            )}

            <div className="tp-grid-2">
              <div className="tp-field-group">
                <label className="tp-label" htmlFor="media-url-folder">
                  Folder / Category
                </label>
                <select
                  id="media-url-folder"
                  className="tp-select"
                  value={urlFolder}
                  onChange={(e) => setUrlFolder(e.target.value)}
                >
                  {IMAGEKIT_FOLDER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="tp-field-group">
                <label className="tp-label" htmlFor="media-url-slot">
                  Assign to Website Slot (Draft)
                </label>
                <select
                  id="media-url-slot"
                  className="tp-select"
                  value={urlTargetSlot}
                  onChange={(e) => setUrlTargetSlot(e.target.value)}
                >
                  <option value="">Library Only (Assign Later)</option>
                  {assetSlots.map((slot) => (
                    <option key={slot.id} value={slot.id}>
                      {slot.page} — {slot.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="tp-field-group">
              <label className="tp-label" htmlFor="media-url-title">
                Name / Title
              </label>
              <input
                id="media-url-title"
                type="text"
                className="tp-input"
                maxLength={120}
                placeholder="e.g., Zanskar River Confluence"
                value={urlTitle}
                onChange={(e) => setUrlTitle(e.target.value)}
              />
            </div>

            <div className="tp-field-group">
              <label className="tp-label" htmlFor="media-url-desc">
                Description (Optional)
              </label>
              <input
                id="media-url-desc"
                type="text"
                className="tp-input"
                maxLength={500}
                placeholder="Optional note or attribution"
                value={urlDescription}
                onChange={(e) => setUrlDescription(e.target.value)}
              />
            </div>

            <button
              type="submit"
              className="tp-btn tp-btn-primary"
              disabled={!urlValidation.ok || isRegisteringUrl}
            >
              {isRegisteringUrl ? <Loader2 size={14} className="spin" /> : <Link2 size={14} />}
              {isRegisteringUrl
                ? "Registering..."
                : urlTargetSlot
                ? "Register URL & Assign to Draft"
                : "Register ImageKit URL"}
            </button>
          </form>
        </section>
      </div>

      {/* Mode Switcher: D1 Registered Media vs 14 Placement Slots */}
      <section className="tp-card">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "10px",
            flexWrap: "wrap",
            marginBottom: "14px",
          }}
        >
          <div className="tp-subtabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={libraryTab === "library"}
              className={`tp-subtab-btn ${libraryTab === "library" ? "active" : ""}`}
              onClick={() => setLibraryTab("library")}
            >
              Registered Media Library ({mediaSummary.totalCount ?? mediaAssets.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={libraryTab === "slots"}
              className={`tp-subtab-btn ${libraryTab === "slots" ? "active" : ""}`}
              onClick={() => setLibraryTab("slots")}
            >
              Website Slots (14) &amp; Books (5)
            </button>
          </div>

          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="tp-btn"
              disabled={mediaLoading}
              onClick={() => onRefreshMedia?.()}
              aria-label="Refresh Media Library"
            >
              <RefreshCw size={13} />
              Refresh
            </button>
            <button
              type="button"
              className={`tp-btn ${viewMode === "grid" ? "tp-btn-primary" : ""}`}
              onClick={() => setViewMode("grid")}
              aria-label="Grid view"
            >
              <Grid size={14} />
              Grid
            </button>
            <button
              type="button"
              className={`tp-btn ${viewMode === "list" ? "tp-btn-primary" : ""}`}
              onClick={() => setViewMode("list")}
              aria-label="List view"
            >
              <List size={14} />
              List
            </button>
          </div>
        </div>

        {/* Filter Controls for D1 Library */}
        {libraryTab === "library" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <div className="tp-grid-3">
              <div style={{ position: "relative" }}>
                <Search
                  size={15}
                  style={{
                    position: "absolute",
                    left: "11px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--studio-ink-muted)",
                  }}
                />
                <input
                  id="media-search-input"
                  type="text"
                  className="tp-input"
                  style={{ paddingLeft: "34px" }}
                  placeholder="Search filename, title, description, URL..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              <select
                aria-label="Filter by folder"
                className="tp-select"
                value={folderFilter}
                onChange={(e) => setFolderFilter(e.target.value)}
              >
                <option value="all">All ImageKit Folders</option>
                {IMAGEKIT_FOLDER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by website section"
                className="tp-select"
                value={sectionFilter}
                onChange={(e) => setSectionFilter(e.target.value)}
              >
                {SECTION_FILTER_OPTIONS.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec === "All" ? "All Website Sections" : sec}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
              <div className="tp-subtabs">
                {[
                  { id: "all", label: `All (${mediaSummary.totalCount ?? mediaAssets.length})` },
                  { id: "active", label: `Active (${mediaSummary.activeCount ?? 0})` },
                  { id: "archived", label: `Archived (${mediaSummary.archivedCount ?? 0})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className={`tp-subtab-btn ${statusFilter === tab.id ? "active" : ""}`}
                    onClick={() => setStatusFilter(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <span className="tp-field-hint">
                Showing {filteredAssets.length} of {mediaAssets.length} registered assets
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Media Library Error / Loading States */}
      {libraryTab === "library" && mediaError && (
        <section
          className="tp-card"
          style={{ background: "var(--studio-crimson-bg)", borderColor: "#fecaca", color: "var(--studio-crimson)" }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
            <AlertTriangle size={16} />
            <span>{mediaError}</span>
          </div>
        </section>
      )}

      {/* Registered Media Gallery (Grid / List) */}
      {libraryTab === "library" && (
        <>
          {mediaLoading && mediaAssets.length === 0 ? (
            <section className="tp-card" style={{ textAlign: "center", padding: "32px" }}>
              <Loader2 size={22} className="spin" color="var(--studio-earth)" />
              <p className="tp-card-desc" style={{ marginTop: "8px" }}>
                Loading registered media assets from Cloudflare D1...
              </p>
            </section>
          ) : filteredAssets.length === 0 ? (
            <section className="tp-card" style={{ textAlign: "center", padding: "32px" }}>
              <ImageIcon size={26} color="var(--studio-ink-muted)" />
              <h3 className="tp-card-title" style={{ marginTop: "10px", fontSize: "18px" }}>
                No matching media assets
              </h3>
              <p className="tp-card-desc" style={{ maxWidth: "460px", margin: "6px auto 0 auto" }}>
                Upload a JPEG/PNG/WebP image or register an existing ImageKit URL above to build your
                reusable studio library.
              </p>
            </section>
          ) : viewMode === "grid" ? (
            <div className="tp-grid-auto">
              {filteredAssets.map((asset) => (
                <article
                  key={asset.id}
                  className="tp-card tp-card-interactive"
                  data-media-id={asset.id}
                  style={{ padding: "14px", display: "flex", flexDirection: "column", gap: "10px" }}
                >
                  <button
                    type="button"
                    onClick={() => openInspector(asset)}
                    className="tp-image-preview-frame"
                    style={{ padding: 0, cursor: "pointer" }}
                    aria-label={`Inspect ${asset.title}`}
                  >
                    <img src={asset.url} alt={asset.title || asset.originalFilename} />
                  </button>

                  <div style={{ display: "flex", justifyContent: "space-between", gap: "6px", flexWrap: "wrap" }}>
                    <span className={`tp-pill ${asset.status === "archived" ? "warning" : "success"}`}>
                      {asset.status === "archived" ? "Archived" : "Active"}
                    </span>
                    <span className={`tp-pill ${asset.referenced ? "neutral" : "neutral"}`}>
                      {asset.inPublishedContent
                        ? "In Published"
                        : asset.inDraftContent
                        ? "In Draft"
                        : asset.referenced
                        ? "Referenced"
                        : "Unassigned"}
                    </span>
                  </div>

                  <div>
                    <div
                      style={{
                        fontSize: "13px",
                        fontWeight: 600,
                        color: "var(--studio-ink)",
                        wordBreak: "break-word",
                      }}
                    >
                      {asset.title}
                    </div>
                    <div className="tp-field-hint" style={{ marginTop: "2px" }}>
                      {asset.folder || "Unfiled"} ·{" "}
                      {asset.width && asset.height ? `${asset.width}×${asset.height}` : "Auto dims"}
                      {asset.sizeBytes ? ` · ${formatBytes(asset.sizeBytes)}` : ""}
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "auto" }}>
                    <button
                      type="button"
                      className="tp-btn tp-btn-primary"
                      style={{ flex: 1 }}
                      onClick={() => openInspector(asset)}
                    >
                      <Eye size={13} />
                      Inspect
                    </button>
                    <button
                      type="button"
                      className="tp-btn"
                      onClick={() => handleCopy(`url:${asset.id}`, asset.url, "ImageKit URL")}
                    >
                      {copiedKey === `url:${asset.id}` ? <Check size={13} /> : <Copy size={13} />}
                      {copiedKey === `url:${asset.id}` ? "Copied" : "Copy URL"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <section className="tp-card" style={{ padding: "8px 16px" }}>
              {filteredAssets.map((asset, idx) => (
                <div
                  key={asset.id}
                  data-media-id={asset.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "12px",
                    padding: "12px 0",
                    borderTop: idx === 0 ? "none" : "1px solid var(--studio-border)",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0, flex: "1 1 240px" }}>
                    <button
                      type="button"
                      onClick={() => openInspector(asset)}
                      style={{
                        width: "72px",
                        height: "48px",
                        borderRadius: "7px",
                        overflow: "hidden",
                        border: "1px solid var(--studio-border)",
                        padding: 0,
                        background: "var(--studio-surface-soft)",
                        flexShrink: 0,
                        cursor: "pointer",
                      }}
                    >
                      <img
                        src={asset.url}
                        alt={asset.title}
                        style={{ width: "100%", height: "100%", objectFit: "cover" }}
                      />
                    </button>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: "13px", fontWeight: 600, wordBreak: "break-word" }}>
                        {asset.title}
                      </div>
                      <div className="tp-field-hint">
                        {asset.folder || "Unfiled"} · {asset.section} ·{" "}
                        {asset.width && asset.height ? `${asset.width}×${asset.height}` : "—"} ·{" "}
                        {asset.status}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="tp-btn"
                      onClick={() => handleCopy(`url:${asset.id}`, asset.url, "ImageKit URL")}
                    >
                      <Copy size={13} />
                      Copy URL
                    </button>
                    <button
                      type="button"
                      className="tp-btn tp-btn-primary"
                      onClick={() => openInspector(asset)}
                    >
                      Manage
                    </button>
                  </div>
                </div>
              ))}
            </section>
          )}
        </>
      )}

      {/* Website Placement Slots (14) & Book Covers (5) Overview */}
      {libraryTab === "slots" && (
        <div className="tp-grid-auto">
          {slotGalleryItems.map((item) => (
            <article
              key={item.id}
              className="tp-card"
              style={{ padding: "14px", display: "flex", flexDirection: "column", gap: "10px" }}
            >
              <div className="tp-image-preview-frame" style={{ background: item.placeholderColor }}>
                {item.src ? (
                  <img
                    src={item.src}
                    alt={item.title}
                    onLoad={(e) => {
                      const el = e.currentTarget;
                      if (el?.naturalWidth) {
                        setSlotDimensions((prev) => ({
                          ...prev,
                          [item.id]: `${el.naturalWidth} × ${el.naturalHeight}`,
                        }));
                      }
                    }}
                  />
                ) : (
                  <div style={{ textAlign: "center", padding: "10px" }}>
                    <ImageIcon size={20} color="#475569" style={{ marginBottom: "4px" }} />
                    <div style={{ fontFamily: "var(--font-mono)", fontSize: "10px", color: "#334155" }}>
                      Placeholder ({item.placeholderColor})
                    </div>
                  </div>
                )}
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                <span className="tp-pill neutral">{item.section}</span>
                <span className="tp-field-hint">
                  {slotDimensions[item.id] || `Ratio ${item.aspectRatio}`}
                </span>
              </div>

              <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--studio-ink)" }}>
                {item.title}
              </div>

              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "auto" }}>
                {item.src && (
                  <button
                    type="button"
                    className="tp-btn"
                    style={{ flex: 1 }}
                    onClick={() => handleCopy(`slot:${item.id}`, item.src, "Slot URL")}
                  >
                    {copiedKey === `slot:${item.id}` ? <Check size={13} /> : <Copy size={13} />}
                    {copiedKey === `slot:${item.id}` ? "Copied" : "Copy URL"}
                  </button>
                )}

                {item.kind === "slot" && (
                  <>
                    <button
                      type="button"
                      className="tp-btn tp-btn-primary"
                      onClick={() => startReplaceFlow({ slotId: item.id, title: item.title })}
                    >
                      Replace
                    </button>

                    {item.src &&
                      (confirmSlotResetId === item.id ? (
                        <button
                          type="button"
                          className="tp-btn tp-btn-danger"
                          onClick={() => {
                            resetAsset?.(item.id);
                            setConfirmSlotResetId(null);
                            triggerNotice(`Reverted slot '${item.title}' in draft.`, "info");
                          }}
                        >
                          Confirm
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="tp-btn tp-btn-danger"
                          onClick={() => setConfirmSlotResetId(item.id)}
                          title="Revert to default placeholder"
                        >
                          <RotateCcw size={13} />
                        </button>
                      ))}
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Selected Asset Detail Inspector Modal */}
      {selectedAsset && (
        <div
          className="tp-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Inspect ${selectedAsset.title}`}
        >
          <div className="tp-modal-sheet">
            <div className="tp-modal-header">
              <div>
                <div className="tp-studio-brand-eyebrow">
                  MEDIA ASSET · {selectedAsset.sourceType === "upload" ? "DIRECT UPLOAD" : "IMAGEKIT URL"}
                </div>
                <h3 className="tp-card-title" style={{ wordBreak: "break-word" }}>
                  {selectedAsset.title}
                </h3>
              </div>
              <button
                type="button"
                className="tp-btn"
                onClick={closeInspector}
                aria-label="Close asset inspector"
              >
                <X size={16} />
              </button>
            </div>

            <div className="tp-modal-body">
              <div
                className="tp-image-preview-frame"
                style={{ aspectRatio: "16 / 9", maxHeight: "280px" }}
              >
                <img src={selectedAsset.url} alt={selectedAsset.title} />
              </div>

              {/* Copy URL & Copy Reference */}
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="tp-btn tp-btn-primary"
                  onClick={() =>
                    handleCopy(`modal-url:${selectedAsset.id}`, selectedAsset.url, "ImageKit URL")
                  }
                >
                  <Copy size={13} />
                  Copy ImageKit URL
                </button>
                <button
                  type="button"
                  className="tp-btn"
                  onClick={() =>
                    handleCopy(
                      `modal-ref:${selectedAsset.id}`,
                      selectedAsset.imagekitPath,
                      "Image reference path"
                    )
                  }
                >
                  <Folder size={13} />
                  Copy Reference Path
                </button>
                <button
                  type="button"
                  className="tp-btn"
                  onClick={() =>
                    startReplaceFlow({
                      slotId: selectedAsset.slotId || assignSlotId,
                      title: selectedAsset.title,
                      previousAsset: selectedAsset,
                    })
                  }
                >
                  Replace Image
                </button>
              </div>

              {/* Technical Metadata */}
              <div
                className="tp-card"
                style={{ background: "var(--studio-surface-soft)", padding: "14px", fontSize: "12.5px", lineHeight: 1.7 }}
              >
                <div>
                  <strong>Filename:</strong> {selectedAsset.originalFilename || selectedAsset.storedFilename || "—"}
                </div>
                <div>
                  <strong>Dimensions:</strong>{" "}
                  {selectedAsset.width && selectedAsset.height
                    ? `${selectedAsset.width} × ${selectedAsset.height} px`
                    : "Unknown"}
                  {" · "}
                  <strong>Size:</strong> {formatBytes(selectedAsset.sizeBytes)}
                  {" · "}
                  <strong>Type:</strong> {selectedAsset.mimeType}
                </div>
                <div>
                  <strong>Folder:</strong> {selectedAsset.folder || "Unfiled"}
                  {" · "}
                  <strong>Uploaded:</strong> {formatDateTime(selectedAsset.createdAt)}
                </div>
                <div style={{ wordBreak: "break-all" }}>
                  <strong>ImageKit URL:</strong> <code>{selectedAsset.url}</code>
                </div>
              </div>

              {/* Current Usage / Reference Information */}
              <div className="tp-card" style={{ background: "var(--studio-surface-soft)", padding: "14px" }}>
                <div className="tp-label" style={{ marginBottom: "6px" }}>
                  Where Used / Active References
                </div>
                {selectedAsset.references?.length > 0 ? (
                  <ul style={{ margin: 0, paddingLeft: "18px", fontSize: "12.5px", lineHeight: 1.6 }}>
                    {selectedAsset.references.map((ref) => (
                      <li key={ref.label}>{ref.label}</li>
                    ))}
                  </ul>
                ) : (
                  <div className="tp-field-hint">
                    Not currently referenced in draft content, published content, or sketchbooks.
                  </div>
                )}
              </div>

              {/* Assign to Website Section (Draft) */}
              {selectedAsset.status === "active" && (
                <div className="tp-card" style={{ padding: "14px", display: "flex", flexDirection: "column", gap: "8px" }}>
                  <label className="tp-label" htmlFor="inspector-assign-slot">
                    Assign to Website Section (Updates Draft Only)
                  </label>
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                    <select
                      id="inspector-assign-slot"
                      className="tp-select"
                      style={{ flex: "1 1 220px" }}
                      value={assignSlotId}
                      onChange={(e) => setAssignSlotId(e.target.value)}
                    >
                      {assetSlots.map((slot) => (
                        <option key={slot.id} value={slot.id}>
                          {slot.page} — {slot.title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="tp-btn tp-btn-primary"
                      disabled={isUpdatingAsset}
                      onClick={handleAssignSelectedAssetToSlot}
                    >
                      Assign to Draft Slot
                    </button>
                  </div>
                </div>
              )}

              {/* Edit Metadata Form */}
              <form
                onSubmit={handleSaveMetadata}
                className="tp-card"
                style={{ padding: "14px", display: "flex", flexDirection: "column", gap: "10px" }}
              >
                <div className="tp-label">Edit Media Metadata</div>
                <div className="tp-field-group">
                  <label className="tp-label" htmlFor="inspector-edit-title">
                    Title
                  </label>
                  <input
                    id="inspector-edit-title"
                    type="text"
                    className="tp-input"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                  />
                </div>
                <div className="tp-field-group">
                  <label className="tp-label" htmlFor="inspector-edit-desc">
                    Description
                  </label>
                  <input
                    id="inspector-edit-desc"
                    type="text"
                    className="tp-input"
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                  />
                </div>
                <div className="tp-field-group">
                  <label className="tp-label" htmlFor="inspector-edit-folder">
                    Folder / Category
                  </label>
                  <select
                    id="inspector-edit-folder"
                    className="tp-select"
                    value={editFolder}
                    onChange={(e) => setEditFolder(e.target.value)}
                  >
                    {IMAGEKIT_FOLDER_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="tp-btn" disabled={isUpdatingAsset}>
                  Save Metadata Changes
                </button>
              </form>

              {/* Safe Archival & Reference-Protected Permanent Deletion */}
              <div
                className="tp-card"
                style={{
                  background: "var(--studio-surface-soft)",
                  padding: "14px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                }}
              >
                <div className="tp-label">Lifecycle &amp; Safe Removal</div>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                  {selectedAsset.status === "active" ? (
                    confirmArchiveId === selectedAsset.id ? (
                      <>
                        <span style={{ fontSize: "12px", color: "var(--studio-amber)" }}>
                          Archive this image? Existing website references remain intact.
                        </span>
                        <button
                          type="button"
                          className="tp-btn tp-btn-danger"
                          disabled={isUpdatingAsset}
                          onClick={() => handleToggleArchive("archived")}
                        >
                          Confirm Archive
                        </button>
                        <button
                          type="button"
                          className="tp-btn"
                          onClick={() => setConfirmArchiveId(null)}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="tp-btn"
                        onClick={() => setConfirmArchiveId(selectedAsset.id)}
                      >
                        <Archive size={13} />
                        Archive Image
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      className="tp-btn tp-btn-primary"
                      disabled={isUpdatingAsset}
                      onClick={() => handleToggleArchive("active")}
                    >
                      <ArchiveRestore size={13} />
                      Restore to Active Library
                    </button>
                  )}

                  {selectedAsset.referenced ? (
                    <span className="tp-field-hint">
                      Permanent delete disabled while referenced ({selectedAsset.referenceCount}{" "}
                      active reference{selectedAsset.referenceCount === 1 ? "" : "s"}). Archive
                      instead, or clear references first.
                    </span>
                  ) : confirmDeleteId === selectedAsset.id ? (
                    <>
                      <button
                        type="button"
                        className="tp-btn tp-btn-danger"
                        disabled={isDeletingAsset}
                        onClick={handlePermanentDelete}
                      >
                        <Trash2 size={13} />
                        {isDeletingAsset ? "Deleting..." : "Confirm Permanent Delete"}
                      </button>
                      <button
                        type="button"
                        className="tp-btn"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="tp-btn tp-btn-danger"
                      onClick={() => setConfirmDeleteId(selectedAsset.id)}
                    >
                      <Trash2 size={13} />
                      Delete Permanently
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
