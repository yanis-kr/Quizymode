import { isTopicPath, topicLabel, topicParts, topicNavigationSearch } from "@/features/interests/topicPaths";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRightIcon, ChevronDownIcon } from "@heroicons/react/24/outline";
import { SEO } from "@/components/SEO";
import { categoriesApi } from "@/api/categories";
import { featuredApi, type FeaturedSetDto } from "@/api/featured";
import { recentlyAddedApi, type RecentlyAddedEntry } from "@/api/recentlyAdded";
import { useAuth } from "@/contexts/AuthContext";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { buildCollectionPath } from "@/utils/collectionPath";
import { buildCategoryPath, categoryDisplayName, keywordDisplayName } from "@/utils/categorySlug";
import { questionCountLabel } from "@/utils/questionCountLabel";
import { categorySetKey, collectionSetKey } from "@/features/progress/knownItems";
import { useKnownCount } from "@/features/progress/useKnownCount";
import { getCategoryThemeBySlug } from "@/features/categories/categoryThemes";
import { GuestHistoryCard } from "@/features/guestHistory/GuestHistoryCard";
import { buildGamePath } from "@/features/games/gameScope";
import { useInterests } from "@/features/interests/useInterests";
import { TopicOnboardingPrompt } from "../TopicOnboardingPrompt";
import { useTopicOnboarding } from "../useTopicOnboarding";
import { PersonalizedLanes } from "../PersonalizedLanes";
import { ContinueStudyingCard } from "../ContinueStudyingCard";
import { NextUpCard } from "../NextUpCard";
import { useNextUp } from "../useNextUp";
import {
  homeCategoryCards,
} from "../homePageData";

const CARD_GRADIENTS = [
  { primary: "#0f2027", secondary: "#203a43", accent: "#7dd3fc" },
  { primary: "#1a1a2e", secondary: "#16213e", accent: "#a78bfa" },
  { primary: "#0d1b2a", secondary: "#1b2a3b", accent: "#34d399" },
  { primary: "#1c0a00", secondary: "#3d1a00", accent: "#fb923c" },
  { primary: "#0a0a14", secondary: "#1e1b4b", accent: "#f472b6" },
  { primary: "#042f2e", secondary: "#134e4a", accent: "#2dd4bf" },
];

