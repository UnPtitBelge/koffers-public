/**
 * Koffers Intelligent Merchant, Brand & Market Categorizer (Belgium / EU)
 *
 * 3-Tier Classification Pipeline:
 *   Tier 1: User's personal custom rules (highest priority)
 *   Tier 2: Bank descriptor cleaner + 200+ Belgian/EU brand, market & MCC catalog
 *   Tier 3: Live external lookup for unknown local businesses & brands:
 *           (a) OpenStreetMap Nominatim (Belgium-biased shop/amenity/brand tags)
 *           (b) Wikidata Entity Search (international brands, SaaS, retailers)
 *           (c) Optional Cloudflare Workers AI binding (if `env.AI` is configured)
 *
 * Privacy Guard:
 *   Live lookup is off unless the user turns it on.
 *   Strips IBANs, card digits, dates, amounts, and payment codes before any
 *   external lookup, and never sends personal P2P transfer names externally.
 */

export const VALID_CATEGORIES = [
  "Income", "Salary", "Self-employment", "Student Paycheck",
  "Allowance / Support",
  "Kot / Housing",
  "Utilities & Telecom",
  "Groceries",
  "Transportation",
  "Dining & Cafés",
  "Study & Books",
  "Shopping",
  "Subscriptions",
  "Healthcare",
  "Insurance",
  "Travel",
  "Taxes & Fines",
  "Other",
  "Savings & Investing",
  "Business expenses",
  "Internal Transfer"
];

// What a merchant lookup by AI may answer, apart from the user's own categories and "Other".
export const NOT_SPENDING = [
  "Income", "Salary", "Self-employment", "Student Paycheck", "Allowance / Support",
  "Savings & Investing", "Business expenses", "Internal Transfer", "Other"
];
export const SPENDING_CATEGORIES = VALID_CATEGORIES.filter((c) => !NOT_SPENDING.includes(c));

export const AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

