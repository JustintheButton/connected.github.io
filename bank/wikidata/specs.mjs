// One Wikidata query per question. Each `where` is a SPARQL fragment that binds ?item to things
// that answer the question; fetch.mjs ranks them by how many Wikipedias have an article about
// them (wikibase:sitelinks, a fair stand-in for "how well known"), keeps those with at least
// `min` and an English Wikipedia article, and takes the top `limit`.

const wd = qs => qs.map(q => "wd:" + q).join(" ");
// A person whose occupation is one of these (or a narrower kind of one).
// (Paths like wdt:P31/wdt:P279* are walked from the bound end, the class; spelling them as two
// triples let the query planner start from every item in Wikidata and time out.)
const occ = (...qs) => `VALUES ?occTop { ${wd(qs)} } ?item wdt:P106/wdt:P279* ?occTop .`;
// An instance of one of these classes or of any narrower class.
const isa = (...qs) => `VALUES ?top { ${wd(qs)} } ?item wdt:P31/wdt:P279* ?top .`;
// Same, but at most one step down the class tree (for classes with millions of members).
const isa1 = (...qs) => `VALUES ?top { ${wd(qs)} } { ?item wdt:P31 ?top } UNION { ?item wdt:P31/wdt:P279 ?top }`;
// A kind of thing (a class itself, like "cheddar" under "cheese") or an instance of one.
const kind = (...qs) => `VALUES ?top { ${wd(qs)} } { ?item wdt:P279+ ?top } UNION { ?item wdt:P31/wdt:P279* ?top }`;
const current = `FILTER NOT EXISTS { ?item wdt:P576 ?gone }`;
const european = `FILTER EXISTS { ?item wdt:P27 ?cit . ?cit wdt:P30 wd:Q46 }`;
const year = (v, op, y) => `?item wdt:${v} ?${v}d . FILTER(YEAR(?${v}d) ${op} ${y})`;

