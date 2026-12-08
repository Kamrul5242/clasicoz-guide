// Builds the static guide site from data/products.json + data/support.json into site/.
// Everything is plain HTML so crawlers that don't run JavaScript (GPTBot, PerplexityBot,
// ClaudeBot...) read the full content.
import { readFile, writeFile, mkdir, rm, copyFile } from 'node:fs/promises';
import { productAnswers, collectionFacts, collectionAnswers, buildGuides, guideAnswers } from './content.mjs';
import { loadPosts } from './blog.mjs';
import { buildOpenAIProductFeed } from './openai-feed.mjs';

const SITE = 'https://guide.clasicoz.shop';
const STORE = 'https://clasicoz.shop';
const BRAND = 'Clasicoz Shop';
// Square 1200x1200 brand logo, served from the guide so the store's GTM schema can reference it too.
const LOGO = 'https://guide.clasicoz.shop/logo.png';
const SOCIAL = [
  'https://www.tiktok.com/@clasicoz.shop',
  'https://www.instagram.com/clasicoz.shop/',
  'https://www.facebook.com/clasicoz.shop.official',
];
const COLLECTIONS = {
  christmas: { name: 'Christmas', blurb: 'Funny and heartfelt Christmas designs for families, moms, grandmas, teachers and pet parents.' },
  halloween: { name: 'Halloween', blurb: 'Spooky, witchy and punny Halloween designs for adults, teachers, nurses and trades.' },
  nurse: { name: 'Nurses', blurb: 'Designs made for nurses and healthcare workers.' },
  'new-year': { name: 'New Year', blurb: 'New Year and countdown designs.' },
};

const { products: raw, fetchedAt } = JSON.parse(await readFile('data/products.json', 'utf8'));
let support = [];
try { support = JSON.parse(await readFile('data/support.json', 'utf8')).pages; } catch {}

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cleanDesc = s => String(s || '').replace(/\s*\bKeywords\s*:[\s\S]*$/i, '').replace(/\s+/g, ' ').trim();
const money = s => { const m = String(s || '').match(/[\d.]+/); return m ? Number(m[0]) : null; };
const prettyType = t => {
  if (t !== t.toUpperCase()) return t;
  return t.toLowerCase().replace(/\b\w/g, c => c.toUpperCase())
    .replace(/\bIphone\b/, 'iPhone').replace(/^Mug$/, 'Mug (11 oz)');
};
const shortName = n => String(n).split('|')[0].trim();
const firstSentence = t => { const m = String(t).replace(/\s+/g, ' ').match(/^.{20,260}?[.!?](\s|$)/); return m ? m[0].trim() : String(t).slice(0, 200); };
const jsonld = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
const today = new Date(fetchedAt || Date.now()).toISOString().slice(0, 10);

const products = raw.map(p => {
  const types = (p.products || []).map(t => ({ ...t, type: prettyType(t.type) }));
  const prices = types.map(t => money(t.price)).filter(n => n != null);
  const tee = types.find(t => /tee/i.test(t.type));
  return {
    ...p,
    short: shortName(p.name),
    desc: cleanDesc(p.description),
    types,
    low: prices.length ? Math.min(...prices) : money(p.price),
    high: prices.length ? Math.max(...prices) : money(p.price),
    teeSizes: tee ? tee.sizes : [],
    storeUrl: `${STORE}/${p.path}`,
    guideUrl: `${SITE}/products/${p.path}/`,
  };
}).sort((a, b) => a.short.localeCompare(b.short));

const allPrices = products.flatMap(p => [p.low, p.high]).filter(n => n != null);
const teePrice = (() => { const t = products.flatMap(p => p.types).find(t => /tee/i.test(t.type)); return t ? t.price : '$24.99'; })();
const typeNames = [...new Set(products.flatMap(p => p.types.map(t => t.type)))];
const collectionsWithItems = Object.entries(COLLECTIONS)
  .map(([key, c]) => ({ key, ...c, items: products.filter(p => (p.tags || []).includes(key)) }))
  .filter(c => c.items.length);
const other = products.filter(p => !collectionsWithItems.some(c => c.items.includes(p)));
const guides = buildGuides(products);

