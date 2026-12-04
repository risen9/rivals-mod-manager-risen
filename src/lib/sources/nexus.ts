import { openUrl } from "@tauri-apps/plugin-opener";
import { api } from "../api";
import { bbcodeToHtml } from "../markup";
import type { Category, ModDetail, ModFile, ModProvider, ModSummary, SearchParams } from "./types";

const DOMAIN = "marvelrivals";
const GAME_ID = "7106";
const PER_PAGE = 24;

interface NexusNode {
  modId: number;
  name: string;
  summary: string;
  author: string;
  thumbnailUrl?: string;
  pictureUrl?: string;
  downloads: number;
  endorsements: number;
  updatedAt: string;
  adultContent: boolean;
  modCategory?: { name: string };
}

const NODE_FIELDS = "modId name summary author thumbnailUrl pictureUrl downloads endorsements updatedAt adultContent modCategory { name }";

function toSummary(n: NexusNode): ModSummary {
  return {
    source: "nexus",
    id: n.modId,
    name: n.name,
    author: n.author,
    summary: n.summary ?? "",
    thumbnail: n.thumbnailUrl ?? n.pictureUrl,
    category: n.modCategory?.name ?? "",
    likes: n.endorsements,
    downloads: n.downloads,
    updatedAt: Date.parse(n.updatedAt),
    adult: n.adultContent,
    url: `https://www.nexusmods.com/${DOMAIN}/mods/${n.modId}`,
  };
}

const eq = (value: unknown) => [{ value, op: "EQUALS" }];

export const nexus: ModProvider = {
  id: "nexus",
  name: "Nexus Mods",
  blurb: "Largest catalogue. One-click installs need Premium; free accounts click “Slow download” on the site and the app takes it from there.",
  sorts: [
    { id: "endorsements", label: "Most endorsed" },
    { id: "downloads", label: "Most downloaded" },
    { id: "updatedAt", label: "Recently updated" },
    { id: "createdAt", label: "Newest" },
    { id: "relevance", label: "Best match" },
  ],

  async categories(): Promise<Category[]> {
    const d = await api.nexusGraphql<{ mods: { facetsData: { categoryName: Record<string, number> } } }>(
      `query($filter: ModsFilter, $facets: ModsFacet) { mods(filter: $filter, facets: $facets, count: 0) { facetsData } }`,
      { filter: { gameDomainName: eq(DOMAIN) }, facets: { categoryName: [] } },
    );
    return Object.entries(d.mods.facetsData.categoryName ?? {})
      .map(([name, count]) => ({ id: name, name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },

  async search(p: SearchParams) {
    const filter: Record<string, unknown> = { gameDomainName: eq(DOMAIN) };
    if (!p.showAdult) filter.adultContent = eq(false);
    if (p.category) filter.categoryName = eq(p.category);
    if (p.query.trim()) filter.name = [{ value: p.query.trim(), op: "WILDCARD" }];
    const sortKey = p.sort === "relevance" && !p.query.trim() ? "endorsements" : p.sort;
    const d = await api.nexusGraphql<{ mods: { totalCount: number; nodes: NexusNode[] } }>(
      `query($filter: ModsFilter, $sort: [ModsSort!], $offset: Int, $count: Int) {
        mods(filter: $filter, sort: $sort, offset: $offset, count: $count) { totalCount nodes { ${NODE_FIELDS} } }
      }`,
      { filter, sort: [{ [sortKey]: { direction: "DESC" } }], offset: (p.page - 1) * PER_PAGE, count: PER_PAGE },
    );
    return { items: d.mods.nodes.map(toSummary), total: d.mods.totalCount, perPage: PER_PAGE };
  },

  async details(id: number): Promise<ModDetail> {
    const d = await api.nexusGraphql<{
      mod: NexusNode & { description: string };
      modFiles: { fileId: number; name: string; version: string; category: string; sizeInBytes: string; date: number; description: string; primary: number }[];
    }>(
      `query($m: ID!, $g: ID!) {
        mod(modId: $m, gameId: $g) { ${NODE_FIELDS} description }
        modFiles(modId: $m, gameId: $g) { fileId name version category sizeInBytes date description primary }
      }`,
      { m: String(id), g: GAME_ID },
    );
    const files: ModFile[] = d.modFiles
      .filter((f) => f.category !== "DELETED")
      .map((f) => ({
        id: f.fileId,
        name: f.name,
        version: f.version,
        size: Number(f.sizeInBytes) || 0,
        description: f.description ?? "",
        uploadedAt: f.date * 1000,
        primary: f.primary === 1 || f.category === "MAIN",
        archived: f.category === "ARCHIVED" || f.category === "OLD_VERSION",
      }))
      .sort((a, b) => Number(b.primary) - Number(a.primary) || b.uploadedAt - a.uploadedAt);
    const s = toSummary(d.mod);
    return {
      ...s,
      descriptionHtml: bbcodeToHtml(d.mod.description ?? ""),
      images: [d.mod.pictureUrl].filter(Boolean) as string[],
      files,
    };
  },

  async install(mod, file) {
    const settings = await api.getSettings();
    if (settings.nexusUser?.isPremium) {
      await api.installFromNexus({ game: DOMAIN, modId: mod.id, fileId: file.id });
      return "queued";
    }
    // Free accounts: Nexus only hands out downloads through the website. The
    // "Slow download" button there opens an nxm:// link, which comes back to us.
    await openUrl(`https://www.nexusmods.com/${DOMAIN}/mods/${mod.id}?tab=files&file_id=${file.id}&nmm=1`);
    return "browser";
  },
};
