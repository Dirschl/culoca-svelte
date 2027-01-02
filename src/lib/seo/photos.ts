import { getPublicItemHref } from '$lib/content/routing';
import { trimText } from './site';

type Photo = Parameters<typeof getPublicItemHref>[0] & {
  id: string;
  title?: string | null;
  path_512?: string | null;
  keywords?: string[] | null;
  municipality_name?: string | null;
  district_name?: string | null;
  group_root_item_id?: string | null;
  is_private?: boolean | null;
  admin_hidden?: boolean | null;
  show_in_main_feed?: boolean | null;
};

export type PhotoLink = { href: string; title: string; slug: string; thumbnail: string; place: string };

function words(text: string) {
  return text.toLowerCase().match(/[\p{L}]{4,}/gu) ?? [];
}

function terms(item: Photo) {
  return new Set(words([item.title, ...(item.keywords || [])].join(' ')));
}

function shortTitle(item: Photo) {
  const title = item.title?.trim() || '';
  // Die zweite Komponente enthält gelegentlich den eigentlichen Motivnamen.
  const [subject, extra] = title.split(/,\s*/);
  if (!extra || [item.municipality_name, item.district_name].includes(extra) ||
      /^(Landkreis|Bezirk|Region)\b/i.test(extra) || !sight.test(extra) || sight.test(subject)) return subject;
  return subject + ', ' + extra;
}

export function distinctPhotos(rows: Photo[], limit: number, current?: Photo) {
  const used = new Set<string>();
  const links: PhotoLink[] = [];
  if (current) used.add(getPublicItemHref(current));
  for (const row of rows) {
    if (!row.slug || !row.path_512 || row.is_private || row.admin_hidden ||
        row.group_root_item_id || row.show_in_main_feed === false ||
        row.id === current?.id || row.id === current?.group_root_item_id) continue;
    const href = getPublicItemHref(row);
    const title = shortTitle(row);
    const key = title.toLowerCase().replace(/\s+\d+$/, '').split(/[\s,]+/).sort().join(' ');
    if (!title || !/^\/(?!\/)[^?#\\]+$/.test(href) || used.has(href) || used.has(key)) continue;
    used.add(href);
    used.add(key);
    links.push({ href, title, slug: row.slug, thumbnail: row.path_512, place: row.municipality_name || '' });
    if (links.length === limit) break;
  }
  return links;
}

export function relatedPhotos(current: Photo, rows: Photo[]) {
  const common = terms(current);
  for (const word of words([current.municipality_name, current.district_name, 'Deutschland Österreich Bayern Oberbayern Niederbayern'].join(' '))) {
    common.delete(word);
  }
  const subjects = new Set(words(shortTitle(current)));
  const ranked = rows.map(row => {
    const overlap = [...terms(row)].filter(word => common.has(word)).length;
    const local = current.municipality_slug && current.municipality_slug === row.municipality_slug;
    const titleOverlap = words(shortTitle(row)).filter(word => subjects.has(word)).length;
    return { row, score: (local ? 12 : 0) + titleOverlap * 3 + Math.min(overlap, 8) };
  }).sort((a, b) => b.score - a.score);
  return distinctPhotos(ranked.map(entry => entry.row), 6, current);
}

const sight = /kirche\b|kapelle\b|kloster|basilika|pfarrhof|wallfahrt|rathaus|denkmal|brunnen|museum|schloss|\bburg\b|burgruine|brücke|aussichtsturm|aussichtspunkt|turm\b|wasserfall|marktplatz|stadtplatz|altstadt|stadtmauer|\bdom\b|lehrpfad|naturschutzgebiet/i;

export function landmarkPhotos(rows: Photo[]) {
  const sights = rows.filter(row => sight.test(shortTitle(row)) &&
    !/parkplatz|baustelle|umleitung|parkhaus/i.test(shortTitle(row)));
  // Prägnante, namentlich bezeichnete Bauwerke vor allgemeinen Ortsansichten.
  const score = (row: Photo) => {
    const title = shortTitle(row);
    return (/^(pfarrkirche|kloster|schloss|burg |kapelle|museum|rathaus)/i.test(title) ? 2 : 0)
      - (/luftbild|ortsansicht|ort mit/i.test(title) ? 1 : 0);
  };
  return distinctPhotos(sights.sort((a, b) => score(b) - score(a)), 6);
}

function concise(text: string, limit: number) {
  if (text.length <= limit) return text;
  const part = text.slice(0, limit);
  const end = part.lastIndexOf('. ');
  if (end > 48) return part.slice(0, end + 1);
  const comma = part.lastIndexOf(', ');
  if (comma > 64) return part.slice(0, comma) + '.';
  return trimText(text, limit).replace(/\s+\S*…$/, '…');
}

export function photoDescription(item: {
  title?: string | null; description?: string | null; caption?: string | null;
  municipality_name?: string | null; district_name?: string | null;
  width?: number | null; height?: number | null;
}, date?: string | null) {
  const clean = (s?: string | null) => s?.replace(/\s+/g, ' ').trim() || '';
  const title = clean(item.title);
  const body = (clean(item.description) || clean(item.caption))
    .replace(/([a-zäöüß]{3})\.([A-ZÄÖÜ][a-zäöü])/g, '$1. $2');
  const place = clean(item.municipality_name) || clean(item.district_name);
  const subject = title.split(',')[0].trim();
  const contains = (text: string, term: string) => text.toLowerCase().includes(term.toLowerCase());
  const missingSubject = words(subject).some(word => !contains(body, word)) && subject.length < 45;
  const lead = !body || (missingSubject && !contains(body, subject) && subject.split(/\s+/).length <= 5) ? subject : '';
  const where = place && !contains(lead + ' ' + body.slice(0, 85), place) ? place : '';
  const intro = [lead, where].filter(Boolean).join(', ');
  const format = item.width && item.height
    ? item.width > item.height ? 'Querformat' : item.width < item.height ? 'Hochformat' : 'Quadratformat'
    : '';
  const detail = date && !body.includes(date) && !title.includes(date) ? 'Aufgenommen am ' + date + '.'
    : format && body.length < 65 ? 'Foto im ' + format + '.' : '';
  const description = [intro, body].filter(Boolean).join(' – ') || title || 'Foto auf Culoca';
  const text = concise(description, 155 - (detail ? detail.length + 2 : 0));
  return detail ? text + (/[.!?…]$/.test(text) ? ' ' : '. ') + detail : text;
}
