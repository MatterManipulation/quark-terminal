# Third-party notices

Terminal takes these from other projects.

## Nerd Fonts Symbols

`fonts/SymbolsNerdFontMono-Regular.woff2` is `SymbolsNerdFontMono-Regular.ttf`, Symbols Nerd Font Mono, from the Nerd Fonts release v3.5.1 (https://github.com/ryanoasis/nerd-fonts, `NerdFontsSymbolsOnly.tar.xz`), changed only in format, to WOFF2, by fontTools 4.69.1 (`fonttools ttLib.woff2 compress SymbolsNerdFontMono-Regular.ttf`): its characters, glyphs, widths and names are the release's. Nerd Fonts' own work is under the MIT licence, `Copyright (c) 2014 Ryan L McIntyre`, in full in `fonts/SymbolsNerdFont-LICENSE.txt`; the release's README is `fonts/SymbolsNerdFont-README.md`.

The font holds icon sets from these projects, each under its own licence, as the release's README and each upstream repository's licence file state them. Nerd Fonts' font patcher scaled and placed each glyph to fit the font (and fixed individual defective glyphs noted below).

| Icon set | Upstream | Version | Licence | Copyright line upstream |
| --- | --- | --- | --- | --- |
| Codicons | https://github.com/microsoft/vscode-codicons | 0.0.45 | CC BY 4.0 | no copyright line stated upstream in `LICENSE` (`LICENSE-CODE` states `Copyright (c) Microsoft Corporation.`) |
| Devicons | https://github.com/devicons/devicon | 2.17.0 | MIT | `Copyright (c) 2015 konpa` |
| extraglyphs | https://github.com/source-foundry/Hack | - | MIT and Bitstream Vera License | `Copyright (c) 2018 Source Foundry Authors`; `Copyright (c) 2003 by Bitstream, Inc. All Rights Reserved. Bitstream Vera is a trademark of Bitstream, Inc.` |
| Font Awesome | https://github.com/FortAwesome/Font-Awesome | 6.5.1 | CC BY 4.0 (SVG icons); SIL OFL 1.1 (font files) | no copyright line stated upstream under CC BY 4.0 (`Fonticons, Inc. (https://fontawesome.com)`); under SIL OFL 1.1: `Copyright (c) 2023 Fonticons, Inc. (https://fontawesome.com)` with Reserved Font Name `"Font Awesome"` |
| Font Awesome Extension | https://github.com/AndreLZGava/font-awesome-extension | 0.0.3 | MIT | `Copyright (c) 2017 André Luiz Gava` |
| Font Logos | https://github.com/lukas-w/font-logos | 1.3.0 | The Unlicense (listed as "unlicensed" in Nerd Fonts' README) | no copyright line stated upstream (dedicated to the public domain) |
| MaterialDesign | https://github.com/Templarian/MaterialDesign-Font | Oct 6, 2022 | Apache 2.0 (Pictogrammers Free License) | no copyright line stated upstream |
| Octicons | https://github.com/primer/octicons | 18.3.0 | MIT | `Copyright (c) 2023 GitHub Inc.` |
| Seti and original | https://github.com/jesseweed/seti-ui | 0.8.1 | MIT | `Copyright (c) 2014 Jesse Weed` (original Nerd Fonts glyphs: `Copyright (c) 2014 Ryan L McIntyre`) |
| Pomicons | https://github.com/gabrielelana/pomicons | 1.001 | SIL OFL 1.1 (RFN: `Pomicons`) | `Copyright (c) 2021, Gabriele Lana gabriele.lana@gmail.com` with Reserved Font Name `Pomicons` |
| Powerline Extra | https://github.com/ryanoasis/powerline-extra-symbols | 1.200 | MIT | `Copyright (c) 2016 Ryan L McIntyre` |
| Powerline Symbols | https://github.com/powerline/powerline | 1.000 (ca 2013) | MIT | `Copyright 2013 Kim Silkebækken and other contributors` |
| Power Symbols IEC | https://github.com/jloughry/Unicode | Feb 2015 | MIT | `Copyright (c) 2013 Joe Loughry` |
| Weather Icons | https://github.com/erikflowers/weather-icons | 2.0.10 (1.100) | SIL OFL 1.1 | no copyright line stated upstream (Nerd Fonts carries `OFL.txt` with template placeholders unfilled; upstream credits Lukas Bischoff and Erik Flowers) |

### SIL Open Font License 1.1 and Reserved Font Names

Pomicons and Weather Icons are under the SIL Open Font License 1.1, whose full text and their notices are in `fonts/SymbolsNerdFont-OFL-1.1.txt`. Font Awesome's upstream `LICENSE.txt` also places its font files under SIL OFL 1.1 with Reserved Font Name `"Font Awesome"` (Nerd Fonts v3.5.1 builds `FontAwesome.otf` from the 6.5.1 release SVGs, plus the 7.3.1 solid `fa-volume` SVG, under CC BY 4.0).

Reserved Font Name conditions across the sets:
- Pomicons (OFL 1.1): `Pomicons`
- Hack / extraglyphs (Bitstream Vera License): `"Bitstream"` and `"Vera"`
- Font Awesome (OFL 1.1, if font files apply): `"Font Awesome"`

Nerd Fonts' patched font is named `Symbols Nerd Font Mono` (PostScript name `SymbolsNFM`) and contains none of those reserved names, so it already satisfies every Reserved Font Name condition.

### Apache License 2.0

MaterialDesign is under the Apache License 2.0 (Pictogrammers Free License), whose full text and the set's licence statement are in `fonts/SymbolsNerdFont-Apache-2.0.txt`. Upstream carries no `NOTICE` file. Nerd Fonts v3.5.1 fixed broken glyph `0xF1522` and scaled and placed glyphs to fit the font.

### Creative Commons Attribution 4.0 International

Two sets are under the Creative Commons Attribution 4.0 International licence (https://creativecommons.org/licenses/by/4.0/), whose attribution is:

- Codicons 0.0.45, by Microsoft and contributors (https://github.com/microsoft/vscode-codicons), licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); Nerd Fonts fixed glyphs `0xEA91` and `0xEBF0` and scaled and placed glyphs to fit the font.
- Font Awesome Free 6.5.1 (with 7.3.1 solid `fa-volume`), by Fonticons, Inc. (https://fontawesome.com, https://github.com/FortAwesome/Font-Awesome), licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); Nerd Fonts assembled a subset of the release SVGs and scaled and placed glyphs to fit the font.

### Font Logos (The Unlicense)

Nerd Fonts' README lists Font Logos 1.3.0 as "unlicensed", but upstream (`https://github.com/lukas-w/font-logos`, tag `v1.3.0` and default branch) releases it under **The Unlicense** (public domain dedication, http://unlicense.org):

```
This is free and unencumbered software released into the public domain.

Anyone is free to copy, modify, publish, use, compile, sell, or
distribute this software, either in source code form or as a compiled
binary, for any purpose, commercial or non-commercial, and by any
means.

In jurisdictions that recognize copyright laws, the author or authors
of this software dedicate any and all copyright interest in the
software to the public domain. We make this dedication for the benefit
of the public at large and to the detriment of our heirs and
successors. We intend this dedication to be an overt act of
relinquishment in perpetuity of all present and future rights to this
software under copyright law.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS BE LIABLE FOR ANY CLAIM, DAMAGES OR
OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.

For more information, please refer to <http://unlicense.org>
```

Upstream's `README.md` notes: "All brand icons are trademarks of their respective owners and should only be used to represent the company or product to which they refer."

### MIT License (Nerd Fonts and MIT-licensed icon sets)

The following copyright notices apply to Nerd Fonts and the MIT-licensed icon sets carried in `fonts/SymbolsNerdFontMono-Regular.woff2`:

```
Copyright (c) 2014 Ryan L McIntyre (Nerd Fonts; original glyphs)
Copyright (c) 2015 konpa (Devicons 2.17.0)
Copyright (c) 2018 Source Foundry Authors (Hack / extraglyphs)
Copyright (c) 2017 André Luiz Gava (Font Awesome Extension 0.0.3)
Copyright (c) 2023 GitHub Inc. (Octicons 18.3.0)
Copyright (c) 2014 Jesse Weed (Seti UI 0.8.1)
Copyright (c) 2016 Ryan L McIntyre (Powerline Extra 1.200)
Copyright 2013 Kim Silkebækken and other contributors (Powerline Symbols 1.000, https://github.com/powerline/powerline)
Copyright (c) 2013 Joe Loughry (Power Symbols IEC)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Bitstream Vera License (Hack / extraglyphs)

`extraglyphs` comes from Source Foundry's Hack (`https://github.com/source-foundry/Hack`), whose `LICENSE.md` also carries the Bitstream Vera License for glyphs derived from Bitstream Vera Sans Mono (DejaVu work was committed to the public domain):

```
Copyright (c) 2003 by Bitstream, Inc. All Rights Reserved. Bitstream Vera is a trademark of Bitstream, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy of the fonts accompanying this license ("Fonts") and associated documentation files (the "Font Software"), to reproduce and distribute the Font Software, including without limitation the rights to use, copy, merge, publish, distribute, and/or sell copies of the Font Software, and to permit persons to whom the Font Software is furnished to do so, subject to the following conditions:

The above copyright and trademark notices and this permission notice shall be included in all copies of one or more of the Font Software typefaces.

The Font Software may be modified, altered, or added to, and in particular the designs of glyphs or characters in the Fonts may be modified and additional glyphs or characters may be added to the Fonts, only if the fonts are renamed to names not containing either the words "Bitstream" or the word "Vera".

This License becomes null and void to the extent applicable to Fonts or Font Software that has been modified and is distributed under the "Bitstream Vera" names.

The Font Software may be sold as part of a larger software package but no copy of one or more of the Font Software typefaces may be sold by itself.

THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL BITSTREAM OR THE GNOME FOUNDATION BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

Except as contained in this notice, the names of Gnome, the Gnome Foundation, and Bitstream Inc., shall not be used in advertising or otherwise to promote the sale, use or other dealings in this Font Software without prior written authorization from the Gnome Foundation or Bitstream Inc., respectively. For further information, contact: fonts at gnome dot org.
```

## xterm.js

Terminal bundles `@xterm/headless` 6.0.0 and `@xterm/addon-serialize` 0.14.0 from xterm.js (https://github.com/xtermjs/xterm.js), whose npm packages declare the MIT licence and carry no licence file of their own. The project's licence, as `@xterm/xterm` 6.0.0 ships it:

```
Copyright (c) 2017-2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)
Copyright (c) 2014-2016, SourceLair Private Company (https://www.sourcelair.com)
Copyright (c) 2012-2013, Christopher Jeffrey (https://github.com/chjj/)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## Lucide

Terminal's icon and its window glyphs (`ui/icons.tsx`) are Lucide's (https://lucide.dev, lucide-react 0.577.0), drawn as Matter draws its own.

```
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2026 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2026.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The MIT License (MIT) (for portions derived from Feather)

Copyright (c) 2013-2026 Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
