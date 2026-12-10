# Skoki 2002 Web

Silnik w przeglądarce (WebGL2, three.js) dla gry **Skoki Narciarskie 2002 – Polskie Złoto** (VCC Entertainment / RTL Playtainment, polska wersja RTL Skispringen 2002). Strona nie zawiera żadnych plików gry. Gracz wskazuje własną kopię, a przeglądarka czyta ją lokalnie.

## Uruchomienie

1. Wrzuć zawartość folderu `web/` na dowolny hosting statyczny albo otwórz go lokalnie przez serwer HTTP.
2. Otwórz `index.html`.
3. Wskaż jedno z dwojga:
   - **Folder gry**, czyli folder z zainstalowaną grą (z podfolderem `anderes`);
   - **packfile.pak**, czyli sam plik `anderes/packfile.pak`.

Do testów lokalnych możesz położyć kopię gry w `web/game/packfile.pak`. Wtedy `index.html` wczyta ją sam. Serwer musi obsługiwać nagłówek `Range`, na przykład `node tools/serve.mjs web 8791`. Folderu `web/game` nigdy nie publikuj.

## Etapy

### Etap 1: formaty i podgląd modeli

- **`js/pak.js`** obsługuje paczkę `packfile.pak`.
  - Spis: 1965 plików, wpisy po 80 bajtów. Nazwy są w Windows-1252 (np. `GFX/MENU/FLÄCHE.BMC`). Do etapu 1 włącznie parser kończył spis na pierwszej nazwie z „Ä”, więc widział tylko 949 plików. Poprawione w etapie 2.
  - Dekompresor LZ przepisany z kodu `ski2002.exe` (funkcja pod adresem 0x4551b0).
  - Wszystkie 1965 plików rozpakowuje się do rozmiaru zapisanego w spisie.
- **`js/es.js`** obsługuje modele `.ES` (eksport narzędzia convwde).
  - Tekstury BGRA. Kolor magenta jest przezroczysty.
  - Siatki z wierzchołkami o zmiennej długości i grupy trójkątów według materiału.
  - Animacja jako klatki pozycji i normalnych.
  - Odczytane wszystkie 126 plików i 5679 siatek. Teren skoczni zapisuje normalną tylko przy flagach 0x14 wierzchołka.
- **`js/main.js`** to podgląd w three.js.
  - Animowany skoczek z nartami, 3 animacje.
  - Warstwy odblasku (materiał z flagą 2) jako mapa sferyczna dodawana na wierzch.
  - Pozostałe modele: podium, puchary, belka startowa, globus, twarze.
  - Przeglądarka grafik BMP/JPG i dźwięków WAV z paczki.

### Etap 2: skocznie i tło

- **`js/hills.js`** zawiera tabelę 20 skoczni.
  - Odpowiada tabeli w `ski2002.exe`: 20 rekordów po 208 bajtów od offsetu 0x92ac4.
  - Pola: długość najazdu, kąt najazdu, punkt K, miasto, kraj, nazwa skoczni.
  - Exe nie leży w paczce, więc strona ma te kilka liczb u siebie. Cała geometria pochodzi z paczki.
  - Parser profili `DATA/PROFILE/*.TXT` (punkty `v x y półszerokość` w metrach, początek układu na progu) liczy wysokość, nachylenie i punkt K wzdłuż zeskoku.
- **Model skoczni składa się z dwóch plików.**
  - `<NAZWA>_NAH.ES` to bliski teren, skala 64 jednostki na metr.
  - `<NAZWA>_FERN.ES` to daleki teren z panoramą nieba (walec o promieniu ~730 m), skala 16 jednostek na metr.
  - Skale pochodzą z notatek twórców w `GFX/RAMPS/CONVDOC.TXT` („convs3 levelname_nah 64”, „… _fern 16”).
  - Teren nie ma normalnych: oświetlenie jest wypalone w kolorach wierzchołków, dlatego materiał jest nieoświetlony (tekstura × kolor wierzchołka).
- **Jakość** (`NAH`/`NAH3`, `FERN`/`FERN2`/`FERN3`) do wyboru. Na telefonie domyślnie niska.
- **Widok skoczni:**
  - skoczek w pozycji najazdowej na belce (klatka 16 z banku póz);
  - kamery: cała skocznia z wybiegu, z belki, przy progu, punkt K;
  - nakładka profilu z krawędziami toru i linią punktu K.
- **Zgodność z danymi:**
  - Bliski teren pokrywa się z profilem: 258 z 367 punktów Zakopanego w granicy 1 m. Reszta to tor najazdu i krawędzie wybiegu, które są osobnymi siatkami nad śniegiem.
  - Kąt najazdu z tabeli zgadza się z profilem co do 1° na 19 skoczniach. Wyjątek to Oslo: tabela podaje 36°, profil ma 39,7°.
  - Pola tabeli typu −5050/−1600 (prawdopodobnie kamera albo start) nie są jeszcze rozpoznane.

### Etap 3: skok

