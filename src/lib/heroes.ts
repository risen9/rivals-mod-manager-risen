// Marvel Rivals roster, used for the store's Hero filter on every source.
// Sources name heroes differently, so matching goes through norm() + aliases.
export const HEROES = [
  "Adam Warlock", "Angela", "Black Cat", "Black Panther", "Black Widow", "Blade", "Captain America",
  "Cloak & Dagger", "Daredevil", "Deadpool", "Devil Dinosaur", "Doctor Strange", "Elsa Bloodstone",
  "Emma Frost", "Gambit", "Groot", "Hawkeye", "Hela", "Hulk", "Human Torch", "Invisible Woman",
  "Iron Fist", "Iron Man", "Jeff the Land Shark", "Loki", "Luna Snow", "Magik", "Magneto", "Mantis",
  "Mister Fantastic", "Moon Knight", "Namor", "Peni Parker", "Phoenix", "Psylocke", "Rocket Raccoon",
  "Rogue", "Scarlet Witch", "Spider-Man", "Squirrel Girl", "Star-Lord", "Storm", "The Punisher",
  "The Thing", "Thor", "Ultron", "Venom", "White Fox", "Winter Soldier", "Wolverine",
];

export const norm = (s: string) => s.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z]/g, "");

const ALIASES: Record<string, string[]> = {
  doctorstrange: ["drstrange", "strange"],
  cloakdagger: ["cloakanddagger", "dagger", "cloak"],
  rocketraccoon: ["rocket"],
  jeffthelandshark: ["jeff"],
  peniparker: ["peni"],
  punisher: ["thepunisher"],
  thing: ["thething"],
  misterfantastic: ["mrfantastic"],
  phoenix: ["jeangrey"],
};

/** Does a source's category name refer to this hero? */
export function heroMatches(hero: string, categoryName: string): boolean {
  const h = norm(hero);
  const c = norm(categoryName);
  return c === h || (ALIASES[h] ?? []).includes(c);
}

/** Word to search mod names with when a source has no category for the hero. */
export function heroSearchTerm(hero: string): string {
  return hero.replace(/^The\s+/, "").replace(/\s*&.*$/, "");
}