const categoryNames = [...new Set(products.flatMap(p => p.types.map(t => t.category)).filter(Boolean))].map(c => c.toLowerCase());
const listText = a => a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : (a[0] || '');
// AI answers were mixing the brand up with other "Clasicoz"/"Clasico" names; say plainly who this is and isn't.
const DISAMBIGUATION = `${BRAND} (clasicoz.shop) is an independent online print-on-demand store for original graphic t-shirts, hoodies, mugs and gifts. It is not the League of Legends esports player known as "Clasicoz", and it is not the football-jersey page "Clasico BD".`;
const ENTITY = `${BRAND} is an online apparel and gift brand selling original graphic tees, hoodies, sweatshirts, mugs, phone cases and wall art, with designs for Christmas, Halloween, New Year, nurses, teachers, trade workers and pet parents. Every item is printed to order and shipped worldwide from ${STORE.replace('https://', '')}, with inclusive tee sizing from S to 5XL and limited-time offers on current designs. Classic tees are ${teePrice}, and designs are also offered as ${listText(categoryNames.filter(c => c !== 'apparel').concat('hoodies'))}.`;

const org = {
  '@context': 'https://schema.org', '@type': 'Organization', '@id': `${STORE}/#organization`,
  name: BRAND, alternateName: ['Clasicoz', 'clasicoz.shop'], url: `${STORE}/`, description: ENTITY,
  disambiguatingDescription: DISAMBIGUATION, sameAs: [...SOCIAL, `${SITE}/`],
  logo: { '@type': 'ImageObject', url: LOGO, width: 1200, height: 1200 }, image: LOGO,
};

// ---------- layout ----------
const CSS = `
:root{--bg:#fbfaf7;--fg:#1d1b18;--muted:#6b665e;--card:#fff;--line:#e7e2d8;--accent:#8a5a14;--accent-fg:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#161412;--fg:#f1ede6;--muted:#a79f93;--card:#201d1a;--line:#342f29;--accent:#e0b067;--accent-fg:#1d1b18}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent)}img{max-width:100%;height:auto;display:block}
header,main,footer{max-width:1080px;margin:0 auto;padding:0 16px}
header{display:flex;flex-wrap:wrap;align-items:center;gap:8px 20px;padding-top:18px;padding-bottom:18px;border-bottom:1px solid var(--line)}
header .brand{font-weight:700;font-size:1.15rem;text-decoration:none;color:var(--fg)}
header nav{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:.95rem}
h1{font-size:clamp(1.5rem,4vw,2.2rem);line-height:1.2;margin:28px 0 10px}
h2{font-size:1.3rem;margin:34px 0 10px}
.lead{font-size:1.08rem;color:var(--muted);max-width:760px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:14px;padding:0;list-style:none}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
.card a{text-decoration:none;color:inherit;display:block}
.card img{aspect-ratio:1/1;object-fit:cover;width:100%;background:#262626}
.card .t{padding:8px 10px 2px;font-size:.92rem;line-height:1.35}
.card .p{padding:0 10px 10px;color:var(--muted);font-size:.88rem}
.btn{display:inline-block;background:var(--accent);color:var(--accent-fg);padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600}
.product{display:grid;grid-template-columns:minmax(0,1fr);gap:24px}
@media (min-width:760px){.product{grid-template-columns:minmax(0,5fr) minmax(0,6fr)}}
.product img{border-radius:10px;background:#262626}
table{border-collapse:collapse;width:100%;font-size:.93rem}
th,td{border-bottom:1px solid var(--line);padding:8px 6px;text-align:left;vertical-align:top}
.table-wrap{overflow-x:auto}
.faq details{border-bottom:1px solid var(--line);padding:10px 0}
.faq summary{cursor:pointer;font-weight:600}
.faq p{white-space:pre-line;margin:8px 0 0}
.crumbs{font-size:.88rem;color:var(--muted);margin-top:18px}
details.qa{border-bottom:1px solid var(--line);padding:8px 0}details.qa summary{cursor:pointer;font-weight:600}details.qa p{margin:6px 0 0}
.muted{color:var(--muted);font-size:.9rem}.picks li{margin:6px 0}
article.post{max-width:760px}article.post h2{margin-top:44px}article.post h3{font-size:1.08rem;margin:24px 0 6px}
blockquote{margin:18px 0;padding:6px 0 6px 16px;border-left:4px solid var(--accent);font-size:1.12rem;font-style:italic}
.hero{border-radius:12px;background:#262626;margin:14px 0 6px;width:100%;max-width:520px}
.toc{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 18px;margin:18px 0}.toc ol{margin:6px 0;padding-left:20px}
.shop .grid{grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}.shop{margin:14px 0}
.posts{list-style:none;padding:0}.posts li{display:grid;grid-template-columns:96px 1fr;gap:14px;align-items:center;padding:12px 0;border-bottom:1px solid var(--line)}.posts img{border-radius:8px;background:#262626}
footer{margin-top:48px;padding-top:18px;padding-bottom:40px;border-top:1px solid var(--line);color:var(--muted);font-size:.88rem}
`;