- **`js/jump.js`** to fizyka skoku w płaszczyźnie skoczni. Model jest własny, nie przepisany z exe.
  - **Najazd:** grawitacja, tarcie i opór powietrza. Tarcie jest dobrane osobno dla każdej skoczni, tak żeby prędkość na progu równała się wartości z tabeli gry (piąta liczba rekordu, np. 25,5 m/s = 91,8 km/h w Zakopanem).
  - **Wybicie:** spacja albo SKOK, najlepiej na samym progu. Za wcześnie lub za późno (okno 0,25 s) daje słabsze wybicie, a bez wybicia skok jest bardzo krótki.
  - **Lot:** siła nośna i opór zależą od sylwetki. Sylwetka sama się chwieje, a gracz trzyma ją strzałkami ▲/▼ (albo przyciskami na ekranie).
  - **Siła nośna:** jeden współczynnik na skocznię, dobrany tak, żeby idealny skok lądował na K × 1,06 (Zakopane: 127,5 m).
  - **Lądowanie:** spacja przed lądowaniem to telemark. Za stromo albo za HS bez telemarku to upadek.
  - **Odległość:** liczona wzdłuż zeskoku od progu, zaokrąglana w dół do 0,5 m.
  - **Punkty:** 60 za punkt K, plus lub minus 1,8 za metr (K90: 2,0; mamuty: 1,2), plus noty za styl. To uproszczenie, nie przepisy FIS.
  - **Wiatr:** losowy, ±2 m/s.
- **Animacja:** pozy z banku 218 klatek (najazd, wybicie, lot, telemark, wyjście, upadek). Kamera jedzie za skoczkiem.
- **Znane ograniczenia:**
  - (Etap 3) W Planicy idealny skok lądował ok. 208 m zamiast 196 m. Poprawione w etapie 4.
  - Sędziowie, stylowe noty z animacji, ruchy rąk i dźwięk jeszcze nie są zrobione.

### Etap 4: zawody i dźwięk

- **`js/contest.js`** obsługuje zawody.
  - Zawodnicy komputerowi i kraje są czytane z paczki gracza w czasie działania (`DATA/COMPUTERGEGNER_POL.TXT`, `DATA/LAND.TXT`). Strona nie zawiera żadnych nazwisk.
  - Kolumny pliku zawodników: kraj, miejsce w rankingu, wzrost, waga, cztery umiejętności, trzy liczby wyglądu. Znaczenie umiejętności (wybicie, lot, lądowanie, równa forma) to nasze odczytanie, niepotwierdzone w exe.
  - Pole 30 zawodników: 29 najlepszych z rankingu plus gracz. Seria 1 w odwrotnej kolejności rankingu, seria 2 w odwrotnej kolejności wyników, więc prowadzący skacze ostatni.
  - Zawodnicy komputerowi skaczą na tej samej fizyce co gracz. Umiejętności zmieniają rozrzut wybicia, szybkość reakcji w locie i szansę na telemark.
  - Pięciu sędziów daje noty co 0,5 pkt, najwyższa i najniższa odpada. Noty obniża upadek, stromy kąt lądowania i słaba sylwetka.
  - Losowanie jest z ziarnem, więc te same zawody można powtórzyć (używają tego testy).
- **`js/sound.js`** odtwarza dźwięki z `SOUND/GAME` przez Web Audio:
  - najazd (głośność i tempo rosną z prędkością), wybicie, szum wiatru w locie, lądowanie, upadek;
  - publiczność: gwar, owacja i dzwonki za K, „och” przy upadku, zawód przy krótkim skoku.
  - Które nagranie jest czym, odczytaliśmy z niemieckich nazw plików.
- **Zmiany w fizyce:**
  - Wybicie jest mocniejsze (3,0 m/s), a skok trafiony w oknie 0,3 s daje co najmniej 30% wybicia.
  - Muśnięcie buli płasko (do 4° w pierwszych 60% K) nie kończy lotu. Dzięki temu Planica przy idealnym skoku też trafia w K × 1,06 (196 m).
  - Punkty za odległość nie spadają poniżej zera.

### Etap 5: Puchar Świata

- **`js/worldcup.js`** prowadzi sezon Pucharu Świata.
  - Kalendarz pochodzi z `DATA/RAMPS.TXT` z paczki gracza: 16 konkursów od Kuopio do Holmenkollen. Zakopanego nie ma w tym pliku.
  - Punkty PŚ według tabeli FIS (100, 80, 60 … 1 dla 30 najlepszych) i klasyfikacja generalna z liczbą zwycięstw.
  - Stan sezonu zapisuje się w `localStorage` przeglądarki: zamknięcie strony nie kasuje wyników. Gdy przeglądarka nie pozwala zapisać (np. tryb prywatny), strona to mówi.
  - Ziarno losowania jest stałe dla sezonu, więc dany konkurs przebiega tak samo przy powtórce.
