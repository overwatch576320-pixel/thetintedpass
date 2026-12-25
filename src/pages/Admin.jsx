import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Image as ImageIcon,
  Inbox,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  RefreshCw,
  Save,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sun,
  X,
} from "lucide-react";
import { defaultContent, mergePublishedContent, useSiteContent } from "../context/SiteContentContext";
import {
  fetchAdminAnalytics,
  fetchAdminContent,
  fetchAdminEnquiries,
  fetchAdminMedia,
  fetchAdminSketchbook,
  fetchBackendOverview,
  inspectLegacyLocalContent,
  prepareContentForD1,
  publishAdminDraft,
  publishAdminSketchbook,
  saveAdminDraft,
  saveAdminSketchbookDraft,
} from "../lib/adminStudioApi";
import {
  buildBaselineSketchbookDocument,
  normalizeFiveBookDocument,
  prepareSketchbookForD1,
} from "../lib/sketchbookAdapter";
import {
  acknowledgeAdminRecoveryCodes,
  checkAdminSession,
  clearLegacyClientAuthState,
  completeAdminMfaEnrollment,
  loginAdmin,
  logoutAdmin,
  startAdminMfaEnrollment,
  verifyAdminMfaChallenge,
} from "../lib/adminAuth";
import AdminDashboard from "../components/admin/AdminDashboard";
import AudienceAnalyticsPanel from "../components/admin/AudienceAnalyticsPanel";
import WebsiteContentEditor from "../components/admin/WebsiteContentEditor";
import SketchbookStudio from "../components/admin/SketchbookStudio";
import MediaLibrary from "../components/admin/MediaLibrary";
import EnquiriesPanel from "../components/admin/EnquiriesPanel";
import WebsiteSettings from "../components/admin/WebsiteSettings";
import "../styles/adminStudio.css";

const NAV_ITEMS = [
  { id: "dashboard", label: "Overview", icon: LayoutDashboard, group: "Studio" },
  { id: "content", label: "Website Content", icon: FileText, group: "Publishing" },
  { id: "sketchbook", label: "Sketchbook", icon: BookOpen, group: "Publishing" },
  { id: "media", label: "Media Library", icon: ImageIcon, group: "Publishing" },
  { id: "audience", label: "Audience", icon: BarChart3, group: "Operations" },
  { id: "enquiries", label: "Enquiries", icon: Inbox, group: "Operations" },
  { id: "settings", label: "Settings", icon: Settings, group: "Operations" },
];

const PAGE_TITLES = {
  dashboard: "Studio Overview",
  content: "Website Content",
  sketchbook: "Five-Book Sketchbook",
  media: "Media Library",
  audience: "Audience",
  enquiries: "Enquiries",
  settings: "Settings",
};

const PAGE_SUBTITLES = {
  dashboard: "At-a-glance status for your live website, recent visitor reach, and incoming enquiries.",
  content: "Update headlines, stories, Ladakh journeys, and contact copy in your D1 draft.",
  sketchbook: "Organize covers, chapter folios, and visibility across all five hardcover books.",
  media: "Upload photos directly to ImageKit or assign curated URLs across site slots.",
  audience: "See where visitors come from, which pages perform best, and lead conversion.",
  enquiries: "Read private guest messages, update status pills, and keep studio notes.",
  settings: "Manage shared contact details, global headers, and two-factor security.",
};

function formatShortTime(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return iso;
  }
}

const STUDIO_THEME_STORAGE_KEY = "ttp_admin_theme";

function readInitialStudioTheme() {
  try {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem(STUDIO_THEME_STORAGE_KEY);
      if (saved === "dark" || saved === "light") return saved;
      if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
        return "dark";
      }
    }
  } catch {
    // ignore storage access issues
  }
  return "light";
}

/**
 * Authenticated Editorial CMS Workspace.
 * Mounted ONLY after server-verified Cloudflare Access authentication succeeds.
 */