// Comprehensive Belgian & European brand/business/market catalog
// Sorted by specificity; checked against normalized, noise-stripped descriptors.
export const BELGIAN_BRAND_CATALOG = [
  // --- TAXES & FINES ---
  // First, and never the bare word "police": in French it is also an insurance policy.
  {
    category: "Taxes & Fines", keywords: [
      "fod", "spf", "justonweb", "amende", "boete", "verkeersboete", "gas-boete",
      "perception immediate", "perception immédiate", "onmiddellijke inning", "politiezone",
      "lokale politie", "federale politie", "zone de police", "police locale", "police federale", "police fédérale",
      "taxe", "belasting", "impot", "impôt", "precompte", "précompte", "voorheffing", "vlabel",
      "douane", "huissier", "gerechtsdeurwaarder"
    ]
  },

  // --- GROCERIES & MARKETS ---
  {
    category: "Groceries", keywords: [
      "delhaize", "ad delhaize", "proxy delhaize", "shop & go", "shop&go",
      "colruyt", "okay", "bio-planet", "bioplanet", "collect&go", "collect and go", "spar",
      "carrefour", "carrefour market", "carrefour express", "carrefour hyper",
      "albert heijn", "ah to go", "lidl", "aldi", "intermarche", "intermarché",
      "match", "smatch", "cora", "alvo", "louis delhaize", "makro",
      "picard", "farm", "färm", "sequoia", "barn bio", "the barn", "rob gourmets",
      "kazidomi", "crisp", "hellofresh", "too good to go", "tgtg", "gorillas", "getir",
      "boulangerie", "bakkerij", "patisserie", "boucherie", "slagerij", "poissonnerie",
      "viswinkel", "fromagerie", "kaaswinkel", "primeur", "groenten", "fruitwinkel",
      "epicerie", "épicerie", "supermarche", "supermarché", "supermarkt", "voeding",
      "alimentation", "night shop", "nightshop", "mini market", "minimarket",
      "marche", "marché", "markt", "zondagsmarkt", "weekmarkt", "avondmarkt", "bioshop", "biowinkel", "organic market",
      "kam yuen", "jin long", "tagawa", "shilla", "freshmed", "fresh med", "exotic market"
    ]
  },

  // --- DINING, CAFÉS & TAKEAWAY ---
  {
    category: "Dining & Cafés", keywords: [
      "exki", "panos", "paul ", "le pain quotidien", "pain quotidien",
      "quick", "mcdonald", "mc donald", "mcdo", "burger king", "kfc", "five guys", "hector chicken",
      "domino", "pizza hut", "pizzahut", "deliveroo", "uber eats", "ubereats",
      "takeaway", "thuisbezorgd", "just eat", "wolt",
      "starbucks", "pret a manger", "pret à manger", "coffee company", "or coffee",
      "mok coffee", "kaffabar", "buddys", "corica", "belga", "cafe belga",
      "bavet", "ellis gourmet", "ellis burger", "manhattn", "black and white burger",
      "otacos", "o'tacos", "tacos", "kebab", "durum", "dürüm", "pita", "shoarma",
      "frituur", "friterie", "fritkot", "maison antoine", "frit flagey",
      "sushi", "makisu", "poke", "poké", "hawaiian poke", "wok", "ramen", "noodle",
      "brasserie", "bistro", "bistrot", "trattoria", "osteria", "pizzeria", "restaurant",
      "resto", "resto u", "alma ", "cantine", "taverne", "eetcafe", "eetcafé",
      "cafe", "café", "cafetaria", "cafeteria", "cafétéria", "koffie", "koffiehuis", "bar ", "pub ", "guinguette", "taproom", "brewery",
      "chocolatier", "neuhaus", "leonidas", "galler", "marcolini", "glacier", "gelato", "ijssalon",
      "dunkin", "waffle", "gaufre", "creperie", "crêperie", "sandwich", "broodjes"
    ]
  },

  // --- TRANSPORTATION & MOBILITY ---
  {
    category: "Transportation", keywords: [
      "nmbs", "sncb", "stib", "mivb", "de lijn", "delijn", "tec ", "infotec",
      "villo", "velo antwerpen", "blue-bike", "bluebike", "swapfiets",
      "dott", "lime", "tier ", "voi ", "bird ", "bolt", "uber", "heetch", "taxis verts",
      "poppy", "cambio", "miles mobility", "getaround", "sixt", "hertz", "europcar",
      "flixbus", "blablacar", "eurostar", "thalys", "ouigo", "ns ", "sncf", "db bahn",
      "interparking", "q-park", "qpark", "indigo park", "4411", "seety", "parking", "parkeer",
      "totalenergies", "total ", "shell", "q8", "esso", "texaco", "dats 24", "dats24",
      "lukoil", "gabriels", "gabriëls", "octa+", "tinq", "fastned", "allego", "ionity", "tesla supercharger",
      "auto5", "carglass", "mister auto", "decathlon velo"
    ]
  },

  // --- UTILITIES & TELECOM ---
  {
    category: "Utilities & Telecom", keywords: [
      "proximus", "scarlet", "mobile vikings", "viking", "telenet", "base ", "orange belgium",
      "orange be", "hey telecom", "hey!", "voo ", "edpnet", "digi belgium", "lycamobile", "jim mobile",
      "engie", "electrabel", "luminus", "eneco", "mega ", "bolt energie", "octa+ energie",
      "totalenergies power", "lampiris", "essent", "elegant ", "cociter", "ecopower",
      "vivaqua", "swde", "farys", "de watergroep", "water-link", "pidpa", "inbw",
      "sibelga", "fluvius", "ores", "resa", "elia", "bpost", "postnl", "mondial relay", "dpd"
    ]
  },

  // --- KOT / HOUSING ---
  {
    category: "Kot / Housing", keywords: [
      "loyer", "huur", "huurgeld", "huishuur", "kot", "upkot", "xior", "brik", "kots", "studentenkamers",
      "syndic", "immoweb", "century 21", "era immo", "trevi", "caution", "waarborg"
    ]
  },

  // --- STUDY & BOOKS ---
  {
    category: "Study & Books", keywords: [
      "standaard boekhandel", "fnac", "club ", "filigranes", "waterstones", "tropismes",
      "acco", "story-scientia", "presses universitaires", "pub ulb", "duc ",
      "copycenter", "copy center", "mister copy", "mr copy", "print", "printshop", "copyshop", "repro", "reprograph", "papeterie", "ava ",
      "ulb", "vub", "uclouvain", "ku leuven", "kuleuven", "ugent", "uantwerpen", "uliege", "unamur",
      "umons", "uhasselt", "usaintlouis", "ephec", "ichec", "odisee", "hogent", "artevelde", "thomas more", "kdg",
      "minerval", "studiegeld", "tuition", "inscription", "inschrijving",
      "coursera", "udemy", "edx", "brilliant.org", "datacamp", "overleaf", "notion",
      "openai", "chatgpt", "anthropic", "claude.ai", "perplexity", "github", "jetbrains", "figma", "wolfram"
    ]
  },

  // --- SUBSCRIPTIONS & DIGITAL ---
  {
    category: "Subscriptions", keywords: [
      "spotify", "netflix", "disney+", "disney plus", "apple.com/bill", "itunes", "icloud",
      "google one", "google storage", "google play", "youtube", "amazon prime", "prime video",
      "hbo", "max.com", "streamz", "vtm go", "play more", "dazn", "eleven sports", "crunchyroll",
      "basic-fit", "basic fit", "jims", "aspria", "david lloyd", "stadium", "climb up", "arkose", "petite ile",
      "microsoft 365", "office 365", "adobe", "canva", "dropbox", "nordvpn", "proton", "1password", "bitwarden",
      "duolingo", "strava", "headspace", "calm", "audible", "kindle unlimited",
      "playstation", "sony interactive", "steam", "steampowered", "steamgames", "xbox", "nintendo", "twitch", "patreon", "substack",
      "de tijd", "l'echo", "le soir", "la libre", "de standaard", "de morgen", "hln", "nieuwsblad", "knack", "economist", "nytimes"
    ]
  },

  // --- SHOPPING & RETAIL ---
  {
    category: "Shopping", keywords: [
      "coolblue", "bol.com", "bol ", "amazon", "amzn", "mediamarkt", "media markt",
      "vanden borre", "vandenborre", "krefel", "krëfel", "alternate", "megekko", "ldlc", "apple store",
      "ikea", "action", "hema", "zeeman", "wibra", "blokker", "casa ", "jysk", "kwantum", "leen bakker",
      "brico", "gamma", "hubo", "leroy merlin", "aveve", "dille & kamille", "flying tiger", "soeur",
      "decathlon", "a.s.adventure", "as adventure", "intersport", "sport direct", "sports direct",
      "zara", "h&m", "hennes", "uniqlo", "bershka", "pull&bear", "pull and bear", "stradivarius",
      "mango", "primark", "c&a", "jbc", "e5 mode", "veritas", "cos ", "arket", "weekday", "massimo dutti",
      "zalando", "vinted", "asos", "shein", "temu", "aliexpress", "about you",
      "nike", "adidas", "courir", "foot locker", "jd sports", "snipes", "torfs", "brantano",
      "inno", "galeria inno", "rituals", "ici paris xl", "sephora", "yves rocher", "lush", "sostrene grene",
      "di ", "kruidvat", "hema"
    ]
  },

  // --- HEALTHCARE & PHARMACY ---
  {
    category: "Healthcare", keywords: [
      "pharmacie", "apotheek", "multipharma", "lloydspharma", "medi-market", "medimarket",
      "newpharma", "farmaline", "benu", "holland & barrett",
      "mutualite", "mutualité", "mutualiteit", "christelijke mutualiteit", "cm ", "solidaris",
      "partenamut", "helan", "mc ", "neutre", "liberale mutualiteit", "hziv", "caami",
      "dokter", "medecin", "médecin", "dr ", "dr.", "dentiste", "tandarts", "orthodont",
      "hopital", "hôpital", "ziekenhuis", "uz ", "chu ", "clinique", "kliniek", "erasme", "saint-luc", "brugmann", "chirec",
      "kine", "kiné", "kinesist", "kinesith", "kinésith", "physio", "physiother", "osteo", "ostéo", "osteopath", "ostéopath",
      "psy", "psycholog", "psycholoog", "osteopaat", "kinepraxis", "kinépraxis", "kinésist", "psychother", "psychiat", "laboratoire", "laborator", "labo ",
      "opticien", "pearle", "hans anders", "grandoptical", "ace & tate"
    ]
  },

  // --- TRAVEL & ACCOMMODATION ---
  {
    category: "Travel", keywords: [
      "booking.com", "airbnb", "hostelworld", "expedia", "hotels.com", "agoda", "trivago",
      "brussels airlines", "ryanair", "easyjet", "vueling", "transavia", "wizz air", "tui fly",
      "lufthansa", "klm", "air france", "british airways", "iberia", "tap ", "swiss ",
      "hotel", "hôtel", "hostel", "auberge", "ibis", "novotel", "meininger", "a&o ", "generator ",
      "brussels airport", "charleroi airport", "zaventem", "duty free", "sunweb", "neckermann"
    ]
  },

  // --- SAVINGS & INVESTING ---
  {
    category: "Savings & Investing", keywords: [
      "bolero", "degiro", "curvo", "keytrade", "saxo", "medirect", "trade republic",
      "interactive brokers", "ibkr", "bux", "re=bel", "rebel", "lynx", "etoro", "trading 212",
      "yongo", "pensioensparen", "epargne-pension", "épargne-pension", "etf", "vanguard", "ishares", "kraken", "coinbase", "bitvavo"
    ]
  },

  // --- INTERNAL TRANSFERS ---
  {
    category: "Internal Transfer", keywords: [
      "spaarrekening", "compte epargne", "compte épargne", "epargne", "épargne",
      "eigen rekening", "compte propre", "own account", "virement interne", "overdracht eigen",
      "revolut", "wise", "n26", "belfius spaar", "argenta spaar", "kbc spaar", "ing spaar", "keypack"
    ]
  },

  // --- SELF-EMPLOYED SOCIAL INSURANCE ---
  // Before insurance and payroll: "assurances sociales" and "Group S" are theirs. Outgoing only: some also run payrolls.
  // Keep the names in step with FUND_PAYEE in public/situation.js.
  {
    category: "Business expenses", keywords: [
      "group s", "xerius", "liantis", "partena", "acerta", "securex", "avixi", "ucm",
      "caisse d'assurances sociales", "sociaal verzekeringsfonds", "cotisations sociales", "sociale bijdragen", "sociale bijdrage"
    ]
  },

  // --- INSURANCE ---
  // This late: "assurance" and "verzekering" must not win over a mutual fund, a rent, a pension saving or a transfer between own accounts.
  {
    category: "Insurance", keywords: [
      "assurance", "verzekering", "insurance", "assurance habitation", "brandverzekering", "kbc verzekeringen",
      "ethias", "ag insurance", "axa", "baloise", "allianz", "dkv", "p&v", "europ assistance", "flora "
    ]
  },

  // --- PAYROLL ---
  {
    category: "Student Paycheck", keywords: ["jobstudent", "student.be", "studentenjob", "job étudiant", "job etudiant"]
  },
  {
    category: "Salary", keywords: [
      "interim", "randstad", "adecco", "manpower", "synergie", "accent jobs", "tempo-team",
      "start people", "nowjobs", "young talents", "konvert", "unique ", "asap ",
      "salary", "salaire", "salaris", "loon", "loonbetaling", "maandloon", "wedde", "bezoldiging", "remuneration", "rémunération", "payroll",
      "sd worx", "securex", "partena", "liantis", "acerta", "group s", "attentia"
    ]
  },

  // --- ALLOWANCE / SUPPORT ---
  {
    category: "Allowance / Support", keywords: [
      "allocation", "allocations familiales", "famiris", "famiwal", "groeipakket", "kindergeld",
      "bourse", "studietoelage", "studiebeurs", "cpas", "ocmw", "loyer parents", "argent de poche", "zakgeld"
    ]
  }
];

