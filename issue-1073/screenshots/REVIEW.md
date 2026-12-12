# Country location maps: independent review (issue #1073, spec in #1070)

Date: 2026-12-12. Reviewer: separate agent that did not build the maps. Branch `release/country-maps`, working tree as found.

## How the maps were viewed

Round 1 (first renders):

- **S**: all 13 contact sheets in this folder (all 195 maps).
- **P**: every `_phone.png` (327x218), all 195, tiled unscaled into grids of 20.
- **F**: `_full.png` (900x600), tiled unscaled into grids of 4, for 86 island states, microstates, small or disputed-boundary cases; selected details enlarged.
- The other maps were not inspected at 900x600 on their own.

Round 2 (re-rendered maps, after fixes):

- All 13 refreshed contact sheets (all 195 maps).
- **R2**: the 22 maps flagged in round 1 at phone size; 14 of them (all but gb, is, cy, dj, bs, pt, mg, za, where the change was to the wrong answers) also at 900x600.
- At 900x600, for regressions from the dashed-line change: so, mk, ps, il, sy, ss, al, me, md, in, plus enlarged details of ge, pk, gy, et, ke, cy.
- Every other map was re-checked on the contact sheets only; the P and F tags below refer to round 1.
- The full PNGs were compared by script with the committed webp pictures: no pixel difference for any of the 195.
- Script checks: no map labels its own country or any of its three wrong answers; no water label echoes the answer name (lk "Laccadive Sea" judged not a leak).

Round 3 (re-rendered again: merged dashed borders, outlines cut around other land):

- All 13 refreshed contact sheets (all 195 maps).
- **R3**: ma and all 17 outline-marker maps (cv, fj, fm, ki, km, mh, mu, mv, pw, sb, sc, st, to, tv, vc, vu, ws) at 900x600 and phone size; ma and sb boundaries enlarged.
- The full PNGs again match the committed webp pictures for all 195; the label script checks were re-run with the same result.

## Summary

PASS 195, NEEDS REVISION 0, BLOCKED 0 (of 195).

- Major (0): 
- Moderate (0): 
- Minor (0): 

No map highlights the wrong country.

## Open items

- None requiring revision. ma and sb are fixed; no regression was found in the re-rendered set.

## Per country