export const SPECS = {
  // Art
  "Name a Renaissance artist": { surnames: true, min: 10, limit: 200, desc: /paint|sculpt|artist|architect|polymath|printmaker|engraver|draughts|goldsmith/i, pool: 600,
    where: `VALUES ?mv { wd:Q4692 wd:Q1474884 wd:Q1472236 wd:Q610877 wd:Q131808 wd:Q2914470 } ?item wdt:P135 ?mv ; wdt:P31 wd:Q5 .` },
  "Name a sculptor": { desc: /sculpt|artist|polymath/i, pool: 1500, surnames: true, min: 10, limit: 250, where: occ("Q1281618") },
  "Name an art museum": { min: 10, limit: 250, where: isa("Q207694", "Q1007870") },
  "Name an art movement": { min: 8, limit: 200, where: isa("Q968159") },
  "Name a famous photographer": { desc: /photo|cinematograph/i, pool: 8000, surnames: true, min: 10, limit: 250, where: occ("Q33231") },
  "Name an architect": { desc: /architect|polymath/i, pool: 1500, surnames: true, min: 10, limit: 250, where: occ("Q42973") },
  "Name a famous statue": { min: 10, limit: 200, where: `{ ${isa("Q179700")} } UNION { ?item wdt:P31 wd:Q860861 }` },
  "Name a 20th-century painter": { desc: /paint|artist/i, pool: 1500, surnames: true, min: 15, limit: 300, where: `?item wdt:P106 wd:Q1028181 ; wdt:P569 ?b .
    FILTER(YEAR(?b) >= 1840 && YEAR(?b) <= 1975) OPTIONAL { ?item wdt:P570 ?died } FILTER(!BOUND(?died) || YEAR(?died) >= 1915)` },
  "Name a fashion designer": { desc: /fashion|designer|couturi|stylist/i, pool: 1500, surnames: true, min: 10, limit: 250, where: occ("Q3501317") },

  // Places
  "Name an Italian city": { min: 20, limit: 250, where: `{ ?item wdt:P31 wd:Q747074 } UNION { ?item wdt:P17 wd:Q38 ; wdt:P31 ?c . VALUES ?c { wd:Q515 wd:Q1549591 wd:Q5119 } }` },
  "Name a capital city": { min: 1, limit: 300, where: `?state wdt:P31 ?t . VALUES ?t { wd:Q3624078 wd:Q6256 wd:Q3336843 }
    FILTER NOT EXISTS { ?state wdt:P576 ?gone } ?state p:P36 ?st . ?st ps:P36 ?item . FILTER NOT EXISTS { ?st pq:P582 ?end }` },
  "Name an island": { min: 30, limit: 300, where: isa1("Q23442", "Q33837", "Q42523") },
  "Name a river": { min: 30, limit: 300, where: isa1("Q4022") },
  "Name a mountain or mountain range": { min: 25, limit: 300, where: isa1("Q8502", "Q46831", "Q8072") },
  "Name a desert": { min: 5, limit: 150, where: isa1("Q8514") },
  "Name a famous street or square": { min: 15, limit: 250, where: isa1("Q79007", "Q174782") },
  "Name a national park": { min: 10, limit: 250, where: isa1("Q46169", "Q34918903") },
  "Name a landlocked country": { min: 1, limit: 100, where: `?item wdt:P31 wd:Q123480 ; wdt:P31 ?t . VALUES ?t { wd:Q3624078 wd:Q6256 } ${current}` },

  // Space
  "Name an astronaut or cosmonaut": { notDesc: /fictional|character|superhero|comic/i, surnames: true, min: 8, limit: 250, where: occ("Q11631", "Q12634815") },
  "Name a planet or moon": { min: 10, limit: 200, where: isa("Q634", "Q2537", "Q2199") },
  "Name a constellation": { desc: /constellation|asterism/i, notDesc: /\bstar\b|binary|giant|dwarf|nebula|galaxy|cluster/i, min: 3, limit: 150, where: isa("Q8928", "Q9262") },
  "Name a telescope or observatory": { min: 8, limit: 200, where: isa("Q4213", "Q62832", "Q1254933", "Q148578", "Q184356") },
  "Name a rocket": { min: 10, limit: 150, where: kind("Q697175", "Q41291") },
  // Stars are hand-listed in extra.json: Wikidata holds millions of catalogued stars, too many to rank in time.
  "Name a comet, asteroid or star": { min: 12, limit: 150, where: `VALUES ?top { wd:Q3559 wd:Q3863 wd:Q2199 } ?item wdt:P31 ?top .` },

  // Books
  "Name a novel published before 1900": { min: 10, limit: 250, where: `{ ?item wdt:P31/wdt:P279* wd:Q8261 } UNION { ?item wdt:P31 wd:Q7725634 ; wdt:P136/wdt:P279* wd:Q8261 } ${year("P577", "<", 1900)}` },
  "Name a poet": { desc: /poet|bard|lyricist|writer|polymath/i, pool: 1500, surnames: true, min: 15, limit: 300, where: occ("Q49757") },
  "Name a playwright": { desc: /playwright|dramatist|writer|poet|author|novelist|screenwriter/i, pool: 1500, surnames: true, min: 15, limit: 300, where: occ("Q214917") },
  "Name a children's book": { min: 8, limit: 250, where: `{ ?item wdt:P136 ?g . VALUES ?g { wd:Q131539 wd:Q21615367 wd:Q254554 } } UNION { ?item wdt:P31 ?t . VALUES ?t { wd:Q254554 wd:Q21615367 } }
    MINUS { ?item wdt:P31 ?film . VALUES ?film { wd:Q11424 wd:Q5398426 wd:Q29168811 wd:Q202866 wd:Q5 } }` },
  "Name a science-fiction author": { desc: /writer|author|novelist|science fiction|screenwriter/i, pool: 1500, surnames: true, min: 10, limit: 250, where: `?item wdt:P31 wd:Q5 .
    { ?item wdt:P106 wd:Q18844224 } UNION { ?item wdt:P136 wd:Q24925 ; wdt:P106 ?w . VALUES ?w { wd:Q36180 wd:Q6625963 wd:Q482980 } }` },
  "Name a fictional place": { min: 8, limit: 300, where: isa("Q3895768") },
  "Name a philosopher": { desc: /philosoph|thinker|polymath|theolog|sage|logician/i, pool: 1500, surnames: true, min: 20, limit: 300, where: occ("Q4964182") },

  // Music
  "Name a musical instrument": { min: 15, limit: 250, where: kind("Q34379") },
  "Name a rock band": { min: 20, limit: 300, where: `?item wdt:P31 ?t . ?t wdt:P279* wd:Q215380 . ?item wdt:P136 ?g . ?g wdt:P279* wd:Q11399 .` },
  "Name a jazz musician": { desc: /jazz|trumpet|saxophon|band ?leader|clarinet|vibraphon|bebop|swing|big band|ragtime|scat/i, pool: 1500, surnames: true, min: 15, limit: 250, where: `?item wdt:P31 wd:Q5 . { ?item wdt:P106 wd:Q15981151 } UNION { ?item wdt:P136 ?g . ?g wdt:P279* wd:Q8341 }` },
  "Name an opera or musical": { min: 8, limit: 250, pool: 1200, notDesc: /film|television|album|song|singer|composer|musician|soprano|mezzo|tenor|baritone|bass-baritone|conductor|librettist|company|house|theatre|theater|festival|actor|actress|dancer|director|lyricist|writer|genre|record/i, where: `VALUES ?g { wd:Q1344 wd:Q2743 } { ?item wdt:P31 ?g } UNION { ?item wdt:P136 ?g }` },
  "Name a music festival": { notName: /\b(19|20)\d\d\b/, min: 8, limit: 200, where: isa("Q868557") },
  "Name a record label": { min: 8, limit: 200, where: isa("Q18127") },
  "Name a rapper": { desc: /rap|hip.?hop|\bMC\b|musician|singer|songwriter|producer/i, min: 15, limit: 300, where: occ("Q2252262") },

  // Film and TV
  "Name a movie that won Best Picture": { min: 0, limit: 150, where: `?item wdt:P166 wd:Q102427 ; wdt:P31 wd:Q11424 .` },
  "Name an animated film": { min: 25, limit: 300, where: `{ ${isa("Q202866")} } UNION { ?item wdt:P31 wd:Q11424 ; wdt:P136 ?g . ?g wdt:P279* wd:Q202866 }` },
  "Name a sitcom": { min: 10, limit: 250, where: `{ ?item wdt:P31/wdt:P279* wd:Q5398426 ; wdt:P136 ?g . ?g wdt:P279* wd:Q170238 } UNION { ?item wdt:P31 wd:Q170238 }` },
  "Name a film studio": { desc: /film|studio|pictures|animation|movie|production|entertainment/i, min: 10, limit: 200, where: isa("Q375336", "Q1762059") },
  "Name a film franchise": { desc: /film|franchise|series|saga/i, min: 15, limit: 250, where: isa("Q24856", "Q196600") },

  // Science
  "Name a physicist": { desc: /physic|polymath|scientist|astronomer/i, pool: 1500, surnames: true, min: 20, limit: 300, where: occ("Q169470") },
  "Name a Nobel Prize winner": { surnames: true, min: 15, limit: 400, where: `?item wdt:P166 ?aw . ?aw wdt:P31|wdt:P279 wd:Q7191 .` },
  "Name a unit of measurement": { desc: /unit|measure/i, notDesc: /currency|money/i, min: 15, limit: 200, where: isa("Q47574") },
  "Name a mathematician": { desc: /mathemat|polymath|physicist|astronomer|logician|scientist|statistician/i, pool: 1500, surnames: true, min: 20, limit: 300, where: occ("Q170790") },
  "Name a laboratory or research institute": { desc: /laborator|research|institut|scientific|science/i, min: 15, limit: 200, where: isa("Q31855", "Q483242") },

  // Technology
  "Name a programming language": { min: 10, limit: 200, where: isa("Q9143") },
  "Name an inventor": { desc: /invent|engineer|polymath|scientist|industrialist|businessman|entrepreneur|physicist|chemist/i, pool: 1500, surnames: true, min: 15, limit: 300, where: occ("Q205375") },
  "Name a video game console": { desc: /console|handheld|video game|gaming/i, min: 8, limit: 150, where: kind("Q8076") },
  "Name an operating system": { min: 10, limit: 200, where: kind("Q9135") },
  "Name a social network": { min: 8, limit: 150, where: isa("Q3220391") },
  "Name a file format": { notDesc: /^film|disc\b|cassette|videotape|cinema/i, min: 8, limit: 200, short: true, where: kind("Q235557") },

  // History
  "Name a Roman emperor": { min: 0, limit: 150, where: `?item wdt:P39 wd:Q842606 .` },
  "Name a revolution": { min: 10, limit: 200, where: isa("Q10931") },
  "Name a treaty": { min: 15, limit: 200, where: isa("Q131569") },
  "Name a monarch": { notDesc: /president|politician|statesman|prime minister/i, min: 40, limit: 300, where: `?item wdt:P31 wd:Q5 . { ?item wdt:P39 ?pos . ?pos wdt:P279* wd:Q116 } UNION { ?item wdt:P106 wd:Q116 }` },
  "Name a famous battle": { min: 20, limit: 300, where: isa("Q178561") },
  "Name an explorer": { desc: /explor|navigator|sailor|adventurer|travel|conquistador|mountaineer|polar|aviat|seafarer|voyager/i, pool: 1500, surnames: true, min: 15, limit: 250, where: occ("Q11900058") },
  "Name an empire": { min: 15, limit: 200, where: `{ VALUES ?c { wd:Q48349 wd:Q1790360 } ?item wdt:P31/wdt:P279* ?c } UNION { ?item wdt:P31 wd:Q3024240 ; rdfs:label ?l . FILTER(LANG(?l) = "en" && CONTAINS(?l, "Empire")) }` },
  "Name a castle or fortress": { desc: /castle|fort|citadel|kremlin|keep|stronghold|defensive|walled|bastion/i, min: 15, limit: 250, where: isa1("Q23413", "Q57821", "Q1785071") },

  // Sports
  "Name a football club": { club: true, min: 30, limit: 300, club: true, where: `?item wdt:P31 wd:Q476028 .` },
  "Name a stadium": { min: 20, limit: 250, where: isa("Q483110") },
  "Name an NBA team": { surnames: true, min: 0, limit: 40, where: `?item wdt:P118 wd:Q155223 ; wdt:P31 wd:Q13393265 . ${current}` },
  "Name a chess grandmaster": { desc: /chess/i, pool: 1500, surnames: true, min: 8, limit: 250, where: `?item wdt:P31 wd:Q5 . { ?item wdt:P2962 wd:Q105269 } UNION { ?item wdt:P106 wd:Q10873124 ; wikibase:sitelinks ?cn . FILTER(?cn >= 40) }` },
  "Name a martial art": { notName: /\b(19|20)\d\d\b/, min: 8, limit: 200, where: kind("Q11417") },

  // Food and drink
  "Name a cheese": { min: 5, limit: 300, where: kind("Q10943") },
  "Name a pasta shape": { desc: /pasta|noodle|Italian/i, min: 5, limit: 250, where: kind("Q178") },
  "Name a spice": { min: 8, limit: 200, where: kind("Q42527") },
  "Name a cocktail": { min: 5, limit: 250, where: kind("Q134768") },
  "Name a famous chef": { desc: /chef|cook|restaurat|culinary|food|baker|pâtissier|patissier/i, pool: 1500, surnames: true, min: 8, limit: 200, where: occ("Q3499072") },
  "Name a kind of bread": { min: 5, limit: 250, where: kind("Q7802") },
  "Name a dessert": { min: 8, limit: 300, where: kind("Q182940") },

  // Nature
  "Name a dinosaur": { min: 5, limit: 250, desc: /dinosaur|saur|extinct|fossil|cretaceous|jurassic|triassic|prehistoric/i, notDesc: /bird|avian|passerine|duck|parrot|owl\b|pigeon|penguin|quail|woodpecker/i, pool: 3000,
    where: `?item wdt:P171+ wd:Q430 ; wdt:P105 wd:Q34740 .` },
  "Name a dog breed": { min: 8, limit: 300, where: `?item wdt:P31 wd:Q39367 .` },
  "Name a gemstone or mineral": { min: 10, limit: 250, where: `{ ${kind("Q83437")} } UNION { ?item wdt:P31 ?m . VALUES ?m { wd:Q12089225 wd:Q7946 } }` },

  // Business
  "Name an airline": { min: 15, limit: 250, where: isa1("Q46970") },
  "Name a bank or stock exchange": { min: 15, limit: 250, where: isa1("Q22687", "Q11691", "Q66344") },
  "Name a famous entrepreneur": { notDesc: /terror|militant|jihad/i, desc: /business|entrepreneur|investor|founder|executive|industrialist|magnate|tycoon|CEO|philanthrop|financier|banker|co-founder/i, pool: 5000, surnames: true, min: 40, limit: 300, where: occ("Q43845", "Q131524") },
  "Name a currency": { min: 10, limit: 250, where: isa("Q8142") },

  // Myth and belief
  "Name a Greek god or goddess": { min: 8, limit: 200, where: isa("Q22989102") },

  // Games
  "Name a board game": { min: 10, limit: 250, where: kind("Q131436") },
  "Name a card game": { min: 8, limit: 200, where: kind("Q142714") },
  "Name a video game franchise": { min: 15, limit: 250, where: isa("Q7058673", "Q141546978") },
  "Name a chess opening": { min: 3, limit: 200, where: kind("Q103632") },
  "Name a game studio": { desc: /game|software|entertainment|studio|developer|publisher/i, min: 15, limit: 250, where: isa1("Q210167", "Q1137109") },

  // Language and ideas
  "Name a language with more than 50 million speakers": { min: 0, limit: 100, where: `?item wdt:P1098 ?speakers . FILTER(?speakers >= 50000000) ?item wdt:P31/wdt:P279* wd:Q34770 .` },
  "Name an alphabet or writing system": { min: 10, limit: 200, where: kind("Q8192") },
  "Name a school of philosophy": { desc: /philosoph|ethic|metaphysic|epistemolog|school of thought|logic|confucian|taoism|stoic/i, min: 15, limit: 200, where: isa("Q2915955", "Q1387659") },
  "Name an economist": { desc: /econom/i, pool: 1500, surnames: true, min: 15, limit: 250, where: occ("Q188094") },
  "Name a political movement": { notDesc: /shooting|attack|massacre|overthrow|election|bombing|riot|coup|war\b/i, min: 20, limit: 300, where: kind("Q2738074", "Q12909644") },

  // Structures
  "Name a bridge": { min: 15, limit: 250, where: `{ ?item wdt:P31 wd:Q12280 } UNION { ?item wdt:P31/wdt:P279 wd:Q12280 } UNION { ?item wdt:P31/wdt:P279/wdt:P279 wd:Q12280 }` },
  "Name a skyscraper": { min: 15, limit: 250, where: isa1("Q11303") },
  "Name a cathedral, mosque or temple": { min: 25, limit: 300, where: isa1("Q2977", "Q32815", "Q44539", "Q16970", "Q163687", "Q34627", "Q842402", "Q5393308") },
  "Name a famous tower": { min: 15, limit: 200, where: isa1("Q12518", "Q1440300") },
  "Name a canal, tunnel or dam": { min: 15, limit: 250, where: isa1("Q12284", "Q44377", "Q12323") },
  "Name a famous railway or train": { min: 15, limit: 250, where: isa1("Q728937", "Q67454740", "Q15141321", "Q211382", "Q858485", "Q93301") },
  "Name a palace": { min: 15, limit: 250, where: isa1("Q16560") },
  "Name a famous monument": { min: 20, limit: 250, where: isa1("Q4989906", "Q5003624") },
  "Name a famous hotel": { desc: /hotel|resort|\binn\b|lodg/i, min: 10, limit: 200, where: isa1("Q27686") },
  "Name a subway or metro system": { min: 10, limit: 200, where: isa1("Q5503") },
};
