# Velikonoce: co chybí do nasazení

Okno `easter-28` až `easter+1`: 28. 2. až 29. 3. 2027, 19. 3. až 17. 4. 2028. Mechanika, texty, deska a testy jsou
hotové. Chybí jen malované postavičky. Dokud mají v `animals.json` `"placeholder": true`, veřejná verze sezónu
neukáže ani v jejím okně; vidět je jen přes `?datum=2027-03-15` nebo `?sezona=velikonoce`.

## Pět listů k nakreslení

Každý list: 1774×887 px, bílé pozadí, nahoře tmavá řada (černé figury), dole světlá řada (bílé figury), zleva
P R N B Q K, bez popisků. Šachová role musí být poznat ve 40 px: věž = cimbuří, jezdec = koňská hlava nebo přilba
s hřívou, střelec = mitra, dáma = korunka s kuličkami, král = nejvyšší, koruna s křížkem. Tmavá řada má tmavou i
pokrývku hlavy (poučení z Masopustu) a žádná barva se neslévá s travnatě zelenou `#8dbb63`.

| Soubor v `assets/source/animals/` | Motiv | Světlá řada | Tmavá řada |
|---|---|---|---|
| `kraslice.png` | malovaná vajíčka s obličejem | krémová skořápka, červený vzor | tmavě vínová skořápka, bílý vzor |
| `zajicci.png` | zajíčci s dlouhýma ušima | bílá až krémová srst | tmavě hnědá srst |
| `kuratka.png` | kuřátka, pěšec ve skořápce | světle žlutá | tmavě hnědá až černá |
| `beranci.png` | beránek z těsta s mašlí | pocukrovaný, světlé těsto | kakaové těsto |
| `pomlazky.png` | spletený proutek s mašlemi a obličejem, nikdo nikoho neplácá | světlé proutí, žluté a červené mašle | tmavé proutí, modré a fialové mašle |

## Postup po nakreslení

1. Uložit listy, doplnit id do `SOURCES` a `UNLABELLED_SHEETS` v `scripts/extract-animals.py`, spustit ho bez parametrů.
2. Smazat `"placeholder": true` u pěti postaviček a jejich řádky v `scripts/make-placeholder-animals.py`.
3. `npm run test:seasons`, `npm run test:ui`, `node scripts/shots-seasons.mjs`, nezávislé vizuální review, nasazení do 28. 2. 2027.