// Standard ISO 18245 Merchant Category Code (MCC) mapping (used when PSD2 bank provides MCC)
const MCC_TO_CATEGORY = {
  "5411": "Groceries", "5422": "Groceries", "5441": "Groceries", "5451": "Groceries", "5462": "Groceries", "5499": "Groceries",
  "5811": "Dining & Cafés", "5812": "Dining & Cafés", "5813": "Dining & Cafés", "5814": "Dining & Cafés",
  "4111": "Transportation", "4112": "Transportation", "4121": "Transportation", "4131": "Transportation", "5541": "Transportation", "5542": "Transportation", "7523": "Transportation",
  "4812": "Utilities & Telecom", "4814": "Utilities & Telecom", "4816": "Utilities & Telecom", "4899": "Utilities & Telecom", "4900": "Utilities & Telecom",
  "5942": "Study & Books", "5943": "Study & Books", "8220": "Study & Books", "8299": "Study & Books",
  "5912": "Healthcare", "8011": "Healthcare", "8021": "Healthcare", "8062": "Healthcare", "8099": "Healthcare",
  "4511": "Travel", "7011": "Travel", "4722": "Travel",
  "5311": "Shopping", "5651": "Shopping", "5691": "Shopping", "5712": "Shopping", "5732": "Shopping", "5941": "Shopping",
  "7997": "Subscriptions", "5815": "Subscriptions", "5816": "Subscriptions", "5817": "Subscriptions", "5818": "Subscriptions",
  "5960": "Insurance", "6300": "Insurance",
  "6211": "Savings & Investing", "6513": "Kot / Housing",
  "9211": "Taxes & Fines", "9222": "Taxes & Fines", "9311": "Taxes & Fines", "9399": "Taxes & Fines"
};

