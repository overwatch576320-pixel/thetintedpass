import * as THREE from "three";

/**
 * Generates crisp 2x retina CanvasTextures for each page of the physical book:
 * - Page 0: Front Cover Exterior (original brightness artwork + foil titles)
 * - Page 1: Inside Front Cover (Paste-down archival endpaper)
 * - Pages 2..N: Content Folios (fine art artwork + captions + page numbering)
 * - Page Last-1: Inside Back Cover (Finis endpaper)
 * - Page Last: Back Cover Exterior (archival bookcloth + atelier imprint)
 */
export function generateReferenceTextures(book, pageWidth = 280, pageHeight = 396) {
  const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 2 : 2);
  const w = Math.round(pageWidth * dpr);
  const h = Math.round(pageHeight * dpr);

  const pages = book.pages && book.pages.length > 0 ? [...book.pages] : [];
  while (pages.length < 6) {
    const idx = pages.length + 1;
    pages.push({ id: `p${idx}`, pageNumber: idx, title: `Archival Folio ${idx}`, isBlank: true });
  }
  if (pages.length % 2 !== 0) {
    const idx = pages.length + 1;
    pages.push({ id: `p${idx}`, pageNumber: idx, title: `Archival Folio ${idx}`, isBlank: true });
  }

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

  // 1. Front Cover Exterior (Full brightness, zero artificial darkening)
  const coverExt = makeTexture((ctx, pw, ph) => {
    ctx.fillStyle = book.coverColor || "#1b3358";
    ctx.fillRect(0, 0, pw, ph);

    if (book.image) {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        ctx.drawImage(img, 0, 0, pw, ph);
        // Spine groove highlight on the left
        const groove = ctx.createLinearGradient(0, 0, 18, 0);
        groove.addColorStop(0, "rgba(0, 0, 0, 0.35)");
        groove.addColorStop(0.3, "rgba(0, 0, 0, 0.08)");
        groove.addColorStop(0.6, "rgba(255, 255, 255, 0.06)");
        groove.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = groove;
        ctx.fillRect(0, 0, 18, ph);

        coverExt.texture.needsUpdate = true;
      };
      img.src = book.image;
    }
  });
  textureList.push(coverExt.texture);

  // 2. Front Cover Interior (Inside Front Cover Paste-down Endpaper)
  const coverInt = makeTexture((ctx, pw, ph) => {
    ctx.fillStyle = "#fbf8f0";
    ctx.fillRect(0, 0, pw, ph);

    // Archival paper grain dots
    ctx.fillStyle = "rgba(0, 0, 0, 0.02)";
    for (let x = 8; x < pw; x += 16) {
      for (let y = 8; y < ph; y += 16) {
        ctx.fillRect(x, y, 1, 1);
      }
    }

    // Border
    ctx.strokeStyle = "rgba(0, 0, 0, 0.08)";
    ctx.lineWidth = 1;
    ctx.strokeRect(16, 16, pw - 32, ph - 32);

    ctx.fillStyle = "#8c8375";
    ctx.font = "9px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.letterSpacing = "2px";
    ctx.fillText("EXPEDITION JOURNAL · PLEIN AIR", 26, 42);

    ctx.fillStyle = "#1c1815";
    ctx.font = "bold 18px Georgia, serif";
    ctx.fillText(book.endpaperTitle || "Ladakh Atelier", 26, 74);

    ctx.fillStyle = "#5c5448";
    ctx.font = "italic 11px Georgia, serif";
    const sub = book.subtitle || "Mineral Pigment & Graphite Studies in the Trans-Himalayas.";
    ctx.fillText(sub, 26, 102);

    ctx.fillStyle = "#a89f91";
    ctx.font = "9px monospace";
    ctx.fillText("ARCHIVAL COTTON", 26, ph - 28);
    ctx.fillText("FOLIO NO. 1", pw - 90, ph - 28);
  });
  textureList.push(coverInt.texture);

  // 3. Content Pages
  pages.forEach((p, idx) => {
    const pageNum = idx + 1;
    const pageItem = makeTexture((ctx, pw, ph) => {
      ctx.fillStyle = "#fbf8f0";
      ctx.fillRect(0, 0, pw, ph);

      // Fine art paper background
      ctx.fillStyle = "rgba(0, 0, 0, 0.015)";
      for (let x = 8; x < pw; x += 16) {
        for (let y = 8; y < ph; y += 16) {
          ctx.fillRect(x, y, 1, 1);
        }
      }

      if (p.isBlank || !p.image) {
        // Blank Folio
        ctx.fillStyle = "#a09787";
        ctx.font = "italic 11px Georgia, serif";
        ctx.textAlign = "center";
        ctx.fillText(p.title || "Archival Rag Folio", pw / 2, ph / 2);
        ctx.font = "9px monospace";
        ctx.textAlign = "right";
        ctx.fillText(`§ ${pageNum}`, pw - 24, ph - 24);
      } else {
        // Image artwork
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          ctx.fillStyle = "#fbf8f0";
          ctx.fillRect(0, 0, pw, ph);

          const pad = 14;
          const artH = ph - 54;
          const artW = pw - pad * 2;
          ctx.drawImage(img, pad, pad, artW, artH);

          // Subtle caption bar
          ctx.fillStyle = "#1c1815";
          ctx.font = "11px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
          ctx.textAlign = "left";
          ctx.fillText(p.title || `Folio § ${pageNum}`, pad, ph - 16);

          ctx.fillStyle = "#8c8375";
          ctx.font = "9px monospace";
          ctx.textAlign = "right";
          ctx.fillText(`§ ${pageNum}`, pw - pad, ph - 16);

          pageItem.texture.needsUpdate = true;
        };
        img.src = p.image;
      }
    });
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
