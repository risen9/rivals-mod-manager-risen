import { keepPreviousData, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, Download, Eye, Heart, Search, SlidersHorizontal, Store as StoreIcon, X } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { ModDetails } from "../components/ModDetails";
import { Badge, Empty, PageHeader, Spinner } from "../components/ui";
import type { LibraryView, Settings } from "../lib/api";
import { formatCount, timeAgo } from "../lib/api";
import { HEROES } from "../lib/heroes";
import type { Filters, ModSummary } from "../lib/sources";
import { DEFAULT_FILTERS } from "../lib/sources";
import { providerList, providers } from "../lib/sources";
import { errText, useUi } from "../lib/store";

function useDebounced<T>(v: T, ms = 350) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

export function StorePage({ settings, library }: { settings?: Settings; library?: LibraryView }) {
  const { source, setSource } = useUi();
  const provider = providers[source];
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [hero, setHero] = useState("");
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [hideInstalled, setHideInstalled] = useState(false);
  const debFilters = useDebounced(filters);
  const setF = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const activeFilters =
    (filters.withinDays ? 1 : 0) + (filters.minLikes ? 1 : 0) + (filters.minDownloads ? 1 : 0) + (filters.maxSizeMb ? 1 : 0) +
    (filters.author.trim() ? 1 : 0) + (filters.tag ? 1 : 0) + (hideInstalled ? 1 : 0);
  const [sort, setSort] = useState(provider.sorts[0].id);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<ModSummary | null>(null);
  const q = useDebounced(query);

  useEffect(() => {
    setCategory("");
    setFilters((f) => ({ ...f, tag: "", minDownloads: 0, maxSizeMb: 0 }));
    setSort(providers[source].sorts[0].id);
    setPage(1);
  }, [source]);
  useEffect(() => setPage(1), [q, category, hero, sort, debFilters]);
  const tags = useQuery({ queryKey: ["tags", source], queryFn: () => provider.tags?.() ?? Promise.resolve([]), enabled: provider.supports.tags, staleTime: 60 * 60_000 });

  const cats = useQuery({ queryKey: ["categories", source], queryFn: () => provider.categories(), staleTime: 60 * 60_000 });
  const res = useQuery({
    queryKey: ["search", source, q, category, hero, sort, page, settings?.showAdult, debFilters],
    queryFn: () => provider.search({ query: q, category, hero, sort, page, showAdult: !!settings?.showAdult, filters: debFilters }),
    placeholderData: keepPreviousData,
  });

  const installed = useMemo(() => {
    const mods = new Set<string>();
    const files = new Set<string>();
    for (const m of library?.library.mods ?? []) {
      if (!m.source) continue;
      mods.add(`${m.source.provider}:${m.source.modId}`);
      files.add(`${m.source.provider}:${m.source.modId}:${m.source.fileId}`);
    }
    return { mods, files };
  }, [library]);

  const totalPages = res.data ? Math.max(1, Math.ceil(res.data.total / res.data.perPage)) : 1;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Mods Store"
        subtitle={provider.blurb}
        actions={
          <div className="flex rounded-lg border border-line bg-panel p-0.5">
            {providerList.map((p) => (
              <button
                key={p.id}
                onClick={() => setSource(p.id)}
                className={clsx("rounded-md px-3 py-1.5 text-sm", source === p.id ? "bg-accent font-medium text-accent-fg" : "text-muted hover:text-fg")}
              >
                {p.name}
              </button>
            ))}
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-2 px-6 py-3">
        <div className="relative min-w-64 flex-1">
          <Search size={15} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${provider.name}… (try a hero name)`}
            className="w-full rounded-md border border-line bg-panel py-2 pr-3 pl-9 text-sm outline-none focus:border-accent"
          />
        </div>
        <select value={hero} onChange={(e) => setHero(e.target.value)} className="rounded-md border border-line bg-panel px-3 py-2 text-sm outline-none">
          <option value="">All heroes</option>
          {HEROES.map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>
        <select value={category} onChange={(e) => setCategory(e.target.value)} className="rounded-md border border-line bg-panel px-3 py-2 text-sm outline-none">
          <option value="">All categories</option>
          {cats.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.count != null ? ` (${c.count})` : ""}
            </option>
          ))}
        </select>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="rounded-md border border-line bg-panel px-3 py-2 text-sm outline-none disabled:opacity-50"
        >
          {provider.sorts.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <button
          onClick={() => setShowFilters(!showFilters)}
          className={clsx(
            "flex items-center gap-2 rounded-md border px-3 py-2 text-sm",
            showFilters || activeFilters ? "border-accent text-fg" : "border-line bg-panel text-muted hover:text-fg",
          )}
        >
          <SlidersHorizontal size={15} /> Filters
          {activeFilters > 0 && <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold text-accent-fg">{activeFilters}</span>}
        </button>
      </div>
      {showFilters && (
        <div className="mx-6 mb-3 grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3 rounded-lg border border-line bg-panel p-3 text-sm">
          <FilterField label="Date" wide>
            <div className="flex gap-1">
              <select className={sel} value={filters.dateField} onChange={(e) => setF({ dateField: e.target.value as Filters["dateField"] })}>
                <option value="updated">Updated</option>
                <option value="created">Uploaded</option>
              </select>
              <select className={sel} value={filters.withinDays} onChange={(e) => setF({ withinDays: +e.target.value })}>
                <option value={0}>Any time</option>
                <option value={1}>Last 24 hours</option>
                <option value={7}>Last 7 days</option>
                <option value={30}>Last 30 days</option>
                <option value={90}>Last 3 months</option>
                <option value={180}>Last 6 months</option>
                <option value={365}>Last year</option>
              </select>
            </div>
          </FilterField>
          <FilterField label={source === "nexus" ? "Min. endorsements" : "Min. likes"}>
            <select className={sel} value={filters.minLikes} onChange={(e) => setF({ minLikes: +e.target.value })}>
              {[0, 5, 10, 25, 50, 100, 250, 500, 1000].map((n) => (
                <option key={n} value={n}>
                  {n ? `${n}+` : "Any"}
                </option>
              ))}
            </select>
          </FilterField>
          {provider.supports.downloads && (
            <FilterField label="Min. downloads">
              <select className={sel} value={filters.minDownloads} onChange={(e) => setF({ minDownloads: +e.target.value })}>
                {[0, 100, 500, 1000, 5000, 10000, 50000].map((n) => (
                  <option key={n} value={n}>
                    {n ? `${formatCount(n)}+` : "Any"}
                  </option>
                ))}
              </select>
            </FilterField>
          )}
          {provider.supports.size && (
            <FilterField label="Max. size">
              <select className={sel} value={filters.maxSizeMb} onChange={(e) => setF({ maxSizeMb: +e.target.value })}>
                {[0, 10, 50, 100, 250, 500, 1000].map((n) => (
                  <option key={n} value={n}>
                    {n ? (n >= 1000 ? "1 GB" : `${n} MB`) : "Any size"}
                  </option>
                ))}
              </select>
            </FilterField>
          )}
          {provider.supports.tags && (
            <FilterField label="Tag">
              <select className={sel} value={filters.tag} onChange={(e) => setF({ tag: e.target.value })}>
                <option value="">Any tag</option>
                {tags.data?.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </FilterField>
          )}
          <FilterField label="Author">
            <input className={sel} value={filters.author} onChange={(e) => setF({ author: e.target.value })} placeholder="Any author" />
          </FilterField>
          <FilterField label="Installed">
            <label className="flex h-[34px] items-center gap-2 text-muted">
              <input type="checkbox" checked={hideInstalled} onChange={(e) => setHideInstalled(e.target.checked)} /> Hide mods I have
            </label>
          </FilterField>
          <div className="flex items-end">
            <button
              disabled={!activeFilters}
              onClick={() => {
                setFilters(DEFAULT_FILTERS);
                setHideInstalled(false);
              }}
              className="flex h-[34px] items-center gap-1 rounded-md px-2 text-muted hover:text-fg disabled:opacity-40"
            >
              <X size={14} /> Reset filters
            </button>
          </div>
        </div>
      )}

      <div className="relative flex-1 overflow-auto px-6 pb-6">
        {res.isFetching && (
          <div className="absolute top-1 right-6">
            <Spinner />
          </div>
        )}
        {res.error && <div className="rounded-md border border-danger/40 bg-danger/10 p-3 text-sm text-danger">{errText(res.error)}</div>}
        {res.data && res.data.items.length === 0 && (
          <Empty icon={<StoreIcon size={40} />} title="No mods found">
            Try another search or category.
          </Empty>
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-4">
          {res.data?.items.filter((m) => !hideInstalled || !installed.mods.has(`${m.source}:${m.id}`)).map((m) => (
            <button
              key={`${m.source}-${m.id}`}
              onClick={() => setOpen(m)}
              className="group overflow-hidden rounded-lg border border-line bg-panel text-left transition hover:-translate-y-0.5 hover:border-muted"
            >
              <div className="relative aspect-video bg-panel-2">
                {m.thumbnail && <img src={m.thumbnail} loading="lazy" className={clsx("h-full w-full object-cover", m.adult && settings?.blurAdult !== false && "blur-md")} />}
                <div className="absolute top-2 left-2 flex gap-1">
                  {installed.mods.has(`${m.source}:${m.id}`) && <Badge tone="accent">Installed</Badge>}
                  {m.adult && <Badge tone="danger">18+</Badge>}
                </div>
              </div>
              <div className="p-3">
                <div className="line-clamp-2 min-h-10 text-sm leading-5 font-medium">{m.name}</div>
                <div className="mt-1 truncate text-xs text-muted">
                  {m.author}
                  {m.category && <> · {m.category}</>}
                </div>
                <div className="mt-2 flex items-center gap-3 text-xs text-muted">
                  <span className="flex items-center gap-1">
                    <Heart size={12} /> {formatCount(m.likes)}
                  </span>
                  {m.downloads != null ? (
                    <span className="flex items-center gap-1">
                      <Download size={12} /> {formatCount(m.downloads)}
                    </span>
                  ) : m.views != null ? (
                    <span className="flex items-center gap-1">
                      <Eye size={12} /> {formatCount(m.views)}
                    </span>
                  ) : null}
                  <span className="ml-auto">{timeAgo(m.updatedAt)}</span>
                </div>
              </div>
            </button>
          ))}
        </div>
        {res.data && totalPages > 1 && (
          <div className="mt-6 flex items-center justify-center gap-3 text-sm">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded-md border border-line p-1.5 disabled:opacity-40">
              <ChevronLeft size={16} />
            </button>
            <span className="text-muted">
              Page {page} of {totalPages} · {formatCount(res.data.total)} mods
            </span>
            <button disabled={page >= totalPages} onClick={() => setPage(page + 1)} className="rounded-md border border-line p-1.5 disabled:opacity-40">
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>
      <ModDetails mod={open} onClose={() => setOpen(null)} installedFileIds={installed.files} blurAdult={settings?.blurAdult !== false} />
    </div>
  );
}

const sel = "w-full rounded-md border border-line bg-panel-2 px-2 py-1.5 text-sm outline-none focus:border-accent";

function FilterField({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <div className="mb-1 text-xs text-muted">{label}</div>
      {children}
    </div>
  );
}