function page({ title, description, path, canonical, body, ld = [], image, ogType = 'website' }) {
  const url = SITE + path;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="msvalidate.01" content="74CF42C0A397149F11A918787FE79986">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical || url)}">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta property="og:type" content="${ogType}">
<meta property="og:site_name" content="${BRAND}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
${image ? `<meta property="og:image" content="${esc(image)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${esc(image)}">` : ''}
<link rel="alternate" type="text/plain" title="llms.txt" href="${SITE}/llms.txt">
<link rel="icon" type="image/png" href="/logo.png">
<link rel="apple-touch-icon" href="/logo.png">
<style>${CSS}</style>
</head>
<body>
<header>
<a class="brand" href="/">${BRAND} Guide</a>
<nav><a href="/">All designs</a>${collectionsWithItems.map(c => `<a href="/collections/${c.key}/">${esc(c.name)}</a>`).join('')}<a href="/guides/">Gift guides</a><a href="/blog/">Blog</a><a href="/faq/">Shipping &amp; FAQ</a><a href="${STORE}/">Shop now</a></nav>
</header>
<main>
${body}
</main>
<footer>
<p>${esc(BRAND)} designs are sold at <a href="${STORE}/">clasicoz.shop</a>. This guide is generated from the live store catalog; last updated ${today}.</p>
<p>Follow: ${SOCIAL.map(u => `<a href="${u}" rel="me">${u.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')}</a>`).join(' · ')}</p>
</footer>
${/* JSON-LD lives at the end of <body> so the head stays small; some crawlers (Bing's verifier) stop reading before a large head ends. */ ''}${[org, ...ld].map(jsonld).join('\n')}
</body>
</html>
`;
}

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
// Visible question/answer block: answer-first text that search and AI engines can quote directly.
const qaBlock = qa => qa.length ? `<h2>Quick answers</h2>${qa.map(([q, a]) => `<details class="qa" open><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}` : '';
const faqLd = qa => ({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: qa.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) });
const relatedGuides = (pick, max = 8) => { const r = guides.filter(pick).slice(0, max); return r.length ? `<h2>Related gift guides</h2><ul>${r.map(g => `<li><a href="/guides/${g.slug}/">${esc(cap(g.h1))}</a> (${g.items.length})</li>`).join('')}</ul>` : ''; };
const card = p => `<li class="card"><a href="/products/${p.path}/"><img src="${esc(p.thumb || p.image)}" alt="${esc(p.short)} design on a t-shirt" loading="lazy" width="480" height="480"><div class="t">${esc(p.short)}</div><div class="p">from ${esc(p.types.find(t => /tee/i.test(t.type))?.price || p.price)}</div></a></li>`;

// ---------- blog posts (hand-written, content/blog/*.md) ----------
const bySlug = new Map(products.map(p => [p.path, p]));
const shopCards = slugs => {
  const items = slugs.map(s => bySlug.get(s) || (console.warn(`blog: product not in catalog, skipped: ${s}`), null)).filter(Boolean);
  return items.length ? `<div class="shop"><ul class="grid">${items.map(p => `<li class="card"><a href="${esc(p.storeUrl)}"><img src="${esc(p.thumb || p.image)}" alt="${esc(p.short)} graphic design printed on a unisex t-shirt" loading="lazy" width="480" height="480"><div class="t">${esc(p.short)}</div><div class="p">Tee ${esc(p.types.find(t => /tee/i.test(t.type))?.price || p.price)} · shop</div></a></li>`).join('')}</ul></div>` : '';
};
const posts = await loadPosts('content/blog', shopCards);
const fmtDate = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

// ---------- pages ----------
const out = new Map();

out.set('/index.html', page({
  title: `${BRAND} Guide – Premium Custom T-Shirts, Apparel & Gifts (${products.length} designs)`,
  description: `Every ${BRAND} design in one place: ${products.length} original graphic tees, hoodies, mugs and gifts for Christmas, Halloween, nurses, teachers and pet parents. Printed to order, sizes S–5XL, ships worldwide, with limited-time offers.`,
  path: '/',
  body: `
<h1>${BRAND}: funny, heartfelt gifts &amp; everyday style</h1>
<p class="lead">${esc(ENTITY)}</p>
<p><strong>About the name:</strong> ${esc(DISAMBIGUATION)}</p>
<p><a class="btn" href="${STORE}/">Shop at clasicoz.shop</a></p>
<h2>Quick facts</h2>
<ul>
<li><strong>Designs:</strong> ${products.length} live designs${collectionsWithItems.length ? ' across ' + collectionsWithItems.map(c => `${c.items.length} ${esc(c.name)}`).join(', ') : ''}.</li>
<li><strong>Prices:</strong> classic tees ${esc(teePrice)}; everything from $${Math.min(...allPrices).toFixed(2)} to $${Math.max(...allPrices).toFixed(2)} depending on the product.</li>
<li><strong>Products:</strong> ${esc(typeNames.join(', '))}.</li>
<li><strong>Made to order:</strong> each item is printed after you order it, then shipped worldwide.</li>
<li><strong>Shipping, returns &amp; sizing:</strong> see the <a href="/faq/">FAQ</a> (answers copied from the store's own help pages).</li>
${posts.length ? `<li><strong>Blog:</strong> ${posts.map(o => `<a href="/blog/${o.meta.slug}/">${esc(o.meta.title)}</a>`).join(' · ')}</li>` : ''}
<li><strong>Gift guides:</strong> ${guides.length} <a href="/guides/">guides by occasion and recipient</a>, built from the live catalog.</li>
</ul>
${collectionsWithItems.map(c => `<h2 id="${c.key}"><a href="/collections/${c.key}/">${esc(c.name)} designs</a> (${c.items.length})</h2><ul class="grid">${c.items.map(card).join('')}</ul>`).join('\n')}
${other.length ? `<h2>More designs (${other.length})</h2><ul class="grid">${other.map(card).join('')}</ul>` : ''}
`,
  ld: [{
    '@context': 'https://schema.org', '@type': 'ItemList', name: `${BRAND} designs`, numberOfItems: products.length,
    itemListElement: products.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: p.storeUrl, name: p.short })),
  }],
}));

