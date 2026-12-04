import DOMPurify from "dompurify";
import { api } from "../api";
import { heroMatches, heroSearchTerm } from "../heroes";
import type { Category, ModDetail, ModFile, ModProvider, ModSummary, SearchParams } from "./types";
import { metaFor } from "./types";

const GAME_ID = 21533;
const PER_PAGE = 24;

interface GbImage {
  _sBaseUrl: string;
  _sFile: string;
  _sFile530?: string;
  _sFile220?: string;
}

interface GbRecord {
  _idRow: number;
  _sName: string;
  _sProfileUrl: string;
  _tsDateAdded: number;
  _tsDateModified: number;
  _tsDateUpdated?: number;
  _aPreviewMedia?: { _aImages?: GbImage[] };
  _aSubmitter?: { _sName: string };
  _aRootCategory?: { _sName: string };
  _aSubCategory?: { _sName: string };
  _aCategory?: { _sName: string };
  _sVersion?: string;
  _sInitialVisibility?: string;
  _bHasContentRatings?: boolean;
  _bIsNsfw?: boolean;
  _nLikeCount?: number;
  _nViewCount?: number;
  _nDownloadCount?: number;
}

const img = (i: GbImage, size: "220" | "530" | "full") =>
  `${i._sBaseUrl}/${size === "full" ? i._sFile : (size === "530" ? i._sFile530 : i._sFile220) ?? i._sFile}`;

function toSummary(r: GbRecord): ModSummary {
  const first = r._aPreviewMedia?._aImages?.[0];
  return {
    source: "gamebanana",
    id: r._idRow,
    name: r._sName,
    author: r._aSubmitter?._sName ?? "",
    summary: "",
    thumbnail: first ? img(first, "530") : undefined,
    category: r._aSubCategory?._sName ?? r._aCategory?._sName ?? r._aRootCategory?._sName ?? "",
    likes: r._nLikeCount ?? 0,
    views: r._nViewCount ?? 0,
    downloads: r._nDownloadCount,
    updatedAt: (r._tsDateUpdated || r._tsDateModified || r._tsDateAdded) * 1000,
    createdAt: r._tsDateAdded * 1000,
    // GameBanana hides rated content by default; treat that as adult.
    adult: Boolean(r._bIsNsfw || r._sInitialVisibility === "hide"),
    url: r._sProfileUrl || `https://gamebanana.com/mods/${r._idRow}`,
  };
}

interface CatalogueRow {
  summary: ModSummary;
  root: string;
  sub: string;
}

let catalogue: { at: number; rows: Promise<CatalogueRow[]> } | null = null;

/** Every Rivals mod on GameBanana, refreshed every 10 minutes. */
function gbCatalogue(): Promise<CatalogueRow[]> {
  if (!catalogue || Date.now() - catalogue.at > 10 * 60_000) {
    const rows = (async () => {
      const out: CatalogueRow[] = [];
      for (let page = 1; page <= 40; page++) {
        const d = await api.gamebananaGet<{ _aRecords: GbRecord[]; _aMetadata: { _bIsComplete: boolean } }>("Mod/Index", {
          _nPage: page,
          _nPerpage: 50,
          _sSort: "Generic_Newest",
          "_aFilters[Generic_Game]": GAME_ID,
        });
        for (const r of d._aRecords ?? []) out.push({ summary: toSummary(r), root: r._aRootCategory?._sName ?? "", sub: r._aSubCategory?._sName ?? "" });
        if (d._aMetadata?._bIsComplete || (d._aRecords ?? []).length < 50) break;
      }
      return out;
    })();
    rows.catch(() => (catalogue = null));
    catalogue = { at: Date.now(), rows };
  }
  return catalogue.rows;
}

let catCache: Promise<Category[]> | null = null;

/** Root categories plus their subcategories (one per hero), including empty ones. */
function gbCategories(): Promise<Category[]> {
  catCache ??= (async (): Promise<Category[]> => {
    const roots = await api.gamebananaGet<{ _idRow: number; _sName: string; _nItemCount: number; _nCategoryCount: number }[]>(
      "Mod/Categories",
      { _idGameRow: GAME_ID, _sSort: "a_to_z", _bShowEmpty: true },
    );
    const out: Category[] = [];
    for (const r of roots) {
      out.push({ id: String(r._idRow), name: r._sName, count: r._nItemCount });
      if (r._nCategoryCount > 0) {
        const subs = await api.gamebananaGet<{ _idRow: number; _sName: string; _nItemCount: number }[]>("Mod/Categories", {
          _idCategoryRow: r._idRow,
          _sSort: "a_to_z",
          _bShowEmpty: true,
        });
        for (const s of subs) out.push({ id: String(s._idRow), name: `${r._sName} › ${s._sName}`, count: s._nItemCount });
      }
    }
    return out;
  })().catch((e) => {
    catCache = null;
    throw e;
  });
  return catCache;
}

