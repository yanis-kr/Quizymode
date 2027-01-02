import { useState, useEffect, useMemo, useRef } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate, useSearchParams, useParams, Link, useLocation } from "react-router-dom";
import { categoriesApi } from "@/api/categories";
import { keywordsApi } from "@/api/keywords";
import { itemsApi } from "@/api/items";
import LoadingSpinner from "@/components/LoadingSpinner";
import ErrorMessage from "@/components/ErrorMessage";
import { getApiErrorMessage, getServerErrorMessage } from "@/utils/apiError";
import ItemListSection from "@/components/ItemListSection";
import ItemCollectionsModal from "@/components/ItemCollectionsModal";
import { ItemCollectionControls } from "@/components/ItemCollectionControls";
import { ScopeSecondaryBar } from "@/components/ScopeSecondaryBar";
import { ScopePathHeader } from "@/components/ScopePathHeader";
import { ActiveFilterChips } from "../components/ActiveFilterChips";
import {
  buildActiveFilterChips,
  removeActiveFilterChip,
  type ActiveFilterChip,
} from "../utils/activeFilterChips";
import { SHUFFLE_SEED_PARAM, generateShuffleSeed, isValidShuffleSeed } from "../utils/shuffleSeed";
import { BucketGridView } from "@/components/BucketGridView";
import { isPlainLeftClick } from "@/utils/linkClick";
import { scopeSeo } from "@/utils/scopeSeo";
import { useAuth } from "@/contexts/AuthContext";
import { categorySetKey } from "@/features/progress/knownItems";
import { useKnownCount } from "@/features/progress/useKnownCount";
import { usePageSize } from "@/hooks/usePageSize";
import { useAnswerVisibility } from "@/hooks/useAnswerVisibility";
import { useScopeLanding } from "@/hooks/useScopeLanding";
import { ScopeLandingHeader } from "@/components/ScopeLandingHeader";
import { buildScopeStudyHref, withQuizSize, withTestMode } from "@/utils/scopeStudyHref";
import { useListenAll } from "@/hooks/useListenAll";
import { SEO } from "@/components/SEO";
import {
  categoryNameToSlug,
  findCategoryNameFromSlug,
  buildCategoryPath,
  parseKeywordSegment,
  isAllCategoriesSlug,
  getAllCategoriesSlug,
  categoryDisplayName,
  keywordLabel,
} from "@/utils/categorySlug";
import { buildAddItemsPathWithParams } from "@/utils/addItemsScopeUrl";
import { ScopeFilterCombobox } from "@/components/ScopeFilterCombobox";
import { KeywordFilterCombobox } from "@/components/KeywordFilterCombobox";
import { FilterControlBar } from "@/components/FilterControlBar";
import CategoriesMapModal from "@/components/CategoriesMapModal";
import { FilterBottomSheet } from "@/components/FilterBottomSheet";
import { AddFiltersSection } from "../../items/components/filters/AddFiltersSection";
import { ItemTypeFilter } from "../../items/components/filters/ItemTypeFilter";
import { SearchFilter } from "../../items/components/filters/SearchFilter";
import { RatingFilter } from "../../items/components/filters/RatingFilter";
import { filterItems } from "../../items/utils/itemFilters";
import { useBulkRatings } from "../../items/hooks/useBulkRatings";
import type { FilterType } from "../../items/types/filters";
import type { ItemTypeFilter as ItemTypeFilterValue } from "../../items/types/filters";
import { useExtraKeywordAutocompleteSource } from "@/hooks/useExtraKeywordAutocompleteSource";
import { getCategoryScopeModeConfig } from "../utils/categoryScopeMode";
import { getCategoryThemeByName } from "../categoryThemes";
import {
  AcademicCapIcon,
  ListBulletIcon,
  MagnifyingGlassIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EyeIcon,
  PlusIcon,
  ArrowDownTrayIcon,
  ChevronRightIcon as BreadcrumbChevron,
  XMarkIcon,
} from "@heroicons/react/24/outline";

type SortOption = "name" | "rating" | "count";

const CATEGORIES_PER_PAGE = 12;
const PAGE_SIZE_OPTIONS = [5, 10, 25, 50, 100];