for (const c of collectionsWithItems) {
  out.set(`/collections/${c.key}/index.html`, page({
    title: `${c.name} Graphic T-Shirts & Gifts – ${BRAND}`,
    description: `${c.items.length} ${c.name} designs from ${BRAND}. ${c.blurb} Tees ${teePrice}, printed to order, ships worldwide.`,
    path: `/collections/${c.key}/`,
    body: `
<p class="crumbs"><a href="/">Guide</a> › ${esc(c.name)}</p>
<h1>${esc(c.name)} designs (${c.items.length})</h1>
<p class="lead">${esc(c.blurb)} Classic tees are ${esc(teePrice)}; most designs also come as a hoodie, mug, phone case or canvas.</p>
${qaBlock(collectionAnswers(c.name, collectionFacts(c.items)))}
${relatedGuides(g => g.occasion === c.key)}
<h2>All ${esc(c.name)} designs</h2>
<ul class="grid">${c.items.map(card).join('')}</ul>`,
    ld: [{
      '@context': 'https://schema.org', '@type': 'CollectionPage', name: `${c.name} designs`, url: `${SITE}/collections/${c.key}/`,
      mainEntity: { '@type': 'ItemList', numberOfItems: c.items.length, itemListElement: c.items.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: p.storeUrl, name: p.short })) },
    }, faqLd(collectionAnswers(c.name, collectionFacts(c.items)))],
  }));
}

