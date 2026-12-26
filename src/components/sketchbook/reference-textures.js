import * as THREE from "three";
import {
  DESKTOP_COVER_IMAGE_WIDTH,
  MOBILE_COVER_IMAGE_WIDTH,
  getCachedDecodedImage,
  getOptimizedImageUrl,
  getResponsiveBookCoverUrl,
  loadDecodedImage,
  sortBookPages,
} from "../../config/imagekit";

function drawCoverBitmap(ctx, pw, ph, img) {
  ctx.drawImage(img, 0, 0, pw, ph);
  // Spine groove highlight on the left
  const groove = ctx.createLinearGradient(0, 0, 18, 0);
  groove.addColorStop(0, "rgba(0, 0, 0, 0.35)");
  groove.addColorStop(0.3, "rgba(0, 0, 0, 0.08)");
  groove.addColorStop(0.6, "rgba(255, 255, 255, 0.06)");
  groove.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = groove;
  ctx.fillRect(0, 0, 18, ph);
}

/**
 * Draws the subtle archival cotton rag paper grain onto a page canvas.
 */
function paintArchivalPaperBase(ctx, pw, ph, dotAlpha = 0.015) {
  ctx.fillStyle = "#fbf8f0";
  ctx.fillRect(0, 0, pw, ph);

  ctx.fillStyle = `rgba(0, 0, 0, ${dotAlpha})`;
  for (let x = 8; x < pw; x += 16) {
    for (let y = 8; y < ph; y += 16) {
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

export function isSketchbookPageFullBleed(page) {
  if (!page) return false;
  const pageType = page.template || page.pageType || "full_artwork";
  return page.fullBleed !== undefined ? Boolean(page.fullBleed) : pageType === "full_artwork";
}

export function buildPaddedSketchbookPages(rawPages) {
  const pages = sortBookPages(rawPages);
  while (pages.length < 6) {
    const idx = pages.length + 1;
    pages.push({ id: `blank-${idx}`, order: idx, pageNumber: idx, isBlank: true });
  }
  if (pages.length % 2 !== 0) {
    const idx = pages.length + 1;
    pages.push({ id: `blank-${idx}`, order: idx, pageNumber: idx, isBlank: true });
  }
  return pages;
}

/**
 * Generates crisp 2x retina CanvasTextures for each page of the physical book:
 * - Page 0: Front Cover Exterior (original brightness artwork + foil titles)
 * - Page 1: Inside Front Cover (Paste-down archival endpaper)
 * - Pages 2..N: Content Folios (explicitly ordered pages, or clean blank cotton paper when empty)
 * - Page Last-1: Inside Back Cover (Finis endpaper)
 * - Page Last: Back Cover Exterior (archival bookcloth + atelier imprint)
 */
export function generateReferenceTextures(book, pageWidth = 280, pageHeight = 396, options = {}) {
  const isMobile =
    options.isMobile ??
    (typeof window !== "undefined" ? window.innerWidth <= 768 : pageWidth <= 220);
  const onTextureUpdate =
    typeof options.onTextureUpdate === "function" ? options.onTextureUpdate : null;
  const targetImageWidth = isMobile ? MOBILE_COVER_IMAGE_WIDTH : DESKTOP_COVER_IMAGE_WIDTH;
  const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 2 : 2);
  const w = Math.round(pageWidth * dpr);
  const h = Math.round(pageHeight * dpr);

  // Follow explicit numeric order (`order` / `pageNumber`) and pad blank sheets for 2-page spreads
  const pages = buildPaddedSketchbookPages(book.pages);

  const textureList = [];

  function makeTexture(drawFn) {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    drawFn(ctx, pageWidth, pageHeight, canvas);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    return { texture, canvas, ctx };
  }

  // 1. Front Cover Exterior (Reuse carousel-decoded cover bitmap when available; resized via ImageKit)
  const coverSrc = getResponsiveBookCoverUrl(book, isMobile);
  const fallbackCoverSrc = book.fallbackCover || null;
  const cachedCoverImg =
    getCachedDecodedImage(coverSrc) ||
    (fallbackCoverSrc ? getCachedDecodedImage(fallbackCoverSrc) : null);

  const coverExt = makeTexture((ctx, pw, ph) => {
    ctx.fillStyle = book.coverColor || "#1b3358";
    ctx.fillRect(0, 0, pw, ph);

    if (cachedCoverImg) {
      drawCoverBitmap(ctx, pw, ph, cachedCoverImg);
    }
  });

  if (!cachedCoverImg && (coverSrc || fallbackCoverSrc)) {
    loadDecodedImage(coverSrc, fallbackCoverSrc).then((img) => {
      if (!img) return;
      drawCoverBitmap(coverExt.ctx, pageWidth, pageHeight, img);
      coverExt.texture.needsUpdate = true;
      if (onTextureUpdate) onTextureUpdate();
    });
  }
  textureList.push(coverExt.texture);

  // 2. Front Cover Interior (Inside Front Cover Paste-down Endpaper)
  const coverInt = makeTexture((ctx, pw, ph) => {
    paintArchivalPaperBase(ctx, pw, ph, 0.02);

    // Border
    ctx.strokeStyle = "rgba(0, 0, 0, 0.08)";
    ctx.lineWidth = 1;
    ctx.strokeRect(16, 16, pw - 32, ph - 32);

    ctx.fillStyle = "#8c8375";
    ctx.font = pw < 210
      ? "8px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
      : "9px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.textAlign = "left";
    ctx.letterSpacing = pw < 210 ? "0.6px" : "1.5px";
    ctx.fillText("EXPEDITION JOURNAL · PLEIN AIR", 26, 42, pw - 52);
    ctx.letterSpacing = "0px";

    ctx.fillStyle = "#1c1815";
    const titleFontSize = pw < 210 ? 14 : 16;
    ctx.font = `bold ${titleFontSize}px Georgia, serif`;
    const endpaperHeading = book.endpaperTitle || book.title || "The Tinted Pass";
    const maxTitleWidth = pw - 52;
    const words = String(endpaperHeading).split(/\s+/);
    const lines = [];
    let currentLine = "";
    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxTitleWidth || !currentLine) {
        currentLine = candidate;
      } else {
        lines.push(currentLine);
        currentLine = word;
      }
    }
    if (currentLine) lines.push(currentLine);
    lines.forEach((line, i) => {
      ctx.fillText(line, 26, 72 + i * (titleFontSize + 5));
    });

    if (book.subtitle) {
      ctx.fillStyle = "#5c5448";
      ctx.font = "italic 11px Georgia, serif";
      ctx.fillText(book.subtitle, 26, 72 + lines.length * (titleFontSize + 5) + 10, maxTitleWidth);
    }

    ctx.fillStyle = "#a89f91";
    ctx.font = pw < 210 ? "8px monospace" : "9px monospace";
    ctx.textAlign = "left";
    ctx.fillText("ARCHIVAL COTTON", 26, ph - 28);
    ctx.textAlign = "right";
    ctx.fillText("FOLIO NO. 1", pw - 26, ph - 28);
    ctx.textAlign = "left";
  });
  textureList.push(coverInt.texture);

  // 3. Content Pages
  pages.forEach((p, idx) => {
    const pageNum = p.order ?? p.pageNumber ?? idx + 1;
    const rawPageImage = p.imageUrl || p.image;
    const pageSrc =
      !p.isBlank && rawPageImage
        ? getOptimizedImageUrl(rawPageImage, targetImageWidth, { transform: true, quality: 84 })
        : null;
    const isFullBleed = isSketchbookPageFullBleed(p);
    const captionText = p.caption || p.text || p.title || "";
    const cachedPageImg = pageSrc ? getCachedDecodedImage(pageSrc) : null;

    const drawLoadedPage = (ctx, pw, ph, img) => {
      if (isFullBleed) {
        const imgW = img.naturalWidth || img.width || pw;
        const imgH = img.naturalHeight || img.height || ph;
        const scale = Math.max(pw / imgW, ph / imgH);
        const drawW = imgW * scale;
        const drawH = imgH * scale;
        const drawX = (pw - drawW) / 2;
        const drawY = (ph - drawH) / 2;

        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, pw, ph);
        ctx.clip();
        ctx.drawImage(img, drawX, drawY, drawW, drawH);
        ctx.restore();
        return;
      }

      paintArchivalPaperBase(ctx, pw, ph, 0.015);

      const pad = 14;
      const artH = ph - 54;
      const artW = pw - pad * 2;
      ctx.drawImage(img, pad, pad, artW, artH);

      if (captionText) {
        ctx.fillStyle = "#1c1815";
        ctx.font = "11px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
        ctx.textAlign = "left";
        ctx.fillText(captionText, pad, ph - 16);
      }

      ctx.fillStyle = "#8c8375";
      ctx.font = "9px monospace";
      ctx.textAlign = "right";
      ctx.fillText(`§ ${pageNum}`, pw - pad, ph - 16);
    };

    const pageItem = makeTexture((ctx, pw, ph) => {
      paintArchivalPaperBase(ctx, pw, ph, 0.015);

      if (!pageSrc) {
        // Intentional blank archival cotton rag page
        if (captionText) {
          ctx.fillStyle = "#a09787";
          ctx.font = "italic 11px Georgia, serif";
          ctx.textAlign = "center";
          ctx.fillText(captionText, pw / 2, ph / 2);
        }
        ctx.fillStyle = "#a09787";
        ctx.font = "9px monospace";
        ctx.textAlign = "right";
        ctx.fillText(`§ ${pageNum}`, pw - 24, ph - 24);
      } else if (cachedPageImg) {
        drawLoadedPage(ctx, pw, ph, cachedPageImg);
      }
    });

    if (pageSrc && !cachedPageImg) {
      loadDecodedImage(pageSrc, null).then((img) => {
        if (!img) return;
        drawLoadedPage(pageItem.ctx, pageWidth, pageHeight, img);
        pageItem.texture.needsUpdate = true;
        if (onTextureUpdate) onTextureUpdate();
      });
    }
    textureList.push(pageItem.texture);
  });

  // 4. Back Cover Interior (Finis Endpaper)
  const backInt = makeTexture((ctx, pw, ph) => {
    ctx.fillStyle = "#fbf8f0";
    ctx.fillRect(0, 0, pw, ph);

    ctx.strokeStyle = "rgba(0, 0, 0, 0.08)";
    ctx.lineWidth = 1;
    ctx.strokeRect(16, 16, pw - 32, ph - 32);

    ctx.fillStyle = "#7c7263";
    ctx.font = "italic 14px Georgia, serif";
    ctx.textAlign = "center";
    ctx.fillText("FINIS", pw / 2, ph / 2 - 10);
    ctx.font = "9px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.letterSpacing = "2px";
    ctx.fillText("LADAKH EXPEDITION ATELIER", pw / 2, ph / 2 + 16);
  });
  textureList.push(backInt.texture);

  // 5. Back Cover Exterior
  const backExt = makeTexture((ctx, pw, ph) => {
    ctx.fillStyle = book.coverColor || "#1b3358";
    ctx.fillRect(0, 0, pw, ph);

    ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(pw / 2, ph / 2 - 12, 22, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = "rgba(255, 255, 255, 0.4)";
    ctx.font = "16px Georgia, serif";
    ctx.textAlign = "center";
    ctx.fillText("TP", pw / 2, ph / 2 - 6);

    ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
    ctx.font = "8px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.letterSpacing = "2px";
    ctx.fillText("THE TINTED PASS · ARCHIVAL ATELIER", pw / 2, ph / 2 + 28);
  });
  textureList.push(backExt.texture);

  return textureList;
}