- **Podgląd rywali** (pole „rywale”, tempo ×3): skoki zawodników komputerowych odtwarzane z zapisu ich lotu, od 2 s przed progiem. Spacja pomija.
- **Komentarz:** na początku konkursu gra `SOUND/TEXTPL/<SKOCZNIA>.WAV`. Zakładamy, że to zapowiedź skoczni (plik nazywa się jak skocznia).
- **Poprawki:**
  - Materiały z flagą 2 na skoczniach (snopy świateł, poświaty) są teraz dodawane do obrazu. Od etapu 2 rysowały się jako czarne bryły nad zeskokiem w Kuopio i Lahti.
  - Kamery wykrywają zadaszone fragmenty najazdu i zostają pod dachem.
  - Pola wyboru na pasku oddają fokus, więc spacja zawsze oznacza skok.

### Etap 6: publiczność i profil gracza

- **Publiczność.**
  - Tekstury 64–71 w każdym `<SKOCZNIA>_NAH.ES` to ponumerowane szablony („1”, „2”, „3-3” namalowane na przykładowych ludziach). W etapie 2 opisaliśmy je błędnie jako banery.
  - Strona wstawia w nie kibiców z `GFX/PUBLIKUM/PUB<g><k>.BMP`: 8 grup po 9 klatek 256×64 na czarnym tle. Klatka 0 grup 2–8 jest pusta (cała magenta) i jest pomijana.
  - Przypisanie szablon 64+n → grupa n+1 to nasze odczytanie, niepotwierdzone w exe. Bischofshofen i Planica mają tylko 6 szablonów.
  - Animacja: w czasie oczekiwania kibice kołyszą się między pierwszymi klatkami. Po skoku blisko K lub dalej przez kilka sekund przechodzą cały cykl.
  - Klatki wczytują się w tle (ok. 0,3 s), więc skocznia otwiera się bez czekania.
- **`js/bmp.js`** dekoduje BMP 8/24/32 bit z kluczem koloru: czarny tło kibiców, magenta jak w całej grze.
- **Profil gracza:** imię i kraj (lista z `DATA/LAND.TXT`), zapisywane w przeglądarce. Używane w zawodach i w klasyfikacji PŚ.

### Etap 7: tablice i czcionki z grafiki gry

- **Grafika interfejsu.** Pliki `.BMC` i `.BMA` z `GFX/COCKPIT` to zwykłe BMP: kolor (24 bit) i kanał alfa (8 bit, odcienie szarości). W raporcie z etapu 6 nazwaliśmy je nieznanym formatem, a wystarczyło spojrzeć na nagłówek.
- **Czcionki `FONT/POL`.** Atlas 256×256 (`.BMC` + `.BMA`) i `.MET` z 256 wpisami `x, y, szerokość, wysokość`.
  - Kolejność znaków pochodzi z exe (`vfont.cpp`, offset 0x96338): `A–Z a–z ß ü ö ä Ü Ö Ä 0123456789 0 ! " $ % & / ( ) = ? ` ´ + * # , . - _ : ; < > @`.
  - W polskich czcionkach miejsca umlautów zajmują akcenty. Polskie litery są składane z litery bazowej i akcentu według tabeli z exe (ś = s + ´, ż = z + ˙, ą = a + ˛).
  - ł i Ł to osobne glify w miejscach `#` i `@`. Strona przycina je do narysowanej szerokości, bo w oryginale zostawiały dziurę.
  - ARIALFF nie ma ß, więc jego znaki są przesunięte o jedno miejsce. Strona wykrywa to po pustym ostatnim wpisie.
  - Obie tabele są krótkie i skopiowane do `js/font.js` (exe nie ma w `packfile.pak`).
- **`js/cockpit.js`** rysuje na płótnie nad skocznią:
  - pasek zawodnika (`SPIELER_BG1`: kraj i nazwisko);
  - światło startu (`START1` żółte, `START2` zielone);
  - prędkość (`KMH_BG`, czcionka BANK);
  - wskaźnik sylwetki w locie (`COCK2` + `BAR1`): kropka idzie w górę, gdy skoczek jest za wysoko;
  - odległość i punkty, 5 not sędziów (`WERTUNG_BG1`);
  - znak `[R]` przy powtórkach rywali (`GFX/EFFECTS/REPLAY_BIG`);
  - portret komentatora (`COMMENTATOR1`) na czas zapowiedzi skoczni.
- **Co jest nasze, a nie z gry:** rozmieszczenie paneli i to, który panel czemu służy. Exe tego nie zdradza, a to tylko nasze odczytanie. Nie wiemy też, który z dwóch portretów należy do głosu z `SOUND/TEXTPL`.
- Przełącznik **„grafika gry”** wraca do zwykłego HUD-u tekstowego. Tekstowy HUD i tak zostaje na stronie dla czytników ekranu.

### Etap 8: stroje skoczków i prawdziwa lista zawodników