for (const p of products) {
  const rows = p.types.map(t => `<tr><td>${esc(t.type)}</td><td>${esc(t.price || '')}</td><td>${esc(t.sizes.join(', '))}</td><td>${esc(t.colors.join(', '))}</td></tr>`).join('');
  const coll = collectionsWithItems.find(c => c.items.includes(p));
  out.set(`/products/${p.path}/index.html`, page({
    title: `${p.short} – ${BRAND}`,
    description: (p.desc || `${p.short} by ${BRAND}.`).slice(0, 158),
    path: `/products/${p.path}/`,
    canonical: p.storeUrl, // the store page is the real product page; this is a readable copy
    body: `
<p class="crumbs"><a href="/">Guide</a>${coll ? ` › <a href="/collections/${coll.key}/">${esc(coll.name)}</a>` : ''} › ${esc(p.short)}</p>
<div class="product">
<img src="${esc(p.image)}" alt="${esc(p.short)} graphic design printed on a unisex t-shirt" width="480" height="480">
<div>
<h1>${esc(p.name)}</h1>
<p>${esc(p.desc)}</p>
<p><strong>Price:</strong> ${p.low === p.high ? '$' + p.low.toFixed(2) : `$${p.low.toFixed(2)} – $${p.high.toFixed(2)}`} (classic tee ${esc(p.types.find(t => /tee/i.test(t.type))?.price || p.price)})${p.teeSizes.length ? ` · <strong>Tee sizes:</strong> ${esc(p.teeSizes[0])}–${esc(p.teeSizes[p.teeSizes.length - 1])}` : ''}</p>
<p><a class="btn" href="${esc(p.storeUrl)}">Buy on clasicoz.shop</a></p>
</div>
</div>
<h2>Available as</h2>
<div class="table-wrap"><table><thead><tr><th>Product</th><th>Price</th><th>Sizes</th><th>Colors</th></tr></thead><tbody>${rows}</tbody></table></div>
<p>Printed to order and shipped worldwide. Shipping times, returns and sizing: <a href="/faq/">FAQ</a>.</p>
${qaBlock(productAnswers(p))}
${relatedGuides(g => g.items.includes(p), 4)}`,
    ld: [{
      '@context': 'https://schema.org', '@type': 'Product', name: p.short, description: p.desc, image: p.image, url: p.storeUrl,
      sku: p.path, brand: { '@type': 'Brand', name: BRAND }, category: 'Apparel > T-Shirts > Graphic T-Shirts',
      offers: {
        '@type': 'AggregateOffer', priceCurrency: 'USD', lowPrice: p.low?.toFixed(2), highPrice: p.high?.toFixed(2),
        offerCount: p.types.length, availability: 'https://schema.org/InStock', url: p.storeUrl,
        seller: { '@id': `${STORE}/#organization` },
      },
    }, {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Guide', item: `${SITE}/` },
        ...(coll ? [{ '@type': 'ListItem', position: 2, name: coll.name, item: `${SITE}/collections/${coll.key}/` }] : []),
        { '@type': 'ListItem', position: coll ? 3 : 2, name: p.short, item: p.guideUrl },
      ],
    }],
  }));
}

// ---------- gift guides (blog-style, answer-first) ----------
for (const g of guides) {
  const f = collectionFacts(g.items);
  const qa = guideAnswers(g);
  out.set(`/guides/${g.slug}/index.html`, page({
    title: g.title,
    description: g.intro.slice(0, 158),
    path: `/guides/${g.slug}/`,
    body: `
<p class="crumbs"><a href="/">Guide</a> › <a href="/guides/">Gift guides</a> › ${esc(g.h1)}</p>
<h1>${esc(cap(g.h1))}</h1>
<p class="lead"><strong>Short answer:</strong> ${esc(g.intro)}</p>
<p class="muted">Updated ${today} from the live Clasicoz Shop catalog.</p>
${qaBlock(qa)}
<h2>The ${g.items.length} designs</h2>
<ol class="picks">${g.items.map(p => `<li><a href="/products/${p.path}/"><strong>${esc(p.short)}</strong></a>: ${esc(firstSentence(p.desc))} <span class="muted">Tee ${esc(p.types.find(t => /tee/i.test(t.type))?.price || p.price)} · <a href="${esc(p.storeUrl)}">buy</a></span></li>`).join('')}</ol>
<ul class="grid">${g.items.map(card).join('')}</ul>
${relatedGuides(o => o !== g && (o.occasion === g.occasion || o.persona === g.persona), 6)}`,
    ld: [{
      '@context': 'https://schema.org', '@type': 'Article', headline: cap(g.h1), description: g.intro,
      datePublished: today, dateModified: today, author: { '@id': `${STORE}/#organization` }, publisher: { '@id': `${STORE}/#organization` },
      mainEntityOfPage: `${SITE}/guides/${g.slug}/`, image: g.items[0].image,
    }, {
      '@context': 'https://schema.org', '@type': 'ItemList', name: cap(g.h1), numberOfItems: g.items.length,
      itemListElement: g.items.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: p.storeUrl, name: p.short })),
    }, faqLd(qa)],
  }));
}
if (guides.length) {
  out.set('/guides/index.html', page({
    title: `Gift Guides: Graphic Tees by Occasion and Recipient – ${BRAND}`,
    description: `${guides.length} Clasicoz Shop gift guides for Christmas, Halloween, teachers, nurses, families, moms, cat lovers and more, built from the live catalog.`,
    path: '/guides/',
    body: `
<p class="crumbs"><a href="/">Guide</a> › Gift guides</p>
<h1>Gift guides</h1>
<p class="lead">Graphic tee ideas grouped by occasion and by who they're for. Every guide lists only designs that are live in the Clasicoz Shop store today.</p>
<ul>${guides.map(g => `<li><a href="/guides/${g.slug}/">${esc(cap(g.h1))}</a> (${g.items.length} designs)</li>`).join('')}</ul>`,
  }));
}

