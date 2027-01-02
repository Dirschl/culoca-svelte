import { describe, expect, it } from 'vitest';
import { buildGeoHierarchy, buildGeoItemPath } from '$lib/geo/hierarchy';
import { landmarkPhotos, photoDescription, relatedPhotos } from './photos';
import { getHubSeoPolicy, listingPages } from './policy';

describe('public photo navigation', () => {
  const town = { country_slug: 'de', district_slug: 'passau', municipality_slug: 'passau' };
  const make = (id: string, title: string) => ({ id, title, slug: id, path_512: id + '.jpg', ...town });
  const image = make('dom', 'Dom am Abend');
  const church = make('kirche', 'Kirche am Abend, Passau');
  const excluded = [
    { ...make('private', 'Burg'), is_private: true },
    { ...make('hidden', 'Brunnen'), admin_hidden: true },
    { ...make('variant', 'Museum'), group_root_item_id: 'another' },
    { ...make('unlisted', 'Wasserturm'), show_in_main_feed: false }
  ];

  it('links related public photos, without self-links, variants or repeated URLs', () => {
    const links = relatedPhotos(image, [
      image, ...excluded, make('platz', 'Straße mit Häusern'), church, church,
      { ...make('fremd', 'Weiteres Foto'), canonical_path: '/foto/fremd' }
    ]);
    expect(links.map(p => p.href)).toEqual([
      '/de/passau/kirche', '/de/passau/platz', '/de/passau/fremd'
    ]);
  });

  it('keeps only landmarks supported by the image title', () => {
    const photos = [make('ort', 'Wiese, Burghausen'), make('platz', 'Parkplatz bei der Kirche'),
      church, ...excluded, make('baum', 'Baum, Endlkirchen')];
    expect(landmarkPhotos(photos).map(row => row.slug)).toEqual(['kirche']);
  });

  it('shortens only identical district and municipality segments', () => {
    const place = { countrySlug: 'de', stateSlug: 'bayern', regionSlug: 'niederbayern',
      districtSlug: 'passau', municipalitySlug: 'passau' };
    expect(buildGeoHierarchy(place).map(level => level.path).slice(-2)).toEqual([
      '/region/de/bayern/niederbayern', '/region/de/bayern/niederbayern/passau'
    ]);
    expect(buildGeoItemPath({ ...place, itemSlug: 'dom' })).toBe('/de/passau/dom');
    expect(buildGeoItemPath({ countrySlug: 'de', districtSlug: 'altoetting', municipalitySlug: 'altotting',
      itemSlug: 'dom' })).toBe('/de/altoetting/altotting/dom');
  });

  it('normalizes historical country and district slugs without renaming the municipality', () => {
    const place = { countrySlug: 'osterreich', districtSlug: 'braunau-am-inn', municipalitySlug: 'braunau-am-inn' };
    expect(buildGeoItemPath({ ...place, itemSlug: 'bruecke' })).toBe('/at/braunau/braunau-am-inn/bruecke');
    expect(buildGeoHierarchy(place).at(-1)?.path).toBe('/region/at/braunau/braunau-am-inn');
  });

  it('uses the recorded description and date, with a bounded fallback when fields are missing', () => {
    const photo = { ...image, municipality_name: 'Passau', description: 'Der Dom am Abend in Passau.' };
    expect(photoDescription(photo, '3.2.2020')).toBe('Der Dom am Abend in Passau. Aufgenommen am 3.2.2020.');
    expect(photoDescription({ ...photo, description: '' })).toBe('Dom am Abend, Passau');
    expect(photoDescription({ ...photo, description: 'Foto '.repeat(80) }, '3.2.2020').length).toBeLessThanOrEqual(155);
  });

  it('connects all 163 pages in at most eight clicks with valid, ordered links', () => {
    const reached = new Set([1]);
    for (let i = 0; i < 8; i++) {
      for (const page of [...reached]) {
        const links = listingPages(page, 163);
        expect(links.every((n, idx) => n >= 1 && n <= 163 && (!idx || n > links[idx - 1]))).toBe(true);
        links.forEach(n => reached.add(n));
      }
    }
    expect(reached.size).toBe(163);
    expect(listingPages(1, 1)).toEqual([1]);
  });

  it.each([1, 2, 3, 80, 163])('keeps a self-canonical URL on page %i', page => {
    const suffix = page > 1 ? '?seite=' + page : '';
    const policy = getHubSeoPolicy({ basePath: '/foto', page, searchParams: new URLSearchParams(suffix), indexPagination: true });
    expect(policy.canonicalPath).toBe('/foto' + suffix);
    expect(policy.robots).toBe('index, follow');
  });

  it.each(['suche=Dom', 'sort=neu', 'lat=48&lon=12', 'seite=3&seite=4', 'seite=foo'])(
    'does not index search and non-canonical parameters %s', query => {
      const policy = getHubSeoPolicy({ basePath: '/foto', page: 3, searchParams: new URLSearchParams(query),
        hasSearch: query.startsWith('suche'), indexPagination: true });
      expect(policy.robots).toBe('noindex, follow');
      expect(policy.canonicalPath).not.toContain('suche');
    }
  );
});