- **Lista zawodników.** `ski2002.exe` wczytuje `DATA/COMPUTERGEGNER.TXT` (w exe są tylko napisy `data\computergegner.txt` i `data\computergegner_man.txt`). To lista z prawdziwymi nazwiskami: Adam Małysz, Martin Schmitt, Janne Ahonen, Robert Mateja, Wojciech Skupień…
  - Od etapu 3 strona brała `COMPUTERGEGNER_POL.TXT` z przerobionymi nazwiskami. To był błąd, teraz poprawiony.
  - W pełnym pliku numer kraju liczy się od 0 (Małysz 06 = POL, czyli 7 w `LAND.TXT`). Po umiejętnościach jest 8 liczb wyglądu.
- **Tekstury modelu.** `SPRINGER.ES` ma po jednej domyślnej skórce na część ciała. Każdą porównałem piksel po pikselu ze wszystkimi BMP tego samego rozmiaru:
  - 16: góra koszulki (`ANZUG_TRIKOT_OBEN`, 02 = VEKA „systemy okienne”);
  - 17: dół koszulki z nazwą skoczni (`TRIKOT_UNTEN/01..20`);
  - 18: spodnie; 23: rękawy; 21: kask; 19: rękawice; 24: buty;
  - 20: twarz; 26: oczy; 22: numer startowy (`ANZUG_NUMMERN/00..72`).
  - Domyślny model nosi kombinezon 28 i kask 29. To odpowiada liczbom wyglądu Małysza (`00 47 28 28 28 00 12 12`), czyli numery są liczone od 0, a pliki od 01.
- **Znaczenie kolumn wyglądu:**
  - 0 twarz (dziesiątka najlepszych ma własne twarze 0–9);
  - 1 nieznana;
  - 2, 3, 4 rękawy, spodnie, kask;
  - 5 oczy;
  - 6, 7 rękawice i buty. Kolumny 6–7 to zgadywanie, podobnie przypisanie kasku do kolumny 4.
  - Gogle i narty zostają domyślne, bo nie wiemy, która kolumna je wybiera.
- **Dół koszulki.** Kolejność 20 plików odczytałem z samych obrazków. Różni się od `RAMPS.TXT`: 9 to Salt Lake City, 12 Willingen, a 17–20 to Harrachov, Planica, Hakuba K90 i Zakopane.
- **Numer startowy** to miejsce w kolejności 1. serii. Na treningu jest 00.
- **Profil gracza.** Doszedł wybór kombinezonu (30), kasku (30) i twarzy (20). Bez wyboru strona bierze strój pierwszego gracza z `DATA/DEFAULT_HUMAN.TXT`.
- **Zmiana skórek.** Tekstury skoczka są podmieniane w locie: w powtórce na strój rywala, w Twoim skoku na Twój. Obrazki są wczytywane raz i trzymane w pamięci.
- **Znane (naprawione w etapie 9):** fizyka lotu z etapów 3–4 miała uskoki.
  - Na Zakopanem wybicie poniżej ok. 45% kończy się lądowaniem na buli (~40 m), a 50% daje już ~120 m.
  - Na Planicy wybicie 80% daje 59,5 m.
  - Słabsi rywale trafiają na ten uskok w ok. 30% skoków.

### Etap 9: model lotu bez uskoków

- **Poduszka nad bulą (`CUSHION` w `jump.js`).** Skoczek, który przed strefą lądowania zejdzie niżej niż 1,5 m nad zeskok, jest podtrzymywany, ale traci przy tym prędkość.
  - Siła rośnie z kwadratem prędkości. Działa w pełni do 0,5 K i słabnie liniowo do zera przy 0,8 K.
  - To nasz własny pomysł, nie fizyka z gry.
- **Efekt (idealna pozycja, bez wiatru):**

  | Skocznia | Wybicie | Przed | Teraz |
  |---|---|---|---|
  | Zakopane K120 | 0,45 | 47,5 m | 110,5 m |
  | Planica K185 | 0,8 | 59,5 m | 175,5 m |
  | Harrachov K185 | 0,3 | 61 m | 154 m |

  - Bez wybicia: 75–80% odległości idealnego skoku.
  - Skok idealny nadal ląduje na K×1,06 (±1 m).
- **Test płynności.** Na każdej z 20 skoczni wybicie lepsze o 0,05:
  - nie skraca skoku o więcej niż 2 m;
  - nie wydłuża go o więcej niż 5% K.

  Większy błąd pozycji zawsze skraca skok.
- **Ograniczenia:**
  - Zostały drobne nierówności do 1,5 m, np. Innsbruck przy wybiciu 0,5.
  - Na Planicy najsłabsze skoki zatrzymują się na ok. 129,5 m.
  - Wpływ wiatru jest mały i nie zawsze w jedną stronę. Przykład: Planica przy wybiciu 0,5 i wietrze w plecy −2 daje dłuższy skok niż bez wiatru. (Naprawione w etapie 10.)

### Etap 10: wiatr i tablica wyników w grafice gry