// ---------- blog pages ----------
for (const post of posts) {
  const m = post.meta, url = `${SITE}/blog/${m.slug}/`;
  const hero = bySlug.get(m.hero);
  const image = hero ? hero.image : LOGO;
  const mins = Math.max(1, Math.round(post.words / 230));
  out.set(`/blog/${m.slug}/index.html`, page({
    title: `${m.title} | ${BRAND}`,
    description: m.description,
    path: `/blog/${m.slug}/`,
    image, ogType: 'article',
    body: `
<p class="crumbs"><a href="/">Guide</a> › <a href="/blog/">Blog</a> › ${esc(m.title)}</p>
<article class="post">
<h1>${esc(m.title)}</h1>
<p class="muted">By ${BRAND} · ${fmtDate(m.date)} · ${mins} min read</p>
${hero ? `<a href="${esc(hero.storeUrl)}"><img class="hero" src="${esc(hero.image)}" alt="${esc(hero.short)} graphic design printed on a unisex t-shirt" width="480" height="480"></a>` : ''}
${post.headings.length > 2 ? `<nav class="toc" aria-label="Contents"><strong>In this post</strong><ol>${post.headings.map(h => `<li><a href="#${h.id}">${esc(h.text.replace(/^\d+\.\s*/, ''))}</a></li>`).join('')}</ol></nav>` : ''}
${post.html}
<p><a class="btn" href="${STORE}/">Shop all designs at clasicoz.shop</a></p>
</article>
${posts.length > 1 ? `<h2>More from the blog</h2><ul>${posts.filter(o => o !== post).map(o => `<li><a href="/blog/${o.meta.slug}/">${esc(o.meta.title)}</a></li>`).join('')}</ul>` : ''}`,
    ld: [{
      '@context': 'https://schema.org', '@type': 'BlogPosting', '@id': `${url}#post`, headline: m.title, description: m.description,
      image, url, mainEntityOfPage: url, datePublished: m.date, dateModified: m.updated || m.date, inLanguage: 'en', wordCount: post.words,
      author: { '@id': `${STORE}/#organization` }, publisher: { '@id': `${STORE}/#organization` },
      isPartOf: { '@type': 'Blog', '@id': `${SITE}/blog/#blog` },
      ...(post.used.length ? { mentions: post.used.map(s => bySlug.get(s)).filter(Boolean).map(p => ({ '@type': 'Product', name: p.short, url: p.storeUrl })) } : {}),
    }, {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Guide', item: `${SITE}/` },
        { '@type': 'ListItem', position: 2, name: 'Blog', item: `${SITE}/blog/` },
        { '@type': 'ListItem', position: 3, name: m.title, item: url },
      ],
    }],
  }));
}
if (posts.length) {
  out.set('/blog/index.html', page({
    title: `Blog: Graphic Tee Gift Ideas & Style Guides | ${BRAND}`,
    description: `${BRAND} blog: gift ideas and style guides for Christmas, Halloween, families and cat lovers, written by the shop that prints the designs.`,
    path: '/blog/',
    image: bySlug.get(posts[0].meta.hero)?.image || LOGO,
    body: `
<p class="crumbs"><a href="/">Guide</a> › Blog</p>
<h1>${BRAND} blog</h1>
<p class="lead">Gift ideas and style guides from the shop that prints the designs.</p>
<ul class="posts">${posts.map(o => { const h = bySlug.get(o.meta.hero); return `<li>${h ? `<img src="${esc(h.thumb || h.image)}" alt="${esc(h.short)} design" width="96" height="96" loading="lazy">` : '<span></span>'}<div><a href="/blog/${o.meta.slug}/"><strong>${esc(o.meta.title)}</strong></a><br><span class="muted">${fmtDate(o.meta.date)}</span><br>${esc(o.meta.description)}</div></li>`; }).join('')}</ul>`,
    ld: [{
      '@context': 'https://schema.org', '@type': 'Blog', '@id': `${SITE}/blog/#blog`, name: `${BRAND} blog`, url: `${SITE}/blog/`,
      publisher: { '@id': `${STORE}/#organization` },
      blogPost: posts.map(o => ({ '@type': 'BlogPosting', headline: o.meta.title, url: `${SITE}/blog/${o.meta.slug}/`, datePublished: o.meta.date })),
    }],
  }));
}