function publicCollectionCardImage(index: number): string {
  const g = CARD_GRADIENTS[index % CARD_GRADIENTS.length];
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(`
    <svg width="1200" height="720" viewBox="0 0 1200 720" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1200" y2="720" gradientUnits="userSpaceOnUse">
          <stop stop-color="${g.primary}" />
          <stop offset="1" stop-color="${g.secondary}" />
        </linearGradient>
      </defs>
      <rect width="1200" height="720" fill="url(#bg)" />
      <circle cx="1000" cy="140" r="180" fill="${g.accent}" fill-opacity="0.12" />
      <circle cx="160" cy="580" r="200" fill="${g.accent}" fill-opacity="0.07" />
      <path d="M0 480L300 300L500 420L800 200L1100 380L1200 280" stroke="${g.accent}" stroke-opacity="0.18" stroke-width="48" stroke-linecap="round" />
    </svg>
  `)}`;
}

const numberFormatter = new Intl.NumberFormat("en-US");

function formatQuestionCount(count: number) {
  return questionCountLabel(count, numberFormatter.format(count));
}

/** "N of M known" line on a Home tile, or a completed state (#672 guests, #685 signed-in). Hidden for unplayed sets. */
function TileProgress({ setKey, total }: { setKey: string; total: number }) {
  const known = useKnownCount(setKey);
  if (known === null || known <= 0 || total <= 0) return null;
  const shown = Math.min(known, total);
  const complete = shown >= total;
  return (
    <p
      className={`text-[11px] font-semibold ${complete ? "text-emerald-300" : "text-white/90"}`}
      data-testid="tile-progress"
      data-complete={complete}
    >
      {complete ? `Completed: all ${total} known` : `${shown} of ${total} known`}
    </p>
  );
}

/** The Categories carousel; shown after Recently Added on the full Home and inside "Explore all topics" on the focused Home. */
function CategoriesLane({ countsByCategory }: { countsByCategory: Map<string, number> }) {
  return (
      <section className="rounded-[24px] border border-white/10 bg-panel-deep/70 p-2 sm:p-3 shadow-xl shadow-slate-950/25">
        <div className="mb-1.5 flex items-center justify-between gap-3">
          <div className="text-xs font-semibold uppercase tracking-[0.22em] text-sky-ink">
            Categories
          </div>
          <Link
            to="/categories"
            className="flex items-center gap-1 text-xs font-semibold text-sky-400 transition hover:text-sky-ink"
          >
            Show all
            <ArrowRightIcon className="h-3 w-3" />
          </Link>
        </div>

        {/* Horizontal carousel: 2 visible by default, 3 on md, 4 on xl */}
        <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {homeCategoryCards.map((category) => {
            const liveCount = countsByCategory.get(category.slug);

            return (
              <Link
                key={category.slug}
                to={`/categories/${category.slug}`}
                className="group relative min-w-0 shrink-0 overflow-hidden rounded-[18px] border border-white/10 bg-panel/90 transition duration-200 hover:-translate-y-0.5 hover:border-sky-300/50
                  basis-[calc(50%-0.3125rem)] md:basis-[calc((100%-0.833rem)/3)] xl:basis-[calc((100%-1.875rem)/4)]"
              >
                <img
                  src={category.image}
                  alt=""
                  className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(2,6,23,0.05)_0%,rgba(2,6,23,0.78)_100%)]" />
                <div className="relative flex h-full min-h-[80px] flex-col justify-between p-3 text-white sm:min-h-[96px]">
                  <div className="flex justify-end">
                    {liveCount != null && (
                      <span className="rounded-full border border-white/20 bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
                        {formatQuestionCount(liveCount)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">{category.name}</h3>
                    <ArrowRightIcon className="h-4 w-4 shrink-0 text-sky-300 transition group-hover:translate-x-1" />
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
  );
}

/** Phones show 6 featured tiles and wider screens 8, counting the Fun expressions tile (#1117). */
const FEATURED_TILES_NARROW = 6;
const FEATURED_TILES_WIDE = 8;
/** The Fun expressions tile sits fourth, or last when the admin list has fewer than 3 rows. */
const FUN_TILE_POSITION = 3;

const tileClass =
  "group relative min-h-[44px] min-w-0 overflow-hidden rounded-[18px] border border-white/10 bg-panel/90 transition duration-200 hover:-translate-y-0.5 hover:border-sky-300/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200";
const tileScrimClass = "absolute inset-0 bg-[linear-gradient(180deg,rgba(2,6,23,0.05)_0%,rgba(2,6,23,0.78)_100%)]";

/** Featured topics as a grid in admin order with a Show all topics toggle; sits directly under the hero on the full Home (#1117). */
function FeaturedTopicsLane({ featuredSets }: { featuredSets: FeaturedSetDto[] }) {
  const wide = useMediaQuery("(min-width: 640px)");
  const [expanded, setExpanded] = useState(false);
  const limit = wide ? FEATURED_TILES_WIDE : FEATURED_TILES_NARROW;

  // The server sends admin order; a topic with no public questions is not shown, and a repeated row appears once.
  const sets = useMemo(() => {
    const seen = new Set<string>();
    return featuredSets.filter((set) => {
      if (set.itemCount <= 0 || seen.has(set.id)) return false;
      seen.add(set.id);
      return true;
    });
  }, [featuredSets]);

  const tiles: Array<FeaturedSetDto | "fun"> = [...sets];
  tiles.splice(Math.min(FUN_TILE_POSITION, sets.length), 0, "fun");
  const canExpand = tiles.length > limit;
  const shown = expanded && canExpand ? tiles : tiles.slice(0, limit);

  return (
    <section className={laneClass} aria-labelledby="featured-topics-heading">
      <h2
        id="featured-topics-heading"
        className="mb-1.5 text-xs font-semibold uppercase tracking-[0.22em] text-sky-ink"
      >
        Featured topics
      </h2>

      <div id="featured-topics-grid" className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {shown.map((tile) => {
          if (tile === "fun") {
            return (
              <Link key="fun-expressions" to="/categories/languages?keywords=idioms,funny&view=items" className={tileClass}>
                <img
                  src={getCategoryThemeBySlug("languages").image}
                  alt=""
                  className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-105"
                />
                <div className={tileScrimClass} />
                <div className="relative flex h-full min-h-[80px] flex-col justify-between p-3 sm:min-h-[96px]">
                  <div className="flex justify-end">
                    <span className="rounded-full border border-white/20 bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
                      {categoryDisplayName("languages")}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="min-w-0 break-words text-sm font-semibold text-white">Fun expressions</h3>
                    <ArrowRightIcon className="h-4 w-4 shrink-0 text-sky-300 transition group-hover:translate-x-1" />
                  </div>
                </div>
              </Link>
            );
          }
          const keywords = [tile.navKeyword1, tile.navKeyword2].filter(Boolean) as string[];
          return (
            <Link key={tile.id} to={buildCategoryPath(tile.categorySlug, keywords)} className={tileClass}>
              <img
                src={getCategoryThemeBySlug(tile.categorySlug).image}
                alt=""
                className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-105"
              />
              <div className={tileScrimClass} />
              <div className="relative flex h-full min-h-[80px] flex-col justify-between p-3 sm:min-h-[96px]">
                <div className="flex justify-end">
                  <span className="rounded-full border border-white/20 bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
                    {categoryDisplayName(tile.categorySlug)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="min-w-0 break-words text-sm font-semibold text-white">{tile.displayName}</h3>
                  <ArrowRightIcon className="h-4 w-4 shrink-0 text-sky-300 transition group-hover:translate-x-1" />
                </div>
                <TileProgress setKey={categorySetKey(tile.categorySlug, keywords)} total={tile.itemCount} />
              </div>
            </Link>
          );
        })}
      </div>

      {canExpand && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls="featured-topics-grid"
          onClick={() => setExpanded((value) => !value)}
          className="mt-2 inline-flex min-h-[44px] items-center gap-1 rounded-full px-3 text-xs font-semibold text-sky-400 transition hover:text-sky-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200"
        >
          {expanded ? "Show fewer" : "Show all topics"}
          <ChevronDownIcon className={`h-3 w-3 transition ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}

