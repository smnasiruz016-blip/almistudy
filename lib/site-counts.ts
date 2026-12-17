// RR-451 · the counts the site shows, from the data, never hard-coded. Both numbers come from page-relations' country
// list, which already counts only publishable rows (the same numbers as the home page hero).
import { getAllCountries } from "@/lib/page-relations";

export function siteCounts(): { universities: number; countries: number; universitiesLabel: string } {
  const countries = getAllCountries();
  const universities = countries.reduce((s, c) => s + c.count, 0);
  return { universities, countries: countries.length, universitiesLabel: universities.toLocaleString("en-US") };
}