function AdminStudioWorkspace({
  admin,
  onSignOut,
  onSessionInvalidated,
  studioTheme = "light",
  onToggleTheme,
}) {
  const {
    content: publicSiteContent,
    enquiries: legacyEnquiries,
    refreshPublishedContent,
  } = useSiteContent();

  const [activeNav, setActiveNav] = useState("dashboard");
  const [contentSection, setContentSection] = useState("home");
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [notice, setNotice] = useState(null); // { text, tone: "success" | "info" | "error" }

  // Persistent D1 Draft & Published States
  const [draftContent, setDraftContent] = useState(() => defaultContent);
  const [savedServerDraftJson, setSavedServerDraftJson] = useState(null);
  const [publishedServerJson, setPublishedServerJson] = useState(null);
  const [draftMeta, setDraftMeta] = useState({
    exists: false,
    version: 0,
    updatedAt: null,
    updatedByEmail: null,
  });
  const [publishedMeta, setPublishedMeta] = useState({
    exists: false,
    version: 0,
    updatedAt: null,
    publishedAt: null,
    updatedByEmail: null,
    content: null,
  });

  const [isLoadingD1, setIsLoadingD1] = useState(true);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isImportingLegacy, setIsImportingLegacy] = useState(false);
  const [legacyDismissed, setLegacyDismissed] = useState(false);

  const [backendStatus, setBackendStatus] = useState({
    backendConnected: false,
    databaseStatus: "checking",
    contentInitialized: false,
    publishedVersion: null,
    lastPublishedAt: null,
    publishedContent: null,
    publishedSketchbook: null,
  });

  const [mediaState, setMediaState] = useState({
    assets: [],
    summary: { totalCount: 0, activeCount: 0, archivedCount: 0, referencedCount: 0 },
    loading: true,
    error: null,
  });

  const [enquiriesSummary, setEnquiriesSummary] = useState({
    total: 0,
    new: 0,
    contacted: 0,
    resolved: 0,
  });
  const [recentEnquiries, setRecentEnquiries] = useState([]);

  const [analyticsDays, setAnalyticsDays] = useState(30);
  const [analyticsState, setAnalyticsState] = useState({
    data: null,
    loading: true,
    error: null,
  });

  const refreshAnalytics = useCallback(
    async (days = 30, signal = null) => {
      setAnalyticsDays(days);
      setAnalyticsState((prev) => ({ ...prev, loading: true, error: null }));
      const res = await fetchAdminAnalytics({ days, signal });
      if (res.aborted) return;
      if (res.authError) {
        onSessionInvalidated(res.error);
        return;
      }
      setAnalyticsState(
        res.ok
          ? { data: res, loading: false, error: null }
          : { data: null, loading: false, error: res.error || "Unable to load analytics." }
      );
    },
    [onSessionInvalidated]
  );

  const handleEnquirySummaryChange = useCallback((nextSummary, latestRows = null) => {
    if (nextSummary) setEnquiriesSummary(nextSummary);
    if (Array.isArray(latestRows)) setRecentEnquiries(latestRows);
  }, []);

  // Persistent D1 Five-Book Sketchbook States
  const [sketchbookDraft, setSketchbookDraft] = useState(() => buildBaselineSketchbookDocument());
  const [savedServerSketchbookJson, setSavedServerSketchbookJson] = useState(null);
  const [publishedServerSketchbookJson, setPublishedServerSketchbookJson] = useState(null);
  const [sketchbookDraftMeta, setSketchbookDraftMeta] = useState({
    exists: false,
    version: 0,
    updatedAt: null,
    updatedByEmail: null,
  });
  const [sketchbookPublishedMeta, setSketchbookPublishedMeta] = useState({
    exists: false,
    version: 0,
    updatedAt: null,
    publishedAt: null,
    updatedByEmail: null,
  });
  const [isSavingSketchbook, setIsSavingSketchbook] = useState(false);
  const [isPublishingSketchbook, setIsPublishingSketchbook] = useState(false);
  const [pendingNavTarget, setPendingNavTarget] = useState(null);
  const [recoveryWarningDismissed, setRecoveryWarningDismissed] = useState(
    () => admin?.recoveryCodesAcknowledged !== false
  );

  const refreshMediaLibrary = useCallback(
    async (signal = null) => {
      setMediaState((prev) => ({ ...prev, loading: true, error: null }));
      const mediaRes = await fetchAdminMedia({}, { signal });
      if (signal?.aborted || mediaRes.aborted) return;

      if (mediaRes.authError) {
        onSessionInvalidated(mediaRes.error);
        return;
      }

      if (!mediaRes.ok) {
        setMediaState((prev) => ({
          ...prev,
          loading: false,
          error: mediaRes.error || "Unable to load D1 Media Library.",
        }));
        return;
      }

      setMediaState({
        assets: mediaRes.assets,
        summary: mediaRes.summary,
        loading: false,
        error: null,
      });
    },
    [onSessionInvalidated]
  );

  const triggerNotice = useCallback((text, tone = "success") => {
    setNotice({ text, tone });
  }, []);

  useEffect(() => {
    if (!notice || notice.tone === "error") return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const loadWorkspaceData = useCallback(
    async (signal = null, { preserveDirtyDraft = false } = {}) => {
      setIsLoadingD1(true);
      const [overview, adminRes, mediaRes, enquiriesRes, sketchbookRes, analyticsRes] = await Promise.all([
        fetchBackendOverview({ signal }),
        fetchAdminContent({ signal }),
        fetchAdminMedia({}, { signal }),
        fetchAdminEnquiries({ page: 1, pageSize: 4 }, { signal }),
        fetchAdminSketchbook({ signal }),
        fetchAdminAnalytics({ days: analyticsDays, signal }),
      ]);

      if (signal?.aborted || adminRes.aborted) {
        return;
      }

      setBackendStatus(overview);

      if (adminRes.authError) {
        setIsLoadingD1(false);
        onSessionInvalidated(adminRes.error);
        return;
      }

      if (mediaRes?.authError) {
        setIsLoadingD1(false);
        onSessionInvalidated(mediaRes.error);
        return;
      }

      if (enquiriesRes?.authError) {
        setIsLoadingD1(false);
        onSessionInvalidated(enquiriesRes.error);
        return;
      }

      if (sketchbookRes?.authError) {
        setIsLoadingD1(false);
        onSessionInvalidated(sketchbookRes.error);
        return;
      }

      if (sketchbookRes && !sketchbookRes.aborted && sketchbookRes.ok) {
        const d1SbDraft = sketchbookRes.draft || { exists: false, sketchbook: null, version: 0 };
        const d1SbPub = sketchbookRes.published || { exists: false, sketchbook: null, version: 0 };

        setSketchbookDraftMeta({
          exists: Boolean(d1SbDraft.exists),
          version: Number(d1SbDraft.version || 0),
          updatedAt: d1SbDraft.updatedAt || null,
          updatedByEmail: d1SbDraft.updatedByEmail || null,
        });
        setSketchbookPublishedMeta({
          exists: Boolean(d1SbPub.exists),
          version: Number(d1SbPub.version || 0),
          updatedAt: d1SbPub.updatedAt || null,
          publishedAt: d1SbPub.publishedAt || null,
          updatedByEmail: d1SbPub.updatedByEmail || null,
        });

        const mergedSbDraft = normalizeFiveBookDocument(d1SbDraft.sketchbook || d1SbPub.sketchbook);
        const preparedSbDraft = prepareSketchbookForD1(mergedSbDraft).payload;
        setSavedServerSketchbookJson(JSON.stringify(preparedSbDraft));

        if (d1SbPub.sketchbook) {
          const mergedSbPub = normalizeFiveBookDocument(d1SbPub.sketchbook);
          setPublishedServerSketchbookJson(
            JSON.stringify(prepareSketchbookForD1(mergedSbPub).payload)
          );
        } else {
          setPublishedServerSketchbookJson(null);
        }

        if (!preserveDirtyDraft) {
          setSketchbookDraft(mergedSbDraft);
        }
      }

      if (enquiriesRes && !enquiriesRes.aborted && enquiriesRes.ok) {
        setEnquiriesSummary(enquiriesRes.summary);
        setRecentEnquiries(enquiriesRes.enquiries);
      }

      if (analyticsRes && !analyticsRes.aborted) {
        setAnalyticsState(
          analyticsRes.ok
            ? { data: analyticsRes, loading: false, error: null }
            : { data: null, loading: false, error: analyticsRes.error || "Unable to load analytics." }
        );
      }

      if (mediaRes && !mediaRes.aborted) {
        setMediaState(
          mediaRes.ok
            ? {
                assets: mediaRes.assets,
                summary: mediaRes.summary,
                loading: false,
                error: null,
              }
            : {
                assets: [],
                summary: { totalCount: 0, activeCount: 0, archivedCount: 0, referencedCount: 0 },
                loading: false,
                error: mediaRes.error || "Unable to load D1 Media Library.",
              }
        );
      }

      if (!adminRes.ok) {
        setIsLoadingD1(false);
        triggerNotice(adminRes.error || "Unable to load D1 draft content.", "error");
        return;
      }

      const d1Draft = adminRes.draft || { exists: false, content: null, version: 0 };
      const d1Pub = adminRes.published || { exists: false, content: null, version: 0 };

      setDraftMeta({
        exists: Boolean(d1Draft.exists),
        version: Number(d1Draft.version || 0),
        updatedAt: d1Draft.updatedAt || null,
        updatedByEmail: d1Draft.updatedByEmail || null,
      });

      setPublishedMeta({
        exists: Boolean(d1Pub.exists),
        version: Number(d1Pub.version || 0),
        updatedAt: d1Pub.updatedAt || null,
        publishedAt: d1Pub.publishedAt || null,
        updatedByEmail: d1Pub.updatedByEmail || null,
        content: d1Pub.content || null,
      });

      const mergedDraft = mergePublishedContent(
        defaultContent,
        d1Draft.content || d1Pub.content || {}
      );
      const preparedDraft = prepareContentForD1(mergedDraft, defaultContent).payload;
      setSavedServerDraftJson(JSON.stringify(preparedDraft));

      if (d1Pub.content) {
        const mergedPub = mergePublishedContent(defaultContent, d1Pub.content);
        const preparedPub = prepareContentForD1(mergedPub, defaultContent).payload;
        setPublishedServerJson(JSON.stringify(preparedPub));
      } else {
        setPublishedServerJson(null);
      }

      if (!preserveDirtyDraft) {
        setDraftContent(mergedDraft);
      }

      setIsLoadingD1(false);
    },
    [onSessionInvalidated, triggerNotice]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadWorkspaceData(controller.signal);
    return () => controller.abort();
  }, [loadWorkspaceData]);

  const currentEditorPrepared = useMemo(
    () => prepareContentForD1(draftContent, defaultContent),
    [draftContent]
  );

  const hasUnsavedChanges = useMemo(() => {
    if (!savedServerDraftJson) return false;
    return JSON.stringify(currentEditorPrepared.payload) !== savedServerDraftJson;
  }, [currentEditorPrepared.payload, savedServerDraftJson]);

  const hasUnpublishedChanges = useMemo(() => {
    if (!publishedServerJson) return draftMeta.exists || hasUnsavedChanges;
    return JSON.stringify(currentEditorPrepared.payload) !== publishedServerJson;
  }, [currentEditorPrepared.payload, publishedServerJson, draftMeta.exists, hasUnsavedChanges]);

  const currentSketchbookPrepared = useMemo(
    () => prepareSketchbookForD1(sketchbookDraft),
    [sketchbookDraft]
  );

  const hasUnsavedSketchbookChanges = useMemo(() => {
    if (!savedServerSketchbookJson) return false;
    return JSON.stringify(currentSketchbookPrepared.payload) !== savedServerSketchbookJson;
  }, [currentSketchbookPrepared.payload, savedServerSketchbookJson]);

  const hasUnpublishedSketchbookChanges = useMemo(() => {
    if (!publishedServerSketchbookJson) {
      return sketchbookDraftMeta.exists || hasUnsavedSketchbookChanges;
    }
    return JSON.stringify(currentSketchbookPrepared.payload) !== publishedServerSketchbookJson;
  }, [
    currentSketchbookPrepared.payload,
    publishedServerSketchbookJson,
    sketchbookDraftMeta.exists,
    hasUnsavedSketchbookChanges,
  ]);

  useEffect(() => {
    const handleBeforeUnload = (evt) => {
      if (hasUnsavedChanges || hasUnsavedSketchbookChanges) {
        evt.preventDefault();
        evt.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges, hasUnsavedSketchbookChanges]);

  const legacyImport = useMemo(() => {
    if (legacyDismissed || isLoadingD1) {
      return { hasLegacyRecord: false, hasImportableChanges: false, changedKeys: [], excludedBase64Slots: [] };
    }
    return inspectLegacyLocalContent(draftContent, defaultContent);
  }, [legacyDismissed, isLoadingD1, draftContent]);

  const updateDraftFields = useCallback((patch) => {
    setDraftContent((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateDraftAsset = useCallback((slotId, newConfig) => {
    setDraftContent((prev) => {
      const currentAssets = prev.assets || defaultContent.assets;
      const baseSlot = currentAssets[slotId] || defaultContent.assets[slotId] || {};
      return {
        ...prev,
        assets: {
          ...currentAssets,
          [slotId]: { ...baseSlot, ...newConfig },
        },
      };
    });
  }, []);

  const resetDraftAsset = useCallback((slotId) => {
    setDraftContent((prev) => {
      const defaultSlot = defaultContent.assets?.[slotId];
      if (!defaultSlot) return prev;
      return {
        ...prev,
        assets: {
          ...(prev.assets || defaultContent.assets),
          [slotId]: defaultSlot,
        },
      };
    });
  }, []);

  const handleSaveDraft = useCallback(
    async (explicitCandidate = null) => {
      if (isSavingDraft) return { ok: false };

      const targetDoc = explicitCandidate || draftContent;
      const prepared = prepareContentForD1(targetDoc, defaultContent);
      if (prepared.dataUriSlots.length > 0) {
        triggerNotice(
          `Cannot save inline local file blobs (${prepared.dataUriSlots.join(
            ", "
          )}) to D1. Direct ImageKit server uploads activate in a later phase; use an ImageKit/HTTPS URL or revert those slots.`,
          "error"
        );
        return { ok: false };
      }

      setIsSavingDraft(true);
      const res = await saveAdminDraft(prepared.payload);
      setIsSavingDraft(false);

      if (res.authError) {
        onSessionInvalidated(res.error);
        return { ok: false };
      }

      if (!res.ok) {
        triggerNotice(res.error || "Failed to save draft to D1.", "error");
        return { ok: false };
      }

      setDraftMeta({
        exists: true,
        version: res.draftVersion,
        updatedAt: res.updatedAt,
        updatedByEmail: res.updatedByEmail,
      });
      setSavedServerDraftJson(JSON.stringify(prepared.payload));
      refreshMediaLibrary();
      triggerNotice(
        `Draft v${res.draftVersion} saved to Cloudflare D1 (${formatShortTime(res.updatedAt)}).`,
        "success"
      );
      return { ok: true, draftVersion: res.draftVersion };
    },
    [draftContent, isSavingDraft, onSessionInvalidated, triggerNotice]
  );

  const handlePublish = useCallback(async () => {
    if (isPublishing || isSavingDraft) return;

    setIsPublishing(true);

    // Guarantee D1 `content:draft` contains current editor state before publishing
    if (hasUnsavedChanges || !draftMeta.exists) {
      const saveResult = await handleSaveDraft();
      if (!saveResult.ok) {
        setIsPublishing(false);
        return;
      }
    }

    const res = await publishAdminDraft();
    setIsPublishing(false);

    if (res.authError) {
      onSessionInvalidated(res.error);
      return;
    }

    if (!res.ok) {
      triggerNotice(res.error || "Publishing failed. Published website content was not altered.", "error");
      return;
    }

    if (res.content) {
      const mergedPub = mergePublishedContent(defaultContent, res.content);
      const preparedPub = prepareContentForD1(mergedPub, defaultContent).payload;
      setPublishedServerJson(JSON.stringify(preparedPub));
    }

    setPublishedMeta({
      exists: true,
      version: res.publishedVersion,
      updatedAt: res.publishedAt,
      publishedAt: res.publishedAt,
      updatedByEmail: res.publishedByEmail,
      content: res.content || null,
    });

    // Refresh public content context, media reference badges, and backend overview cleanly
    await Promise.all([
      refreshPublishedContent?.(),
      fetchBackendOverview().then(setBackendStatus),
      refreshMediaLibrary(),
    ]);

    triggerNotice(
      `Published v${res.publishedVersion} is now live (${formatShortTime(res.publishedAt)}).`,
      "success"
    );
  }, [
    isPublishing,
    isSavingDraft,
    hasUnsavedChanges,
    draftMeta.exists,
    handleSaveDraft,
    onSessionInvalidated,
    triggerNotice,
    refreshPublishedContent,
  ]);

  const handleImportLegacyDraft = useCallback(async () => {
    if (!legacyImport?.hasImportableChanges || isImportingLegacy) return;
    setIsImportingLegacy(true);
    const mergedImported = mergePublishedContent(defaultContent, legacyImport.importCandidate);
    const result = await handleSaveDraft(mergedImported);
    setIsImportingLegacy(false);

    if (result.ok) {
      setDraftContent(mergedImported);
      setLegacyDismissed(true);
      triggerNotice(
        `Imported ${legacyImport.changedKeys.length} legacy browser field(s) into D1 Draft v${result.draftVersion}. Existing localStorage was preserved and published site was not changed.`,
        "success"
      );
    }
  }, [legacyImport, isImportingLegacy, handleSaveDraft, triggerNotice]);

  const handleSaveSketchbookDraft = useCallback(
    async (explicitCandidate = null) => {
      if (isSavingSketchbook) return { ok: false };

      const targetDoc = explicitCandidate || sketchbookDraft;
      const prepared = prepareSketchbookForD1(targetDoc);
      if (prepared.dataUriLocations.length > 0) {
        triggerNotice(
          `Cannot save inline local data URIs (${prepared.dataUriLocations.join(
            ", "
          )}) to D1. Select uploaded ImageKit images via Media Library instead.`,
          "error"
        );
        return { ok: false };
      }

      setIsSavingSketchbook(true);
      const res = await saveAdminSketchbookDraft(prepared.payload);
      setIsSavingSketchbook(false);

      if (res.authError) {
        onSessionInvalidated(res.error);
        return { ok: false };
      }

      if (!res.ok) {
        triggerNotice(res.error || "Failed to save Sketchbook draft to D1.", "error");
        return { ok: false };
      }

      setSketchbookDraft(prepared.payload);
      setSketchbookDraftMeta({
        exists: true,
        version: res.draftVersion,
        updatedAt: res.updatedAt,
        updatedByEmail: res.updatedByEmail,
      });
      setSavedServerSketchbookJson(JSON.stringify(prepared.payload));
      refreshMediaLibrary();
      triggerNotice(
        `Sketchbook Draft v${res.draftVersion} saved to Cloudflare D1 (${formatShortTime(res.updatedAt)}).`,
        "success"
      );
      return { ok: true, draftVersion: res.draftVersion };
    },
    [sketchbookDraft, isSavingSketchbook, onSessionInvalidated, refreshMediaLibrary, triggerNotice]
  );

  const handlePublishSketchbook = useCallback(async () => {
    if (isPublishingSketchbook || isSavingSketchbook) return;

    setIsPublishingSketchbook(true);
    if (hasUnsavedSketchbookChanges || !sketchbookDraftMeta.exists) {
      const saveRes = await handleSaveSketchbookDraft();
      if (!saveRes.ok) {
        setIsPublishingSketchbook(false);
        return;
      }
    }

    const res = await publishAdminSketchbook();
    setIsPublishingSketchbook(false);

    if (res.authError) {
      onSessionInvalidated(res.error);
      return;
    }

    if (!res.ok) {
      triggerNotice(
        res.error || "Sketchbook publishing failed. Published homepage books were not changed.",
        "error"
      );
      return;
    }

    const normalizedSavedDraft = normalizeFiveBookDocument(sketchbookDraft);
    setPublishedServerSketchbookJson(JSON.stringify(prepareSketchbookForD1(normalizedSavedDraft).payload));
    setSketchbookPublishedMeta({
      exists: true,
      version: res.publishedVersion,
      updatedAt: res.publishedAt,
      publishedAt: res.publishedAt,
      updatedByEmail: res.publishedByEmail,
    });

    await Promise.all([
      refreshPublishedContent?.(),
      fetchBackendOverview().then(setBackendStatus),
      refreshMediaLibrary(),
    ]);

    triggerNotice(
      `Published Sketchbook v${res.publishedVersion} is now live (${formatShortTime(res.publishedAt)}).`,
      "success"
    );
  }, [
    isPublishingSketchbook,
    isSavingSketchbook,
    hasUnsavedSketchbookChanges,
    sketchbookDraftMeta.exists,
    handleSaveSketchbookDraft,
    sketchbookDraft,
    onSessionInvalidated,
    refreshPublishedContent,
    refreshMediaLibrary,
    triggerNotice,
  ]);

  const executeNavigation = (target) => {
    if (target.startsWith("content:")) {
      const subSection = target.split(":")[1] || "home";
      setActiveNav("content");
      setContentSection(subSection);
    } else {
      setActiveNav(target);
    }
    setIsMobileNavOpen(false);
    setPendingNavTarget(null);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleNavigate = (target) => {
    if (activeNav === "sketchbook" && target !== "sketchbook" && hasUnsavedSketchbookChanges) {
      setPendingNavTarget(target);
      setIsMobileNavOpen(false);
      return;
    }
    executeNavigation(target);
  };

  const groups = ["Studio", "Publishing", "Operations"];
  const assetSlots = Object.values(draftContent?.assets || {});
  const configuredSlotCount = assetSlots.filter((s) => Boolean(s?.src)).length;
  const isSketchbookTab = activeNav === "sketchbook";
  const activeHasUnsaved = isSketchbookTab ? hasUnsavedSketchbookChanges : hasUnsavedChanges;
  const activeHasUnpublished = isSketchbookTab ? hasUnpublishedSketchbookChanges : hasUnpublishedChanges;
  const activeIsSaving = isSketchbookTab ? isSavingSketchbook : isSavingDraft;
  const activeIsPublishing = isSketchbookTab ? isPublishingSketchbook : isPublishing;
  const showFloatingSavePill = activeHasUnsaved || activeHasUnpublished;
  const isMoreTabActive = activeNav === "sketchbook" || activeNav === "audience" || activeNav === "settings";

  return (
    <div className="tp-studio" data-studio-theme={studioTheme}>
      {/* Quiet Left Sidebar (Computers) */}
      <aside className="tp-studio-sidebar" aria-label="Admin Studio Navigation">
        <div className="tp-studio-brand-block">
          <div className="tp-studio-brand-eyebrow">Studio workspace</div>
          <h1 className="tp-studio-brand-title">The Tinted Pass</h1>
          <div className="tp-studio-brand-sub">
            {backendStatus.backendConnected ? "Connected to D1" : "Worker offline"}
          </div>
        </div>

        <nav className="tp-studio-nav-scroll">
          {groups.map((group) => (
            <div key={group}>
              <div className="tp-studio-nav-group-label">{group}</div>
              {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
                const Icon = item.icon;
                const active = activeNav === item.id;
                let badge = null;
                let isAccentBadge = false;
                if (item.id === "enquiries" && enquiriesSummary.total > 0) {
                  badge = enquiriesSummary.new > 0 ? `${enquiriesSummary.new}` : `${enquiriesSummary.total}`;
                  isAccentBadge = enquiriesSummary.new > 0;
                } else if (item.id === "media") {
                  badge = `${configuredSlotCount}/${assetSlots.length}`;
                } else if (item.id === "sketchbook") {
                  badge = "5";
                }

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`tp-studio-nav-item ${active ? "active" : ""}`}
                  >
                    <span className="tp-studio-nav-item-main">
                      <Icon size={17} strokeWidth={1.5} />
                      <span>{item.label}</span>
                    </span>
                    {badge !== null && (
                      <span className={`tp-studio-nav-badge ${isAccentBadge ? "accent" : ""}`}>
                        {badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="tp-studio-sidebar-footer">
          <div className="tp-studio-admin-chip" title="Verified Administrator Session">
            <span className="tp-studio-admin-role">Signed in as</span>
            <span className="tp-studio-admin-email">{admin?.name || admin?.email}</span>
          </div>

          <div className="tp-studio-footer-links">
            <Link to="/" target="_blank" className="tp-btn tp-btn-ghost" style={{ minHeight: "40px", fontSize: "13px" }}>
              <ExternalLink size={14} strokeWidth={1.5} />
              View site
            </Link>
            <button
              type="button"
              onClick={onSignOut}
              className="tp-btn tp-btn-ghost"
              style={{ minHeight: "40px", fontSize: "13px", color: "var(--studio-crimson)" }}
            >
              <LogOut size={14} strokeWidth={1.5} />
              Sign out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Workspace Area */}
      <div className="tp-studio-main">
        {/* Clean Header */}
        <header className="tp-studio-topbar">
          <div className="tp-studio-topbar-row">
            <div className="tp-studio-topbar-left">
              <div style={{ minWidth: 0, flex: 1 }}>
                <h2 className="tp-studio-page-heading">{PAGE_TITLES[activeNav] || "Studio"}</h2>
                <p className="tp-studio-page-subtitle">
                  {PAGE_SUBTITLES[activeNav] || "Manage website content, media, and enquiries."}
                </p>
              </div>
            </div>

            <div className="tp-studio-topbar-right">
              <div className="tp-studio-topbar-actions desktop-only" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <button type="button" className="tp-btn" onClick={() => setIsPreviewOpen(true)}>
                  <Eye size={15} strokeWidth={1.5} />
                  Preview Draft
                </button>
              </div>

              <button
                type="button"
                className="tp-theme-toggle-btn"
                onClick={onToggleTheme}
                aria-label={studioTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                title={studioTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              >
                {studioTheme === "dark" ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />}
                <span className="tp-theme-toggle-label">
                  {studioTheme === "dark" ? "Light" : "Dark"}
                </span>
              </button>
            </div>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="tp-studio-content">
          {!recoveryWarningDismissed && (
            <div
              className="tp-notice-banner info"
              role="alert"
              style={{
                justifyContent: "space-between",
                gap: "12px",
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px", flex: "1 1 320px" }}>
                <AlertTriangle size={18} strokeWidth={1.5} style={{ flexShrink: 0 }} />
                <span>
                  Backup recovery codes have not been confirmed yet. Save them or generate a fresh set in Settings.
                </span>
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="tp-btn"
                  onClick={() => handleNavigate("settings")}
                >
                  Open Settings
                </button>
                <button
                  type="button"
                  className="tp-btn tp-btn-ghost"
                  onClick={async () => {
                    await acknowledgeAdminRecoveryCodes();
                    setRecoveryWarningDismissed(true);
                  }}
                >
                  I saved them
                </button>
              </div>
            </div>
          )}

          {notice && (
            <div className={`tp-notice-banner ${notice.tone || "success"}`} role="status">
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <CheckCircle2 size={16} />
                <span>{notice.text}</span>
              </div>
              <button
                type="button"
                className="tp-btn tp-btn-ghost"
                onClick={() => setNotice(null)}
                aria-label="Dismiss notification"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {activeNav === "dashboard" && (
            <AdminDashboard
              admin={admin}
              content={draftContent}
              sketchbook={sketchbookDraft}
              analytics={analyticsState.data}
              enquiries={recentEnquiries}
              enquiriesSummary={enquiriesSummary}
              backendStatus={backendStatus}
              draftMeta={draftMeta}
              publishedMeta={publishedMeta}
              mediaSummary={mediaState.summary}
              hasUnsavedChanges={hasUnsavedChanges}
              hasUnpublishedChanges={hasUnpublishedChanges}
              legacyImport={legacyImport}
              isImportingLegacy={isImportingLegacy}
              onImportLegacyDraft={handleImportLegacyDraft}
              onDismissLegacyImport={() => setLegacyDismissed(true)}
              onNavigate={handleNavigate}
              onOpenPreview={() => setIsPreviewOpen(true)}
              onRefreshBackend={() => loadWorkspaceData(null, { preserveDirtyDraft: hasUnsavedChanges })}
            />
          )}

          {activeNav === "content" && (
            <WebsiteContentEditor
              activeSection={contentSection}
              onSelectSection={setContentSection}
              content={draftContent}
              hasUnsavedChanges={hasUnsavedChanges}
              isSavingDraft={isSavingDraft}
              updateFullContent={updateDraftFields}
              updateAsset={updateDraftAsset}
              resetAsset={resetDraftAsset}
              onSaveDraft={() => handleSaveDraft()}
              triggerNotice={triggerNotice}
            />
          )}

          {activeNav === "sketchbook" && (
            <SketchbookStudio
              content={publicSiteContent}
              sketchbookDraft={sketchbookDraft}
              setSketchbookDraft={setSketchbookDraft}
              draftMeta={sketchbookDraftMeta}
              publishedMeta={sketchbookPublishedMeta}
              hasUnsavedChanges={hasUnsavedSketchbookChanges}
              hasUnpublishedChanges={hasUnpublishedSketchbookChanges}
              isSavingDraft={isSavingSketchbook}
              isPublishing={isPublishingSketchbook}
              isLoadingSketchbook={isLoadingD1}
              onSaveDraft={handleSaveSketchbookDraft}
              onPublish={handlePublishSketchbook}
              mediaAssets={mediaState.assets}
              backendStatus={backendStatus}
              triggerNotice={triggerNotice}
            />
          )}

          {activeNav === "media" && (
            <MediaLibrary
              content={draftContent}
              mediaAssets={mediaState.assets}
              mediaSummary={mediaState.summary}
              mediaLoading={mediaState.loading}
              mediaError={mediaState.error}
              onRefreshMedia={() => refreshMediaLibrary()}
              updateAsset={updateDraftAsset}
              resetAsset={resetDraftAsset}
              triggerNotice={triggerNotice}
              onSessionInvalidated={onSessionInvalidated}
            />
          )}

          {activeNav === "enquiries" && (
            <EnquiriesPanel
              legacyEnquiries={legacyEnquiries}
              backendStatus={backendStatus}
              onSummaryChange={handleEnquirySummaryChange}
              onSessionInvalidated={onSessionInvalidated}
              triggerNotice={triggerNotice}
            />
          )}

          {activeNav === "audience" && (
            <AudienceAnalyticsPanel
              analytics={analyticsState.data}
              loading={analyticsState.loading}
              error={analyticsState.error}
              selectedDays={analyticsDays}
              onChangeDays={(d) => refreshAnalytics(d)}
              onRefresh={(d) => refreshAnalytics(d)}
              backendStatus={backendStatus}
            />
          )}

          {activeNav === "settings" && (
            <WebsiteSettings
              content={draftContent}
              hasUnsavedChanges={hasUnsavedChanges}
              isSavingDraft={isSavingDraft}
              updateDraftFields={updateDraftFields}
              onSaveDraft={() => handleSaveDraft()}
              triggerNotice={triggerNotice}
              onMfaDisabled={(msg) => onSessionInvalidated?.(msg)}
            />
          )}
        </main>

        {/* Floating White Save/Publish Pill (Appears only when changes or unpublished draft exist) */}
        {showFloatingSavePill && (
          <div className="tp-floating-save-pill tp-studio-topbar-actions" role="region" aria-label="Draft changes">
            <div className="tp-floating-save-status">
              <span className="tp-status-dot" aria-hidden="true" />
              <span>{activeHasUnsaved ? "Unsaved changes" : "Unpublished draft"}</span>
            </div>
            <div className="tp-floating-save-actions">
              <button
                type="button"
                className="tp-btn"
                disabled={activeIsSaving || activeIsPublishing}
                onClick={() =>
                  isSketchbookTab ? handleSaveSketchbookDraft() : handleSaveDraft()
                }
              >
                <Save size={14} strokeWidth={1.5} />
                {activeIsSaving ? "Saving…" : "Save Draft"}
              </button>
              <button
                type="button"
                className="tp-btn tp-btn-primary"
                disabled={activeIsPublishing || activeIsSaving}
                onClick={isSketchbookTab ? handlePublishSketchbook : handlePublish}
              >
                <Send size={14} strokeWidth={1.5} />
                {activeIsPublishing ? "Publishing…" : "Publish"}
              </button>
            </div>
          </div>
        )}

        {/* Phone Floating Dark Bottom Tab Bar */}
        <nav className="tp-phone-dock" aria-label="Studio Mobile Navigation">
          {[
            { id: "dashboard", label: "Overview", icon: LayoutDashboard },
            { id: "content", label: "Content", icon: FileText },
            { id: "media", label: "Media", icon: ImageIcon },
            {
              id: "enquiries",
              label: "Enquiries",
              icon: Inbox,
              dot: enquiriesSummary.new > 0,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeNav === tab.id && !isMobileNavOpen;
            return (
              <button
                key={tab.id}
                type="button"
                className={`tp-phone-tab ${isActive ? "active" : ""}`}
                onClick={() => handleNavigate(tab.id)}
              >
                <Icon size={18} strokeWidth={1.5} />
                <span>{tab.label}</span>
                {tab.dot && <span className="tp-phone-tab-dot" aria-hidden="true" />}
              </button>
            );
          })}
          <button
            type="button"
            className={`tp-phone-tab ${isMobileNavOpen || isMoreTabActive ? "active" : ""}`}
            onClick={() => setIsMobileNavOpen((prev) => !prev)}
            aria-expanded={isMobileNavOpen}
          >
            <MoreHorizontal size={18} strokeWidth={1.5} />
            <span>More</span>
          </button>
        </nav>

        {/* Phone "More" Bottom Sheet */}
        {isMobileNavOpen && (
          <div
            className="tp-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="More studio sections"
            onClick={() => setIsMobileNavOpen(false)}
          >
            <div className="tp-modal-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="tp-sheet-handle" aria-hidden="true" />
              <div className="tp-modal-header">
                <div>
                  <h3 className="tp-card-title">More tools</h3>
                  <p className="tp-card-desc">Sketchbook, audience, preview &amp; session</p>
                </div>
                <button
                  type="button"
                  className="tp-btn"
                  style={{ minWidth: "44px", padding: "0 12px" }}
                  onClick={() => setIsMobileNavOpen(false)}
                  aria-label="Close more sheet"
                >
                  <X size={16} strokeWidth={1.5} />
                </button>
              </div>
              <div className="tp-modal-body" style={{ gap: "10px" }}>
                {[
                  { id: "sketchbook", label: "Five-Book Sketchbook", hint: "5 volumes & pages", icon: BookOpen },
                  { id: "audience", label: "Audience", hint: "Visitors, countries & conversion", icon: BarChart3 },
                  { id: "settings", label: "Settings", hint: "Contact details & 2FA security", icon: Settings },
                ].map((item) => {
                  const Icon = item.icon;
                  const active = activeNav === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="tp-shortcut-btn"
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        background: active ? "var(--studio-solid-bg)" : "var(--studio-surface-soft)",
                        color: active ? "var(--studio-solid-ink)" : "var(--studio-ink)",
                      }}
                      onClick={() => handleNavigate(item.id)}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "12px" }}>
                        <span className="tp-shortcut-icon-circle">
                          <Icon size={17} strokeWidth={1.5} color="var(--studio-ink)" />
                        </span>
                        <span>
                          <span
                            className="tp-shortcut-title"
                            style={{ display: "block", color: active ? "var(--studio-solid-ink)" : "var(--studio-ink)" }}
                          >
                            {item.label}
                          </span>
                          <span
                            className="tp-shortcut-hint"
                            style={{ color: active ? "var(--studio-solid-muted)" : "var(--studio-ink-secondary)" }}
                          >
                            {item.hint}
                          </span>
                        </span>
                      </span>
                    </button>
                  );
                })}

                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "10px", marginTop: "4px" }}>
                  <button
                    type="button"
                    className="tp-btn"
                    onClick={() => {
                      setIsMobileNavOpen(false);
                      setIsPreviewOpen(true);
                    }}
                  >
                    <Eye size={15} strokeWidth={1.5} />
                    Preview Draft
                  </button>
                  <Link to="/" target="_blank" className="tp-btn">
                    <ExternalLink size={15} strokeWidth={1.5} />
                    View site
                  </Link>
                </div>

                <button
                  type="button"
                  className="tp-btn tp-btn-danger"
                  style={{ width: "100%" }}
                  onClick={() => {
                    setIsMobileNavOpen(false);
                    onSignOut();
                  }}
                >
                  <LogOut size={15} strokeWidth={1.5} />
                  Sign out ({admin?.name || admin?.email})
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Unsaved Sketchbook Navigation Warning Modal */}
        {pendingNavTarget && (
          <div className="tp-modal-backdrop" role="dialog" aria-modal="true" aria-label="Unsaved Sketchbook Changes">
            <div className="tp-modal-sheet" style={{ maxWidth: "460px" }}>
              <div className="tp-sheet-handle" aria-hidden="true" />
              <div className="tp-modal-header">
                <div>
                  <h3 className="tp-card-title">Leave without saving?</h3>
                  <p className="tp-card-desc">Unsaved changes in Sketchbook</p>
                </div>
              </div>
              <div className="tp-modal-body" style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                <p className="tp-card-desc" style={{ margin: 0 }}>
                  You have unsaved changes in your Five-Book Sketchbook draft. Save them to D1
                  before switching sections, or discard your local edits.
                </p>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="tp-btn tp-btn-primary"
                    onClick={async () => {
                      const saved = await handleSaveSketchbookDraft();
                      if (saved.ok) executeNavigation(pendingNavTarget);
                    }}
                  >
                    Save Draft &amp; Continue
                  </button>
                  <button
                    type="button"
                    className="tp-btn tp-btn-danger"
                    onClick={() => {
                      if (savedServerSketchbookJson) {
                        try {
                          setSketchbookDraft(JSON.parse(savedServerSketchbookJson));
                        } catch {
                          // ignore parse fallback
                        }
                      }
                      executeNavigation(pendingNavTarget);
                    }}
                  >
                    Discard Changes
                  </button>
                  <button
                    type="button"
                    className="tp-btn"
                    onClick={() => setPendingNavTarget(null)}
                  >
                    Stay Here
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Editorial Draft Preview Sheet (Inspects Current Draft vs Published) */}
      {isPreviewOpen && (
        <div className="tp-modal-backdrop" role="dialog" aria-modal="true" aria-label="Draft Preview">
          <div className="tp-modal-sheet">
            <div className="tp-sheet-handle" aria-hidden="true" />
            <div className="tp-modal-header">
              <div>
                <h3 className="tp-card-title">Pending Draft Preview</h3>
                <p className="tp-card-desc">
                  Draft v{draftMeta.version || 0} compared to live v{publishedMeta.version || 0}
                </p>
              </div>
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <Link to="/" target="_blank" className="tp-btn">
                  <ExternalLink size={14} strokeWidth={1.5} />
                  Open Site
                </Link>
                <button
                  type="button"
                  className="tp-btn"
                  style={{ minWidth: "44px", padding: "0 12px" }}
                  onClick={() => setIsPreviewOpen(false)}
                  aria-label="Close preview"
                >
                  <X size={16} strokeWidth={1.5} />
                </button>
              </div>
            </div>

            <div className="tp-modal-body">
              <div
                className={`tp-pill ${hasUnpublishedChanges ? "warning" : "success"}`}
                style={{ padding: "12px 16px", borderRadius: "16px", whiteSpace: "normal", lineHeight: 1.45 }}
              >
                {hasUnpublishedChanges
                  ? "This preview reflects your current Draft content. Publish when ready to update the live site."
                  : "This Draft matches the currently Published version on the public website."}
              </div>

              <div className="tp-card" style={{ background: "var(--studio-surface-soft)", boxShadow: "none" }}>
                <div className="tp-bento-label">Homepage · {draftContent.seasonalLabel}</div>
                <h4 style={{ fontFamily: "var(--font-display)", fontSize: "22px", fontWeight: 500, margin: "6px 0" }}>
                  {draftContent.heroHeading}
                </h4>
                <p style={{ fontSize: "14px", color: "var(--studio-ink-secondary)", margin: 0 }}>
                  {draftContent.heroParagraph}
                </p>
              </div>

              <div className="tp-card" style={{ background: "var(--studio-surface-soft)", boxShadow: "none" }}>
                <div className="tp-bento-label">Philosophy thesis</div>
                <h4 style={{ fontFamily: "var(--font-display)", fontSize: "20px", fontWeight: 500, margin: "6px 0" }}>
                  {draftContent.philosophyHeadline}
                </h4>
                <p style={{ fontSize: "14px", color: "var(--studio-ink-secondary)", margin: 0 }}>
                  {draftContent.philosophyIntro}
                </p>
              </div>

              <div className="tp-card" style={{ background: "var(--studio-surface-soft)", boxShadow: "none" }}>
                <div className="tp-bento-label">
                  Journeys ({(draftContent.expeditions || []).length}) &amp; Explore Ladakh
                </div>
                <div style={{ fontSize: "14px", marginTop: "6px", lineHeight: 1.6 }}>
                  <strong>Journey Heading:</strong> {draftContent.journeyHeading}
                  <br />
                  <strong>Explore Heading:</strong> {draftContent.exploreHeading}
                </div>
              </div>

              <div className="tp-card" style={{ background: "var(--studio-surface-soft)", boxShadow: "none" }}>
                <div className="tp-bento-label">Studio contact details</div>
                <div style={{ fontSize: "14px", lineHeight: 1.7, marginTop: "6px" }}>
                  <strong>Email:</strong> {draftContent.contactEmail}
                  <br />
                  <strong>Phone:</strong> {draftContent.contactPhone}
                  <br />
                  <strong>WhatsApp:</strong> {draftContent.whatsappNumber}
                  <br />
                  <strong>Address:</strong> {draftContent.contactAddress}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Admin() {
  const [authState, setAuthState] = useState({
    status: "checking",
    admin: null,
    message: "",
  });
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmittingLogin, setIsSubmittingLogin] = useState(false);
  const [loginError, setLoginError] = useState("");

  // Strictly transient in-memory MFA state (never stored in browser storage or cookies)
  const [mfaChallengeToken, setMfaChallengeToken] = useState("");
  const [mfaEnrollmentToken, setMfaEnrollmentToken] = useState("");
  const [mfaBootstrapCode, setMfaBootstrapCode] = useState("");
  const [mfaEnrollSetup, setMfaEnrollSetup] = useState(null);
  const [mfaCodeInput, setMfaCodeInput] = useState("");
  const [useRecoveryMode, setUseRecoveryMode] = useState(false);
  const [mfaRecoveryCodes, setMfaRecoveryCodes] = useState([]);
  const [pendingRecoveryAdmin, setPendingRecoveryAdmin] = useState(null);
  const [copiedKeyOrCodes, setCopiedKeyOrCodes] = useState("");
  const [installPromptEvent, setInstallPromptEvent] = useState(null);
  const [studioTheme, setStudioTheme] = useState(() => readInitialStudioTheme());

  const toggleStudioTheme = useCallback(() => {
    setStudioTheme((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      try {
        if (typeof window !== "undefined") {
          window.localStorage.setItem(STUDIO_THEME_STORAGE_KEY, next);
        }
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return undefined;
    const prevColor = meta.getAttribute("content") || "#e9e5dc";
    meta.setAttribute("content", studioTheme === "dark" ? "#000000" : "#ececea");
    return () => {
      meta.setAttribute("content", prevColor);
    };
  }, [studioTheme]);

  const clearTransientMfaState = useCallback(() => {
    setMfaChallengeToken("");
    setMfaEnrollmentToken("");
    setMfaBootstrapCode("");
    setMfaEnrollSetup(null);
    setMfaCodeInput("");
    setUseRecoveryMode(false);
    setMfaRecoveryCodes([]);
    setPendingRecoveryAdmin(null);
    setCopiedKeyOrCodes("");
  }, []);

  // In-memory only: never persisted to localStorage or sessionStorage
  const hadSessionRef = useRef(false);
  const signedOutLocallyRef = useRef(false);
  const lastVerifiedAtRef = useRef(0);

  const verifySession = useCallback(async (signal = null, { background = false } = {}) => {
    clearLegacyClientAuthState();

    if (signedOutLocallyRef.current) {
      setAuthState({
        status: "unauthenticated",
        admin: null,
        message: "You have signed out of this studio session.",
      });
      return;
    }

    if (!background) {
      setAuthState((prev) => ({
        status: "checking",
        admin: prev.status === "authenticated" ? prev.admin : null,
        message: "",
      }));
    }

    const result = await checkAdminSession({
      hadSession: hadSessionRef.current,
      signal,
    });

    if (result.status === "aborted") {
      return;
    }

    lastVerifiedAtRef.current = Date.now();

    if (result.status === "authenticated") {
      hadSessionRef.current = true;
      setLoginPassword("");
      setLoginError("");
      setAuthState((prev) => {
        // Keep exact authenticated workspace mounted silently when background check confirms same session
        if (
          background &&
          prev.status === "authenticated" &&
          prev.admin?.email === result.admin?.email &&
          prev.admin?.mfaEnabled === result.admin?.mfaEnabled &&
          prev.admin?.mfaRecoveryCodesAcknowledged === result.admin?.mfaRecoveryCodesAcknowledged
        ) {
          return prev;
        }
        return result;
      });
      return;
    }

    if (result.status === "unauthorized" || result.status === "unauthenticated") {
      hadSessionRef.current = false;
    }

    // Never unmount the active studio workspace on transient Android resume network hiccups
    if (background && result.status === "network_error") {
      return;
    }

    setAuthState(result);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    verifySession(controller.signal);
    return () => controller.abort();
  }, [verifySession]);

  // Attach /admin-only PWA manifest, mobile web-app metadata, and pass-through SW for Android
  useEffect(() => {
    if (typeof document === "undefined") return undefined;

    const prevTitle = document.title;
    document.title = "The Tinted Pass Studio · Admin";

    const injected = [];
    const addHeadTag = (tagName, attrs) => {
      if (tagName === "link" && attrs.rel && document.head.querySelector(`link[rel="${attrs.rel}"]`)) {
        return;
      }
      if (tagName === "meta" && attrs.name && document.head.querySelector(`meta[name="${attrs.name}"]`)) {
        return;
      }
      const el = document.createElement(tagName);
      Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
      el.setAttribute("data-ttp-admin-pwa", "true");
      document.head.appendChild(el);
      injected.push(el);
    };

    addHeadTag("link", { rel: "manifest", href: "/admin-manifest.webmanifest" });
    addHeadTag("link", { rel: "apple-touch-icon", href: "/admin-icon-512.png" });
    addHeadTag("meta", { name: "mobile-web-app-capable", content: "yes" });
    addHeadTag("meta", { name: "apple-mobile-web-app-capable", content: "yes" });
    addHeadTag("meta", { name: "apple-mobile-web-app-title", content: "TTP Studio" });
    addHeadTag("meta", { name: "robots", content: "noindex, nofollow" });

    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      setInstallPromptEvent(e);
    };
    const handleAppInstalled = () => {
      setInstallPromptEvent(null);
    };
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);

    if (
      typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      window.location.protocol === "https:"
    ) {
      navigator.serviceWorker
        .register("/admin-sw.js", { scope: "/admin" })
        .catch(() => {});
    }

    return () => {
      document.title = prevTitle;
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
      injected.forEach((el) => el.remove());
      document.head.querySelectorAll('[data-ttp-admin-pwa="true"]').forEach((el) => el.remove());
    };
  }, []);

  // Silently re-verify session when returning to the app without unmounting active editors or file picks
  useEffect(() => {
    if (authState.status !== "authenticated") return;

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastVerifiedAtRef.current < 15000) return;
      verifySession(null, { background: true });
    };

    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    return () => {
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    };
  }, [authState.status, verifySession]);

  // Warn before accidentally closing/reloading while one-time recovery codes are displayed
  useEffect(() => {
    if (authState.status !== "mfa_recovery_confirm") return;
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [authState.status]);

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingLogin) return;

    const trimmedEmail = loginEmail.trim();
    const submittedPassword = loginPassword;

    if (!trimmedEmail || !submittedPassword) {
      setLoginError("Please enter both your administrator email and password.");
      return;
    }

    signedOutLocallyRef.current = false;
    setIsSubmittingLogin(true);
    setLoginError("");
    setLoginPassword("");
    clearTransientMfaState();

    const result = await loginAdmin({
      email: trimmedEmail,
      password: submittedPassword,
    });

    if (result.status === "aborted") {
      setIsSubmittingLogin(false);
      return;
    }

    if (result.ok && result.status === "mfa_enrollment_required" && result.enrollmentToken) {
      setIsSubmittingLogin(false);
      setMfaEnrollmentToken(result.enrollmentToken);
      setMfaBootstrapCode("");
      setMfaEnrollSetup(null);
      setAuthState({
        status: "mfa_enrollment",
        admin: null,
        message: "",
      });
      return;
    }

    setIsSubmittingLogin(false);

    if (result.ok && result.status === "mfa_challenge_required" && result.challengeToken) {
      setMfaChallengeToken(result.challengeToken);
      setAuthState({
        status: "mfa_challenge",
        admin: null,
        message: "",
      });
      return;
    }

    hadSessionRef.current = false;
    setLoginError(result.message || "Invalid email or password.");
  };

  const handleMfaChallengeSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingLogin || !mfaChallengeToken) return;
    const submittedCode = mfaCodeInput.trim();
    if (!submittedCode) {
      setLoginError(
        useRecoveryMode
          ? "Enter one of your single-use recovery codes."
          : "Enter the 6-digit code from your authenticator app."
      );
      return;
    }

    setIsSubmittingLogin(true);
    setLoginError("");
    setMfaCodeInput("");

    const res = await verifyAdminMfaChallenge({
      challengeToken: mfaChallengeToken,
      code: submittedCode,
    });
    setIsSubmittingLogin(false);

    if (res.ok && res.status === "authenticated" && res.admin) {
      clearTransientMfaState();
      hadSessionRef.current = true;
      setAuthState({
        status: "authenticated",
        admin: res.admin,
        message: "",
      });
      return;
    }

    if (res.status === "challenge_expired") {
      clearTransientMfaState();
      setAuthState({
        status: "unauthenticated",
        admin: null,
        message: "",
      });
    }
    setLoginError(res.message || "Invalid verification code.");
  };

  const handleMfaBootstrapStartSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingLogin || !mfaEnrollmentToken) return;
    const submittedBootstrap = mfaBootstrapCode.trim();
    if (!submittedBootstrap) {
      setLoginError("Enter the one-time MFA bootstrap authorization code.");
      return;
    }

    setIsSubmittingLogin(true);
    setLoginError("");

    const setup = await startAdminMfaEnrollment({
      enrollmentToken: mfaEnrollmentToken,
      bootstrapCode: submittedBootstrap,
    });
    setIsSubmittingLogin(false);

    if (setup.ok) {
      setMfaEnrollSetup(setup);
      return;
    }

    setMfaBootstrapCode("");
    if (setup.status === "challenge_expired") {
      clearTransientMfaState();
      setAuthState({ status: "unauthenticated", admin: null, message: "" });
    }
    setLoginError(setup.message || "Invalid bootstrap authorization code.");
  };

  const handleMfaEnrollVerifySubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingLogin || !mfaEnrollmentToken) return;
    const submittedCode = mfaCodeInput.trim();
    if (!submittedCode) {
      setLoginError("Enter the 6-digit code displayed in your authenticator app.");
      return;
    }

    setIsSubmittingLogin(true);
    setLoginError("");
    setMfaCodeInput("");

    const res = await completeAdminMfaEnrollment({
      enrollmentToken: mfaEnrollmentToken,
      bootstrapCode: mfaBootstrapCode,
      code: submittedCode,
    });
    setIsSubmittingLogin(false);

    if (res.ok && res.status === "authenticated" && res.admin) {
      // Wipe enrollment secret/QR/bootstrap immediately from browser memory before showing recovery codes once
      setMfaEnrollmentToken("");
      setMfaBootstrapCode("");
      setMfaEnrollSetup(null);
      setMfaCodeInput("");
      hadSessionRef.current = true;
      setMfaRecoveryCodes(res.recoveryCodes || []);
      setPendingRecoveryAdmin(res.admin);
      setAuthState({
        status: "mfa_recovery_confirm",
        admin: null,
        message: "",
      });
      return;
    }

    if (res.status === "challenge_expired") {
      clearTransientMfaState();
      setAuthState({
        status: "unauthenticated",
        admin: null,
        message: "",
      });
    }
    setLoginError(res.message || "Invalid 6-digit code. Check your authenticator clock and retry.");
  };

  const handleConfirmRecoverySaved = async () => {
    if (!pendingRecoveryAdmin) return;
    await acknowledgeAdminRecoveryCodes();
    const verifiedAdmin = { ...pendingRecoveryAdmin, recoveryCodesAcknowledged: true };
    clearTransientMfaState();
    setAuthState({
      status: "authenticated",
      admin: verifiedAdmin,
      message: "",
    });
  };

  const handleSignOut = async () => {
    clearLegacyClientAuthState();
    clearTransientMfaState();
    hadSessionRef.current = false;
    signedOutLocallyRef.current = true;
    setLoginPassword("");
    setLoginError("");
    await logoutAdmin();
    setAuthState({
      status: "unauthenticated",
      admin: null,
      message: "You have signed out of the studio session.",
    });
  };

  const handleSessionInvalidated = useCallback((msg) => {
    clearTransientMfaState();
    hadSessionRef.current = false;
    setLoginPassword("");
    setLoginError("");
    setAuthState({
      status: "expired",
      admin: null,
      message: msg || "Your administrator session has expired. Please sign in again.",
    });
  }, [clearTransientMfaState]);

  if (authState.status === "authenticated" && authState.admin) {
    return (
      <AdminStudioWorkspace
        admin={authState.admin}
        onSignOut={handleSignOut}
        onSessionInvalidated={handleSessionInvalidated}
        studioTheme={studioTheme}
        onToggleTheme={toggleStudioTheme}
      />
    );
  }

  const renderLoginForm = () => (
    <form className="tp-studio-login-form" onSubmit={handleLoginSubmit} noValidate>
      <div className="tp-studio-login-field">
        <label className="tp-studio-login-label" htmlFor="tp-admin-email">
          Administrator Email
        </label>
        <input
          id="tp-admin-email"
          type="email"
          autoComplete="username"
          value={loginEmail}
          onChange={(e) => setLoginEmail(e.target.value)}
          placeholder="Administrator email"
          className="tp-studio-login-input"
          disabled={isSubmittingLogin}
          required
        />
      </div>

      <div className="tp-studio-login-field">
        <label className="tp-studio-login-label" htmlFor="tp-admin-password">
          Password
        </label>
        <div className="tp-studio-password-wrap">
          <input
            id="tp-admin-password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            value={loginPassword}
            onChange={(e) => setLoginPassword(e.target.value)}
            placeholder="Enter password"
            className="tp-studio-login-input"
            style={{ paddingRight: "42px" }}
            disabled={isSubmittingLogin}
            required
          />
          <button
            type="button"
            className="tp-studio-password-toggle"
            onClick={() => setShowPassword((prev) => !prev)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            tabIndex={0}
          >
            {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
      </div>

      {loginError && (
        <div className="tp-studio-login-error" role="alert">
          {loginError}
        </div>
      )}

      <button
        type="submit"
        className="tp-btn tp-btn-primary"
        style={{ width: "100%", minHeight: "42px" }}
        disabled={isSubmittingLogin}
      >
        {isSubmittingLogin ? (
          <>
            <Loader2 size={15} style={{ animation: "spin 1s linear infinite" }} />
            Signing In…
          </>
        ) : (
          "Sign In to Publishing Studio"
        )}
      </button>
    </form>
  );

  const renderStatusCard = () => {
    if (authState.status === "checking") {
      return (
        <>
          <div className="tp-studio-auth-icon">
            <Loader2 size={22} style={{ animation: "spin 1s linear infinite" }} />
          </div>
          <div className="tp-studio-auth-kicker">THE TINTED PASS · ATELIER CMS</div>
          <h1 className="tp-studio-auth-title">Publishing Studio</h1>
          <p className="tp-studio-auth-copy">Verifying administrator session…</p>
          <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
        </>
      );
    }

    if (authState.status === "unauthorized") {
      return (
        <>
          <div className="tp-studio-auth-icon" style={{ color: "var(--studio-crimson)" }}>
            <ShieldAlert size={22} />
          </div>
          <div className="tp-studio-auth-kicker">ACCESS RESTRICTED</div>
          <h1 className="tp-studio-auth-title">Access Denied</h1>
          <p className="tp-studio-auth-copy">
            {authState.message ||
              "Your account is not authorized to administer The Tinted Pass."}
          </p>
          {renderLoginForm()}
        </>
      );
    }

    if (authState.status === "expired") {
      return (
        <>
          <div className="tp-studio-auth-icon" style={{ color: "var(--studio-amber)" }}>
            <Clock size={22} />
          </div>
          <div className="tp-studio-auth-kicker">SESSION TIMED OUT</div>
          <h1 className="tp-studio-auth-title">Session Expired</h1>
          <p className="tp-studio-auth-copy">
            {authState.message ||
              "Your administrator session has expired. Sign in again to resume managing the website."}
          </p>
          {renderLoginForm()}
        </>
      );
    }

    if (authState.status === "mfa_enrollment" && !mfaEnrollSetup) {
      return (
        <>
          <div className="tp-studio-auth-icon">
            <KeyRound size={20} strokeWidth={1.5} />
          </div>
          <div className="tp-studio-auth-kicker">Step 2 of 2 · Initial setup</div>
          <h1 className="tp-studio-auth-title">Authorize MFA setup</h1>
          <p className="tp-studio-auth-copy">
            Two-factor authentication is not enrolled yet. Enter your one-time administrator setup
            authorization code to generate your authenticator QR setup.
          </p>

          <form className="tp-studio-login-form" onSubmit={handleMfaBootstrapStartSubmit} noValidate>
            <div className="tp-studio-login-field">
              <label className="tp-studio-login-label" htmlFor="tp-mfa-bootstrap-code">
                One-Time Bootstrap Authorization Code
              </label>
              <input
                id="tp-mfa-bootstrap-code"
                type="password"
                autoComplete="off"
                value={mfaBootstrapCode}
                onChange={(e) => setMfaBootstrapCode(e.target.value)}
                placeholder="Enter server bootstrap code"
                className="tp-studio-login-input"
                disabled={isSubmittingLogin}
                autoFocus
                required
              />
            </div>

            {loginError && (
              <div className="tp-studio-login-error" role="alert">
                {loginError}
              </div>
            )}

            <button
              type="submit"
              className="tp-btn tp-btn-primary"
              style={{ width: "100%", minHeight: "42px" }}
              disabled={isSubmittingLogin}
            >
              {isSubmittingLogin ? "Authorizing…" : "Continue to Authenticator QR"}
            </button>

            <button
              type="button"
              className="tp-btn"
              style={{ width: "100%" }}
              onClick={() => {
                clearTransientMfaState();
                setLoginError("");
                setAuthState({ status: "unauthenticated", admin: null, message: "" });
              }}
            >
              Cancel Sign-In
            </button>
          </form>
        </>
      );
    }

    if (authState.status === "mfa_enrollment" && mfaEnrollSetup) {
      return (
        <>
          <div className="tp-studio-auth-icon">
            <ShieldCheck size={20} strokeWidth={1.5} />
          </div>
          <div className="tp-studio-auth-kicker">Step 2 of 2 · Authenticator</div>
          <h1 className="tp-studio-auth-title">Enroll two-factor auth</h1>
          <p className="tp-studio-auth-copy">
            Scan this QR code with Google Authenticator, Microsoft Authenticator, or a compatible TOTP app,
            then enter the 6-digit code below to activate MFA.
          </p>

          <div className="tp-studio-mfa-box">
            <img
              src={`data:image/svg+xml;utf8,${encodeURIComponent(mfaEnrollSetup.qrSvg)}`}
              alt="Authenticator QR code"
              className="tp-studio-mfa-qr"
            />
            <div className="tp-studio-mfa-key-row">
              <span className="tp-studio-login-label">Manual Setup Key</span>
              <code className="tp-studio-mfa-key-code" aria-label="Manual authenticator setup key">
                {mfaEnrollSetup.manualEntryKey}
              </code>
              <button
                type="button"
                className="tp-btn"
                style={{ alignSelf: "center", fontSize: "12px" }}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(mfaEnrollSetup.manualEntryKey.replace(/\s+/g, ""));
                    setCopiedKeyOrCodes("key");
                  } catch {
                    // ignore clipboard restrictions
                  }
                }}
              >
                {copiedKeyOrCodes === "key" ? <Check size={13} /> : <Copy size={13} />}
                {copiedKeyOrCodes === "key" ? "Copied Setup Key" : "Copy Setup Key"}
              </button>
            </div>
          </div>

          <form className="tp-studio-login-form" onSubmit={handleMfaEnrollVerifySubmit} noValidate>
            <div className="tp-studio-login-field">
              <label className="tp-studio-login-label" htmlFor="tp-mfa-enroll-code">
                6-Digit Authenticator Code
              </label>
              <input
                id="tp-mfa-enroll-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={12}
                value={mfaCodeInput}
                onChange={(e) => setMfaCodeInput(e.target.value)}
                placeholder="123456"
                className="tp-studio-login-input"
                style={{ textAlign: "center", letterSpacing: "0.22em", fontWeight: 600 }}
                disabled={isSubmittingLogin}
                autoFocus
                required
              />
            </div>

            {loginError && (
              <div className="tp-studio-login-error" role="alert">
                {loginError}
              </div>
            )}

            <button
              type="submit"
              className="tp-btn tp-btn-primary"
              style={{ width: "100%", minHeight: "42px" }}
              disabled={isSubmittingLogin}
            >
              {isSubmittingLogin ? "Verifying Code…" : "Verify & Activate MFA"}
            </button>

            <button
              type="button"
              className="tp-btn"
              style={{ width: "100%" }}
              onClick={() => {
                clearTransientMfaState();
                setLoginError("");
                setAuthState({ status: "unauthenticated", admin: null, message: "" });
              }}
            >
              Cancel Sign-In
            </button>
          </form>
        </>
      );
    }

    if (authState.status === "mfa_recovery_confirm") {
      return (
        <>
          <div className="tp-studio-auth-icon" style={{ color: "var(--studio-emerald)" }}>
            <KeyRound size={22} />
          </div>
          <div className="tp-studio-auth-kicker">MFA ENABLED · BACKUP ACCESS</div>
          <h1 className="tp-studio-auth-title">Save Recovery Codes</h1>
          <p className="tp-studio-auth-copy">
            Store these 10 single-use recovery codes securely. They are shown <strong>only once</strong> and let
            you regain access if you ever lose your authenticator device.
          </p>

          <div className="tp-studio-recovery-grid" aria-label="One-time recovery codes">
            {mfaRecoveryCodes.map((code) => (
              <div key={code} className="tp-studio-recovery-code">
                {code}
              </div>
            ))}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "12px" }}>
            <button
              type="button"
              className="tp-btn"
              style={{ width: "100%" }}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(mfaRecoveryCodes.join("\n"));
                  setCopiedKeyOrCodes("codes");
                } catch {
                  // ignore clipboard restrictions
                }
              }}
            >
              {copiedKeyOrCodes === "codes" ? <Check size={14} /> : <Copy size={14} />}
              {copiedKeyOrCodes === "codes" ? "Copied 10 Recovery Codes" : "Copy All Recovery Codes"}
            </button>
            <button
              type="button"
              className="tp-btn tp-btn-primary"
              style={{ width: "100%", minHeight: "42px" }}
              onClick={handleConfirmRecoverySaved}
            >
              I Have Saved My Codes — Enter Studio
            </button>
          </div>
        </>
      );
    }

    if (authState.status === "mfa_challenge") {
      return (
        <>
          <div className="tp-studio-auth-icon">
            <ShieldCheck size={20} strokeWidth={1.5} />
          </div>
          <div className="tp-studio-auth-kicker">Step 2 of 2 · Verification</div>
          <h1 className="tp-studio-auth-title">Two-factor verification</h1>
          <p className="tp-studio-auth-copy">
            {useRecoveryMode
              ? "Enter an unused 12-character single-use recovery code."
              : "Open your authenticator app and enter the current 6-digit verification code."}
          </p>

          <form className="tp-studio-login-form" onSubmit={handleMfaChallengeSubmit} noValidate>
            <div className="tp-studio-login-field">
              <label className="tp-studio-login-label" htmlFor="tp-mfa-code">
                {useRecoveryMode ? "Single-Use Recovery Code" : "6-Digit Authenticator Code"}
              </label>
              <input
                id="tp-mfa-code"
                type="text"
                inputMode={useRecoveryMode ? "text" : "numeric"}
                autoComplete="one-time-code"
                maxLength={24}
                value={mfaCodeInput}
                onChange={(e) => setMfaCodeInput(e.target.value)}
                placeholder={useRecoveryMode ? "XXXX-XXXX-XXXX" : "123456"}
                className="tp-studio-login-input"
                style={{ textAlign: "center", letterSpacing: useRecoveryMode ? "0.1em" : "0.22em", fontWeight: 600 }}
                disabled={isSubmittingLogin}
                autoFocus
                required
              />
            </div>

            {loginError && (
              <div className="tp-studio-login-error" role="alert">
                {loginError}
              </div>
            )}

            <button
              type="submit"
              className="tp-btn tp-btn-primary"
              style={{ width: "100%", minHeight: "42px" }}
              disabled={isSubmittingLogin}
            >
              {isSubmittingLogin ? "Verifying…" : "Verify & Sign In"}
            </button>

            <div className="tp-studio-mfa-actions">
              <button
                type="button"
                className="tp-btn tp-btn-ghost"
                style={{ fontSize: "12.5px" }}
                onClick={() => {
                  setLoginError("");
                  setMfaCodeInput("");
                  setUseRecoveryMode((prev) => !prev);
                }}
              >
                {useRecoveryMode ? "Use 6-digit authenticator code" : "Use a recovery code"}
              </button>
              <button
                type="button"
                className="tp-btn tp-btn-ghost"
                style={{ fontSize: "12.5px" }}
                onClick={() => {
                  clearTransientMfaState();
                  setLoginError("");
                  setAuthState({ status: "unauthenticated", admin: null, message: "" });
                }}
              >
                Back to Sign In
              </button>
            </div>
          </form>
        </>
      );
    }

    if (authState.status === "network_error") {
      return (
        <>
          <div className="tp-studio-auth-icon" style={{ color: "var(--studio-amber)" }}>
            <AlertTriangle size={22} />
          </div>
          <div className="tp-studio-auth-kicker">BACKEND REACHABILITY</div>
          <h1 className="tp-studio-auth-title">Service Unavailable</h1>
          <p className="tp-studio-auth-copy">{authState.message}</p>
          <button
            type="button"
            onClick={() => {
              signedOutLocallyRef.current = false;
              verifySession();
            }}
            className="tp-btn"
            style={{ width: "100%", minHeight: "42px" }}
          >
            <RefreshCw size={14} />
            Retry Session Check
          </button>
        </>
      );
    }

    return (
      <>
        <div className="tp-studio-auth-icon">
          <Lock size={20} strokeWidth={1.5} />
        </div>
        <div className="tp-studio-auth-kicker">The Tinted Pass · Studio</div>
        <h1 className="tp-studio-auth-title">Admin sign in</h1>
        <p className="tp-studio-auth-copy">
          {authState.message ||
            "Sign in with your administrator credentials to manage editorial copy, media assets, journeys, and the 5-book sketchbook."}
        </p>
        {renderLoginForm()}
      </>
    );
  };

  return (
    <div className="tp-studio tp-studio-auth-shell" data-studio-theme={studioTheme}>
      <div className="tp-studio-auth-card">
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "6px" }}>
          <button
            type="button"
            className="tp-theme-toggle-btn"
            onClick={toggleStudioTheme}
            aria-label={studioTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {studioTheme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
            <span>{studioTheme === "dark" ? "Light Mode" : "Dark Mode"}</span>
          </button>
        </div>
        {renderStatusCard()}
        {installPromptEvent && (
          <div style={{ marginTop: "14px" }}>
            <button
              type="button"
              className="tp-btn"
              style={{ width: "100%" }}
              onClick={async () => {
                try {
                  installPromptEvent.prompt();
                  await installPromptEvent.userChoice;
                } finally {
                  setInstallPromptEvent(null);
                }
              }}
            >
              <Smartphone size={14} />
              Install Studio App on Phone
            </button>
          </div>
        )}
        <div style={{ marginTop: "20px" }}>
          <Link to="/" className="tp-btn tp-btn-ghost" style={{ fontSize: "12.5px" }}>
            ← Return to Public Website
          </Link>
        </div>
      </div>
    </div>
  );
}
