"""
Typefaces for the Stipend v5 hero's "Free money." font cycle.

Every family here is on Google Fonts under the SIL Open Font License or the Apache License; the generator
re-checks the licence in each downloaded file's name table and refuses anything else. Each entry is
(key, css2 family spec, category). The css2 spec selects the instance (weight, width, optical size, ...);
the generator asks the css2 API for only the glyphs of "Free money." (&text=), so each download is a few KB.

Order does not matter here: the runtime shuffles the set on every load and ends on a short curated run.
"""

FONTS: list[tuple[str, str, str]] = [
    # Serifs: modern, old style, fat face, display
    ("playfair-black-italic", "Playfair Display:ital,wght@1,900", "serif"),
    ("abril-fatface", "Abril Fatface", "serif"),
    ("bodoni-moda", "Bodoni Moda:opsz,wght@96,900", "serif"),
    ("dm-serif-italic", "DM Serif Display:ital@1", "serif"),
    ("instrument-serif", "Instrument Serif", "serif"),
    ("cormorant-light", "Cormorant Garamond:wght@300", "serif"),
    ("gloock", "Gloock", "serif"),
    ("fraunces-soft", "Fraunces:opsz,wght,SOFT,WONK@144,900,100,1", "serif"),
    ("cinzel-decorative", "Cinzel Decorative:wght@900", "serif"),
    ("noto-serif-display-cond", "Noto Serif Display:wdth,wght@62.5,900", "serif"),
    ("gravitas-one", "Gravitas One", "serif"),
    ("diplomata", "Diplomata", "serif"),
    # Slabs
    ("alfa-slab-one", "Alfa Slab One", "slab"),
    ("ultra", "Ultra", "slab"),
    ("bevan", "Bevan", "slab"),
    ("josefin-slab-thin", "Josefin Slab:wght@100", "slab"),
    # Grotesks, condensed, extended
    ("archivo-black", "Archivo Black", "grotesk"),
    ("anton", "Anton", "condensed"),
    ("bebas-neue", "Bebas Neue", "condensed"),
    ("oswald-light", "Oswald:wght@200", "condensed"),
    ("space-grotesk-light", "Space Grotesk:wght@300", "grotesk"),
    ("syne-extrabold", "Syne:wght@800", "extended"),
    ("unbounded-black", "Unbounded:wght@900", "extended"),
    ("bricolage-condensed", "Bricolage Grotesque:opsz,wdth,wght@96,75,800", "grotesk"),
    ("michroma", "Michroma", "extended"),
    ("league-gothic", "League Gothic", "condensed"),
    ("archivo-expanded-black", "Archivo:wdth,wght@125,900", "extended"),
    ("hanken-grotesk-thin", "Hanken Grotesk:wght@100", "grotesk"),
    ("climate-crisis", "Climate Crisis", "display"),
    # Geometric and art deco
    ("josefin-sans-thin", "Josefin Sans:wght@100", "geometric"),
    ("montserrat-alternates", "Montserrat Alternates:wght@800", "geometric"),
    ("poiret-one", "Poiret One", "geometric"),
    ("syncopate-bold", "Syncopate:wght@700", "extended"),
    ("megrim", "Megrim", "display"),
    ("orbitron-black", "Orbitron:wght@900", "geometric"),
    ("major-mono", "Major Mono Display", "mono"),
    # Display
    ("bungee", "Bungee", "display"),
    ("bungee-outline", "Bungee Outline", "display"),
    ("shrikhand", "Shrikhand", "display"),
    ("faster-one", "Faster One", "display"),
    ("monofett", "Monofett", "display"),
    ("train-one", "Train One", "display"),
    ("bagel-fat-one", "Bagel Fat One", "display"),
    ("sonsie-one", "Sonsie One", "display"),
    ("sedgwick-ave-display", "Sedgwick Ave Display", "display"),
    ("danfo", "Danfo", "display"),
    # Blackletter
    ("unifraktur-maguntia", "UnifrakturMaguntia", "blackletter"),
    ("unifraktur-cook", "UnifrakturCook:wght@700", "blackletter"),
    ("pirata-one", "Pirata One", "blackletter"),
    ("grenze-gotisch-black", "Grenze Gotisch:wght@900", "blackletter"),
    ("jacquarda-bastarda", "Jacquarda Bastarda 9", "blackletter"),
    ("fruktur", "Fruktur", "blackletter"),
    # Scripts and hands
    ("pacifico", "Pacifico", "script"),
    ("great-vibes", "Great Vibes", "script"),
    ("yellowtail", "Yellowtail", "script"),
    ("mr-dafoe", "Mr Dafoe", "script"),
    ("monsieur-la-doulaise", "Monsieur La Doulaise", "script"),
    ("permanent-marker", "Permanent Marker", "script"),
    ("ballet", "Ballet", "script"),
    ("lobster-two-italic", "Lobster Two:ital,wght@1,700", "script"),
    # Monospaced
    ("space-mono-bold", "Space Mono:wght@700", "mono"),
    ("jetbrains-mono-thin", "JetBrains Mono:wght@100", "mono"),
    ("ibm-plex-mono-italic", "IBM Plex Mono:ital@1", "mono"),
    ("martian-mono-black", "Martian Mono:wdth,wght@112.5,800", "mono"),
    ("xanh-mono", "Xanh Mono", "mono"),
    # Stencils
    ("stardos-stencil", "Stardos Stencil:wght@700", "stencil"),
    ("allerta-stencil", "Allerta Stencil", "stencil"),
    ("big-shoulders-stencil", "Big Shoulders Stencil Display:wght@900", "stencil"),
    ("black-ops-one", "Black Ops One", "stencil"),
    # Rounded
    ("fredoka-bold", "Fredoka:wght@700", "rounded"),
    ("quicksand-light", "Quicksand:wght@300", "rounded"),
    ("sniglet", "Sniglet:wght@800", "rounded"),
    # Pixel and bitmap
    ("silkscreen", "Silkscreen", "pixel"),
    ("press-start-2p", "Press Start 2P", "pixel"),
    ("vt323", "VT323", "pixel"),
    ("pixelify-sans-bold", "Pixelify Sans:wght@700", "pixel"),
    ("sixtyfour", "Sixtyfour", "pixel"),
    ("workbench", "Workbench", "pixel"),
    ("doto-black", "Doto:wght@900", "pixel"),
]