- **Wiatr działa zawsze we właściwą stronę.**
  - Dotąd wiatr zmieniał prędkość powietrza, a więc i opór. Na niektórych skoczniach wiatr w plecy dawał przez to dłuższy skok.
  - Teraz wiatr tylko dodaje siły nośnej (pod narty) albo ją odejmuje (w plecy): `WIND.gain` w `jump.js`.
  - Skutek: na Zakopanem przy idealnym skoku wiatr od −2 do +2 m/s daje 122,5–133 m, na Planicy 184–213 m.
- **Usunięta reguła „ślizgu po buli” z etapu 3.** Skoczek, który otarł się o bulę, leciał dalej prawie bez strat. To ona psuła wpływ wiatru na Harrachovie. Słabe skoki podtrzymuje teraz sama poduszka, więc poduszkę wzmocniłem: wysokość 2,5 m zamiast 1,5 m.
- **Wyniki fizyki:**
  - Wybicie co 0,05 nie daje żadnego spadku na żadnej z 20 skoczni (w etapie 9 do 1,5 m).
  - Największy przyrost na jeden krok to 3,2% K.
  - Bez wybicia skoczek osiąga 57% (Planica) do 75% odległości skoku idealnego.
  - Na Planicy zniknęła „podłoga” 129,5 m.
- **Nowy test:** na każdej skoczni, przy wybiciu 0, 0,5 i 1, wiatr od −2 do +2 m/s nigdy nie skraca skoku, a +2 m/s dodaje co najmniej 2 m.
- **Tablica wyników w grafice gry.** W trybie „grafika gry” tabela zawodów i klasyfikacja PŚ są rysowane z kafelków `GFX/COCKPIT/TABELLE4_BG*` czcionką ARIALF.
  - Kolumny leżą na liniach namalowanych w kafelkach, a test to sprawdza: 32 | 176 | 48 | 64 | 48 | 48 | 48 | 48 px.
  - Tabela HTML zostaje dla czytników ekranu.
  - Tablica ma 400 px szerokości i kończy się nad dolnym paskiem przycisków (wcześniej przycisk „Nowe zawody” chował się pod nim).
- **Zgadywane:** które kafelki TABELLE gra używa do wyników i co w nich wpisuje. Pliki tego nie mówią, układ jest nasz. Znak „#” rysuje się w czcionce gry jako „ł”, dlatego nagłówek to „Msc”.

### Etap 11: pogoda i smary do nart

- **Tabela smarów z `ski2002.exe`.** 32 rekordy po 32 bajty od offsetu 0x96450. Nazwy smarów od Slickline Base do Hybrid Tech.
  - Rozpoznane pola: rodzaj śniegu (każdy, puch, gruboziarnisty), wilgotność (uniwersalny, suchy, średni, wilgotny), temperatura w °C, jakość (od normalnego do idealnego) i kolor tubki. Indeksy pasują do list nazw w exe tuż przed tabelą.
  - Pola `a` (0–2890) i `b` (100–350) nie są pewne. `a` to najpewniej cena w sklepie, `b` czytamy jako tolerancję temperatury w setnych °C.
  - Tabelę w `wax.js` wygenerowałem prosto z exe, a test porównuje ją bajt w bajt (przepisana ręcznie miała 4 złe kolory).
- **Obrazki z gry.** Nowy dekoder `pic.js` czyta format Softimage PIC (`GFX/MENU/SHOPGRAPHIC`): 199 obrazków 64×64, smar nr i to `WAX_(i+1).PIC`. Test obejmuje dane syntetyczne i wszystkie prawdziwe obrazki.
- **Pogoda.** Exe pokazuje tylko, że gra śledzi temperaturę i wilgotność powietrza i śniegu oraz puch lub śnieg gruboziarnisty. Losowanie pogody jest nasze:
  - powietrze od −14 do +3 °C, śnieg trochę zimniejszy;
  - ciepły śnieg zwykle jest gruboziarnisty;
  - pada śnieg w około 23% dni.

  Zawody mają własną pogodę, wyliczaną z ziarna, a trening dostaje nową przy każdym wczytaniu skoczni.
- **Wybór smaru.** Przycisk „Smar” otwiera okno z 32 smarami, ich obrazkami, opisem i dzisiejszą pogodą. Wybór zapisuje się w profilu. Pogoda i smar są na tablicy przy belce, a po skoku widać, ile smar dał w km/h.
- **Działanie smaru (model nasz):**
  - dopasowanie do pogody (śnieg × temperatura × wilgotność) razy jakość smaru daje od −0,25 do +0,25 m/s na progu;
  - to około 121,5–131 m przy idealnym skoku na Zakopanem;
  - smar podstawowy daje średnio −0,13 m/s, najlepszy na dany dzień +0,12 m/s.
- **Rywale.** Im lepszy zawodnik, tym częściej ma najlepszy smar na dany dzień. Pogoda i smary mają osobny generator, więc wyniki starych ziaren się nie zmieniły.
- **Padający śnieg.** Płatki z `GFX/EFFECTS/SNOW1.BMP` znoszone przez wiatr. Bitmapa jest ciemna (jasność do 98) i mała, więc przezroczystość rozciągam do pełnej.
- **Zgadywane:** jak gra przelicza smar i pogodę na prędkość, pola `a` i `b`, rozkład pogody.
- **Nie zrobione:** w exe nie znalazłem tabeli nart; w sklepie są tylko obrazki `SKI_00–32`. Kolejka (`BERGBAHN.ES`) i ptaki (`BIRD.ES`) czekają na następny etap.

