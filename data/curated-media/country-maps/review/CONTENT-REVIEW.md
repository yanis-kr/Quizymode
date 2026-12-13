# Country Maps content review (#1074)

Scope: all 195 items in `data/seed-source/items/geography/geography.country-maps.*.json`.

## Counts

| Verdict | Items |
| --- | --- |
| PASS | 195 |
| NEEDS REVISION | 0 |
| BLOCKED | 0 |

No wrong answer key was found.

## Checks run by script

- 195 items, 195 distinct answers, item ids and picture keys, matching the 195 registry countries.
- Each picture key matches the answer's registry asset.
- Four distinct options per item. No answer or distractor appears in the alt-text country labels. No answer word of five or more letters appears in the water labels.
- No explanation exceeds three sentences.
- All 195 source titles exist on English Wikipedia (API: none missing, none redirected).

## Re-check of the nine revised items

The first pass marked nine items NEEDS REVISION. All nine now pass.

| Country | Fix confirmed | Verdict |
| --- | --- | --- |
| Palestine | Explanation now says "eastern Mediterranean region" | PASS |
| Denmark | Explanation now says Greenland and the Faroe Islands are not shown | PASS |
| Barbados | Explanation now says "east of the main arc of the Lesser Antilles" | PASS |
| Brunei | Distractors: Timor-Leste, Singapore, Cambodia | PASS |
| Kyrgyzstan | Distractors: Tajikistan, Uzbekistan, Turkmenistan | PASS |
| Tajikistan | Distractors: Kyrgyzstan, Afghanistan, Turkmenistan | PASS |
| Luxembourg | Distractors: Belgium, Liechtenstein, Netherlands | PASS |
| Georgia | Distractors: Armenia, Azerbaijan, Bulgaria | PASS |
| Albania | Distractors: Montenegro, North Macedonia, Bosnia and Herzegovina | PASS |

For these nine, each picture key matches the registry asset and no option appears in the alt-text country labels. The six re-rendered maps (Brunei, Georgia, Kyrgyzstan, Tajikistan, Luxembourg, Albania) were opened: their labels match the alt text and no option is labelled. The other 186 items were not re-read after the regeneration.

## Passed, optional only

- Weaker but defensible distractors (similar shape or landlocked status): Moldova for Armenia and North Macedonia, Armenia for Moldova, Kyrgyzstan for Nepal, Mongolia for Bhutan, Lebanon for Tunisia and Kuwait.
- Micronesia: "The map outlines its main group." is consistent with `docs/country-maps.md` (Yap is not outlined).
- Cyprus: the highlight is the whole island (documented boundary policy, northern line dashed); "Cyprus is a large island" is acceptable.

## Political wording

Israel, Cyprus, Morocco, Serbia, China, Russia, Ukraine, India and Pakistan explanations state no position on disputed territory and are consistent with the boundary policy in `docs/country-maps.md`. Palestine passes after the wording fix above.

## Not verified

- Geographic facts and superlatives were judged from reviewer knowledge and registry borders, not checked against the article text.
- Source pages were checked for existence only.
- Pictures were not re-reviewed; only the Oceania contact sheet and the six re-rendered maps were opened. Other alt-text labels were not compared with the pixels.
- No paid LLM API was used.