export const gamebanana: ModProvider = {
  id: "gamebanana",
  name: "GameBanana",
  blurb: "No account or API key needed, and every install is one click.",
  sorts: [
    { id: "likes", label: "Most liked" },
    { id: "views", label: "Most viewed" },
    { id: "updated", label: "Recently updated" },
    { id: "newest", label: "Newest" },
    { id: "name", label: "Name (A–Z)" },
  ],
  supports: { downloads: false, tags: false, size: false },

  categories: () => gbCategories(),

  async search(p: SearchParams) {
    // GameBanana's Rivals catalogue is small (a few hundred mods) and its API
    // can't filter by date, author or likes, so load it all once and filter here.
    const all = await gbCatalogue();
    const cats = await gbCategories();
    const catName = (id: string) => cats.find((c) => c.id === id)?.name.split(" › ").pop() ?? "";
    const q = p.query.trim().toLowerCase();
    const f = p.filters;
    const since = f.withinDays > 0 ? Date.now() - f.withinDays * 86400_000 : 0;
    const heroCat = p.hero ? cats.find((c) => heroMatches(p.hero, c.name.split(" › ").pop() ?? "")) : undefined;
    const heroTerm = p.hero ? heroSearchTerm(p.hero).toLowerCase() : "";

    let rows = all.filter((r) => {
      const m = r.summary;
      if (!p.showAdult && m.adult) return false;
      if (q && !m.name.toLowerCase().includes(q) && !m.author.toLowerCase().includes(q)) return false;
      if (p.category) {
        const want = catName(p.category);
        if (r.root !== want && r.sub !== want) return false;
      }
      if (p.hero && !(heroCat && r.sub === heroCat.name.split(" › ").pop()) && !m.name.toLowerCase().includes(heroTerm)) return false;
      if (since && (f.dateField === "created" ? (m.createdAt ?? 0) : m.updatedAt) < since) return false;
      if (f.minLikes > 0 && m.likes < f.minLikes) return false;
      if (f.author.trim() && !m.author.toLowerCase().includes(f.author.trim().toLowerCase())) return false;
      return true;
    });
    const key: Record<string, (a: ModSummary, b: ModSummary) => number> = {
      likes: (a, b) => b.likes - a.likes,
      views: (a, b) => (b.views ?? 0) - (a.views ?? 0),
      updated: (a, b) => b.updatedAt - a.updatedAt,
      newest: (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0),
      name: (a, b) => a.name.localeCompare(b.name),
    };
    rows = [...rows].sort((a, b) => (key[p.sort] ?? key.likes)(a.summary, b.summary));
    const start = (p.page - 1) * PER_PAGE;
    return { items: rows.slice(start, start + PER_PAGE).map((r) => r.summary), total: rows.length, perPage: PER_PAGE };
  },

  async details(id: number): Promise<ModDetail> {
    const r = await api.gamebananaGet<
      GbRecord & {
        _sText?: string;
        _sDescription?: string;
        _aFiles?: { _idRow: number; _sFile: string; _nFilesize: number; _tsDateAdded: number; _sDescription?: string; _sVersion?: string; _bIsArchived?: boolean }[];
      }
    >(`Mod/${id}/ProfilePage`, {});
    const files: ModFile[] = (r._aFiles ?? [])
      .map((f, i) => ({
        id: f._idRow,
        name: f._sFile,
        version: f._sVersion ?? r._sVersion ?? "",
        size: f._nFilesize,
        description: f._sDescription ?? "",
        uploadedAt: f._tsDateAdded * 1000,
        primary: i === 0,
        archived: Boolean(f._bIsArchived),
      }))
      .sort((a, b) => b.uploadedAt - a.uploadedAt);
    const s = toSummary(r);
    return {
      ...s,
      summary: r._sDescription ?? "",
      descriptionHtml: DOMPurify.sanitize(r._sText ?? ""),
      images: (r._aPreviewMedia?._aImages ?? []).map((i) => img(i, "full")),
      files,
    };
  },

  async install(mod, file) {
    await api.installFromGamebanana(mod.id, file.id, metaFor(mod, file));
    return "queued";
  },
};