const laneClass = "rounded-[24px] border border-white/10 bg-panel-deep/70 p-2 sm:p-3 shadow-xl shadow-slate-950/25";
const categoryNames = new Map(homeCategoryCards.map((card) => [card.slug, card.name]));

/** How a "Recently Added" entry is named, linked and pictured (#1078). */
function recentlyAddedCard(entry: RecentlyAddedEntry, index: number) {
  if (entry.type === "collection") {
    const id = entry.collectionId ?? "";
    const name = entry.name ?? "";
    return {
      key: `collection:${id}`,
      kind: "Collection",
      title: name,
      subtitle: entry.description,
      to: buildCollectionPath(id, name),
      image: publicCollectionCardImage(index),
      setKey: collectionSetKey(id),
    };
  }

  const category = entry.categorySlug ?? "";
  const keywords = [entry.navKeyword1, entry.navKeyword2].filter((keyword): keyword is string => !!keyword);
  const parents = [categoryDisplayName(category), ...keywords.slice(0, -1).map(keywordDisplayName)];
  return {
    key: `topic:${[category, ...keywords].join("/")}`,
    kind: "Topic",
    title: keywordDisplayName(keywords[keywords.length - 1] ?? category),
    subtitle: parents.join(" › "),
    to: buildCategoryPath(category, keywords),
    image: getCategoryThemeBySlug(category).image,
    setKey: categorySetKey(category, keywords),
  };
}