### Etap 12: pociąg, ptaki i upadki rywali

- **Klatki 8-bajtowe w `.ES`.** `BERGBAHN.ES` i `BIRD.ES` zapisują klatki po 8 bajtów na pozycję: x, pole zawsze 0, y, z, bez normalnych (skoczek ma 12 bajtów). `es.js` czyta oba układy, normalne liczę z geometrii, a między klatkami robię płynne przejście.
- **Pociąg (`GFX/RAMPS/BERGBAHN.ES`).** Mimo nazwy „Bergbahn” to czerwony pociąg, nie kolejka linowa.
  - W 10 klatkach dojeżdża torem do stacji, hamując, i na końcu cofa się o około 0,4 m.
  - Exe wczytuje ten plik bez wskazania skoczni. Jego położenie mieści się tylko w modelu Zakopanego, dokładnie na tamtejszym torze, więc pokazuję go tam, gdzie pasuje. To nasz wniosek z geometrii.
  - Rozkład jest nasz: 24 s dojazd, 10 s postój, 24 s odjazd, 10 s przerwy.
  - Bez dźwięku: nie wiem, czy `SKILIFT.WAV` dotyczy pociągu.
- **Ptaki (`GFX/EFFECTS/BIRD.ES`).** Na każdej skoczni 5 ptaków krąży 25–45 m nad zeskokiem i macha skrzydłami. Rozpiętość 1,4 m, tory lotu i prędkości są nasze.
- **Upadki rywali.** Sama fizyka prawie nigdy nie przewraca zawodnika komputerowego (0–0,6% skoków). Teraz dochodzi ryzyko przy lądowaniu (model nasz):
  - większe przy słabszej umiejętności lądowania;
  - rośnie z kwadratem przekroczenia punktu K;
  - telemark przy dalekim skoku jest trochę ryzykowniejszy.

  Wychodzi 1,5–1,6% skoków. Powtórka pokazuje pozę upadku, noty wynoszą 9,0, a test pilnuje przedziału 0,5–3%.

### Etap 13: dekoracja na podium, sprzęt ze sklepu, strzałka wiatru, ekran tytułowy

- **Dekoracja** (przycisk „Dekoracja” pod tabelą po zawodach): model `GFX/SPRINGER/PODEST.ES` stoi na wybiegu,
  a trzech najlepszych cieszy się animacjami `SIEG{miejsce}{wariant}.ES` (101 klatek, SIEG24 ma 102). Wysokości
  stopni (440, 317, 253 jednostek) odczytane z płaskich trójkątów modelu. Modele SIEG mają te same skórki co
  skoczek (id 16–33), więc każdy stoi we własnym kombinezonie, kasku i z numerem startowym. Medale z
  `GFX/MENU/MEDAL_GOLD/SILVER/BRONZE`, fanfara `SOUND/GAME/EHRUNG.WAV` („Ehrung” = dekoracja).
  Obrazki `GFX/MENU/SIEG{p}{v}.PIC` pokazują, co trzyma wariant: 1–3 puchary, 4 medal. **Kiedy gra wybiera który
  wariant – nie wiemy.** U nas: pojedyncze zawody → medal, Puchar Świata → puchar zależny od skoczni.
- **Sprzęt** w oknie „Gracz”: gogle (32, tekstura 25), rękawice (16, tekstura 19), buty (16, tekstura 24) i narty
  (32, tekstura 27 modelu `SKI.ES`, pliki `GFX/SPRINGER/SKIER`). Strzałki przewijają obrazki ze sklepu gry
  (`GFX/MENU/SHOPGRAPHIC/BRILLEN|GLOVES|BOOTS|SKI_NN.PIC`); `_NN` odpowiada plikowi `NN.BMP` (sprawdzone na oko
  dla 01–03 i 16 każdego rodzaju), `_00` to skórka modelu. W `ski2002.exe` nie znaleźliśmy cen ani parametrów
  sprzętu (jest tylko tabela smarów), więc **sprzęt zmienia tylko wygląd**.
- **Strzałka wiatru** `GFX/MENU/WIND_RICHTUNG` na panelu gry przy belce, na najeździe i w locie (też w powtórkach
  rywali): wiatr pod narty – strzałka w dół, na zielono; w plecy – w górę, na czerwono; pod nią prędkość.
  Kierunek i kolory to nasza konwencja.
- **Ekran tytułowy**: po wczytaniu paczki przez 2,5 s okładka `GFX/MENU/BACKGROUND002POL.BMP`
  („Skoki Narciarskie 2002 – Polskie Złoto”). `BACKGROUND001POL` to jeszcze grafika „2001 Polski Zwycięzca”,
  a `BACKGROUND001` – niemiecka „Skispringen”. Nie blokuje kliknięć.