// Catalog groups that would file these names wrongly ("clinique", "médecin", "bpost"). No accents here.
const WRONG_GROUP = {
  "Healthcare": /veterin|dierenarts|dierenkliniek|medecins[\s-]+sans[\s-]+frontieres/,
  "Utilities & Telecom": /bpost[\s-]+ban(k|que)/
};

// Longer names that start other words: "Group Spirit", "partenaire".
const WHOLE_WORDS = new Set(["group s", "partena"]);

// Short keywords must be whole words ("action" is not in "transaction").
// Longer ones also match inside a word, for Dutch compounds such as "Dorpsbakkerij".
const CATALOG = BELGIAN_BRAND_CATALOG.map(({ category, keywords }) => ({
  category,
  keywords: keywords.map((kw) => {
    const word = kw.trim();
    if (word.length > 6 && !WHOLE_WORDS.has(word)) return { word, test: (text) => text.includes(kw) };
    const exact = new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:s|'s)?(?![\\p{L}\\p{N}])`, "u");
    return { word, test: (text) => exact.test(text) };
  })
}));

// Amounts, dates, accounts, phone numbers and references never leave the instance: every number goes,
// except short digits that belong to a name (Q8, N26, 1Password). Keep in step with dropNumbers in public/app.js.
function dropNumbers(text) {
  return text
    // IBANs, in one piece or in groups.
    .replace(/\b[A-Z]{2}\d{2}(?:[A-Z0-9]{10,28}|(?:\s?[A-Z]{4})?(?:\s?\d{2,4}){3,})\b/gi, " ")
    // Amounts with cents, even stuck to a word.
    .replace(/(?:€|(?<!\p{L})eur(?:os?)?)?\s*(?:(?<![\p{L}\p{N}])\d{1,3}(?:[.'\s]\d{3})+|\d+)[.,]\d{2}(?!\d)\s*(?:€|eur(?:os?)?(?!\p{L}))?/giu, " ")
    // Whole amounts, with the currency on either side.
    .replace(/(?:€|(?<!\p{L})eur(?:os?)?)\s*\d[\d.,']*|(?<![\p{L}\p{N}])\d[\d.,']*\s*(?:€|eur(?:os?)?(?!\p{L}))|\d+(?:€|eur(?:os?)?(?!\p{L}))/giu, " ")
    // "LIDL0423" keeps its name, any other word holding four digits is a reference.
    .replace(/(\p{L}{4,})\d{4,}(?![\p{L}\p{N}])/gu, "$1 ")
    .replace(/[\p{L}\p{N}]*\d{4,}[\p{L}\p{N}]*/gu, " ")
    .replace(/(?<![\p{L}\p{N}])\d[\d\s.,:/'-]*(?![\p{L}\p{N}])/gu, " ")
    .replace(/(?:^|\s)[-.,:+]+(?=\s|$)/g, " ").replace(/^[\s\-.,:+]+/, "");
}

/**
 * Strips Belgian/EU bank statement noise so raw descriptors like
 * "BCMC * SUMUP * DELHAIZE ETTERBEEK 1040 BE 19/12" become "delhaize".
 */
export function cleanBankDescriptor(raw) {
  let s = dropNumbers(String(raw || "")).trim();
  if (!s) return "";

  // Remove common Belgian/European payment network prefixes
  const noisePrefixes = [
    /^(?:paiement|betaling|achat|aankoop|domiciliation|domiciliëring|virement|overschrijving|retrait|opname)\s+/gi,
    /^(?:bancontact|bcmc|maestro|visa|mastercard|apple pay|google pay|payconiq|wero|sepa|instant)\s*[:\-*]?\s*/gi,
    /^(?:sumup|zettle|izettle|sq|square|ccv|worldline|adyen|mollie|stripe|paypal|buckaroo|klarna)\s*\*?\s*/gi,
    /^(?:pos|tpe|terminal|card|kaart|cb|mr|mme|nv|sa|bv|bvba|srl|sprl|asbl|vzw)\s+/gi
  ];
  for (let pass = 0; pass < 3; pass++) {
    for (const rx of noisePrefixes) {
      s = s.replace(rx, "");
    }
  }

  // Remove Belgian legal suffixes & trailing city/country noise for cleaner lookups
  s = s
    .replace(/\b(sa|nv|bv|bvba|srl|sprl|asbl|vzw|scrl|cvba|gmbh|ltd|sarl)\b/gi, " ")
    .replace(/\b(belgium|belgique|belgie|belgië|be|brussels|bruxelles|brussel|etterbeek|ixelles|elsene|uccle|ukkel|schaerbeek|anderlecht|woluwe|auderghem|watermael|gent|gand|antwerpen|anvers|leuven|louvain|namur|namen|liege|liège|luik|mons|charleroi|brugge|hasselt|mechelen|kortrijk|wavre|lln|louvain-la-neuve)\b/gi, " ")
    .replace(/[*#|_/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return s;
}

/**
 * Checks if a descriptor looks like a private individual P2P transfer
 * (so we never query external APIs with a friend's/landlord's personal name).
 */
function looksLikePrivateTransfer(raw, cleaned) {
  const lower = String(raw || "").toLowerCase();
  if (/\b(payconiq|wero|tikkie|tricount|splitwise|virement de|overschrijving van)\b/.test(lower)) {
    return true;
  }
  if (!cleaned || cleaned.length < 3 || cleaned.length > 60) return true;
  return false;
}

// A learned rule matches whole words only. Keep in step with hasWords in public/app.js.
const hasWords = (text, keyword) => new RegExp(`(?<![\\p{L}\\p{N}])${keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")}(?![\\p{L}\\p{N}])`, "u").test(text);

/**
 * Tier 1 + Tier 2 deterministic matching (runs instantaneously, offline-safe).
 */
export function classifyLocal({ merchant, amount = 0, mcc = "", userRules = [] }) {
  const rawLower = String(merchant || "").toLowerCase();
  const cleaned = cleanBankDescriptor(merchant);
  const cleanLower = cleaned.toLowerCase();

  // Tier 1: User-defined custom rules (exact priority)
  for (const r of userRules) {
    const kw = String(r.keyword || "").trim().toLowerCase();
    if (!kw || !r.category) continue;
    if ([rawLower, cleanLower].some((text) => r.learned ? hasWords(text, kw) : text.includes(kw))) {
      return {
        category: r.category,
        confidence: 1.0,
        source: "user_rule",
        cleanName: cleaned || merchant,
        matchedKeyword: r.keyword
      };
    }
  }

  // Tier 2a: MCC code if provided by PSD2 bank
  const mccStr = String(mcc || "").trim();
  // An incoming refund from an authority is not a fine or a tax.
  if (mccStr && MCC_TO_CATEGORY[mccStr] && !(amount > 0 && MCC_TO_CATEGORY[mccStr] === "Taxes & Fines")) {
    return {
      category: MCC_TO_CATEGORY[mccStr],
      confidence: 0.92,
      source: "mcc",
      cleanName: cleaned || merchant,
      matchedKeyword: `MCC ${mccStr}`
    };
  }

  // Tier 2b: Comprehensive Belgian & European brand/market catalog
  const unaccented = rawLower.normalize("NFD").replace(/\p{M}/gu, "");
  for (const group of CATALOG) {
    if (WRONG_GROUP[group.category]?.test(unaccented)) continue;
    for (const { word, test } of group.keywords) {
      if (test(rawLower) || test(cleanLower)) {
        // Avoid classifying positive salary transfers as shopping/etc. unless explicit
        if (amount > 0 && !["Salary", "Student Paycheck", "Allowance / Support", "Internal Transfer", "Savings & Investing"].includes(group.category)) {
          continue;
        }
        return {
          category: group.category,
          confidence: 0.95,
          source: "be_brand_catalog",
          cleanName: cleaned || merchant,
          matchedKeyword: word
        };
      }
    }
  }

  return null;
}

// OpenStreetMap place type to category. A key that is not a built-in category is a theme.
const OSM_CATEGORY = new Map(Object.entries({
  pets: "pet pet_grooming veterinary animal_boarding animal_shelter",
  hair: "hairdresser beauty massage tattoo cosmetics perfumery",
  gifts: "ngo charity social_facility blood_donation",
  "Insurance": "insurance",
  bank: "bank",
  outings: "cinema theatre arts_centre museum zoo theme_park attraction gallery nightclub events_venue aquarium concert_hall music_venue",
  sport: "fitness_centre sports_centre swimming_pool climbing sports",
  kids: "toys baby_goods childcare kindergarten",
  home: "doityourself hardware furniture garden_centre interior_decoration houseware kitchen florist paint",
  "Groceries": "supermarket convenience greengrocer bakery butcher deli cheese seafood organic health_food farm grocery pastry confectionery marketplace",
  "Dining & Cafés": "restaurant cafe fast_food bar pub biergarten ice_cream food_court coffee tea chocolate caterer",
  "Healthcare": "pharmacy doctors dentist clinic hospital chemist optician medical_supply hearing_aids physiotherapist",
  "Transportation": "fuel charging_station parking bicycle_rental car_rental car_sharing bicycle car car_repair car_parts tyres vehicle_inspection car_wash bus_station taxi driving_school",
  "Study & Books": "books stationery copyshop newsagent university college school library",
  "Travel": "hotel hostel motel guest_house apartment travel_agency camp_site",
  "Shopping": "clothes shoes electronics computer mobile_phone department_store jewelry fabric bag gift variety_store second_hand sewing haberdashery",
  "Kot / Housing": "estate_agent",
  "Taxes & Fines": "government police courthouse townhall"
}).flatMap(([category, types]) => types.split(" ").map((type) => [type, category])));

export const THEMES = {
  pets: { en: "Pets", fr: "Animaux", nl: "Huisdieren" },
  hair: { en: "Hair & beauty", fr: "Coiffure et beauté", nl: "Kapper en verzorging" },
  gifts: { en: "Donations", fr: "Dons", nl: "Giften" },
  bank: { en: "Bank fees", fr: "Frais bancaires", nl: "Bankkosten" },
  outings: { en: "Outings & culture", fr: "Sorties et culture", nl: "Uitstappen en cultuur" },
  sport: { en: "Sport", fr: "Sport", nl: "Sport" },
  kids: { en: "Children", fr: "Enfants", nl: "Kinderen" },
  home: { en: "Home & garden", fr: "Maison et jardin", nl: "Huis en tuin" },
  online: { en: "Online services", fr: "Services en ligne", nl: "Onlinediensten" }
};

export const bearsLabel = (theme, name) => Object.values(theme).some((label) => label.toLowerCase() === name.toLowerCase());

const comparable = (name) => String(name || "").normalize("NFD").replace(/[\p{M}'’]/gu, "").toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// Places whose name starts with the whole merchant name. They give a category or theme only when they all agree
// and one bears exactly that name: "Auto 5" is cleaned to "Auto", which many other names start with.
export async function findOnMap(name) {
  const none = { places: [], category: "" };
  const wanted = comparable(name);
  if (!wanted) return none;
  const isExact = (found) => found.replaceAll(" ", "") === wanted.replaceAll(" ", "");
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 5000);
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=be&layer=poi&limit=5&q=${encodeURIComponent(name)}`;
    const resp = await fetch(url, {
      headers: {
        "User-Agent": "KoffersPersonalFinance/2.1 (Cloudflare-Worker)",
        "Accept-Language": "fr,nl,en"
      },
      signal: abort.signal
    });
    if (!resp.ok) return none;
    const places = (await resp.json()).filter((place) => {
      const found = comparable(place.name);
      return `${found} `.startsWith(`${wanted} `) || isExact(found);
    }).map((place) => ({ name: String(place.name), type: String(place.type || "") }));
    const categories = new Set(places.map((place) => OSM_CATEGORY.get(place.type.split(";")[0]) || ""));
    const agreed = categories.size === 1 && places.some((place) => isExact(comparable(place.name)));
    return { places, category: agreed ? [...categories][0] : "" };
  } catch {
    return none;
  } finally { clearTimeout(timer); }
}

async function lookupOpenStreetMapBE(cleanName, categories) {
  const { places, category } = await findOnMap(cleanName);
  if (!category) return null;
  const theme = THEMES[category];
  const own = theme && categories.find((c) => bearsLabel(theme, c));
  // A theme the user has no category for stays "Other", so that a suggestion can propose it.
  const known = !theme || own;
  return {
    category: known ? own || category : "Other",
    confidence: known ? 0.85 : 0.25,
    source: known ? "osm_belgium" : "fallback",
    cleanName,
    matchedKeyword: known ? cleanName.toLowerCase() : null,
    detail: `${places[0].type} (${places[0].name})`
  };
}

// Map Wikidata entity descriptions to Koffers categories
function mapDescriptionToCategory(desc) {
  const d = String(desc || "").toLowerCase();
  if (!d) return null;
  if (/(supermarket|grocery|hypermarket|food retailer|bakery|organic food|discount store chain)/.test(d)) return "Groceries";
  if (/(restaurant|fast food|coffeehouse|coffee shop|cafe|café|food delivery|brewery|chocolate|bakery chain)/.test(d)) return "Dining & Cafés";
  if (/(railway|public transport|transit|airline|carsharing|ride-hailing|bike-sharing|gas station|fuel|petrol|bus operator)/.test(d)) return "Transportation";
  if (/(telecommunications|mobile network|internet service|electricity|energy company|utility|postal service)/.test(d)) return "Utilities & Telecom";
  if (/(streaming|subscription|fitness|gym|newspaper|music service|video game|cloud storage|vpn)/.test(d)) return "Subscriptions";
  if (/(pharmacy|drugstore|hospital|healthcare|health insurance|optical|clinic)/.test(d)) return "Healthcare";
  if (/(university|college|bookstore|publisher|educational|e-learning|software company|artificial intelligence)/.test(d)) return "Study & Books";
  if (/(hotel|hostel|airline|travel agency|booking|hospitality)/.test(d)) return "Travel";
  if (/(broker|brokerage|investment|stockbroker|asset management|cryptocurrency exchange)/.test(d)) return "Savings & Investing";
  if (/(retailer|clothing|fashion|department store|e-commerce|electronics store|furniture|sporting goods|cosmetics|shoe)/.test(d)) return "Shopping";
  return null;
}

async function lookupWikidataBrand(cleanName) {
  const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(cleanName)}&language=en&format=json&limit=3`;
  const resp = await fetch(url, {
    headers: { "User-Agent": "KoffersPersonalFinance/2.1 (Cloudflare-Worker)" }
  });
  if (!resp.ok) return null;
  const data = await resp.json();
  const entities = data?.search || [];
  for (const ent of entities) {
    const cat = mapDescriptionToCategory(`${ent.label || ""} ${ent.description || ""}`);
    if (cat) {
      return {
        category: cat,
        confidence: 0.82,
        source: "wikidata",
        cleanName,
        matchedKeyword: cleanName.toLowerCase(),
        detail: `${ent.label}: ${ent.description || ""}`
      };
    }
  }
  return null;
}

/**
 * Full 3-tier classification for a single transaction or merchant test query.
 */
export async function classifyMerchantIntelligent(item, env, userRules = [], { allowExternal = false, categories = [], onLookup = () => {} } = {}) {
  const merchant = String(item.merchant || "").trim();
  const amount = Number(item.amount) || 0;
  const mcc = item.mcc || "";

  // Tier 1 & Tier 2: Local rules + MCC + 200+ Belgian/EU brand dictionary
  const local = classifyLocal({ merchant, amount, mcc, userRules });
  if (local) return local;
  // Do not infer a job or send unknown incoming payments to merchant lookup.
  if (amount > 0) return {
    category: "Income", confidence: 0.25, source: "fallback",
    cleanName: merchant, matchedKeyword: null
  };

  const cleanName = cleanBankDescriptor(merchant);

  // Tier 3: Live external lookup (OpenStreetMap Belgium -> Wikidata -> optional Workers AI)
  if (allowExternal && cleanName && !looksLikePrivateTransfer(merchant, cleanName)) {
    onLookup();
    let found = null;
    try {
      found = await lookupOpenStreetMapBE(cleanName, categories);
    } catch (_) { }

    if (!found) {
      try {
        found = await lookupWikidataBrand(cleanName);
      } catch (_) { }
    }

    // Optional Cloudflare Workers AI fallback if user adds `"ai": { "binding": "AI" }` to wrangler.jsonc
    if (!found && env.AI) {
      try {
        const offered = [...SPENDING_CATEGORIES, ...categories];
        const aiRes = await env.AI.run(AI_MODEL, {
          messages: [
            {
              role: "system",
              content: `Classify a Belgian bank transaction merchant into exactly ONE of these categories: ${[...offered, "Other"].join(", ")}. Answer Other when unsure. Reply with ONLY the exact category name.`
            },
            { role: "user", content: `Merchant: "${cleanName}"` }
          ]
        });
        const guess = String(aiRes?.response || "").trim();
        const exact = offered.find((c) => c.toLowerCase() === guess.toLowerCase());
        if (exact) {
          found = {
            category: exact,
            confidence: 0.78,
            source: "workers_ai",
            cleanName,
            matchedKeyword: cleanName.toLowerCase()
          };
        }
      } catch (_) { }
    }

    if (found) {
      return found;
    }
  }

  // Safe fallback
  return {
    category: "Other",
    confidence: 0.25,
    source: "fallback",
    cleanName: cleanName || merchant,
    matchedKeyword: null
  };
}