- ad Andorra [S,P,F]: PASS
- ae United Arab Emirates [S,P]: PASS
- af Afghanistan [S,P]: PASS
- ag Antigua and Barbuda [S,P,F,R2]: PASS
- al Albania [S,P]: PASS
- am Armenia [S,P,F]: PASS
- ao Angola [S,P]: PASS
- ar Argentina [S,P]: PASS
- at Austria [S,P]: PASS
- au Australia [S,P]: PASS
- az Azerbaijan [S,P,F,R2]: PASS
- ba Bosnia and Herzegovina [S,P]: PASS
- bb Barbados [S,P,F]: PASS
- bd Bangladesh [S,P,R2]: PASS
- be Belgium [S,P]: PASS
- bf Burkina Faso [S,P]: PASS
- bg Bulgaria [S,P]: PASS
- bh Bahrain [S,P,F]: PASS
- bi Burundi [S,P]: PASS
- bj Benin [S,P]: PASS
- bn Brunei [S,P,F]: PASS
- bo Bolivia [S,P]: PASS
- br Brazil [S,P]: PASS
- bs Bahamas [S,P,F,R2]: PASS
- bt Bhutan [S,P,F]: PASS
- bw Botswana [S,P]: PASS
- by Belarus [S,P]: PASS
- bz Belize [S,P,F,R2]: PASS. Note: Label fixed. The marker leader still ends on the dashed claim line (cosmetic).
- ca Canada [S,P]: PASS
- cd Democratic Republic of the Congo [S,P]: PASS
- cf Central African Republic [S,P]: PASS
- cg Republic of the Congo [S,P]: PASS
- ch Switzerland [S,P]: PASS
- ci Côte d'Ivoire [S,P]: PASS
- cl Chile [S,P]: PASS
- cm Cameroon [S,P]: PASS
- cn China [S,P,F]: PASS
- co Colombia [S,P]: PASS
- cr Costa Rica [S,P]: PASS
- cu Cuba [S,P,F]: PASS
- cv Cabo Verde [S,P,F,R3]: PASS
- cy Cyprus [S,P,F,R2]: PASS
- cz Czechia [S,P]: PASS
- de Germany [S,P]: PASS
- dj Djibouti [S,P,R2]: PASS
- dk Denmark [S,P]: PASS
- dm Dominica [S,P,F]: PASS
- do Dominican Republic [S,P,F]: PASS
- dz Algeria [S,P,F]: PASS
- ec Ecuador [S,P]: PASS
- ee Estonia [S,P]: PASS
- eg Egypt [S,P,F]: PASS
- er Eritrea [S,P]: PASS
- es Spain [S,P]: PASS
- et Ethiopia [S,P]: PASS
- fi Finland [S,P]: PASS
- fj Fiji [S,P,F,R3]: PASS
- fm Micronesia [S,P,F,R3]: PASS. Note: Islets are about 1 px at phone size; outline and locator carry identification. A minimum dot size would help. The Yap State islands at the western end are left out: a small speck shows outside the outline and Yap itself is not visible. Allowed by the main-region rule in docs/country-maps.md.
- fr France [S,P]: PASS
- ga Gabon [S,P]: PASS
- gb United Kingdom [S,P,F,R2]: PASS
- gd Grenada [S,P,F]: PASS
- ge Georgia [S,P,F]: PASS
- gh Ghana [S,P]: PASS
- gm Gambia [S,P,F]: PASS
- gn Guinea [S,P]: PASS
- gq Equatorial Guinea [S,P,F,R2]: PASS. Note: Label hint removed. The marker still covers much of the mainland part.
- gr Greece [S,P]: PASS
- gt Guatemala [S,P]: PASS
- gw Guinea-Bissau [S,P]: PASS
- gy Guyana [S,P,F]: PASS
- hn Honduras [S,P]: PASS
- hr Croatia [S,P]: PASS
- ht Haiti [S,P,F]: PASS
- hu Hungary [S,P]: PASS
- id Indonesia [S,P,F]: PASS
- ie Ireland [S,P,F]: PASS
- il Israel [S,P,F]: PASS
- in India [S,P,F]: PASS
- iq Iraq [S,P]: PASS
- ir Iran [S,P]: PASS
- is Iceland [S,P,F,R2]: PASS
- it Italy [S,P]: PASS
- jm Jamaica [S,P,F]: PASS
- jo Jordan [S,P,F]: PASS
- jp Japan [S,P,F]: PASS. Note: "Philippine Sea" sits close to Japan while "ph" is a wrong answer; geographically right, consider "Pacific Ocean" only.
- ke Kenya [S,P,F]: PASS
- kg Kyrgyzstan [S,P]: PASS
- kh Cambodia [S,P]: PASS
- ki Kiribati [S,P,F,R3]: PASS
- km Comoros [S,P,F,R3]: PASS
- kn Saint Kitts and Nevis [S,P,F]: PASS
- kp North Korea [S,P]: PASS
- kr South Korea [S,P]: PASS
- kw Kuwait [S,P,F]: PASS
- kz Kazakhstan [S,P,F]: PASS
- la Laos [S,P]: PASS
- lb Lebanon [S,P,F]: PASS
- lc Saint Lucia [S,P,F]: PASS
- li Liechtenstein [S,P,F]: PASS
- lk Sri Lanka [S,P,F]: PASS
- lr Liberia [S,P]: PASS
- ls Lesotho [S,P]: PASS
- lt Lithuania [S,P]: PASS
- lu Luxembourg [S,P,F]: PASS
- lv Latvia [S,P]: PASS
- ly Libya [S,P]: PASS
- ma Morocco [S,P,F,R2,R3]: PASS
- mc Monaco [S,P,F]: PASS
- md Moldova [S,P,F]: PASS
- me Montenegro [S,P]: PASS
- mg Madagascar [S,P,F,R2]: PASS
- mh Marshall Islands [S,P,F,R3]: PASS. Note: Islets are about 1 px at phone size; outline and locator carry identification. A minimum dot size would help.
- mk North Macedonia [S,P]: PASS
- ml Mali [S,P]: PASS
- mm Myanmar [S,P]: PASS
- mn Mongolia [S,P]: PASS
- mr Mauritania [S,P,F]: PASS
- mt Malta [S,P,F]: PASS
- mu Mauritius [S,P,F,R3]: PASS
- mv Maldives [S,P,F,R3]: PASS
- mw Malawi [S,P]: PASS
- mx Mexico [S,P]: PASS
- my Malaysia [S,P]: PASS
- mz Mozambique [S,P]: PASS
- na Namibia [S,P]: PASS
- ne Niger [S,P]: PASS
- ng Nigeria [S,P]: PASS
- ni Nicaragua [S,P]: PASS
- nl Netherlands [S,P]: PASS
- no Norway [S,P]: PASS
- np Nepal [S,P,F]: PASS
- nr Nauru [S,P,F]: PASS
- nz New Zealand [S,P,F]: PASS
- om Oman [S,P]: PASS
- pa Panama [S,P]: PASS
- pe Peru [S,P]: PASS
- pg Papua New Guinea [S,P,F]: PASS
- ph Philippines [S,P,F,R2]: PASS
- pk Pakistan [S,P,F]: PASS
- pl Poland [S,P]: PASS
- ps Palestine [S,P,F]: PASS
- pt Portugal [S,P,R2]: PASS
- pw Palau [S,P,F,R3]: PASS
- py Paraguay [S,P]: PASS
- qa Qatar [S,P,F]: PASS
- ro Romania [S,P]: PASS
- rs Serbia [S,P,F,R2]: PASS
- ru Russia [S,P,F]: PASS
- rw Rwanda [S,P]: PASS
- sa Saudi Arabia [S,P,R2]: PASS
- sb Solomon Islands [S,P,F,R2,R3]: PASS
- sc Seychelles [S,P,F,R2,R3]: PASS. Note: The Aldabra group (far south-west) is not shown. Allowed by the main-region rule in docs/country-maps.md.
- sd Sudan [S,P,F]: PASS
- se Sweden [S,P]: PASS
- sg Singapore [S,P,F]: PASS
- si Slovenia [S,P]: PASS
- sk Slovakia [S,P]: PASS
- sl Sierra Leone [S,P]: PASS
- sm San Marino [S,P,F]: PASS
- sn Senegal [S,P]: PASS
- so Somalia [S,P,F]: PASS. Note: The Somaliland part has a dashed edge and no orange outline, including inland; the fill still identifies the country.
- sr Suriname [S,P,F]: PASS
- ss South Sudan [S,P,F]: PASS
- st São Tomé and Príncipe [S,P,F,R3]: PASS
- sv El Salvador [S,P]: PASS
- sy Syria [S,P,F]: PASS
- sz Eswatini [S,P]: PASS
- td Chad [S,P]: PASS
- tg Togo [S,P]: PASS
- th Thailand [S,P]: PASS
- tj Tajikistan [S,P]: PASS
- tl Timor-Leste [S,P,F,R2]: PASS
- tm Turkmenistan [S,P]: PASS
- tn Tunisia [S,P]: PASS
- to Tonga [S,P,F,R3]: PASS
- tr Türkiye [S,P]: PASS
- tt Trinidad and Tobago [S,P,F,R2]: PASS
- tv Tuvalu [S,P,F,R3]: PASS. Note: Islets are about 1 px at phone size; outline and locator carry identification. A minimum dot size would help.
- tz Tanzania [S,P]: PASS
- ua Ukraine [S,P,F]: PASS
- ug Uganda [S,P]: PASS
- us United States [S,P]: PASS. Note: A clipped piece of Alaska shows as an orange fragment in the top-left corner.
- uy Uruguay [S,P]: PASS
- uz Uzbekistan [S,P]: PASS
- va Vatican City [S,P,F,R2]: PASS. Note: Now drawn as a disc in the inset. The main map still shows only the locating ring.
- vc Saint Vincent and the Grenadines [S,P,F,R3]: PASS
- ve Venezuela [S,P,F]: PASS
- vn Vietnam [S,P]: PASS. Note: Marker sits directly under the "China" label; the leader makes it clear, but a sea-side placement would be cleaner.
- vu Vanuatu [S,P,F,R3]: PASS
- ws Samoa [S,P,F,R3]: PASS
- ye Yemen [S,P]: PASS
- za South Africa [S,P,R2]: PASS
- zm Zambia [S,P]: PASS
- zw Zimbabwe [S,P]: PASS