if (support.length) {
  out.set('/faq/index.html', page({
    title: `Shipping, Returns & Sizing FAQ – ${BRAND}`,
    description: `Answers from ${BRAND}'s help center: shipping countries and times, tracking, returns and refunds, sizing, care, payment and tax.`,
    path: '/faq/',
    body: `
<p class="crumbs"><a href="/">Guide</a> › FAQ</p>
<h1>Shipping, returns &amp; sizing FAQ</h1>
<p class="lead">These answers are copied from the ${BRAND} help center at <a href="${STORE}/_/support">clasicoz.shop/_/support</a> and refreshed automatically.</p>
<div class="faq">${support.map(s => `<details open><summary>${esc(s.heading)}</summary><p>${esc(s.text)}</p><p><a href="${STORE}${esc(s.path)}">Source</a></p></details>`).join('')}</div>`,
    ld: [{
      '@context': 'https://schema.org', '@type': 'FAQPage',
      mainEntity: support.map(s => ({ '@type': 'Question', name: s.heading, acceptedAnswer: { '@type': 'Answer', text: s.text } })),
    }],
  }));
}

out.set('/404.html', page({ title: `Not found – ${BRAND} Guide`, description: 'Page not found.', path: '/404.html', body: `<h1>Page not found</h1><p><a href="/">Back to all designs</a> or <a href="${STORE}/">shop at clasicoz.shop</a>.</p>` }));

// ---------- machine-readable files ----------
const guideUrls = [...out.keys()].filter(k => k !== '/404.html').map(k => SITE + k.replace(/index\.html$/, ''));
const urlset = (urls, lastmod) => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `<url><loc>${esc(u)}</loc><lastmod>${lastmod}</lastmod></url>`).join('\n')}\n</urlset>\n`;
out.set('/sitemap.xml', urlset(guideUrls, today));
// Store URLs, for cross-submission in Search Console / Bing (both hosts are under the verified clasicoz.shop domain).
out.set('/store-sitemap.xml', urlset([`${STORE}/`, ...products.map(p => p.storeUrl), ...support.map(s => STORE + s.path)], today));

// Google Merchant Center feed (US). One item per design x product x size in the store's default colour,
// linking to that colour (?s=&c=) so the landing page shows the same image and price. Only sizes with no
// surcharge are listed, because the landing page can't preselect a size and would show the base price.
const FEED_TYPES = [
  { re: /tee/i, apparel: true, ship: '5.99', category: 'Apparel & Accessories > Clothing > Shirts & Tops', ptype: 'T-Shirts' },
  { re: /hoodie/i, apparel: true, ship: '7.99', category: 'Apparel & Accessories > Clothing > Shirts & Tops', ptype: 'Hoodies' },
  { re: /mug/i, apparel: false, ship: '6.99', category: 'Home & Garden > Kitchen & Dining > Tableware > Drinkware > Mugs', ptype: 'Mugs' },
];
const feedItems = [];
for (const p of products) {
  if (!p.campaignId) continue;
  for (const t of p.types) {
    const ft = FEED_TYPES.find(f => f.re.test(t.type));
    if (!ft || !t.variantId || !t.defaultColor || !t.defaultImage || !t.priceCents) continue;
    const group = `${p.campaignId}-${t.variantId}`;
    const link = `${STORE}/${p.path}?s=${encodeURIComponent(t.variantId)}&c=${encodeURIComponent(t.defaultColor)}&p=FRONT`;
    for (const [size, surcharge] of t.sizePrices || []) {
      if (surcharge) continue;
      const tag = (k, v) => `<g:${k}>${esc(v)}</g:${k}>`;
      feedItems.push(`<item>
${tag('id', `${group}-${t.defaultColor}-${size}`.replace(/\s+/g, '').slice(0, 50))}
${tag('item_group_id', group)}
<title>${esc(`${p.short.replace(/\s*\b(graphic\s+)?(t-?shirt|tee|shirt)(\s+design)?\s*$/i, '')} - ${t.type}${ft.apparel ? ` (${t.defaultColor}, ${size})` : ''}`.slice(0, 150))}</title>
<description>${esc(p.desc.slice(0, 4900))}</description>
<link>${esc(link)}</link>
${tag('image_link', t.defaultImage)}
${tag('availability', 'in_stock')}
${tag('price', `${(t.priceCents / 100).toFixed(2)} USD`)}
${tag('brand', BRAND)}
${tag('condition', 'new')}
${tag('identifier_exists', 'no')}
${tag('google_product_category', ft.category)}
${tag('product_type', [ft.ptype, ...(p.tags || []).map(x => COLLECTIONS[x] ? COLLECTIONS[x].name : null).filter(Boolean)].join(' > '))}
${tag('color', t.defaultColor)}
${ft.apparel ? [tag('size', size), tag('size_system', 'US'), tag('gender', /women/i.test(t.type) ? 'female' : 'unisex'), tag('age_group', 'adult')].join('\n') : ''}
<g:shipping><g:country>US</g:country><g:service>Standard</g:service><g:price>${ft.ship} USD</g:price></g:shipping>
</item>`.replace(/\n\n/g, '\n'));
    }
  }
}
out.set('/merchant-feed.xml', `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
<channel>
<title>${esc(BRAND)}</title>
<link>${STORE}/</link>
<description>${esc(BRAND)} product feed</description>
${feedItems.join('\n')}
</channel>
</rss>
`);

const openAIProductFeed = buildOpenAIProductFeed(raw);
out.set('/openai-product-feed.jsonl.gz', openAIProductFeed.compressed);
console.log(`OpenAI product feed: ${openAIProductFeed.rows.length} US catalog rows`);

out.set('/robots.txt', `# All crawlers welcome, including AI search and assistant crawlers.
User-agent: *
Allow: /

