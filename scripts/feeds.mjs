// News sources. Google News RSS search queries (no key needed, ~100 items each)
// plus direct trade-press feeds. Edit freely: the pipeline tolerates failures.

const gn = (q) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:2d")}&hl=en-US&gl=US&ceid=US:en`;
const gnIN = (q) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:2d")}&hl=en-IN&gl=IN&ceid=IN:en`;

export const QUERIES = [
  // core ad-tech
  "ad tech", "programmatic advertising", "digital advertising", "advertising industry",
  "Google ad tech antitrust", "Google search antitrust remedy", "third-party cookies Chrome",
  "Privacy Sandbox", "contextual advertising", "connected TV advertising", "retail media network",
  "The Trade Desk", "Amazon ads", "Meta advertising", "Microsoft advertising", "Yahoo DSP",
  "Criteo", "Magnite", "PubMatic", "AppLovin", "Taboola", "Outbrain Teads", "Media.net",
  "brand safety advertising", "ad fraud",
  // AI x publishers / search
  "AI search publishers traffic", "OpenAI advertising", "ChatGPT ads", "Perplexity publishers",
  "Google AI Overviews publishers", "generative AI marketing",
  // policy & macro an exec should not miss
  "data privacy regulation", "FTC advertising", "EU Digital Markets Act",
  "Nasdaq tech stocks", "Federal Reserve interest rates",
];

export const QUERIES_IN = [
  "digital advertising India", "DPDP Act data protection India", "Indian startup funding",
  "Reliance Jio advertising", "RBI policy",
];

export const DIRECT_FEEDS = [
  "https://www.adexchanger.com/feed/",
  "https://digiday.com/feed/",
  "https://www.adweek.com/feed/",
  "https://searchengineland.com/feed",
  "https://techcrunch.com/feed/",
  "https://www.theverge.com/rss/index.xml",
  "https://www.marketingdive.com/feeds/news/",
  "https://www.campaignasia.com/rss/newsarticles.ashx",
];

export function allFeedUrls() {
  return [
    ...QUERIES.map((q) => ({ url: gn(q), label: `Google News: ${q}` })),
    ...QUERIES_IN.map((q) => ({ url: gnIN(q), label: `Google News IN: ${q}` })),
    ...DIRECT_FEEDS.map((u) => ({ url: u, label: new URL(u).hostname.replace("www.", "") })),
  ];
}