/** The newest topics and public collections; hidden until there is something to show. */
function RecentlyAddedLane({ entries }: { entries: RecentlyAddedEntry[] }) {
  if (entries.length === 0) return null;

  return (
    <section className={laneClass} aria-labelledby="recently-added-heading">
      <h2
        id="recently-added-heading"
        className="mb-1.5 text-xs font-semibold uppercase tracking-[0.22em] text-sky-ink"
      >
        Recently Added
      </h2>
      <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {entries.map((entry, index) => {
          const card = recentlyAddedCard(entry, index);
          return (
            <Link
              key={card.key}
              to={card.to}
              className="group relative min-w-0 shrink-0 basis-[calc(50%-0.3125rem)] overflow-hidden rounded-[18px] border border-white/10 bg-panel/90 transition duration-200 hover:-translate-y-0.5 hover:border-sky-300/50 md:basis-[calc((100%-0.833rem)/3)] xl:basis-[calc((100%-1.875rem)/4)]"
            >
              <img
                src={card.image}
                alt=""
                className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(2,6,23,0.3)_0%,rgba(2,6,23,0.85)_100%)]" />
              <div className="relative flex h-full min-h-[96px] flex-col justify-between gap-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="rounded-full border border-sky-300/40 bg-black/65 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white backdrop-blur-sm">
                    {card.kind}
                  </span>
                  <span className="rounded-full border border-white/20 bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
                    {formatQuestionCount(entry.itemCount)}
                  </span>
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="min-w-0 break-words text-sm font-semibold text-white">{card.title}</h3>
                    <ArrowRightIcon className="h-4 w-4 shrink-0 text-sky-300 transition group-hover:translate-x-1" aria-hidden="true" />
                  </div>
                  {card.subtitle && <p className="mt-0.5 text-xs text-[#cbd5e1] line-clamp-2">{card.subtitle}</p>}
                  <TileProgress setKey={card.setKey} total={entry.itemCount} />
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

const HomePage = () => {
  const { isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const { interests, status: interestsStatus } = useInterests();
  // Pending only until a signed-in visitor's topics query first settles; a later refetch (after an error) keeps the
  // full layout instead of flipping back to the skeleton, which would remount the lanes and refetch in a loop.
  const [interestsSettled, setInterestsSettled] = useState(false);
  if (!interestsSettled && !isAuthLoading && isAuthenticated && interestsStatus !== "loading") setInterestsSettled(true);
  // Guests with browser-local picks go straight to the focused layout; only a signed-in visitor waits for their topics.
  const layout: "pending" | "focused" | "full" =
    isAuthLoading && interests.length === 0
      ? "pending"
      : !isAuthLoading && isAuthenticated && interestsStatus === "loading" && !interestsSettled
        ? "pending"
        : interestsStatus === "error"
          ? "full"
          : interests.length > 0
            ? "focused"
            : "full";
  const focused = layout === "focused";
  // The Make Home yours card and the For you lane share this, so only one asks for topics at a time (#903).
  const onboarding = useTopicOnboarding();
  // A visitor with a completed quiz gets one Next up card instead of the first-visit hero (#670, AC 3.31).
  const nextUp = useNextUp();
  const firstTopic = interests.find(isTopicPath);
  const { data: categoriesData } = useQuery({
    queryKey: ["home", "categories"],
    queryFn: () => categoriesApi.getAll(),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const { data: recentlyAddedData } = useQuery({
    queryKey: ["home", "recently-added"],
    queryFn: () => recentlyAddedApi.get(),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const { data: featuredData } = useQuery({
    queryKey: ["home", "featured"],
    queryFn: () => featuredApi.get(),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const featuredSets = featuredData?.sets ?? [];

  const recentlyAdded = recentlyAddedData?.entries ?? [];

  const countsByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const category of categoriesData?.categories ?? []) {
      map.set(category.category.toLowerCase(), category.count);
    }
    return map;
  }, [categoriesData?.categories]);

  return (
    <>
      <SEO
        description="Play a free five-question quiz with no account needed, then browse Quizymode categories, featured topics, and public collections."
        canonical="https://www.quizymode.com"
        structuredData={{
          "@context": "https://schema.org",
          "@type": "WebSite",
          name: "Quizymode",
          url: "https://www.quizymode.com",
          description:
            "Play a free five-question quiz with no account needed, then explore categories, featured topics, and public collections.",
        }}
      />

      <div className="bg-panel-deep text-on-panel">
        <section className="relative bg-[radial-gradient(circle_at_top,var(--qm-shell-a)_0%,var(--qm-shell-b)_42%,var(--qm-shell-c)_100%)]">
          {/* Decorative shapes are rotated/skewed past the section edges; clip them so narrow or zoomed viewports never scroll sideways (#151). */}
          <div
            aria-hidden="true"
            data-testid="home-hero-decor"
            className="absolute inset-0 overflow-hidden pointer-events-none opacity-30"
          >
            <div className="absolute inset-y-0 left-[-8%] w-1/3 skew-x-[-24deg] bg-on-panel/5" />
            <div className="absolute inset-y-0 left-[24%] w-24 rotate-12 bg-sky-400/20 blur-3xl" />
            <div className="absolute inset-y-0 right-[18%] w-20 -rotate-12 bg-indigo-300/20 blur-3xl" />
          </div>

          <div className="relative mx-auto max-w-7xl px-1.5 py-2 sm:px-6 lg:px-8 flex flex-col gap-2">

            {/* ── Hero card ── */}
            {nextUp ? (
              <NextUpCard choice={nextUp} />
            ) : (
            <section className="rounded-[24px] border border-on-panel/12 bg-on-panel/8 p-2 shadow-2xl shadow-slate-950/30 backdrop-blur sm:flex sm:items-center sm:justify-between sm:gap-6 sm:px-5 sm:py-3">
              <div className="max-w-3xl">
                <h1 className="text-xl font-semibold tracking-tight text-on-panel sm:text-2xl lg:text-[1.65rem] lg:leading-snug">
                  Learn something new in five questions.
                </h1>
                {!focused && (
                  <p className="mt-1.5 max-w-2xl text-xs leading-5 text-on-panel-muted lg:text-sm">
                    Five quick questions, from flags to brain teasers. Then pick what to explore next.
                  </p>
                )}
                {!isAuthenticated && <p className="mt-1 text-xs font-semibold text-sky-ink">No account needed.</p>}
              </div>
              <div className="mt-3 flex shrink-0 flex-col items-stretch gap-2 sm:mt-0 sm:flex-row sm:items-center">
                <Link
                  to="/start"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[linear-gradient(135deg,#38bdf8_0%,#2563eb_100%)] px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-sky-500/30 transition hover:scale-[1.02] hover:shadow-sky-400/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 sm:w-auto"
                >
                  Play a 5-question quiz
                  <ArrowRightIcon className="h-4 w-4" />
                </Link>
                {/* Always visible, including on the focused Home where the catalog lanes are collapsed (#675, AC 3.35.2). */}
                <Link
                  to="/games"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-on-panel/25 bg-on-panel/10 px-6 py-2.5 text-sm font-semibold text-on-panel transition hover:bg-on-panel/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 sm:w-auto"
                >
                  Play a game
                  <ArrowRightIcon className="h-4 w-4" />
                </Link>
              </div>
            </section>
            )}

            {/* Full Home: Featured topics sit directly under the hero (#1117); loading or failure still shows the Fun expressions tile. */}
            {layout === "full" && <FeaturedTopicsLane featuredSets={featuredSets} />}

            <ContinueStudyingCard />

            <GuestHistoryCard />

            {layout === "pending" && (
              <div role="status" className="flex flex-col gap-2">
                <span className="sr-only">Loading your home</span>
                <div aria-hidden="true" className={`${laneClass} h-24 animate-pulse bg-on-panel/10`} />
                <div aria-hidden="true" className={`${laneClass} h-24 animate-pulse bg-on-panel/10`} />
              </div>
            )}

            {layout === "full" && (
              <>
                <TopicOnboardingPrompt onboarding={onboarding} />
                <PersonalizedLanes featuredSets={featuredSets} hideTopicPrompt={onboarding.cardState !== "hidden"} />
                <RecentlyAddedLane entries={recentlyAdded} />
                <CategoriesLane countsByCategory={countsByCategory} />
              </>
            )}

            {focused && (
              <>
                <PersonalizedLanes featuredSets={featuredSets} focused />
                {firstTopic && (
                  <div>
                    <Link
                      to={buildGamePath({ kind: "category", category: topicParts(firstTopic).category, navigationKeywords: topicParts(firstTopic).navigationKeywords, filterKeywords: [], search: topicNavigationSearch(firstTopic) })}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-on-panel/15 bg-on-panel/5 px-3 py-1.5 text-xs font-semibold text-on-panel hover:bg-on-panel/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200"
                    >
                      {`Play a game in ${topicLabel(firstTopic, categoryNames)}`}
                      <ArrowRightIcon className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </div>
                )}
                <RecentlyAddedLane entries={recentlyAdded} />
                <details className="group">
                  <summary
                    className={`${laneClass} flex min-h-[44px] cursor-pointer list-none items-center [&::-webkit-details-marker]:hidden justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200`}
                  >
                    <span className="text-xs font-semibold uppercase tracking-[0.22em] text-sky-ink">Explore all topics</span>
                    <ChevronDownIcon className="h-4 w-4 text-sky-ink transition group-open:rotate-180" aria-hidden="true" />
                  </summary>
                  <div className="mt-2 flex flex-col gap-2">
                    <CategoriesLane countsByCategory={countsByCategory} />
                    <FeaturedTopicsLane featuredSets={featuredSets} />
                  </div>
                </details>
              </>
            )}

          </div>
        </section>
      </div>
    </>
  );
};

export default HomePage;