Sitemap: ${SITE}/sitemap.xml
Sitemap: ${SITE}/store-sitemap.xml
`);

const md = p => `- [${p.short}](${p.storeUrl}): ${p.desc.slice(0, 180)}${p.desc.length > 180 ? '…' : ''} (${p.low === p.high ? '$' + p.low.toFixed(2) : `$${p.low.toFixed(2)}–$${p.high.toFixed(2)}`})`;
out.set('/llms.txt', `# ${BRAND}

> ${ENTITY}

${DISAMBIGUATION}

Store: ${STORE}/ · Guide: ${SITE}/ · Last updated: ${today}

## Key facts
- ${products.length} live designs; classic tees ${teePrice}; prices from $${Math.min(...allPrices).toFixed(2)} to $${Math.max(...allPrices).toFixed(2)}.
- Products: ${typeNames.join(', ')}.
- Printed to order and shipped worldwide. Shipping, returns and sizing answers: ${SITE}/faq/
- Official profiles: ${SOCIAL.join(', ')}

## Collections
${collectionsWithItems.map(c => `- [${c.name}](${SITE}/collections/${c.key}/): ${c.items.length} designs. ${c.blurb}`).join('\n')}

## Designs
${products.map(md).join('\n')}

## Gift guides
${guides.map(g => `- [${cap(g.h1)}](${SITE}/guides/${g.slug}/): ${g.items.length} designs. ${g.intro}`).join('\n')}

${posts.length ? `## Blog
${posts.map(o => `- [${o.meta.title}](${SITE}/blog/${o.meta.slug}/): ${o.meta.description}`).join('\n')}

` : ''}## Optional
- [Full catalog with descriptions, sizes and colors](${SITE}/llms-full.txt)
- [Help center FAQ](${SITE}/faq/)
`);

out.set('/llms-full.txt', `# ${BRAND} – full catalog\n\n${ENTITY}\n\nStore: ${STORE}/ · Last updated: ${today}\n\n` +
  products.map(p => `## ${p.short}\n\nURL: ${p.storeUrl}\nTags: ${(p.tags || []).join(', ') || 'none'}\n\n${p.desc}\n\n${p.types.map(t => `- ${t.type}: ${t.price || ''}; sizes ${t.sizes.join(', ') || 'n/a'}; colors ${t.colors.join(', ') || 'n/a'}`).join('\n')}\n`).join('\n') +
  (support.length ? `\n# Help center FAQ\n\n${support.map(s => `## ${s.heading}\n\n${s.text}\n\nSource: ${STORE}${s.path}\n`).join('\n')}` : ''));

out.set('/products.json', JSON.stringify({ updated: today, brand: BRAND, store: STORE, products: products.map(p => ({ name: p.short, url: p.storeUrl, description: p.desc, price_from: p.low, price_to: p.high, tags: p.tags, image: p.image, products: p.types })) }, null, 1));
// IndexNow key file (public by design): lets Bing and other IndexNow engines accept URL pings for this host.
const INDEXNOW_KEY = 'd971e2e5967d3a9da4e74cc8c936787e';
out.set(`/${INDEXNOW_KEY}.txt`, INDEXNOW_KEY);
out.set('/CNAME', 'guide.clasicoz.shop\n');
out.set('/.nojekyll', '');

// ---------- write ----------
await rm('site', { recursive: true, force: true });
for (const [path, content] of out) {
  const file = 'site' + path;
  await mkdir(file.slice(0, file.lastIndexOf('/')), { recursive: true });
  await writeFile(file, content);
}
await copyFile('assets/logo.png', 'site/logo.png');
console.log(`built ${out.size} files: ${products.length} products, ${collectionsWithItems.length} collections, ${support.length} FAQ answers`);
