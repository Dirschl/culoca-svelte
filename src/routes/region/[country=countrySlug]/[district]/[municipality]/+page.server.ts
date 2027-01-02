import { redirect } from '@sveltejs/kit';
import { buildGeoHubPath, GEO_ROUTE_PREFIX } from '$lib/geo/hierarchy';
import { loadGeoMunicipalityHub, buildGeoHubPageData, loadGeoHubBySegments } from '$lib/seo/hubServer';
import { getHubSeoPolicy } from '$lib/seo/policy';

const PAGE_SIZE = 24;

export const load = async ({
  params,
  url
}: {
  params: { country: string; district: string; municipality: string };
  url: URL;
}) => {
  const page = Math.max(1, Number.parseInt(url.searchParams.get('seite') || '1', 10) || 1);
  const hubSearch = (url.searchParams.get('suche') || '').trim();

  try {
    const hub = await loadGeoHubBySegments(
      params.country,
      [params.district, params.municipality],
      page,
      PAGE_SIZE,
      hubSearch
    );
    const data = buildGeoHubPageData(hub, page, PAGE_SIZE, hubSearch);

    return {
      ...data,
      countryOptions: [],
      seoPolicy: getHubSeoPolicy({
        basePath: data.hubPath,
        page: data.page,
        indexPagination: data.hasItemFeed,
        searchParams: url.searchParams,
        hasSearch: !!hubSearch
      })
    };
  } catch (routeError) {
    if (!(routeError && typeof routeError === 'object' && 'status' in routeError && routeError.status === 404)) {
      throw routeError;
    }
  }

  const hub = await loadGeoMunicipalityHub(
    params.country,
    params.district,
    params.municipality,
    page,
    PAGE_SIZE,
    hubSearch
  );
  const canonicalHubPath =
    buildGeoHubPath({
      countrySlug: hub.countrySlug,
      stateSlug: hub.stateSlug,
      regionSlug: hub.regionSlug,
      districtSlug: hub.districtSlug,
      municipalitySlug: hub.municipalitySlug
    }) || `${GEO_ROUTE_PREFIX}/${params.country}/${params.district}/${params.municipality}`;

  if (canonicalHubPath !== url.pathname) {
    throw redirect(301, canonicalHubPath);
  }

  const data = buildGeoHubPageData(hub, page, PAGE_SIZE, hubSearch);

  return {
    ...data,
    countryOptions: [],
    seoPolicy: getHubSeoPolicy({
      basePath: data.hubPath,
      page: data.page,
      indexPagination: data.hasItemFeed,
      searchParams: url.searchParams,
      hasSearch: !!hubSearch
    })
  };
};
