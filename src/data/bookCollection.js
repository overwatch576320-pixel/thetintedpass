import { IMAGEKIT_FOLDERS } from "../config/imagekit.js";

/**
 * Page data shape supported by every book in `bookCollection`:
 * {
 *   id: string,           // Unique page ID (e.g., "abp-001")
 *   order: number,        // Explicit numeric page order (1, 2, 3, ...)
 *   imageUrl: string,     // Full ImageKit URL for uploaded page artwork (e.g., ".../pages/page-001-description.jpg")
 *   caption?: string,     // Optional caption or descriptive note
 *   text?: string,        // Optional long-form text
 *   layout?: string,      // Optional layout preset
 *   contentType?: string, // Optional content type (e.g., "artwork", "photo", "notes")
 *   isBlank?: boolean,    // Optional blank cotton folio flag
 * }
 *
 * Note: Primary covers point to the exact uploaded ImageKit URLs, with the
 * existing verified local `/editorial/cover-*.jpg` paths preserved as fallbacks.
 */
export const bookCollection = [
  {
    id: "artist-behind-the-pass",
    title: "The Artist Behind the Pass",
    assetFolder: IMAGEKIT_FOLDERS.books.artistBehindThePass,
    categories: ["Personal introduction", "Artist biography", "Sketches and personal artwork"],
    cover: "https://ik.imagekit.io/thetintedpass/thetintedpass/books/01-artist-behind-the-pass/cover?updatedAt=1796652498060",
    fallbackCover: "/editorial/cover-the-artist-behind-the-pass.jpg",
    coverColor: "#54524d",
    edgeColor: "#2d2c28",
    pages: [],
  },
  {
    id: "the-journeys",
    title: "The Journeys",
    assetFolder: IMAGEKIT_FOLDERS.books.theJourneys,
    categories: ["Travel experiences", "Expedition itineraries", "Journey documentation"],
    cover: "https://ik.imagekit.io/thetintedpass/thetintedpass/books/02-the-journeys/cover?updatedAt=1796652517838",
    fallbackCover: "/editorial/cover-the-journeys.jpg",
    coverColor: "#142621",
    edgeColor: "#091411",
    pages: [],
  },
  {
    id: "the-living-atlas",
    title: "The Living Atlas",
    assetFolder: IMAGEKIT_FOLDERS.books.theLivingAtlas,
    categories: ["Himalayan geography", "Culture and heritage", "Landscapes and regional documentation"],
    cover: "https://ik.imagekit.io/thetintedpass/thetintedpass/books/03-the-living-atlas/cover?updatedAt=1796652541379",
    fallbackCover: "/editorial/cover-the-living-atlas.jpg",
    coverColor: "#7a1c14",
    edgeColor: "#420d09",
    pages: [],
  },
  {
    id: "artists-fieldwork",
    title: "The Artist's Fieldwork",
    assetFolder: IMAGEKIT_FOLDERS.books.artistsFieldwork,
    categories: ["Art and drawing", "Pigments and materials", "Creative processes and experiments"],
    cover: "https://ik.imagekit.io/thetintedpass/thetintedpass/books/04-artists-fieldwork/cover?updatedAt=1796652440852",
    fallbackCover: "/editorial/cover-the-artists-fieldwork.jpg",
    coverColor: "#1e2c3a",
    edgeColor: "#0e1720",
    pages: [],
  },
  {
    id: "field-notes-and-stories",
    title: "Field Notes & Stories",
    assetFolder: IMAGEKIT_FOLDERS.books.fieldNotesAndStories,
    categories: ["Photography", "Diaries", "Stories from the field"],
    cover: "https://ik.imagekit.io/thetintedpass/thetintedpass/books/05-field-notes-and-stories/cover?updatedAt=1796652581751",
    fallbackCover: "/editorial/cover-field-notes-and-stories.jpg",
    coverColor: "#261d17",
    edgeColor: "#140f0b",
    pages: [],
  },
];

/**
 * Preserves the exact visual homepage coverflow slide ordering:
 * Center: The Artist Behind the Pass (01)
 * Right 1: The Living Atlas (02)
 * Right 2: The Journeys (03)
 * Left 2: The Artist's Fieldwork (04)
 * Left 1: Field Notes & Stories (05)
 */
const HOMEPAGE_DISPLAY_ORDER = [
  "artist-behind-the-pass",
  "the-living-atlas",
  "the-journeys",
  "artists-fieldwork",
  "field-notes-and-stories",
];

const booksById = new Map(bookCollection.map((book) => [book.id, book]));

export const homepageBookSlides = HOMEPAGE_DISPLAY_ORDER.map((id) => booksById.get(id)).filter(Boolean);
