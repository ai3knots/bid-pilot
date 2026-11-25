import { AI_WILDCARDS, BASIC_WILDCARDS, WILDCARD_KEYS, WILDCARD_LABELS } from "../proposals/index.js";

/** ISO 3166-1 alpha-2 codes (plus XK, which Freelancer uses for Kosovo). Names come from the runtime's locale data. */
const COUNTRY_CODES =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW".split(" ");

/** The languages the reference product lets a person exclude. Codes are lower-case, as a project's `language` is stored. */
const LANGUAGE_CODES = "en es zh pt de fr af bn ca cs da el fi fil hi hu id it ja ko ms nb nl pl ro sl sq sv sw th tr uk vi".split(" ");

/** The currencies the reference product lets a person exclude. */
const CURRENCY_CODES = ["USD", "NZD", "AUD", "GBP", "HKD", "SGD", "EUR", "CAD", "INR"];

const names = (type: "region" | "language" | "currency", codes: readonly string[]) => {
  const display = new Intl.DisplayNames(["en"], { type });
  const out = codes.map((code) => {
    // Intl takes language and region codes in their canonical case.
    const key = type === "region" ? code.toUpperCase() : type === "currency" ? code.toUpperCase() : code;
    return { code, name: display.of(key) ?? code };
  });
  return out.sort((a, b) => a.name.localeCompare(b.name));
};

export interface Catalogs {
  wildcards: {
    /** How a wildcard is written in a template. Either form works: the label as the chips show it, or the key. */
    syntax: string;
    items: { key: string; label: string; token: string; basic: boolean; ai: boolean }[];
  };
  countries: { code: string; name: string }[];
  languages: { code: string; name: string }[];
  currencies: { code: string; name: string }[];
}

let cached: Catalogs | undefined;

/** Built once: none of it changes while the process runs. */
export function catalogs(): Catalogs {
  cached ??= {
    wildcards: {
      syntax: "{{Project Title}} or {{project_title}}: the label or the key, in double braces. Case does not matter.",
      items: WILDCARD_KEYS.map((key) => ({ key, label: WILDCARD_LABELS[key], token: `{{${WILDCARD_LABELS[key]}}}`, basic: BASIC_WILDCARDS.includes(key), ai: AI_WILDCARDS.includes(key) })),
    },
    countries: names("region", COUNTRY_CODES),
    languages: names("language", LANGUAGE_CODES),
    currencies: names("currency", CURRENCY_CODES),
  };
  return cached;
}