# --------------------------------------------------------------------------------------------------------------
# The end font: the face "Free money." lands on and "For everyone." is drawn in. The colour tuner can switch between
# these; the first is the default, and the only one whose outlines ship in the main hero bundle (hero-data.ts); the
# others go to hero-finals.ts, which the runtime imports on demand. Ids must match FINAL_FONTS in _hero/fonts.ts.
#
# Each entry: (id, family, file under node_modules (SIL OFL, self-hosted @fontsource packages), variation axes,
# all caps?, tracking in em). Set at natural proportions, as the browser would set them with those axes.

FINAL_FACES: list[tuple[str, str, str, dict[str, float], bool, float]] = [
    ("instrument", "Instrument Serif",
     "@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2", {}, False, -0.02),
    ("bodoni-italic", "Bodoni Moda",
     "@fontsource-variable/bodoni-moda/files/bodoni-moda-latin-standard-italic.woff2", {"wght": 900, "opsz": 96}, False, 0.0),
    ("bodoni-caps", "Bodoni Moda",
     "@fontsource-variable/bodoni-moda/files/bodoni-moda-latin-standard-normal.woff2", {"wght": 800, "opsz": 96}, True, -0.01),
    ("fraunces", "Fraunces",
     "@fontsource-variable/fraunces/files/fraunces-latin-full-italic.woff2",
     {"wght": 900, "opsz": 144, "SOFT": 100, "WONK": 1}, False, -0.02),
    ("archivo-expanded", "Archivo",
     "@fontsource-variable/archivo/files/archivo-latin-standard-normal.woff2", {"wght": 900, "wdth": 125}, True, -0.02),
    ("anton", "Anton", "@fontsource/anton/files/anton-latin-400-normal.woff2", {}, True, 0.0),
]
