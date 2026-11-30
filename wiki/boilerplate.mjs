// Links that say nothing about what an article is about, so two articles sharing them are not
// connected: citation identifiers and sources, publishers, wiki and archive links, and the fields
// every infobox of a kind repeats (a species' taxonomy databases, a city's climate table, a
// company's finances). Two birds both linking "Bird" are only the same kind of thing, a loose relation that should not on its own send a pair to the judge.
// Left out of the shared-link fingerprints (features.mjs); a direct link between two answers'
// articles still counts whatever its title.

const EXACT = new Set([
  // Wiki, archives and reference works cited as sources
  "Wayback Machine", "Internet Archive", "Wikidata", "Wikispecies", "Wikisource", "Wikimedia Commons", "Wiktionary",
  "Wikiquote", "Wikivoyage", "Wikibooks", "Wikinews", "Public domain", "Library of Congress", "ProQuest", "Hugh Chisholm",
  "Encyclopædia Britannica Eleventh Edition", "Encyclopædia Britannica", "Oxford English Dictionary", "Merriam-Webster",
  "Literal translation", "Tweet (social media)", "Google Books", "Google Scholar", "JSTOR", "Project Gutenberg",
  "LibriVox", "HathiTrust", "Open Library", "WorldCat", "Semantic Scholar", "PubMed", "PubMed Central", "Archive.today",
  "IMDb", "Discogs", "MusicBrainz", "Find a Grave", "Goodreads", "Internet Speculative Fiction Database",
  "Internet Broadway Database", "Internet Off-Broadway Database", "Internet Movie Database",
  // Publishers
  "Oxford University Press", "Cambridge University Press", "Routledge", "HarperCollins", "Penguin Books", "Random House",
  "Simon & Schuster", "Springer Science+Business Media", "Elsevier", "Wiley-Blackwell", "John Wiley & Sons",
  "Yale University Press", "Princeton University Press", "Harvard University Press", "University of Chicago Press",
  "Columbia University Press", "Johns Hopkins University Press", "MIT Press", "University of California Press",
  "Macmillan Publishers", "Bloomsbury Publishing", "Taylor & Francis", "Academic Press", "W. W. Norton & Company",
  "Alfred A. Knopf", "Doubleday (publisher)", "Penguin Random House", "Brill Publishers", "Greenwood Publishing Group",
  "McFarland & Company", "Scholastic Corporation", "Palgrave Macmillan", "CRC Press", "Bloomsbury Academic",
  // News and magazines cited as sources
  "The New York Times", "New York Times", "The Guardian", "Los Angeles Times", "BBC News", "Time (magazine)",
  "The Washington Post", "The Independent", "Variety (magazine)", "The Daily Telegraph", "CNN", "USA Today",
  "Associated Press", "Reuters", "Forbes", "The Hollywood Reporter", "The Wall Street Journal", "Entertainment Weekly",
  "Rolling Stone", "Deadline Hollywood", "IGN", "The Times", "NPR", "Billboard (magazine)", "Rotten Tomatoes",
  "Metacritic", "Chicago Tribune", "The New Yorker", "Business Insider", "Wired (magazine)", "Polygon (website)",
  "CBS News", "People (magazine)", "Bloomberg News", "AllMusic", "CNBC", "The Atlantic", "Financial Times", "NBC News",
  "ABC News (United States)", "ABC News (Australia)", "Screen Rant", "NME", "The Boston Globe", "The Economist",
  "The Sydney Morning Herald", "The Times of India", "The New Zealand Herald", "The Observer", "HuffPost",
  "The Huffington Post", "The Globe and Mail", "The Seattle Times", "The Daily Beast", "The Irish Times",
  "The Sunday Times", "The Jerusalem Post", "The Economic Times", "The Japan Times", "Vox (website)", "Vulture (website)",
  "The A.V. Club", "Pitchfork (website)", "Slate (magazine)", "Salon (website)", "Newsweek", "The Verge", "TechCrunch",
  "Kotaku", "GameSpot", "Eurogamer", "Den of Geek", "Collider (website)", "Al Jazeera English", "Daily Mail",
  "Evening Standard", "Box Office Mojo", "The Numbers (website)", "Smithsonian (magazine)", "Scientific American",
  "New Scientist", "Nature (journal)", "Science (journal)", "The Lancet", "PLOS One",
  "Proceedings of the National Academy of Sciences of the United States of America", "San Francisco Chronicle",
  "Toronto Star", "The Hindu", "Hindustan Times", "South China Morning Post", "The Straits Times", "Agence France-Presse",
  "Politico", "Axios (website)", "The Telegraph", "Daily Mirror", "The Sun (United Kingdom)", "Mashable", "Engadget",
  "Ars Technica", "Rock Paper Shotgun", "PC Gamer", "Game Informer", "Digital Spy", "TVLine", "TV Guide",
  "Empire (film magazine)", "Total Film", "Spin (magazine)", "Consequence (publication)", "Stereogum", "Uproxx",
  "The Daily Telegraph (Sydney)", "Le Monde", "Der Spiegel", "Corriere della Sera", "El País",
  // Species boxes: databases and classification ranks
  "Taxonomy (biology)", "Binomial nomenclature", "Synonym (taxonomy)", "Conservation status", "Genus", "Species",
  "Family (taxonomy)", "Order (biology)", "Class (biology)", "Phylum", "Kingdom (biology)", "Domain (biology)",
  "Least Concern", "Near Threatened", "Vulnerable species", "Endangered species", "Critically endangered",
  "IUCN Red List", "Global Biodiversity Information Facility", "INaturalist", "Integrated Taxonomic Information System",
  "Catalogue of Life", "Open Tree of Life", "Interim Register of Marine and Nonmarine Genera", "Encyclopedia of Life",
  "EPPO Code", "National Center for Biotechnology Information", "Barcode of Life Data System",
  "National Biodiversity Network", "Observation.org", "Paleobiology Database", "Animal Diversity Web",
  "Germplasm Resources Information Network", "Plants of the World Online", "International Plant Names Index",
  "World Flora Online", "Tropicos", "World Register of Marine Species", "Natural Resources Conservation Service",
  "Flora of North America", "NatureServe", "Australian Plant Name Index", "Xeno-canto", "Flora of China (series)",
  "Fossilworks", "BioLib", "Avibase", "Fauna Europaea", "Mammal Species of the World", "The Plant List",
  "Index Fungorum", "MycoBank", "FishBase", "AmphibiaWeb", "The Reptile Database", "ZooBank",
  "Animal", "Chordate", "Mammal", "Bird", "Reptile", "Amphibian", "Insect", "Arthropod", "Plant", "Vascular plant",
  "Flowering plant", "Eudicots", "Monocots", "Rosids", "Asterids", "Eukaryote", "Fungus", "Vertebrate",
  // Place boxes: climate tables and statistics
  "Köppen climate classification", "Precipitation", "Sunshine duration", "Relative humidity", "Time zone",
  "Daylight saving time", "Coordinated Universal Time", "Demonym", "ISO 3166", "ISO 3166-2", "Human Development Index",
  "Gross domestic product", "Purchasing power parity", "Gini coefficient", "Geographic coordinate system",
  "Population density", "Telephone numbering plan", "Postal code", "Metropolitan area", "Area code",
  // Company boxes
  "Subsidiary", "Parent company", "Chief executive officer", "Net income", "Ticker symbol", "Revenue",
  "Operating income", "Total assets", "Total equity", "Public company", "Privately held company", "Chairperson",
  "Chief operating officer", "Chief financial officer", "Board of directors", "Holding company",
]);

export const isBoilerplate = title => EXACT.has(title) || / \(identifier\)$/.test(title);
