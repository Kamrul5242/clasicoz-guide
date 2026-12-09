import { gzipSync } from 'node:zlib';

const STORE_URL = 'https://clasicoz.shop';
const SELLER = 'Clasicoz Shop';

const CATEGORIES = {
  Apparel: 'Apparel & Accessories > Clothing',
  Drinkware: 'Home & Garden > Kitchen & Dining > Tableware > Drinkware',
  'Phone Cases': 'Electronics > Electronics Accessories > Mobile Phone Accessories > Mobile Phone Cases',
  'Canvas Prints': 'Home & Garden > Decor > Artwork',
};

const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
const truncate = (value, max) => Array.from(value).slice(0, max).join('');
const token = value => encodeURIComponent(value).replace(/%20/g, '');
const isPublicHttps = value => {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.');
  } catch {
    return false;
  }
};

export function openAIProductRows(catalog) {
  const rows = [];
  const ids = new Set();
  for (const campaign of catalog) {
    if (campaign.active !== true || campaign.stealthy) continue;
    if (!campaign.campaignId || !/^[a-z0-9-]+$/i.test(campaign.path || '')) {
      throw new Error('Public catalog item is missing a stable campaign ID or storefront path');
    }
    const design = clean(campaign.name?.split('|')[0])
      .replace(/\s*\b(?:graphic\s+)?(?:t-?shirt|tee|shirt)(?:\s+design)?$/i, '').trim();
    if (!design) throw new Error(`Public catalog item ${campaign.path} has no name`);
    const types = campaign.products || [];
    if (!types.length) throw new Error(`No product styles for ${campaign.path}`);
    for (const item of types) {
      const type = clean(item.type);
      const color = clean(item.defaultColor);
      const group = `${campaign.campaignId}-${item.variantId}`;
      if (!type || !color || !item.variantId || !isPublicHttps(item.defaultImage)
        || !Number.isSafeInteger(item.priceCents) || item.priceCents <= 0) {
        throw new Error(`Missing price, image or variant information for ${campaign.path} (${group})`);
      }
      // The source extractor may fall back to the first color's image when its
      // declared default is unavailable. Don't publish that mismatched image as
      // the declared color, and don't guess a substitute or rewrite stable IDs.
      if (!Array.isArray(item.colors) || !item.colors.some(option => clean(option).toLowerCase() === color.toLowerCase())) {
        console.warn(`Skipping ChatGPT feed style ${group}: default color is not listed for ${campaign.path}`);
        continue;
      }

      // The landing URL preselects style and color, not size. Only offer sizes that
      // match its base price; never advertise surcharged sizes at a misleading price.
      const sizes = [...new Set((item.sizePrices || [])
        .filter(([size, surcharge]) => clean(size) && surcharge === 0)
        .map(([size]) => clean(size)))];
      if (!sizes.length) throw new Error(`No documented base-price options for ${campaign.path} (${group})`);
      const url = new URL('/' + campaign.path, STORE_URL);
      url.searchParams.set('s', item.variantId);
      url.searchParams.set('c', color);
      url.searchParams.set('p', 'FRONT');
      for (const size of sizes) {
        const variant = size.toLowerCase() === 'only' ? { color } : { color, size };
        const id = `${group}-${token(color)}-${token(size)}`;
        if (ids.has(id)) throw new Error(`Duplicate feed item ID: ${id}`);
        ids.add(id);
        const suffix = ` - ${type} (${color}${variant.size ? ', ' + size : ''})`;
        const title = truncate(design, Math.max(1, 150 - Array.from(suffix).length)) + suffix;
        rows.push({
          item_id: id,
          group_id: group,
          listing_has_variations: true,
          variant_dict: variant,
          title: truncate(title, 150),
          description: `${design} design printed on a ${color} ${type.toLowerCase()}${variant.size ? ` in size ${size}` : ''}.`,
          url: url.href.replaceAll('+', '%20'),
          brand: SELLER,
          seller_name: SELLER,
          image_url: item.defaultImage,
          availability: 'unknown',
          price: `${(item.priceCents / 100).toFixed(2)} USD`,
          target_countries: ['US'],
          store_country: 'US',
          condition: 'new',
          ...(Object.hasOwn(CATEGORIES, item.category) ? { product_category: CATEGORIES[item.category] } : {}),
          is_eligible_search: true,
          is_eligible_checkout: false,
          is_ads_eligible: false,
        });
      }
    }
  }
  if (!rows.length) throw new Error('Refusing to publish an empty OpenAI product feed');
  return rows.sort((a, b) => a.item_id.localeCompare(b.item_id, 'en'));
}

export function buildOpenAIProductFeed(catalog) {
  const rows = openAIProductRows(catalog);
  const data = Buffer.from(rows.map(row => JSON.stringify(row)).join('\n') + '\n', 'utf8');
  const compressed = gzipSync(data, { level: 9 });
  return { rows, compressed };
}
