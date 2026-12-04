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
    // GameBanana hides rated content by default; treat that as adult.
    adult: Boolean(r._bIsNsfw || r._sInitialVisibility === "hide"),
    url: r._sProfileUrl || `https://gamebanana.com/mods/${r._idRow}`,
  };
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
    { id: "Generic_MostLiked", label: "Most liked" },
    { id: "Generic_MostDownloaded", label: "Most downloaded" },
    { id: "Generic_LatestUpdated", label: "Recently updated" },
    { id: "Generic_Newest", label: "Newest" },
    { id: "Generic_MostViewed", label: "Most viewed" },
  ],

  categories: () => gbCategories(),

  async search(p: SearchParams) {
    let records: GbRecord[];
    let total: number;
    // Hero filter: use the hero's subcategory, or a name search if it has none.
    let category = p.category;
    let query = p.query.trim();
    if (p.hero) {
      const cat = (await gbCategories()).find((c) => heroMatches(p.hero, c.name.split(" › ").pop() ?? ""));
      // The search endpoint ignores categories, so a text search adds the hero's name instead.
      if (cat && !query) category = cat.id;
      else query = [query, heroSearchTerm(p.hero)].filter(Boolean).join(" ");
    }
    if (query) {
      // The search endpoint ignores sort/category, so filter what comes back.
      const d = await api.gamebananaGet<{ _aRecords: GbRecord[]; _aMetadata: { _nRecordCount: number } }>("Util/Search/Results", {
        _sModelName: "Mod",
        _sOrder: "best_match",
        _idGameRow: GAME_ID,
        _sSearchString: query,
        _nPage: p.page,
      });
      records = d._aRecords ?? [];
      total = d._aMetadata?._nRecordCount ?? records.length;
    } else {
      const q: Record<string, string | number> = { _nPage: p.page, _nPerpage: PER_PAGE, _sSort: p.sort };
      if (category) q["_aFilters[Generic_Category]"] = category;
      else q["_aFilters[Generic_Game]"] = GAME_ID;
      const d = await api.gamebananaGet<{ _aRecords: GbRecord[]; _aMetadata: { _nRecordCount: number } }>("Mod/Index", q);
      records = d._aRecords ?? [];
      total = d._aMetadata?._nRecordCount ?? records.length;
    }
    let items = records.map(toSummary);
    if (!p.showAdult) items = items.filter((m) => !m.adult);
    return { items, total, perPage: query ? 15 : PER_PAGE };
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