- Nie zrobione: `DONNERBALKEN.ES` (nie wiemy, co to jest), intro RTL/VCC i `MALYSZ.WAV` (przeglądarka nie
  zagra dźwięku przed kliknięciem, a intro tylko by opóźniało start).

### Etap 14: telefon

- Na wąskim ekranie (do 760 px) i na telefonie w poziomie (do 500 px wysokości) skocznia zajmuje ekran (80 %
  wysokości w pionie, całość w poziomie), a na dole jest jeden rząd dużych przycisków: SKOK, ▲, ▼, ↺. Reszta
  (zawody, gracz, Puchar Świata, smar, kamery, opcje) jest pod „⋯”.
- Panel „smar” na grafice gry pisze zwykły minus: fonty gry nie mają znaku „−”, więc znikał.
- Głos z menu `SOUND/MENU/MALYSZ.WAV` (4 s) gra raz, przy pierwszym dotknięciu albo klawiszu po wczytaniu paczki.
  Wcześniej się nie da: przeglądarka nie odtwarza dźwięku przed gestem użytkownika.
- Na telefonie wybierz plik przyciskiem „packfile.pak”. „Folder gry” wymaga wyboru folderu, którego przeglądarki
  na telefonach zwykle nie obsługują.

### Etap 15: sterowanie palcem i myszą na obrazie gry

- Sam obraz skoczni działa jak przycisk myszy w grze: **stuknięcie / kliknięcie** to SKOK (start na belce,
  wybicie na progu, telemark w locie). **W locie przeciągnij palec (albo mysz z wciśniętym przyciskiem) w górę lub
  w dół**: sylwetka do przodu / do tyłu, płynnie, liczone od miejsca dotknięcia, pełne pochylenie po 70 px.
- Start i wybicie działają w chwili dotknięcia (liczy się czas); telemark w locie dopiero po puszczeniu palca bez
  przeciągania, żeby sterowanie sylwetką nie lądowało przypadkiem.
- Kamera na skoczni: dwa palce (szczypanie, obrót) albo prawy przycisk myszy. Lewy przycisk i jeden palec sterują
  skoczkiem. W podglądzie modeli wszystko jak dawniej.
- Na ekranie dotykowym przy pierwszej skoczni pokazuje się na 7 s krótka instrukcja; panel belki pisze „dotknij”
  zamiast „Spacja”. Przyciski SKOK / ▲ / ▼ zostają. Pod „⋯” doszedł przycisk „Skocznie” (przewija do listy, która
  w poziomie telefonu jest pod grą).
- Nie wiemy dokładnie, jak oryginał mapował ruch myszy na sylwetkę; to nasze odwzorowanie.

### Etap 16: wybór pliku na telefonie

- Pole wyboru nie ma już filtra `accept=".pak"`. Telefony zamieniają go na nieznany typ pliku i wyszarzają
  `packfile.pak`, więc nie dało się go zaznaczyć.
- Niewidoczne pole pliku leży na całym przycisku, więc stuknięcie trafia prosto w nie. Wcześniej pole miało
  `display:none` w etykiecie, a niektóre przeglądarki wbudowane w aplikacje wtedy nie otwierają wyboru.
- Na ekranie startowym jest duży przycisk „Wybierz plik gry”. Tam też pojawiają się postęp i błędy (na telefonie
  pasek stanu jest pod grą, poza ekranem). Przycisk „Folder gry” jest ukryty na ekranach dotykowych.
- Można wskazać archiwum `.zip` z grą: `packfile.pak` jest szukany w środku (np. `anderes/packfile.pak`).
  Bez kompresji czytany na miejscu, spakowany rozpakowuje przeglądarka (`DecompressionStream`), z postępem w %.
  Cała gra (ZIP 315 MB, pak 414 MB) otwiera się na emulowanym iPhonie w ok. 8 s.
  `new Response(stream).blob()` zawieszał się przy takim rozmiarze, dlatego wynik składamy w częściach po 32 MB.
- RAR i 7z nie są obsługiwane (jasny komunikat); zły plik daje „To nie jest packfile.pak…”.

### Etap 17: gra startuje sama po wejściu w link

- Po pierwszym wyborze pliku (albo ZIP-a) strona zapisuje `packfile.pak` w IndexedDB tej przeglądarki i prosi
  o trwałe miejsce (`navigator.storage.persist`). Przy następnym wejściu w link gra od razu się wczytuje
  (Zakopane po ok. 4 s w teście), bez dotykania czegokolwiek.
- Plik zostaje tylko na tym urządzeniu i w tej przeglądarce; nic nie jest wysyłane ani publikowane. Pierwsze wejście
  (i każda inna przeglądarka / osoba) nadal wymaga wskazania pliku: automatyczny start przy pierwszej wizycie
  wymagałby hostowania plików gry, czego nie robimy.
