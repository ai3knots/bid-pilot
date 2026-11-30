// Detects projects that need the freelancer to be somewhere in person: attend an event, shoot on location, work at the
// client's premises, travel or relocate. Pure (text in, verdict out), free, and part of stage 1.
//
// It reads the title and description only. A client's city or country is never a signal, because a website for a shop in
// Lyon is still remote work; what counts is wording that asks for presence. The cost of the two mistakes is not equal: a
// project wrongly skipped is one bid not made, a project wrongly bid on is a proposal the client finds irrelevant, so
// the rules lean towards precision and combine weak hints before they skip anything.
//
//   strong  (3)  wording that asks for presence outright: "must attend in person", "on-location shoot", "travel required".
//                Any strong signal skips the project.
//   medium  (2)  a street address, or "looking for a photographer/videographer/DJ".
//   weak    (1)  a venue or event cue ("will be held at", a wedding with a date).
//   Medium and weak signals together skip at 3 or more. Wording that makes the work digital (design, edit, remote...) takes
//   one point off, because the same address and event appear in a wedding invitation to be designed or a site to be built.
//
// "Remote or on-site" and "on-site or remote" are flexible and are removed before reading. A signal that follows "no",
// "not", "without" is ignored ("no travel required").

export interface OnSiteVerdict {
  onSite: boolean;
  score: number;
  /** Short names of what was found, for the reason shown to the person. Never the client's own words. */
  signals: string[];
}

interface Signal {
  name: string;
  weight: 1 | 2 | 3;
  pattern: RegExp;
}

const EVENT_NOUN = "wedding|concert|party|ceremony|conference|exhibition|festival|trade ?show|expo|gala|reception|graduation|birthday|banquet|seminar|workshop|meet-?up|launch event|corporate event|live event|fashion show";
const EVENT_ATTEND = "event|wedding|party|conference|meeting|shoot|session|workshop|ceremony|exhibition|festival|expo|launch|concert|gala|class|interview|training";
const PHYSICAL_ROLE = "photographers?|videographers?|cinematographers?|camera ?(?:man|men|operators?)|drone pilots?|djs?|emcee|makeup artists?|hair ?stylists?|event (?:staff|planners?|coordinators?)|ushers?|promoters?";
const STREET_SUFFIX = "Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Place|Pl|Square|Sq|Plaza|Highway|Hwy|Terrace|Crescent|Parkway|Pkwy";

// Case-insensitive patterns run on the lower-cased text; the address pattern needs capitals and runs on the original.
const SIGNALS: Signal[] = [
  { name: "asks to be physically present", weight: 3, pattern: new RegExp(String.raw`\b(?:physical(?:ly)? (?:presence|present|attendance)|must (?:be )?(?:physically )?present (?:at|on|in)|be (?:physically )?present (?:at|on|in) (?:the|our|a))\b`) },
  { name: "in-person attendance", weight: 3, pattern: new RegExp(String.raw`\b(?:in[- ]person (?:attendance|meeting|shoot|session|work|event|presence|training|interview|visit)|attend (?:the|our|an?|this|each|all) (?:${EVENT_ATTEND})\b(?! (?:online|virtually|remotely))|attend[^.\n]{0,40} in[- ]person)` ) },
  { name: "on-location work", weight: 3, pattern: /\b(?:on[- ]location (?:shoot|filming|work|photography|videography|session|support)|location (?:shoot|shooting|filming)|shoot(?:ing)? on[- ]location|on[- ]set (?:work|support|presence|crew|assistant)|film(?:ing)? on[- ]set)\b/ },
  { name: "on-site work", weight: 3, pattern: new RegExp(String.raw`\b(?:on[- ]?site (?:work|presence|installation|visit|visits|support|training|attendance|requirement|requirements|only|supervision|inspection|measurement|survey|photography|videography|shoot)|(?:work|working|be|required|needed|must be|need to be|have to be) on[- ]?site\b(?! seo)|site visits? (?:is |are )?(?:required|mandatory|needed|necessary)|(?:conduct|attend|perform|make|do) (?:a |the )?(?:site|on[- ]?site) (?:visit|inspection|survey|measurement)s?)`) },
  { name: "at the client's premises", weight: 3, pattern: new RegExp(String.raw`\b(?:(?:come|travel|drive|go|fly|commute) (?:in)?to (?:our|the client'?s|my|the) (?:office|studio|store|shop|site|venue|location|warehouse|factory|premises|restaurant|salon|clinic)|(?:work|working|be|based|sit|sitting) (?:at|in) our (?:office|studio|store|shop|warehouse|factory|premises|restaurant|salon|clinic))\b`) },
  { name: "travel or relocation required", weight: 3, pattern: new RegExp(String.raw`\b(?:(?:travel|travelling|traveling|relocation) (?:is |will be )?(?:required|necessary|needed|mandatory|expected)|(?:willing|able|must|need|have|ready|prepared) to (?:travel|relocate)|relocat(?:e|ing) to [a-z])\b`) },
  { name: "must live nearby", weight: 3, pattern: new RegExp(String.raw`\b(?:must (?:be|live|reside|be (?:located|based|living|residing)) (?:in|near|within|around|close to)|(?:local|nearby) (?:candidates?|freelancers?|only|talent|applicants?|professionals?)\b|within \d+ ?(?:miles?|km|kilomet(?:er|re)s?) of|based in or near)`) },
  { name: "a street address", weight: 2, pattern: new RegExp(String.raw`\b\d{1,5}[A-Za-z]?,? (?:[A-Z][a-z'’]+ ){1,3}(?:${STREET_SUFFIX})\b`) },
  { name: "hiring someone whose work is in person", weight: 2, pattern: new RegExp(String.raw`\b(?:need(?:ed)?|hire|hiring|looking for|seeking|want(?:ed)?|require[sd]?|searching for|find) (?:an? |the |one |two |some )?(?:\w+ ){0,3}?(?:${PHYSICAL_ROLE})\b(?! (?:to )?(?:edit|retouch|render|animate|design))`) },
  { name: "a venue or event time", weight: 1, pattern: new RegExp(String.raw`\b(?:venue\s*[:\-–]|(?:will be |is )?(?:held|taking place|happening|hosted) (?:at|in)|event (?:date|venue|location)\s*[:\-–]|(?:${EVENT_NOUN}) (?:on|at) )`) },
];