const CategoriesPage = () => {
  const { isAuthenticated } = useAuth();
  const { category: categorySlugParam, kw1: kw1Param, kw2: kw2Param } = useParams<{
    category?: string;
    kw1?: string;
    kw2?: string;
  }>();
  const [searchParams, setSearchParams] = useSearchParams();

  const viewFromUrl = searchParams.get("view") || "sets";
  const pageFromUrl = parseInt(searchParams.get("page") || "1", 10);
  const pageSizeFromUrl = parseInt(searchParams.get("pagesize") || "10", 10);
  const sortFromUrl = (searchParams.get("sort") || "name") as SortOption;
  const categoriesPageFromUrl = parseInt(
    searchParams.get("categoriesPage") || "1",
    10
  );

  const [categoriesPage, setCategoriesPage] = useState(categoriesPageFromUrl);
  const [itemsPage, setItemsPage] = useState(pageFromUrl);
  const [manageCollectionsItemId, setManageCollectionsItemId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortOption>(sortFromUrl);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const { pageSize: userPageSize } = usePageSize();
  const pageSize = searchParams.has("pagesize") ? pageSizeFromUrl : userPageSize;
  // Shuffle seed (#996): only a valid seed reaches the API; an invalid or empty one is dropped from the URL below.
  const shuffleSeedParam = searchParams.get(SHUFFLE_SEED_PARAM);
  const shuffleSeed = isValidShuffleSeed(shuffleSeedParam) ? shuffleSeedParam : undefined;
  const [shuffleAnnouncement, setShuffleAnnouncement] = useState("");
  const pendingShuffleAnnouncementRef = useRef<string | null>(null);
  const showAnswersParam = searchParams.get("showAnswers");
  const showAnswersOverride = showAnswersParam === "true" ? true : showAnswersParam === "false" ? false : undefined;
  const {
    showAll: showAnswers,
    toggleAll: toggleShowAnswers,
    isReady: answersReady,
    revealedIds,
    toggleItem: toggleRevealedItem,
    isAnswerVisible,
  } = useAnswerVisibility(showAnswersOverride, itemsPage);
  const view = viewFromUrl === "items" ? "items" : "sets";
  const navigate = useNavigate();
  const location = useLocation();
  // Scope filter state (synced from URL, applied on Apply)
  const filterTypeFromUrl = (searchParams.get("filterType") || "all") as ItemTypeFilterValue;
  const scopeSearchFromUrl = searchParams.get("search") || "";
  const scopeRatingMinFromUrl = searchParams.get("ratingMin");
  const scopeRatingMaxFromUrl = searchParams.get("ratingMax");
  const scopeRatingUnratedFromUrl = searchParams.get("ratingUnrated");
  const scopeRatingOnlyUnratedFromUrl = searchParams.get("ratingOnlyUnrated");
  const scopeRatingMinFromUrlNum = scopeRatingMinFromUrl ? parseInt(scopeRatingMinFromUrl, 10) : null;
  const scopeRatingMaxFromUrlNum = scopeRatingMaxFromUrl ? parseInt(scopeRatingMaxFromUrl, 10) : null;
  const scopeRatingIncludeUnratedFromUrl = scopeRatingUnratedFromUrl === "1" || scopeRatingUnratedFromUrl === "true";
  const scopeRatingOnlyUnratedFromUrlBool = scopeRatingOnlyUnratedFromUrl === "1" || scopeRatingOnlyUnratedFromUrl === "true";

  const [showFilters, setShowFilters] = useState(false);
  const [showMapModal, setShowMapModal] = useState(false);
  const [filterCategorySlug, setFilterCategorySlug] = useState(
    categorySlugParam ?? getAllCategoriesSlug()
  );
  const [filterKeywords, setFilterKeywords] = useState<string[]>([]);
  const [scopeFilterType, setScopeFilterType] = useState<ItemTypeFilterValue>(filterTypeFromUrl);
  const [scopeSearchText, setScopeSearchText] = useState(scopeSearchFromUrl);
  const [scopeRatingMin, setScopeRatingMin] = useState<number | null>(scopeRatingMinFromUrlNum);
  const [scopeRatingMax, setScopeRatingMax] = useState<number | null>(scopeRatingMaxFromUrlNum);
  const [scopeRatingIncludeUnrated, setScopeRatingIncludeUnrated] = useState(scopeRatingIncludeUnratedFromUrl);
  const [scopeRatingOnlyUnrated, setScopeRatingOnlyUnrated] = useState(scopeRatingOnlyUnratedFromUrlBool);
  const [activeScopeFilters, setActiveScopeFilters] = useState<Set<FilterType>>(() => {
    const s = new Set<FilterType>();
    if (filterTypeFromUrl !== "all") s.add("itemType");
    if (scopeSearchFromUrl) s.add("search");
    if (scopeRatingMinFromUrlNum !== null || scopeRatingMaxFromUrlNum !== null || scopeRatingIncludeUnratedFromUrl || scopeRatingOnlyUnratedFromUrlBool) s.add("rating");
    return s;
  });

  const pathKeyRef = useRef<string | null>(null);
  const pathKey = `${categorySlugParam ?? ""}/${kw1Param ?? ""}/${kw2Param ?? ""}`;

  // Sync scope from URL; filter panel shows path (nav) keywords
  useEffect(() => {
    setFilterCategorySlug(categorySlugParam ?? getAllCategoriesSlug());
    if (isAllCategoriesSlug(categorySlugParam)) {
      const q = searchParams.get("keywords");
      setFilterKeywords(q ? q.split(",").map((k) => k.trim()).filter(Boolean) : []);
    } else {
      const fromPath: string[] = [];
      if (kw1Param) fromPath.push(parseKeywordSegment(kw1Param));
      if (kw2Param) fromPath.push(parseKeywordSegment(kw2Param));
      setFilterKeywords(fromPath);
    }

    const pathChanged = pathKeyRef.current !== null && pathKeyRef.current !== pathKey;
    pathKeyRef.current = pathKey;

    if (pathChanged) {
      setScopeFilterType("all");
      setScopeSearchText("");
      setScopeRatingMin(null);
      setScopeRatingMax(null);
      setScopeRatingIncludeUnrated(false);
      setScopeRatingOnlyUnrated(false);
      setActiveScopeFilters((prev) => {
        const next = new Set(prev);
        next.delete("itemType");
        next.delete("search");
        next.delete("rating");
        return next;
      });
      const p = new URLSearchParams(searchParams);
      p.delete("filterType");
      p.delete("search");
      p.delete("ratingMin");
      p.delete("ratingMax");
      p.delete("ratingUnrated");
      p.delete("ratingOnlyUnrated");
      setSearchParams(p, { replace: true });
    } else {
      setScopeFilterType(filterTypeFromUrl);
      setScopeSearchText(scopeSearchFromUrl);
      setScopeRatingMin(scopeRatingMinFromUrlNum);
      setScopeRatingMax(scopeRatingMaxFromUrlNum);
      setScopeRatingIncludeUnrated(scopeRatingIncludeUnratedFromUrl);
      setScopeRatingOnlyUnrated(scopeRatingOnlyUnratedFromUrlBool);
      setActiveScopeFilters((prev) => {
        const next = new Set(prev);
        if (filterTypeFromUrl !== "all") next.add("itemType"); else next.delete("itemType");
        if (scopeSearchFromUrl) next.add("search"); else next.delete("search");
        if (scopeRatingMinFromUrlNum !== null || scopeRatingMaxFromUrlNum !== null || scopeRatingIncludeUnratedFromUrl || scopeRatingOnlyUnratedFromUrlBool) next.add("rating"); else next.delete("rating");
        return next;
      });
    }
  }, [categorySlugParam, kw1Param, kw2Param, pathKey, filterTypeFromUrl, scopeSearchFromUrl, scopeRatingMinFromUrlNum, scopeRatingMaxFromUrlNum, scopeRatingIncludeUnratedFromUrl, scopeRatingOnlyUnratedFromUrlBool]); // eslint-disable-line react-hooks/exhaustive-deps -- searchParams intentionally not in deps

  useEffect(() => {
    if (shuffleSeedParam === null || isValidShuffleSeed(shuffleSeedParam)) return;
    const p = new URLSearchParams(searchParams);
    p.delete(SHUFFLE_SEED_PARAM);
    setSearchParams(p, { replace: true });
  }, [shuffleSeedParam]); // eslint-disable-line react-hooks/exhaustive-deps -- runs only when the seed value changes

  const hasActiveScopeFilters =
    scopeFilterType !== "all" || scopeSearchText !== "" || scopeRatingMin !== null || scopeRatingMax !== null || scopeRatingIncludeUnrated || scopeRatingOnlyUnrated;
  const itemDetailSearch = useMemo(() => {
    const params = new URLSearchParams();
    params.set("return", `${location.pathname}${location.search}`);
    return `?${params.toString()}`;
  }, [location.pathname, location.search]);

  const removeTagKeywordFilter = (kw: string) => {
    const updated = filterKeywordsFromQuery.filter(
      (k) => k.toLowerCase() !== kw.toLowerCase()
    );
    const p = new URLSearchParams(searchParams);
    if (updated.length > 0) p.set("keywords", updated.join(","));
    else p.delete("keywords");
    navigate(`${location.pathname}?${p.toString()}`);
    setShowFilters(false);
  };

  const addTagKeywordFilter = (kw: string) => {
    const seen = new Set<string>();
    const updated = [...filterKeywordsFromQuery, kw].filter((k) => {
      const lower = k.toLowerCase();
      if (seen.has(lower)) return false;
      seen.add(lower);
      return true;
    });
    const p = new URLSearchParams(searchParams);
    p.set("keywords", updated.join(","));
    navigate(`${location.pathname}?${p.toString()}`);
  };

  const handleApplyFilter = () => {
    const path = buildCategoryPath(filterCategorySlug, filterKeywords);
    const params = new URLSearchParams();
    params.set("view", activeView);
    params.set("page", "1");
    params.set("pagesize", pageSize.toString());
    if (sortBy) params.set("sort", sortBy);
    if (scopeFilterType !== "all") params.set("filterType", scopeFilterType);
    if (scopeSearchText) params.set("search", scopeSearchText);
    if (scopeRatingMin !== null) params.set("ratingMin", scopeRatingMin.toString());
    if (scopeRatingMax !== null) params.set("ratingMax", scopeRatingMax.toString());
    if (scopeRatingIncludeUnrated) params.set("ratingUnrated", "1");
    if (scopeRatingOnlyUnrated) params.set("ratingOnlyUnrated", "1");
    if (filterKeywordsFromQuery.length > 0) params.set("keywords", filterKeywordsFromQuery.join(","));
    else params.delete("keywords");
    // Applying filters keeps the shuffle; a change of scope path drops it (#996).
    if (shuffleSeed && path === currentScopePath) params.set(SHUFFLE_SEED_PARAM, shuffleSeed);
    navigate(`${path}?${params.toString()}`);
    setShowFilters(false);
  };

  const addScopeFilter = (type: FilterType) => {
    setActiveScopeFilters((prev) => new Set(prev).add(type));
    setShowFilters(true);
  };

  const removeScopeFilter = (type: FilterType) => {
    setActiveScopeFilters((prev) => {
      const next = new Set(prev);
      next.delete(type);
      return next;
    });
    if (type === "itemType") setScopeFilterType("all");
    if (type === "search") setScopeSearchText("");
    if (type === "rating") {
      setScopeRatingMin(null);
      setScopeRatingMax(null);
      setScopeRatingIncludeUnrated(false);
      setScopeRatingOnlyUnrated(false);
    }
  };

  const handleFilterCategoryChange = (slug: string) => {
    setFilterCategorySlug(slug);
    setFilterKeywords([]);
  };

  const handleFilterPrimaryTopicChange = (kw1: string) => {
    setFilterKeywords(kw1 ? [kw1] : []);
  };

  const handleFilterSubtopicChange = (kw2: string) => {
    setFilterKeywords((prev) => {
      if (!kw2) return prev.slice(0, 1);
      if (prev[0]) return [prev[0], kw2];
      return prev;
    });
  };

  // Path keywords = navigation scope (from URL path: certs/aws/c002)
  const pathKeywordsFromUrl = useMemo(() => {
    const kws: string[] = [];
    if (kw1Param) kws.push(parseKeywordSegment(kw1Param));
    if (kw2Param) kws.push(parseKeywordSegment(kw2Param));
    return kws;
  }, [kw1Param, kw2Param]);

  // Filter keywords = additional narrowing (from query ?keywords=s3,ec2); only items that have these too
  const filterKeywordsFromQuery = useMemo(() => {
    const q = searchParams.get("keywords");
    if (!q) return [];
    return q.split(",").map((k) => k.trim()).filter(Boolean);
  }, [searchParams]);

  // For "all" categories we have no path; keywords come from query only
  const keywordsFromUrl = useMemo(() => {
    if (isAllCategoriesSlug(categorySlugParam)) return filterKeywordsFromQuery;
    return pathKeywordsFromUrl;
  }, [categorySlugParam, pathKeywordsFromUrl, filterKeywordsFromQuery]);

  const keywordsFromUrlOrQuery = useMemo(() => {
    if (isAllCategoriesSlug(categorySlugParam)) return filterKeywordsFromQuery;
    return pathKeywordsFromUrl;
  }, [categorySlugParam, pathKeywordsFromUrl, filterKeywordsFromQuery]);

  const { data: categoriesData, isLoading, error, refetch } = useQuery({
    queryKey: ["categories"],
    queryFn: () => categoriesApi.getAll(),
  });

  const categoryName = useMemo(() => {
    if (!categorySlugParam || !categoriesData?.categories) return null;
    if (isAllCategoriesSlug(categorySlugParam)) return null;
    const names = categoriesData.categories.map((c) => c.category);
    return findCategoryNameFromSlug(categorySlugParam, names);
  }, [categorySlugParam, categoriesData?.categories]);

  const { data: breadcrumbKeywordDescriptionsData } = useQuery({
    queryKey: ["keyword-descriptions", categoryName, pathKeywordsFromUrl],
    queryFn: () =>
      keywordsApi.getKeywordDescriptions(categoryName!, pathKeywordsFromUrl),
    enabled: !!categoryName && pathKeywordsFromUrl.length > 0,
  });
  const breadcrumbKeywordDescriptions =
    breadcrumbKeywordDescriptionsData?.keywords?.map((k) => k.description) ?? undefined;

  const filterCategoryName = useMemo(() => {
    if (!categoriesData?.categories || isAllCategoriesSlug(filterCategorySlug)) return null;
    const names = categoriesData.categories.map((c) => c.category);
    return findCategoryNameFromSlug(filterCategorySlug, names);
  }, [filterCategorySlug, categoriesData?.categories]);

  const currentCategoryMeta = useMemo(() => {
    if (!categoryName || !categoriesData?.categories) return null;
    return categoriesData.categories.find((c) => c.category === categoryName) ?? null;
  }, [categoryName, categoriesData?.categories]);

  const currentCategoryTheme = useMemo(
    () => getCategoryThemeByName(categoryName),
    [categoryName]
  );
  const categoriesOverviewTheme = useMemo(
    () => getCategoryThemeByName("Trivia"),
    []
  );
  const { data: rank1Data } = useQuery({
    queryKey: ["keywords", "rank1", filterCategoryName],
    queryFn: () => keywordsApi.getNavigationKeywords(filterCategoryName!, undefined),
    enabled: !!filterCategoryName && !!categoriesData?.categories,
  });

  const { data: rank2Data } = useQuery({
    queryKey: ["keywords", "rank2", filterCategoryName, filterKeywords[0]],
    queryFn: () =>
      keywordsApi.getNavigationKeywords(filterCategoryName!, [filterKeywords[0]]),
    enabled: !!filterCategoryName && !!filterKeywords[0]?.trim(),
  });

  const { data: rank1AllData } = useQuery({
    queryKey: ["keywords", "rank1", "all", categoriesData?.categories?.length],
    queryFn: async () => {
      const categories = categoriesData!.categories!;
      const results = await Promise.all(
        categories.map((c) => keywordsApi.getNavigationKeywords(c.category, undefined))
      );
      const names = new Set<string>();
      results.forEach((r) =>
        r.keywords.forEach((k) => {
          if (k.itemCount > 0 && k.name.toLowerCase() !== "other") names.add(k.name);
        })
      );
      return Array.from(names).sort();
    },
    enabled:
      isAllCategoriesSlug(filterCategorySlug) &&
      !!categoriesData?.categories?.length,
  });

  const { data: rank2AllData } = useQuery({
    queryKey: [
      "keywords",
      "rank2",
      "all",
      filterKeywords[0],
      categoriesData?.categories?.length,
    ],
    queryFn: async () => {
      const categories = categoriesData!.categories!;
      const kw1 = filterKeywords[0]!;
      const results = await Promise.all(
        categories.map((c) =>
          keywordsApi.getNavigationKeywords(c.category, [kw1])
        )
      );
      const names = new Set<string>();
      results.forEach((r) =>
        r.keywords.forEach((k) => {
          if (k.itemCount > 0 && k.name.toLowerCase() !== "other") names.add(k.name);
        })
      );
      return Array.from(names).sort();
    },
    enabled:
      isAllCategoriesSlug(filterCategorySlug) &&
      !!filterKeywords[0]?.trim() &&
      !!categoriesData?.categories?.length,
  });

  const rank1Options = useMemo(() => {
    if (isAllCategoriesSlug(filterCategorySlug)) return rank1AllData ?? [];
    return rank1Data?.keywords?.filter((k) => k.itemCount > 0 && k.name.toLowerCase() !== "other").map((k) => k.name) ?? [];
  }, [filterCategorySlug, rank1Data, rank1AllData]);

  const rank2Options = useMemo(() => {
    if (isAllCategoriesSlug(filterCategorySlug)) return rank2AllData ?? [];
    return rank2Data?.keywords?.filter((k) => k.itemCount > 0).map((k) => k.name) ?? [];
  }, [filterCategorySlug, rank2Data, rank2AllData]);

  const { data: keywordsData, isLoading: isLoadingKeywords } = useQuery({
    queryKey: ["keywords", categoryName, pathKeywordsFromUrl],
    queryFn: () =>
      keywordsApi.getNavigationKeywords(
        categoryName!,
        pathKeywordsFromUrl.length > 0 ? pathKeywordsFromUrl : undefined
      ),
    enabled: !!categoryName && view === "sets",
  });

  const { extraKeywordAutocompleteSource: setsViewKeywordOptions } = useExtraKeywordAutocompleteSource(
    categoryName ?? "",
    [],
    view === "sets" && !!categoryName
  );

  const tagFromUrl = searchParams.get("tag") || undefined;
  const itemTagKeywords = useMemo(() => {
    const seen = new Set<string>();
    const combined = [...filterKeywordsFromQuery, ...(tagFromUrl ? [tagFromUrl] : [])].filter((k) => {
      const lower = k.toLowerCase();
      if (seen.has(lower)) return false;
      seen.add(lower);
      return true;
    });
    return combined;
  }, [
    filterKeywordsFromQuery,
    tagFromUrl,
  ]);
  const navigationKeywordsForScope = useMemo(
    () => (isAllCategoriesSlug(categorySlugParam) ? [] : pathKeywordsFromUrl),
    [categorySlugParam, pathKeywordsFromUrl]
  );
  const keywordsForStudy = useMemo(() => {
    const seen = new Set<string>();
    return [...navigationKeywordsForScope, ...itemTagKeywords].filter((k) => {
      const lower = k.toLowerCase();
      if (seen.has(lower)) return false;
      seen.add(lower);
      return true;
    });
  }, [navigationKeywordsForScope, itemTagKeywords]);
  const exportScopeKey = [categoryName, ...keywordsForStudy].join("/");
  useEffect(() => {
    setExportError(null);
  }, [exportScopeKey]);
  // Child buckets with questions for this viewer; empty topics are not listed (#900). Pickers still offer them.
  const childKeywords = useMemo(() => {
    if (!keywordsData?.keywords) return [];
    const pathKwLower = new Set(pathKeywordsFromUrl.map((k) => k.toLowerCase()));
    return keywordsData.keywords.filter(
      (keyword) => keyword.itemCount > 0 && !pathKwLower.has(keyword.name.toLowerCase())
    );
  }, [keywordsData?.keywords, pathKeywordsFromUrl]);

  const isLeaf = !!categoryName && pathKeywordsFromUrl.length >= 2;
  // A category root counts as childless only once its buckets have loaded, so it does not flash the List view.
  const effectiveLeaf =
    isLeaf ||
    ((keywordsFromUrl.length >= 1 || (!!categoryName && !!keywordsData)) && childKeywords.length === 0);
  const hideSetsMode = isLeaf || (view === "sets" && effectiveLeaf);
  const { activeView, availableModes: categoryAvailableModes } =
    getCategoryScopeModeConfig(view, hideSetsMode);

  const isItemsViewAllowed =
    activeView === "items" &&
    (!!categoryName || isAllCategoriesSlug(categorySlugParam));
  const scopeIsPrivate =
    scopeFilterType === "all" ? undefined : scopeFilterType === "private";
  const hasRatingFilter =
    scopeRatingMin !== null || scopeRatingMax !== null || scopeRatingOnlyUnrated;
  const hasClientSideScopeFilters = scopeSearchText !== "" || hasRatingFilter;
  const scopeQueryPageSize = hasClientSideScopeFilters ? 1000 : pageSize;
  const scopeQueryPage = hasClientSideScopeFilters ? 1 : itemsPage;

  const {
    data: itemsData,
    isLoading: isLoadingItems,
    isFetching: isFetchingItems,
    error: itemsError,
    refetch: refetchItems,
  } = useQuery({
    queryKey: [
      "categoryItems",
      categoryName,
      navigationKeywordsForScope,
      itemTagKeywords,
      scopeQueryPage,
      scopeQueryPageSize,
      scopeIsPrivate,
      shuffleSeed,
    ],
    queryFn: () =>
      itemsApi.getAll(
        categoryName || undefined,
        scopeIsPrivate,
        itemTagKeywords.length > 0 ? itemTagKeywords : undefined,
        undefined,
        undefined,
        scopeQueryPage,
        scopeQueryPageSize,
        {
          navigationKeywords: navigationKeywordsForScope.length > 0 ? navigationKeywordsForScope : undefined,
          // Sent on the server-paged and the client-filtered request alike; local filtering keeps the server order.
          shuffleSeed,
        }
      ),
    enabled: isItemsViewAllowed,
    // Keep the current list while a shuffle or page loads, so the Shuffle button and its focus stay mounted.
    placeholderData: keepPreviousData,
  });

  // Announce a shuffle or restore once its list has loaded (#996).
  useEffect(() => {
    if (isFetchingItems || pendingShuffleAnnouncementRef.current === null) return;
    setShuffleAnnouncement(pendingShuffleAnnouncementRef.current);
    pendingShuffleAnnouncementRef.current = null;
  }, [isFetchingItems, shuffleSeed]);

  const itemIds = (itemsData?.items ?? []).map((i) => i.id);
  const {
    ratingsMap,
    isSuccess: ratingsLoaded,
    error: ratingsError,
    refetch: refetchRatings,
  } = useBulkRatings(hasRatingFilter ? itemIds : []);

  const scopeFilteredItems = useMemo(
    () =>
      hasClientSideScopeFilters && itemsData?.items
        ? filterItems({
            items: itemsData.items,
            searchText: scopeSearchText,
            ratingRange: { min: scopeRatingMin, max: scopeRatingMax, includeUnrated: scopeRatingIncludeUnrated, onlyUnrated: scopeRatingOnlyUnrated },
            ratingsMap,
            ratingsLoaded,
          })
        : itemsData?.items ?? [],
    [
      hasClientSideScopeFilters,
      itemsData?.items,
      scopeSearchText,
      scopeRatingMin,
      scopeRatingMax,
      scopeRatingIncludeUnrated,
      scopeRatingOnlyUnrated,
      ratingsMap,
      ratingsLoaded,
    ]
  );

  const scopeDisplayItems = useMemo(() => {
    if (!hasClientSideScopeFilters) return itemsData?.items ?? [];
    const start = (itemsPage - 1) * pageSize;
    return scopeFilteredItems.slice(start, start + pageSize);
  }, [
    hasClientSideScopeFilters,
    itemsData?.items,
    scopeFilteredItems,
    itemsPage,
    pageSize,
  ]);

  const scopeTotalCount = hasClientSideScopeFilters
    ? scopeFilteredItems.length
    : itemsData?.totalCount ?? 0;
  const scopeTotalPages = hasClientSideScopeFilters
    ? Math.ceil(scopeFilteredItems.length / pageSize) || 1
    : itemsData?.totalPages ?? 1;

  const { listenState: listenAllState, handleButton: handleListenAll, stop: stopListening, error: listenError, isSupported: ttsSupported } = useListenAll(scopeDisplayItems, (item) => isAnswerVisible(item.id), `${categorySlugParam}/${kw1Param}/${kw2Param}?${searchParams}`);

  const showLanding = !!categoryName && !isAllCategoriesSlug(categorySlugParam);
  const landing = useScopeLanding({
    categoryName,
    categorySlug: categorySlugParam,
    nav: pathKeywordsFromUrl,
    keywordDescriptions: breadcrumbKeywordDescriptionsData?.keywords,
    categoryDescription: currentCategoryMeta?.description,
    enabled: showLanding,
  });
  const landingCategorySlug = categoryName ? categoryNameToSlug(categoryName) : "";
  const generatedSeo = scopeSeo({
    categorySlug: landingCategorySlug,
    nav: pathKeywordsFromUrl,
    title: landing.title,
    description: landing.description,
  });
  // A page with no questions is a soft 404 for a search engine (AC 5.2.73).
  const scopeIsEmpty = showLanding && landing.countState === "ready" && landing.count === 0;
  const landingShowsCategoryDescription =
    showLanding &&
    landing.description?.trim().toLowerCase() === currentCategoryMeta?.description?.trim().toLowerCase();
  const knownCount = useKnownCount(
    showLanding && landingCategorySlug ? categorySetKey(landingCategorySlug, pathKeywordsFromUrl) : null,
  );
  const landingHeader = showLanding ? (
    <ScopeLandingHeader
      title={landing.title}
      description={landing.description}
      count={landing.count}
      knownCount={knownCount ?? undefined}
      countState={landing.countState}
      quizHref={(size) => {
        const href = buildScopeStudyHref("quiz", landingCategorySlug, pathKeywordsFromUrl);
        return size === undefined ? href : withQuizSize(href, size);
      }}
      unofficial={landingCategorySlug === "exams"}
      examSimulationHref={
        landingCategorySlug === "exams"
          ? withTestMode(buildScopeStudyHref("quiz", landingCategorySlug, pathKeywordsFromUrl))
          : undefined
      }
    />
  ) : null;

  /** All unique keyword names across loaded items, for the in-memory keyword search combobox. */
  const allItemKeywords = useMemo(() => {
    const names = (itemsData?.items ?? []).flatMap(
      (item) => (item.keywords ?? []).map((kw) => kw.name)
    );
    return Array.from(new Set(names)).sort();
  }, [itemsData?.items]);

  useEffect(() => {
    setSortBy(sortFromUrl);
    setCategoriesPage(categoriesPageFromUrl);
    setItemsPage(pageFromUrl);
  }, [sortFromUrl, categoriesPageFromUrl, pageFromUrl]);

  const sortedAndPaginatedCategories = useMemo(() => {
    if (!categoriesData?.categories)
      return { categories: [], totalCount: 0, totalPages: 0, startIndex: 0, endIndex: 0 };
    const sorted = [...categoriesData.categories].sort((a, b) =>
      a.category.localeCompare(b.category)
    );
    const totalCount = sorted.length;
    const totalPages = Math.ceil(totalCount / CATEGORIES_PER_PAGE);
    const startIndex = (categoriesPage - 1) * CATEGORIES_PER_PAGE;
    const endIndex = startIndex + CATEGORIES_PER_PAGE;
    return {
      categories: sorted.slice(startIndex, endIndex),
      totalCount,
      totalPages,
      startIndex: startIndex + 1,
      endIndex: Math.min(endIndex, totalCount),
    };
  }, [categoriesData?.categories, categoriesPage]);

  const sortedKeywords = useMemo(() => {
    return [...childKeywords].sort((a, b) => {
      switch (sortBy) {
        case "name":
          return a.name.localeCompare(b.name);
        case "rating": {
          const aR = a.averageRating ?? -1;
          const bR = b.averageRating ?? -1;
          if (aR !== bR) return bR - aR;
          return a.name.localeCompare(b.name);
        }
        case "count":
          if (a.itemCount !== b.itemCount) return b.itemCount - a.itemCount;
          return a.name.localeCompare(b.name);
        default:
          return 0;
      }
    });
  }, [childKeywords, sortBy]);

  const setsScopeCount = useMemo(() => {
    if (!categoryName) return null;
    if (pathKeywordsFromUrl.length === 0) {
      return currentCategoryMeta?.count ?? null;
    }
    if (sortedKeywords.length > 0) {
      return sortedKeywords.reduce((sum, keyword) => sum + keyword.itemCount, 0);
    }
    return null;
  }, [categoryName, currentCategoryMeta?.count, pathKeywordsFromUrl.length, sortedKeywords]);

  const handleSortChange = (newSort: SortOption) => {
    setSortBy(newSort);
    setCategoriesPage(1);
    const p = new URLSearchParams(searchParams);
    p.set("sort", newSort);
    p.set("categoriesPage", "1");
    setSearchParams(p);
  };

  const handleCategoriesPageChange = (newPage: number) => {
    setCategoriesPage(newPage);
    const p = new URLSearchParams(searchParams);
    p.set("categoriesPage", newPage.toString());
    setSearchParams(p);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Full path = category + nav keywords (path segments); "all" has no path keywords
  const scopePathWithNav = useMemo(
    () =>
      buildCategoryPath(
        categorySlugParam ?? getAllCategoriesSlug(),
        isAllCategoriesSlug(categorySlugParam) ? [] : pathKeywordsFromUrl
      ),
    [categorySlugParam, pathKeywordsFromUrl]
  );
  const currentScopePath = scopePathWithNav;

  const stripEphemeralFilterParams = (p: URLSearchParams) => {
    p.delete("filterType");
    p.delete("search");
    p.delete("ratingMin");
    p.delete("ratingMax");
    p.delete("ratingUnrated");
    p.delete("ratingOnlyUnrated");
    // A scope change and Clear all drop the shuffle too (#996).
    p.delete(SHUFFLE_SEED_PARAM);
  };

  const navigateToSets = (path: string) => {
    const p = new URLSearchParams(searchParams);
    if (path !== currentScopePath) stripEphemeralFilterParams(p);
    p.set("view", "sets");
    p.delete("page");
    p.delete("pagesize");
    p.delete("keywords"); // sets view = nav only; filter keywords cleared
    navigate(`${path}?${p.toString()}`);
  };

  const navigateToItems = (
    path: string,
    resetPage = true,
    tag?: string,
    filterKeywords?: string[]
  ) => {
    const p = new URLSearchParams(searchParams);
    if (path !== currentScopePath) stripEphemeralFilterParams(p);
    p.set("view", "items");
    if (resetPage) p.set("page", "1");
    p.set("pagesize", pageSize.toString());
    if (tag) p.set("tag", tag);
    else p.delete("tag");
    // filterKeywords = query param for narrowing (path has nav scope)
    if (filterKeywords !== undefined) {
      if (filterKeywords.length > 0) p.set("keywords", filterKeywords.join(","));
      else p.delete("keywords");
    }
    navigate(`${path}?${p.toString()}`);
  };

  const activeFilterChips = useMemo(
    () =>
      isAllCategoriesSlug(categorySlugParam)
        ? buildActiveFilterChips([], itemTagKeywords)
        : buildActiveFilterChips(pathKeywordsFromUrl, itemTagKeywords),
    [categorySlugParam, pathKeywordsFromUrl, itemTagKeywords]
  );
  // Applied refinements only (URL state): tag chips after de-duplication against the path, plus type, search and rating.
  const appliedRefinementCount =
    activeFilterChips.filter((chip) => chip.kind === "tag").length +
    (filterTypeFromUrl !== "all" ? 1 : 0) +
    (scopeSearchFromUrl ? 1 : 0) +
    (["ratingMin", "ratingMax", "ratingUnrated", "ratingOnlyUnrated"].some((k) => searchParams.has(k)) ? 1 : 0);
  const activeFilterDisplayNames = useMemo(() => {
    const names: Record<string, string> = {};
    const descriptions = breadcrumbKeywordDescriptionsData?.keywords ?? [];
    pathKeywordsFromUrl.forEach((kw, i) => {
      const description = descriptions[i]?.description;
      if (description) names[kw.toLowerCase()] = description;
    });
    return names;
  }, [breadcrumbKeywordDescriptionsData?.keywords, pathKeywordsFromUrl]);
  const handleRemoveActiveFilter = (chip: ActiveFilterChip) => {
    const pathKws = isAllCategoriesSlug(categorySlugParam) ? [] : pathKeywordsFromUrl;
    const next = removeActiveFilterChip(pathKws, itemTagKeywords, chip);
    navigateToItems(
      buildCategoryPath(categorySlugParam ?? getAllCategoriesSlug(), next.pathKeywords),
      true,
      undefined,
      next.tagKeywords
    );
  };

  const dedupeKeywords = (kws: string[]) => {
    const seen = new Set<string>();
    return kws.filter((k) => {
      const lower = k.toLowerCase();
      if (seen.has(lower)) return false;
      seen.add(lower);
      return true;
    });
  };

  const navigateToExplore = (
    pathCategorySlug: string,
    kws: string[],
    filteredItems?: { id: string }[]
  ) => {
    const deduped = dedupeKeywords(kws);
    const p = buildScopeFilterQuery();
    p.set("nav", pathKeywordsFromUrl.join(","));
    if (deduped.length > 0) p.set("keywords", deduped.join(","));
    const query = p.toString() ? `?${p.toString()}` : "";
    if (filteredItems && filteredItems.length > 0) {
      sessionStorage.setItem(
        "navigationContext_explore",
        JSON.stringify({
          mode: "explore",
          category: categoryName ?? undefined,
          items: filteredItems,
          currentIndex: 0,
        })
      );
      navigate(`/explore/${pathCategorySlug}/item/${filteredItems[0].id}${query}`);
    } else {
      navigate(`/explore/${pathCategorySlug}${query}`);
    }
  };

  const navigateToQuiz = (
    pathCategorySlug: string,
    kws: string[],
    filteredItems?: { id: string }[]
  ) => {
    const deduped = dedupeKeywords(kws);
    const p = buildScopeFilterQuery();
    p.set("nav", pathKeywordsFromUrl.join(","));
    if (deduped.length > 0) p.set("keywords", deduped.join(","));
    const query = p.toString() ? `?${p.toString()}` : "";
    if (filteredItems && filteredItems.length > 0) {
      const payload = {
        mode: "quiz" as const,
        category: categoryName ?? undefined,
        items: filteredItems,
        currentIndex: 0,
      };
      sessionStorage.setItem("navigationContext_quiz", JSON.stringify(payload));
      sessionStorage.setItem("quiz_scope_items_from_categories", JSON.stringify(payload));
      navigate(`/quiz/${pathCategorySlug}/item/${filteredItems[0].id}${query}`);
    } else {
      navigate(`/quiz/${pathCategorySlug}${query}`);
    }
  };

  const navigateToLearn = (pathCategorySlug: string, kws: string[]) => {
    const deduped = dedupeKeywords(kws);
    const p = buildScopeFilterQuery();
    p.set("nav", pathKeywordsFromUrl.join(","));
    if (deduped.length > 0) p.set("keywords", deduped.join(","));
    const query = p.toString() ? `?${p.toString()}` : "";
    navigate(pathCategorySlug === "all" ? `/learn${query}` : `/learn/${pathCategorySlug}${query}`);
  };

  const navigateToGames = (pathCategorySlug: string, kws: string[]) => {
    const deduped = dedupeKeywords(kws);
    const p = buildScopeFilterQuery();
    p.set("nav", pathKeywordsFromUrl.join(","));
    if (deduped.length > 0) p.set("keywords", deduped.join(","));
    const query = p.toString() ? `?${p.toString()}` : "";
    navigate(pathCategorySlug === "all" ? `/games${query}` : `/games/${pathCategorySlug}${query}`);
  };

  // Topics view: click = add keyword to path (navigate deeper)
  const handleKeywordClick = (keyword: string) => {
    const newPathKeywords = [...pathKeywordsFromUrl, keyword];
    const path = categoryName
      ? buildCategoryPath(categoryNameToSlug(categoryName), newPathKeywords)
      : "/categories";
    navigateToSets(path);
  };

  const buildItemsViewPath = () => scopePathWithNav;

  /** Build query params for scope filters (item type, search, rating) for use in Flashcards/Quiz URLs */
  const buildScopeFilterQuery = () => {
    const p = new URLSearchParams();
    if (scopeFilterType !== "all") p.set("filterType", scopeFilterType);
    if (scopeSearchText) p.set("search", scopeSearchText);
    if (scopeRatingMin !== null) p.set("ratingMin", scopeRatingMin.toString());
    if (scopeRatingMax !== null) p.set("ratingMax", scopeRatingMax.toString());
    if (scopeRatingIncludeUnrated) p.set("ratingUnrated", "1");
    if (scopeRatingOnlyUnrated) p.set("ratingOnlyUnrated", "1");
    return p;
  };

  const buildItemsViewSearchParams = (pageNum: number, pageSizeNum: number) => {
    const p = new URLSearchParams(searchParams);
    p.set("view", "items");
    p.set("page", pageNum.toString());
    p.set("pagesize", pageSizeNum.toString());
    if (scopeFilterType !== "all") p.set("filterType", scopeFilterType);
    if (scopeSearchText) p.set("search", scopeSearchText);
    if (scopeRatingMin !== null) p.set("ratingMin", scopeRatingMin.toString());
    if (scopeRatingMax !== null) p.set("ratingMax", scopeRatingMax.toString());
    if (scopeRatingIncludeUnrated) p.set("ratingUnrated", "1");
    if (scopeRatingOnlyUnrated) p.set("ratingOnlyUnrated", "1");
    if (filterKeywordsFromQuery.length > 0) {
      p.set("keywords", filterKeywordsFromQuery.join(","));
    }
    if (tagFromUrl) p.set("tag", tagFromUrl);
    return p;
  };

  const handlePageChange = (newPage: number) => {
    setItemsPage(newPage);
    const path = buildItemsViewPath();
    const p = buildItemsViewSearchParams(newPage, pageSize);
    navigate(`${path}?${p.toString()}`);
  };

  const handlePageSizeChange = (newSize: number) => {
    const path = buildItemsViewPath();
    const p = buildItemsViewSearchParams(1, newSize);
    navigate(`${path}?${p.toString()}`);
  };

  const queueShuffleAnnouncement = (message: string) => {
    pendingShuffleAnnouncementRef.current = message;
    // Clearing first makes a repeated message ("Questions shuffled." twice) announce again.
    setShuffleAnnouncement("");
  };

  // Shuffle and Reshuffle push a history entry with a fresh seed, back on page 1 with filters and page size kept (#996).
  const handleShuffle = () => {
    if (isFetchingItems) return;
    setItemsPage(1);
    const p = buildItemsViewSearchParams(1, pageSize);
    p.set(SHUFFLE_SEED_PARAM, generateShuffleSeed());
    queueShuffleAnnouncement("Questions shuffled.");
    navigate(`${buildItemsViewPath()}?${p.toString()}`);
  };

  const handleRemoveShuffle = () => {
    setItemsPage(1);
    const p = buildItemsViewSearchParams(1, pageSize);
    p.delete(SHUFFLE_SEED_PARAM);
    queueShuffleAnnouncement("Default order restored.");
    navigate(`${buildItemsViewPath()}?${p.toString()}`);
  };

  const listItemsReturnUrl = (categoryName || isAllCategoriesSlug(categorySlugParam))
    ? `${buildItemsViewPath()}?${buildItemsViewSearchParams(itemsPage, pageSize).toString()}`
    : undefined;

  const fromFeatured = searchParams.get("from") === "featured";

  if (isLoading) return <LoadingSpinner />;
  if (error) {
    const errorDetail = getApiErrorMessage(error);
    if (typeof window !== "undefined") {
      console.error("[Categories] Failed to load categories:", errorDetail, error);
    }
    return (
      <ErrorMessage
        message="Failed to load categories"
        errorDetail={errorDetail}
        onRetry={() => refetch()}
      />
    );
  }

  if (categorySlugParam && !isAllCategoriesSlug(categorySlugParam) && !categoryName && categoriesData?.categories) {
    return (
      <div className="px-4 py-6">
        <SEO title="Category not found" noindex />
        <div className="max-w-2xl mx-auto">
          <p className="text-gray-600 mb-4">That category does not exist.</p>
          <Link
            to="/categories"
            className="text-indigo-ink hover:text-indigo-ink"
          >
            ← Back to Categories
          </Link>
        </div>
      </div>
    );
  }

  const handleExport = async () => {
    if (!categoryName || keywordsForStudy.length === 0) return;
    setIsExporting(true);
    setExportError(null);
    try {
      const data = await itemsApi.exportItems(categoryName, keywordsForStudy);
      const json = JSON.stringify(data, null, 2);
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const parts = [categoryName.toLowerCase(), ...keywordsForStudy.map((k) => k.toLowerCase())];
      const filename = parts.join(".") + ".json";
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(getServerErrorMessage(err, "Could not export. Please try again."));
    } finally {
      setIsExporting(false);
    }
  };

  // One message serves the desktop and the mobile Export button.
  const exportErrorMessage = exportError ? (
    <div role="alert">
      <ErrorMessage message={exportError} />
    </div>
  ) : null;

  if (activeView === "items" && (categoryName || isAllCategoriesSlug(categorySlugParam))) {
    if (isLoadingItems) return <LoadingSpinner />;
    if (itemsError) {
      const itemsErrorDetail = getApiErrorMessage(itemsError);
      if (typeof window !== "undefined") {
        console.error("[Categories] Failed to load items:", itemsErrorDetail, itemsError);
      }
      return (
        <ErrorMessage
          message="Failed to load questions"
          errorDetail={itemsErrorDetail}
          onRetry={() => refetchItems()}
        />
      );
    }

    const scopePath = scopePathWithNav;

    return (
      <>
        <SEO
          title={showLanding ? (landing.seoTitle ?? generatedSeo.title) : "All categories"}
          description={showLanding ? (landing.seoDescription ?? generatedSeo.description) : "Browse questions across all categories on Quizymode."}
          canonical={`https://www.quizymode.com${scopePath}`}
          noindex={scopeIsEmpty}
        />
        <div className="space-y-4 px-3 py-4 sm:px-0">
          {fromFeatured && (
            <Link
              to="/featured"
              className="inline-flex items-center gap-1 text-sm font-medium text-indigo-400 hover:text-on-panel-muted"
            >
              <ChevronLeftIcon className="h-4 w-4" />
              Back to Featured
            </Link>
          )}
          {!categoryName ? (
            <CategoryPageHero
              theme={categoriesOverviewTheme}
              eyebrow="Public question bank"
              title="Browse across all categories"
              description="Search across public questions, narrow by category and keywords, and jump straight into flashcards or quiz mode."
            />
          ) : null}

          <section className="rounded-[30px] border border-on-panel/10 bg-surface/95 p-3 shadow-2xl shadow-slate-950/20 backdrop-blur sm:p-5">
            {landingHeader}
            <ScopeSecondaryBar
              scopeType="category"
              activeMode="list"
              availableModes={categoryAvailableModes}
              onModeChange={(mode) => {
                const path = scopePathWithNav;
                const kw = keywordsForStudy;
                if (mode === "sets") navigateToSets(path);
                else if (mode === "explore") navigateToExplore(categoryName ? categoryNameToSlug(categoryName)! : "all", kw, scopeFilteredItems);
                else if (mode === "quiz") navigateToQuiz(categoryName ? categoryNameToSlug(categoryName)! : "all", kw, scopeFilteredItems);
                else if (mode === "learn") navigateToLearn(categoryName ? categoryNameToSlug(categoryName)! : "all", kw);
                else if (mode === "games") navigateToGames(categoryName ? categoryNameToSlug(categoryName)! : "all", kw);
              }}
              endSlot={
                isAuthenticated && categoryName ? (
                  <div className="hidden items-center gap-2 sm:inline-flex">
                    {keywordsForStudy.length > 0 && (
                      <button
                        onClick={handleExport}
                        disabled={isExporting}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        title="Export items as seed JSON"
                      >
                        <ArrowDownTrayIcon className="h-4 w-4" />
                        {isExporting ? "Exporting…" : "Export"}
                      </button>
                    )}
                    <Link
                      to={buildAddItemsPathWithParams(
                        categoryName,
                        pathKeywordsFromUrl,
                        filterKeywordsFromQuery
                      )}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700"
                      title="Add questions for this category and navigation path"
                    >
                      <PlusIcon className="h-4 w-4" />
                      Add
                    </Link>
                  </div>
                ) : null
              }
            />
            <FilterControlBar
              hasActiveFilters={
                !isAllCategoriesSlug(categorySlugParam) ||
                keywordsFromUrlOrQuery.length > 0 ||
                hasActiveScopeFilters
              }
              activeFilterCount={appliedRefinementCount}
              onOpenFilters={() => setShowFilters(true)}
              showAnswers={showAnswers}
              onToggleShowAnswers={toggleShowAnswers}
              showAnswersDisabled={!answersReady}
              listenAllState={ttsSupported ? listenAllState : undefined}
              onListenAll={ttsSupported ? handleListenAll : undefined}
              onStopListening={stopListening}
              listenError={listenError}
              onShuffle={scopeTotalCount >= 2 ? handleShuffle : undefined}
              shuffleActive={!!shuffleSeed}
              shuffleBusy={isFetchingItems}
              middleSlot={
                isAuthenticated && categoryName ? (
                  <div className="inline-flex items-center gap-2 sm:hidden">
                    {keywordsForStudy.length > 0 && (
                      <button
                        onClick={handleExport}
                        disabled={isExporting}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-surface px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        title="Export items as seed JSON"
                      >
                        <ArrowDownTrayIcon className="h-4 w-4" />
                        {isExporting ? "Exporting…" : "Export"}
                      </button>
                    )}
                    <Link
                      to={buildAddItemsPathWithParams(
                        categoryName,
                        pathKeywordsFromUrl,
                        filterKeywordsFromQuery
                      )}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700"
                      title="Add questions for this category and navigation path"
                    >
                      <PlusIcon className="h-4 w-4" />
                      Add
                    </Link>
                  </div>
                ) : null
              }
              onOpenMap={() => setShowMapModal(true)}
            />
            <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
              {shuffleAnnouncement}
            </div>
            {exportErrorMessage}
            {hasRatingFilter && ratingsError && (
              <div role="alert">
                <ErrorMessage
                  message={getServerErrorMessage(ratingsError, "Could not load ratings. Try again.")}
                  onRetry={() => void refetchRatings()}
                />
              </div>
            )}
            <FilterBottomSheet
              isOpen={showFilters}
              onClose={() => setShowFilters(false)}
              hasActiveFilters={
                !isAllCategoriesSlug(categorySlugParam) ||
                keywordsFromUrlOrQuery.length > 0 ||
                hasActiveScopeFilters
              }
              onClearAll={() => {
                setFilterCategorySlug(categorySlugParam ?? getAllCategoriesSlug());
                // Pending keywords go back to the navigation path, so a later Apply keeps the scope.
                setFilterKeywords(isAllCategoriesSlug(categorySlugParam) ? [] : pathKeywordsFromUrl);
                setScopeFilterType("all");
                setScopeSearchText("");
                setScopeRatingMin(null);
                setScopeRatingMax(null);
                setScopeRatingIncludeUnrated(false);
                setScopeRatingOnlyUnrated(false);
                setActiveScopeFilters(new Set());
                // Clear all removes applied URL refinements (tags, tag, search, type, rating) and keeps the navigation scope and other params.
                const clearedParams = new URLSearchParams(searchParams);
                stripEphemeralFilterParams(clearedParams);
                clearedParams.delete("keywords");
                clearedParams.delete("tag");
                if ((activeView as string) === "sets") {
                  clearedParams.delete("page");
                  clearedParams.delete("pagesize");
                } else {
                  clearedParams.set("page", "1");
                }
                if (shuffleSeed) {
                  setItemsPage(1);
                  queueShuffleAnnouncement("Default order restored.");
                }
                navigate(`${buildCategoryPath(categorySlugParam ?? getAllCategoriesSlug(), pathKeywordsFromUrl)}?${clearedParams.toString()}`);
              }}
            >
              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gray-500">
                    Keywords
                  </label>
                  <KeywordFilterCombobox
                    options={allItemKeywords.filter(
                      (k) =>
                        !filterKeywordsFromQuery.some(
                          (s) => s.toLowerCase() === k.toLowerCase()
                        )
                    )}
                    onAdd={(kw) =>
                      navigateToItems(
                        scopePathWithNav,
                        true,
                        undefined,
                        dedupeKeywords([...filterKeywordsFromQuery, kw])
                      )
                    }
                  />
                  <p className="mt-1 text-xs text-gray-500" data-testid="keyword-suggestion-scope">
                    Suggestions come only from the questions loaded on this page.
                  </p>
                  {filterKeywordsFromQuery.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {filterKeywordsFromQuery.map((kw) => (
                        <button
                          key={kw}
                          type="button"
                          onClick={() => removeTagKeywordFilter(kw)}
                          className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-2.5 py-0.5 text-xs font-medium text-white hover:bg-indigo-700"
                        >
                          {kw}
                          <XMarkIcon className="h-3 w-3" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-end gap-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-500">Category</label>
                    <select
                      value={filterCategorySlug}
                      onChange={(e) => handleFilterCategoryChange(e.target.value)}
                      className="min-w-[10rem] rounded border border-gray-300 px-2 py-1.5 text-sm"
                    >
                      <option value={getAllCategoriesSlug()}>All categories</option>
                      {categoriesData?.categories?.map((c) => (
                        <option key={c.category} value={categoryNameToSlug(c.category)}>
                          {categoryDisplayName(c.category)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <ScopeFilterCombobox
                    label="Primary topic (optional)"
                    value={filterKeywords[0] ?? ""}
                    options={rank1Options}
                    onChange={handleFilterPrimaryTopicChange}
                    placeholder="All topics"
                    disabled={!filterCategorySlug}
                  />
                  <ScopeFilterCombobox
                    label="Subtopic (optional)"
                    value={filterKeywords[1] ?? ""}
                    options={rank2Options}
                    onChange={handleFilterSubtopicChange}
                    placeholder="All subtopics"
                    disabled={!filterKeywords[0]}
                  />
                  <button
                    type="button"
                    onClick={handleApplyFilter}
                    className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
                  >
                    Apply
                  </button>
                </div>
                <AddFiltersSection
                  availableFilters={["itemType", "search", "rating"].filter(
                    (f) => !activeScopeFilters.has(f as FilterType)
                  ) as FilterType[]}
                  onAddFilter={addScopeFilter}
                />
                {activeScopeFilters.has("itemType") && (
                  <ItemTypeFilter
                    value={scopeFilterType}
                    onChange={setScopeFilterType}
                    onRemove={() => removeScopeFilter("itemType")}
                  />
                )}
                {activeScopeFilters.has("search") && (
                  <SearchFilter
                    value={scopeSearchText}
                    onChange={setScopeSearchText}
                    onRemove={() => removeScopeFilter("search")}
                  />
                )}
                {activeScopeFilters.has("rating") && (
                  <RatingFilter
                    value={{
                      min: scopeRatingMin,
                      max: scopeRatingMax,
                      includeUnrated: scopeRatingIncludeUnrated,
                      onlyUnrated: scopeRatingOnlyUnrated,
                    }}
                    onChange={(v) => {
                      setScopeRatingMin(v.min);
                      setScopeRatingMax(v.max);
                      setScopeRatingIncludeUnrated(v.includeUnrated ?? false);
                      setScopeRatingOnlyUnrated(v.onlyUnrated ?? false);
                    }}
                    onRemove={() => removeScopeFilter("rating")}
                  />
                )}
              </div>
            </FilterBottomSheet>
            <ScopePathHeader
              breadcrumb={
                <Breadcrumb
                  categoryName={categoryName}
                  pathKeywords={categoryName ? pathKeywordsFromUrl : filterKeywordsFromQuery}
                  keywordDescriptions={categoryName ? breadcrumbKeywordDescriptions : undefined}
                  onNavigate={(path) => {
                    if (path.includes("?")) navigate(path);
                    else navigateToSets(path);
                  }}
                />
              }
              count={showLanding ? null : scopeTotalCount}
              hint="Browse questions in this scope."
              endSlot={
                <div className="flex items-center gap-1.5">
                  <label className="text-xs text-gray-500">Per page:</label>
                  <select
                    value={pageSize}
                    onChange={(e) =>
                      handlePageSizeChange(parseInt(e.target.value, 10))
                    }
                    className="rounded border-gray-300 text-sm"
                  >
                    {PAGE_SIZE_OPTIONS.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
              }
            />

            <ActiveFilterChips
              chips={activeFilterChips}
              displayNames={activeFilterDisplayNames}
              onRemove={handleRemoveActiveFilter}
              onRemoveShuffle={shuffleSeed ? handleRemoveShuffle : undefined}
            />

            <div aria-busy={isFetchingItems ? true : undefined}>
            {scopeDisplayItems.length === 0 ? (
              <div className="py-12 text-center">
                {itemTagKeywords.length > 0 ? (
                  <>
                    <p className="text-gray-500">No questions match all filters</p>
                    <button
                      type="button"
                      onClick={() => navigateToItems(scopePathWithNav, true, undefined, [])}
                      className="mt-3 inline-flex min-h-[44px] items-center rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
                    >
                      Clear tag filters
                    </button>
                  </>
                ) : (
                  <p className="text-gray-500">No questions found.</p>
                )}
              </div>
            ) : (
              <ItemListSection
                items={scopeDisplayItems}
                totalCount={scopeTotalCount}
                page={itemsPage}
                totalPages={scopeTotalPages}
                onPrevPage={() => handlePageChange(Math.max(1, itemsPage - 1))}
                onNextPage={() =>
                  handlePageChange(Math.min(scopeTotalPages, itemsPage + 1))
                }
                showRatingsAndComments
                returnUrl={listItemsReturnUrl}
                showAnswers={showAnswers}
                revealedIds={revealedIds}
                onToggleReveal={toggleRevealedItem}
                onKeywordClick={(keywordName) => {
                  const lowerName = keywordName.toLowerCase();
                  if (
                    !isAllCategoriesSlug(categorySlugParam) &&
                    pathKeywordsFromUrl.some((k) => k.toLowerCase() === lowerName)
                  ) {
                    return;
                  }
                  const isSelected = filterKeywordsFromQuery.some(
                    (k) => k.toLowerCase() === keywordName.toLowerCase()
                  );
                  const newFilterKeywords = isSelected
                    ? filterKeywordsFromQuery.filter(
                        (k) => k.toLowerCase() !== keywordName.toLowerCase()
                      )
                    : dedupeKeywords([...filterKeywordsFromQuery, keywordName]);
                  navigateToItems(
                    scopePathWithNav,
                    true,
                    undefined,
                    newFilterKeywords
                  );
                }}
                selectedKeywords={[
                  ...(isAllCategoriesSlug(categorySlugParam) ? [] : pathKeywordsFromUrl),
                  ...itemTagKeywords,
                ]}
                renderActions={(item) => (
                  <>
                    <Link
                      to={`/items/${item.id}${itemDetailSearch}`}
                      className="inline-flex rounded-md p-1.5 text-indigo-ink hover:bg-indigo-50 sm:p-2"
                      title="View question details"
                    >
                      <EyeIcon className="h-4 w-4 sm:h-5 sm:w-5" />
                    </Link>
                    {isAuthenticated && (
                      <ItemCollectionControls
                        itemId={item.id}
                        itemCollectionIds={new Set((item.collections ?? []).map((c) => c.id))}
                        onOpenManageCollections={() => setManageCollectionsItemId(item.id)}
                        displayMode="compact-mobile"
                      />
                    )}
                  </>
                )}
              />
            )}
            </div>
            {manageCollectionsItemId && (
              <ItemCollectionsModal
                isOpen={!!manageCollectionsItemId}
                onClose={() => setManageCollectionsItemId(null)}
                itemId={manageCollectionsItemId}
              />
            )}
          </section>
        </div>
        <CategoriesMapModal isOpen={showMapModal} onClose={() => setShowMapModal(false)} />
      </>
    );
  }

  if (categoryName && activeView === "sets") {
    if (isLoadingKeywords) return <LoadingSpinner />;

    return (
      <>
        <SEO
          title={landing.seoTitle ?? generatedSeo.title}
          description={landing.seoDescription ?? generatedSeo.description}
          canonical={`https://www.quizymode.com${scopePathWithNav}${filterKeywordsFromQuery.length > 0 ? `?keywords=${filterKeywordsFromQuery.map(encodeURIComponent).join(",")}` : ""}`}
          noindex={scopeIsEmpty}
        />
        <div className="space-y-4 px-3 py-4 sm:px-0">
          {fromFeatured && (
            <Link
              to="/featured"
              className="inline-flex items-center gap-1 text-sm font-medium text-indigo-400 hover:text-on-panel-muted"
            >
              <ChevronLeftIcon className="h-4 w-4" />
              Back to Featured
            </Link>
          )}
          <section className="rounded-[30px] border border-on-panel/10 bg-surface/95 p-3 shadow-2xl shadow-slate-950/20 backdrop-blur sm:p-5">
            {landingHeader}
            <ScopeSecondaryBar
              scopeType="category"
              activeMode="sets"
              availableModes={categoryAvailableModes}
              onModeChange={(mode) => {
                const path = scopePathWithNav;
                const kw = keywordsForStudy;
                if (mode === "list") navigateToItems(path, true, undefined, filterKeywordsFromQuery);
                else if (mode === "explore") navigateToExplore(categoryNameToSlug(categoryName)!, kw);
                else if (mode === "quiz") navigateToQuiz(categoryNameToSlug(categoryName)!, kw);
                else if (mode === "learn") navigateToLearn(categoryNameToSlug(categoryName)!, kw);
                else if (mode === "games") navigateToGames(categoryNameToSlug(categoryName)!, kw);
              }}
              endSlot={
                isAuthenticated ? (
                  <div className="hidden items-center gap-2 sm:inline-flex">
                    {pathKeywordsFromUrl.length >= 1 && (
                      <button
                        onClick={handleExport}
                        disabled={isExporting}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        title="Export items as seed JSON"
                      >
                        <ArrowDownTrayIcon className="h-4 w-4" />
                        {isExporting ? "Exporting…" : "Export"}
                      </button>
                    )}
                    <Link
                      to={buildAddItemsPathWithParams(
                        categoryName,
                        pathKeywordsFromUrl,
                        filterKeywordsFromQuery
                      )}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700"
                      title="Add questions for this category and navigation path"
                    >
                      <PlusIcon className="h-4 w-4" />
                      Add
                    </Link>
                  </div>
                ) : null
              }
            />
            <FilterControlBar
              hasActiveFilters={
                !isAllCategoriesSlug(categorySlugParam) ||
                keywordsFromUrlOrQuery.length > 0 ||
                hasActiveScopeFilters
              }
              activeFilterCount={appliedRefinementCount}
              onOpenFilters={() => setShowFilters(true)}
              middleSlot={
                isAuthenticated ? (
                  <div className="inline-flex items-center gap-2 sm:hidden">
                    {pathKeywordsFromUrl.length >= 1 && (
                      <button
                        onClick={handleExport}
                        disabled={isExporting}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-surface px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        title="Export items as seed JSON"
                      >
                        <ArrowDownTrayIcon className="h-4 w-4" />
                        {isExporting ? "Exporting…" : "Export"}
                      </button>
                    )}
                    <Link
                      to={buildAddItemsPathWithParams(
                        categoryName,
                        pathKeywordsFromUrl,
                        filterKeywordsFromQuery
                      )}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700"
                      title="Add questions for this category and navigation path"
                    >
                      <PlusIcon className="h-4 w-4" />
                      Add
                    </Link>
                  </div>
                ) : null
              }
              onOpenMap={() => setShowMapModal(true)}
              sortBy={sortBy}
              onSortChange={(s) => handleSortChange(s as SortOption)}
              sortOptions={[
                { value: "name", label: "Name" },
                { value: "count", label: "Question count" },
                { value: "rating", label: "Rating" },
              ]}
            />
            {exportErrorMessage}
            <FilterBottomSheet
              isOpen={showFilters}
              onClose={() => setShowFilters(false)}
              hasActiveFilters={
                !isAllCategoriesSlug(categorySlugParam) ||
                keywordsFromUrlOrQuery.length > 0 ||
                hasActiveScopeFilters
              }
              onClearAll={() => {
                setFilterCategorySlug(categorySlugParam ?? getAllCategoriesSlug());
                // Pending keywords go back to the navigation path, so a later Apply keeps the scope.
                setFilterKeywords(isAllCategoriesSlug(categorySlugParam) ? [] : pathKeywordsFromUrl);
                setScopeFilterType("all");
                setScopeSearchText("");
                setScopeRatingMin(null);
                setScopeRatingMax(null);
                setScopeRatingIncludeUnrated(false);
                setScopeRatingOnlyUnrated(false);
                setActiveScopeFilters(new Set());
                // Clear all removes applied URL refinements (tags, tag, search, type, rating) and keeps the navigation scope and other params.
                const clearedParams = new URLSearchParams(searchParams);
                stripEphemeralFilterParams(clearedParams);
                clearedParams.delete("keywords");
                clearedParams.delete("tag");
                if ((activeView as string) === "sets") {
                  clearedParams.delete("page");
                  clearedParams.delete("pagesize");
                } else {
                  clearedParams.set("page", "1");
                }
                navigate(`${buildCategoryPath(categorySlugParam ?? getAllCategoriesSlug(), pathKeywordsFromUrl)}?${clearedParams.toString()}`);
              }}
            >
              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gray-500">
                    Keywords
                  </label>
                  <KeywordFilterCombobox
                    options={setsViewKeywordOptions.filter(
                      (k) =>
                        !filterKeywordsFromQuery.some(
                          (s) => s.toLowerCase() === k.toLowerCase()
                        )
                    )}
                    onAdd={addTagKeywordFilter}
                  />
                  {filterKeywordsFromQuery.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {filterKeywordsFromQuery.map((kw) => (
                        <button
                          key={kw}
                          type="button"
                          onClick={() => removeTagKeywordFilter(kw)}
                          className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-2.5 py-0.5 text-xs font-medium text-white hover:bg-indigo-700"
                        >
                          {kw}
                          <XMarkIcon className="h-3 w-3" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-end gap-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-500">Category</label>
                    <select
                      value={filterCategorySlug}
                      onChange={(e) => handleFilterCategoryChange(e.target.value)}
                      className="min-w-[10rem] rounded border border-gray-300 px-2 py-1.5 text-sm"
                    >
                      <option value={getAllCategoriesSlug()}>All categories</option>
                      {categoriesData?.categories?.map((c) => (
                        <option key={c.category} value={categoryNameToSlug(c.category)}>
                          {categoryDisplayName(c.category)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <ScopeFilterCombobox
                    label="Primary topic (optional)"
                    value={filterKeywords[0] ?? ""}
                    options={rank1Options}
                    onChange={handleFilterPrimaryTopicChange}
                    placeholder="All topics"
                    disabled={!filterCategorySlug}
                  />
                  <ScopeFilterCombobox
                    label="Subtopic (optional)"
                    value={filterKeywords[1] ?? ""}
                    options={rank2Options}
                    onChange={handleFilterSubtopicChange}
                    placeholder="All subtopics"
                    disabled={!filterKeywords[0]}
                  />
                  <button
                    type="button"
                    onClick={handleApplyFilter}
                    className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
                  >
                    Apply
                  </button>
                </div>
                <AddFiltersSection
                  availableFilters={["itemType", "search", "rating"].filter(
                    (f) => !activeScopeFilters.has(f as FilterType)
                  ) as FilterType[]}
                  onAddFilter={addScopeFilter}
                />
                {activeScopeFilters.has("itemType") && (
                  <ItemTypeFilter
                    value={scopeFilterType}
                    onChange={setScopeFilterType}
                    onRemove={() => removeScopeFilter("itemType")}
                  />
                )}
                {activeScopeFilters.has("search") && (
                  <SearchFilter
                    value={scopeSearchText}
                    onChange={setScopeSearchText}
                    onRemove={() => removeScopeFilter("search")}
                  />
                )}
                {activeScopeFilters.has("rating") && (
                  <RatingFilter
                    value={{
                      min: scopeRatingMin,
                      max: scopeRatingMax,
                      includeUnrated: scopeRatingIncludeUnrated,
                      onlyUnrated: scopeRatingOnlyUnrated,
                    }}
                    onChange={(v) => {
                      setScopeRatingMin(v.min);
                      setScopeRatingMax(v.max);
                      setScopeRatingIncludeUnrated(v.includeUnrated ?? false);
                      setScopeRatingOnlyUnrated(v.onlyUnrated ?? false);
                    }}
                    onRemove={() => removeScopeFilter("rating")}
                  />
                )}
              </div>
            </FilterBottomSheet>
            <ScopePathHeader
              breadcrumb={
                <Breadcrumb
                  categoryName={categoryName}
                  pathKeywords={pathKeywordsFromUrl}
                  keywordDescriptions={breadcrumbKeywordDescriptions}
                  onNavigate={navigateToSets}
                />
              }
              count={showLanding ? null : setsScopeCount}
              hint={
                // The landing header above already shows the description: never print it twice (AC 3.4.6).
                keywordsFromUrl.length === 0 && currentCategoryMeta?.description && !landingShowsCategoryDescription
                  ? currentCategoryMeta.description
                  : "Browse subtopics in this scope."
              }
            />

            {sortedKeywords.length > 0 ? (
              <BucketGridView
                buckets={sortedKeywords.map((kw) => ({
                  id: kw.name,
                  label: keywordLabel(kw.name),
                  itemCount: kw.itemCount,
                  description: kw.description ?? null,
                  averageRating: kw.averageRating ?? null,
                  privateItemCount: kw.privateItemCount ?? 0,
                  backgroundImage: currentCategoryTheme.image,
                  eyebrow: categoryDisplayName(categoryName),
                }))}
                bucketHref={(bucket) =>
                  isLeaf
                    ? undefined
                    : buildCategoryPath(categoryNameToSlug(categoryName), [...pathKeywordsFromUrl, bucket.id])
                }
                onOpenBucket={(bucket) => {
                  if (isLeaf) {
                    navigateToItems(
                      scopePathWithNav,
                      true,
                      bucket.id,
                      filterKeywordsFromQuery
                    );
                  } else {
                    handleKeywordClick(bucket.id);
                  }
                }}
                columnsClassName="grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4"
                compact
              />
            ) : effectiveLeaf ? (
              <div className="mb-6">
                <p className="mb-4 text-gray-600">
                  There are no more subtopics here. Browse questions, use flashcards, or take a quiz.
                </p>
                <div className="flex flex-wrap gap-2">
                  <ActionButtons
                    onListItems={() =>
                      navigateToItems(scopePathWithNav, true, undefined, filterKeywordsFromQuery)
                    }
                    onExplore={() =>
                      navigateToExplore(categoryNameToSlug(categoryName)!, keywordsForStudy)
                    }
                    onQuiz={() =>
                      navigateToQuiz(categoryNameToSlug(categoryName)!, keywordsForStudy)
                    }
                  />
                </div>
              </div>
            ) : (
              <div className="py-12 text-center">
                <p className="mb-4 text-gray-500">No topics in this level.</p>
                <ActionButtons
                  onListItems={() =>
                    navigateToItems(scopePathWithNav, true, undefined, filterKeywordsFromQuery)
                  }
                  onExplore={() =>
                    navigateToExplore(categoryNameToSlug(categoryName)!, keywordsForStudy)
                  }
                  onQuiz={() =>
                    navigateToQuiz(categoryNameToSlug(categoryName)!, keywordsForStudy)
                  }
                />
              </div>
            )}
          </section>
        </div>
      <CategoriesMapModal isOpen={showMapModal} onClose={() => setShowMapModal(false)} />
      </>
    );
  }

  return (
    <>
      <SEO
        title="Categories"
        description="Browse all categories on Quizymode. Find flashcards and quizzes organized by topic."
        canonical="https://www.quizymode.com/categories"
      />
      <div className="bg-panel-deep text-on-panel">
        <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6 lg:px-8 flex flex-col gap-3">
          <div className="rounded-[24px] border border-on-panel/10 bg-panel-deep/70 px-5 py-4 shadow-xl shadow-slate-950/25">
            <h1 className="text-2xl font-semibold text-on-panel">Categories</h1>
            <p className="mt-1 text-sm leading-6 text-on-panel-muted">
              Browse the public question bank by category and jump into topics, flashcards, or quiz mode.
            </p>
          </div>

          <section className="rounded-[24px] border border-on-panel/10 bg-panel-deep/70 p-4 shadow-xl shadow-slate-950/25">
            <div className="flex justify-end pb-2">
              <button
                type="button"
                onClick={() => setShowMapModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-on-panel/20 bg-on-panel/8 px-3 py-1.5 text-sm font-medium text-on-panel transition hover:bg-on-panel/14 hover:text-on-panel"
              >
                Map
              </button>
            </div>
            <BucketGridView
              buckets={sortedAndPaginatedCategories.categories.map((cat) => ({
                id: cat.category,
                label: categoryDisplayName(cat.category),
                itemCount: cat.count,
                description: cat.description ?? cat.shortDescription ?? null,
                averageRating: cat.averageStars ?? null,
                backgroundImage: getCategoryThemeByName(cat.category).image,
              }))}
              columnsClassName="grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-4"
              compact
              bucketHref={(bucket) => buildCategoryPath(categoryNameToSlug(bucket.id))}
              onOpenBucket={(bucket) =>
                navigateToSets(`/categories/${categoryNameToSlug(bucket.id)}`)
              }
            />

            {sortedAndPaginatedCategories.categories.length === 0 && (
              <div className="py-12 text-center">
                <p className="text-slate-400">No categories found.</p>
              </div>
            )}

            {sortedAndPaginatedCategories.totalPages > 1 && (
              <Pagination
                currentPage={categoriesPage}
                totalPages={sortedAndPaginatedCategories.totalPages}
                onPageChange={handleCategoriesPageChange}
              />
            )}
          </section>
        </div>
      </div>
      <CategoriesMapModal isOpen={showMapModal} onClose={() => setShowMapModal(false)} />
    </>
  );
};

function CategoryPageHero({
  theme,
  eyebrow,
  title,
  description,
}: {
  theme: { image: string; accent: string; accentSoft: string };
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <section className="relative overflow-hidden rounded-[32px] border border-on-panel/10 bg-panel-deep shadow-2xl shadow-slate-950/30">
      <img
        src={theme.image}
        alt=""
        className="absolute inset-0 h-full w-full object-cover"
      />
      <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(2,6,23,0.88)_0%,rgba(2,6,23,0.62)_42%,rgba(2,6,23,0.35)_100%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.18)_0%,transparent_34%)]" />
      <div className="relative px-6 py-7 sm:px-8 sm:py-9">
        <div
          className="inline-flex items-center rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.22em] backdrop-blur"
          style={{
            borderColor: `${theme.accent}55`,
            backgroundColor: `${theme.accent}22`,
            color: theme.accentSoft,
          }}
        >
          {eyebrow}
        </div>
        <h1 className="mt-4 max-w-3xl text-3xl font-semibold tracking-tight text-on-panel sm:text-4xl">
          {title}
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-on-panel sm:text-base">
          {description}
        </p>
      </div>
    </section>
  );
}

function Breadcrumb({
  categoryName,
  pathKeywords,
  keywordDescriptions,
  onNavigate,
}: {
  categoryName: string | null;
  pathKeywords: string[];
  keywordDescriptions?: (string | null)[];
  onNavigate: (path: string) => void;
}) {
  const pathSegments: { label: string; path: string; description?: string | null }[] = [];
  if (categoryName) {
    const slug = categoryNameToSlug(categoryName);
    pathSegments.push({ label: categoryDisplayName(categoryName), path: buildCategoryPath(slug, []) });
    pathKeywords.forEach((kw, i) => {
      pathSegments.push({
        label: keywordLabel(kw),
        path: buildCategoryPath(slug, pathKeywords.slice(0, i + 1)),
        description: keywordDescriptions?.[i] ?? undefined,
      });
    });
  } else {
    pathSegments.push({ label: "All categories", path: "/categories" });
    pathKeywords.forEach((kw, i) => {
      pathSegments.push({
        label: keywordLabel(kw),
        path: `/categories?view=items&keywords=${pathKeywords.slice(0, i + 1).map(encodeURIComponent).join(",")}`,
      });
    });
  }

  return (
    <nav className="flex items-center gap-1 text-xs text-gray-600 whitespace-nowrap">
      {pathSegments.map((seg, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 && <BreadcrumbChevron className="h-4 w-4 text-gray-400" />}
          <Link
            to={seg.path}
            onClick={(e) => {
              if (!isPlainLeftClick(e)) return;
              e.preventDefault();
              onNavigate(seg.path);
            }}
            className="text-indigo-ink hover:text-indigo-ink"
            title={seg.description ?? undefined}
          >
            {seg.label}
          </Link>
        </span>
      ))}
    </nav>
  );
}

function ActionButtons({
  onListItems,
  onExplore,
  onQuiz,
}: {
  onListItems: () => void;
  onExplore: () => void;
  onQuiz: () => void;
}) {
  return (
    <>
      <button
        onClick={onListItems}
        className="inline-flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-emerald-600 bg-emerald-50 rounded-md hover:bg-emerald-100"
      >
        <ListBulletIcon className="h-4 w-4" />
        List questions
      </button>
      <button
        onClick={onExplore}
        className="inline-flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-indigo-ink bg-indigo-50 rounded-md hover:bg-indigo-100"
      >
        <MagnifyingGlassIcon className="h-4 w-4" />
        Flashcards mode
      </button>
      <button
        onClick={onQuiz}
        className="inline-flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-purple-600 bg-purple-50 rounded-md hover:bg-purple-100"
      >
        <AcademicCapIcon className="h-4 w-4" />
        Quiz mode
      </button>
    </>
  );
}

function Pagination({
  currentPage,
  totalPages,
  onPageChange,
}: {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}) {
  return (
    <div className="mt-6 flex items-center justify-between border-t border-on-panel/10 px-1 pt-4">
      <div className="flex flex-1 justify-between sm:hidden">
        <button
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          disabled={currentPage === 1}
          className="inline-flex items-center rounded-md border border-on-panel/20 bg-on-panel/8 px-4 py-2 text-sm font-medium text-on-panel-muted hover:bg-on-panel/12 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Previous
        </button>
        <button
          onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
          disabled={currentPage === totalPages}
          className="ml-3 inline-flex items-center rounded-md border border-on-panel/20 bg-on-panel/8 px-4 py-2 text-sm font-medium text-on-panel-muted hover:bg-on-panel/12 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Next
        </button>
      </div>
      <div className="hidden sm:flex sm:flex-1 sm:items-center sm:justify-between">
        <p className="flex gap-1 text-sm text-slate-400">
          <span>Page</span>
          <span className="font-medium text-on-panel">{currentPage}</span>
          <span>of</span>
          <span className="font-medium text-on-panel">{totalPages}</span>
        </p>
        <nav className="isolate inline-flex -space-x-px rounded-md">
          <button
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
            disabled={currentPage === 1}
            className="inline-flex items-center rounded-l-md px-2 py-2 text-slate-400 ring-1 ring-inset ring-on-panel/20 hover:bg-on-panel/10 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ChevronLeftIcon className="h-5 w-5" />
          </button>
          {Array.from({ length: totalPages }, (_, i) => i + 1)
            .filter(
              (p) =>
                p === 1 ||
                p === totalPages ||
                Math.abs(p - currentPage) <= 1
            )
            .map((p, idx, arr) => {
              const showEllipsis = idx > 0 && p - arr[idx - 1] > 1;
              return (
                <div key={p} className="flex items-center">
                  {showEllipsis && (
                    <span className="px-4 py-2 text-sm text-slate-500 ring-1 ring-inset ring-on-panel/20">
                      ...
                    </span>
                  )}
                  <button
                    onClick={() => onPageChange(p)}
                    className={`inline-flex items-center px-4 py-2 text-sm font-semibold ${
                      p === currentPage
                        ? "z-10 bg-indigo-600 text-white"
                        : "text-on-panel-muted ring-1 ring-inset ring-on-panel/20 hover:bg-on-panel/10"
                    }`}
                  >
                    {p}
                  </button>
                </div>
              );
            })}
          <button
            onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
            disabled={currentPage === totalPages}
            className="inline-flex items-center rounded-r-md px-2 py-2 text-slate-400 ring-1 ring-inset ring-on-panel/20 hover:bg-on-panel/10 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ChevronRightIcon className="h-5 w-5" />
          </button>
        </nav>
      </div>
    </div>
  );
}

export default CategoriesPage;