- Przeglądarka może wyczyścić zapisane dane (tryb prywatny, mało miejsca, czyszczenie danych witryny) – wtedy
  wraca ekran wyboru. Przycisk „Zapomnij plik” usuwa zapamiętaną grę.

### Etap 18: zapamiętywanie gry, które widać

- Gra zapisuje się najpierw w OPFS (prywatny folder strony w przeglądarce; plik jest przesyłany strumieniem, bez
  kopii w pamięci). Gdy to się nie uda, w IndexedDB. Wynik widać na ekranie: „Gra zapamiętana…” albo „Nie udało
  się zapamiętać gry (powód), wolne miejsce: … MB”. Wcześniej błąd szedł tylko do konsoli, niewidocznej na
  telefonie, i nie było wiadomo, czemu gra nie startuje sama.
- Strona bez zapamiętanej gry mówi wprost: „wskaż plik raz, potem gra będzie startować sama”. Każdy adres
  (claude.ai, github.io) ma własną pamięć, więc na nowym adresie trzeba wskazać plik jeden raz.
- Strona publiczna: GitHub Pages z gałęzi `gh-pages` repozytorium `bmwnitz1947-star/Skoki` (budowana przez
  `tools/build-site.sh`, bez plików gry).

### Etap 19: zamknięta karta przy wyborze pliku (Android)

Android potrafi zamknąć kartę przeglądarki, gdy otwarty jest systemowy wybór pliku (brak pamięci; zwłaszcza w podglądzie linku otwartym z innej aplikacji, np. Claude). Strona ładuje się wtedy od nowa bez pliku. Dotknięcie „Wybierz plik gry” zostawia znacznik w `sessionStorage` (przeżywa takie przeładowanie w tej samej karcie). Jeśli po starcie znacznik jest, a pliku nie ma, strona pisze to na czerwono zamiast zaczynać po cichu od nowa. Na Androidzie (poza ramką claude.ai) jest przycisk „Otwórz w aplikacji Chrome” (link `intent://…;package=com.android.chrome`). Anulowanie wyboru (`cancel`) zdejmuje znacznik i mówi, że nie wybrano pliku.

### Etap 20: tryb demo (gra bez plików gry)

`js/demo.js` buduje w przeglądarce zastępczą „paczkę” z tym samym interfejsem co `Pak` (`has`/`get`/`list`) i w tych samych formatach (ES, `DATA/PROFILE`, TXT, WAV), więc reszta silnika działa bez zmian. Wszystko jest nasze, nic nie pochodzi z gry:
- 20 skoczni z liczb tabeli skoczni (`hills.js`: długość i kąt najazdu, punkt K). Najazd: prosta, łuk, próg 6,5 m pod kątem 11°. Zeskok: bula, nachylenie 34–38°, wypłaszczenie, wybieg. Do tego śnieg z oświetleniem w kolorach wierzchołków, tory, bandy, linie co 10 m i czerwona linia K, wieża sędziów, drzewa, publiczność, niebo i góry. Idealny skok ląduje tuż za K na wszystkich 20 skoczniach (test).
- Skoczek z prostopadłościanów z bankiem 218 póz w kluczach gry (`POSE`: najazd, wybicie, lot w stylu V, telemark, stanie, upadek) i narty do niego.
- Wymyśleni rywale (`COMPUTERGEGNER_POL.TXT`), kraje (`LAND.TXT`), kalendarz Pucharu Świata (`RAMPS.TXT`) i dźwięki syntezowane w kodzie (najazd, wybicie, wiatr, lądowanie, upadek, publiczność, dzwonki, fanfara).

Opublikowana strona bez zapamiętanej gry startuje od razu w trybie demo; przycisk „packfile.pak” podmienia demo na prawdziwą grę. Na ekranie startowym jest też przycisk „Graj bez pliku (demo)”. Podium, sprzęt ze sklepu i panele z gry są dostępne tylko z prawdziwym plikiem.

### Etap 21: opis projektu z czytaniem na głos

`opis.html` (link „O projekcie” pod przyciskami wyboru pliku) to opis całego projektu dla gracza: co to jest, jak grać, tryby, tryb demo, gra z własnym plikiem, telefon, prawa autorskie, jak to powstało. Każdą część i całość można odsłuchać z nagrań `web/audio/<id części>.mp3`, odtwarzanych zwykłym elementem audio, więc działa to na każdym telefonie (pierwsza wersja używała syntezatora mowy telefonu i na części telefonów milczała). Nagrania robi `tools/make-voice.py` programem espeak-ng (głos syntetyczny „pl”); po zmianie tekstu w `opis.html` trzeba go uruchomić ponownie. Czytana część jest podświetlona, są przyciski pauzy i stopu.

## Testy

```
npm test       # formaty: syntetyczne strumienie + prawdziwa paczka, jeśli jest w game/anderes
npm run e2e    # Chromium: skocznie, kamery, jakość, skoczek, animacja, zakładki, wersja na telefon
```

`tools/build.sh` tworzy `artifact.html`, czyli wersję do publikacji, która zawsze zaczyna od wyboru gry.