// Wording that makes it clear the work happens on a screen.
const REMOTE = /\b(?:remote(?:ly)?|work(?:ing)? from (?:home|anywhere)|from anywhere|anywhere in the world|100% online|fully online|online only|virtual(?:ly)?|no need to travel|no travel)\b/;
const DIGITAL_WORK = /\b(?:logo|invitation|website|web ?site|landing page|app\b|software|poster|flyer|banner|brochure|infographic|template|ui\b|ux\b|wordpress|shopify|seo|edit(?:ing)?|retouch(?:ing)?|render(?:ing)?|animation|motion graphics|vector|illustration|photoshop|illustrator|figma|dashboard|database|api\b|translation|transcription|e-?book|pdf|presentation|powerpoint|slides?|video editing|post[- ]production)\b/;
// "Remote or on-site", "on-site or remote": the client does not require presence, so the pair is not read.
const FLEXIBLE = /\b(?:remote(?:ly)?|online|virtual(?:ly)?)\s*(?:,|\/|or|and\/or|and)\s*(?:on[- ]?site|in[- ]person|on[- ]location)\b|\b(?:on[- ]?site|in[- ]person|on[- ]location)\s*(?:,|\/|or|and\/or|and)\s*(?:remote(?:ly)?|online|virtual(?:ly)?)\b/g;
const NEGATION = /\b(?:no|not|without|non|never|neither|nor|isn'?t|aren'?t|don'?t|doesn'?t|won'?t|nothing)\b[^.!?\n]{0,30}$/;

/** What each signal's wording says is absent: "no travel required" must not read as "travel required". */
function negated(text: string, index: number): boolean {
  return NEGATION.test(text.slice(Math.max(0, index - 40), index));
}

const THRESHOLD = 3;

export function detectOnSite(project: { title: string; description: string }): OnSiteVerdict {
  const original = `${project.title}\n${project.description}`.replace(FLEXIBLE, " ");
  const lower = original.toLowerCase();

  const found: { name: string; weight: number }[] = [];
  for (const signal of SIGNALS) {
    const source = signal.name === "a street address" ? original : lower;
    const re = new RegExp(signal.pattern.source, signal.pattern.flags.includes("g") ? signal.pattern.flags : `${signal.pattern.flags}g`);
    for (const m of source.matchAll(re)) {
      if (negated(source, m.index)) continue;
      found.push({ name: signal.name, weight: signal.weight });
      break; // one hit per signal is enough; repeating a phrase does not make it more true
    }
  }
  if (!found.length) return { onSite: false, score: 0, signals: [] };

  const strong = found.filter((f) => f.weight === 3).reduce((sum, f) => sum + f.weight, 0);
  const soft = found.filter((f) => f.weight < 3).reduce((sum, f) => sum + f.weight, 0);
  const discount = (REMOTE.test(lower) ? 1 : 0) + (DIGITAL_WORK.test(lower) ? 1 : 0);
  const score = strong > 0 ? strong : Math.max(0, soft - discount);
  return { onSite: score >= THRESHOLD, score, signals: [...new Set(found.map((f) => f.name))] };
}
