# RETRADE brand

The website, sign-in screens, example workspaces and signed-in app share
`assets/styles/brand.css`. Keep new components on these roles so the preview
continues to reflect the product.

| Use | Colour | CSS variable |
| --- | --- | --- |
| Primary action fill in either theme | #F2B33D | `--brand-fill` |
| Shield outline and TRADE lettering in both themes | #F2B33D | `--brand-fill` |
| Selected tab, highlighted figures and links on navy | #F2B33D | `--brand` |
| Labels, links and functional icons on light backgrounds | #0C1220 | `--brand` |
| Hover and pressed fills | #F8C254 and #DDA022 | `--brand-hover` and `--brand-press` |
| Text on filled gold buttons | #0C1220 | `--on-brand` |
| Dark canvas, card and raised control | #0C1220, #131A2A and #1A2236 | `--surface-0` to `--surface-2` |
| Primary, secondary and supporting text on navy | #F2F2EE, #B5BFD0 and #99A9BF | `--text-primary`, `--text-secondary` and `--text-tertiary` |

Keep the green, red, blue and purple status and chart colours meaningful.
Use flat gold for the primary action. Use a quiet outline for a secondary action.
Financial amounts use tabular figures.

## Logo and typography

Keep the shield outline and TRADE gold on every background. The R and RE
switch between light and dark lettering for contrast.
The shield in `index.html` is the master for screens. The website reads the SVG
paths at build time. The desktop, mobile and sidebar headers share a 24 by 27 px
shield, a 9 px gap and the same 17 px, weight 900 wordmark. Keep the full name
from 320 px up. The launch and sign-in screens use a larger stacked version.
The print artwork and its tagline remain available for documents.

Use Inter throughout. Body copy uses weight 400, navigation and labels use 600,
actions use 700 and prominent headings use 750–800. Keep system fonts as fallbacks.
The five Latin weights are [Inter from Fontsource](https://github.com/fontsource/font-files/tree/main/fonts/google/inter),
version 5.3.2, distributed with `assets/brand/Inter-OFL.txt`. Each page loads
its local weights on demand. The isolated demo embeds them in the shared hashed stylesheet so it
can render the same letters and prices without making a font request.

## Changing the brand

Update the shared stylesheet, bump the build in the asset manifest, workspace
links and worker, then run the checks, build and browser suites. The public
layout reads its stylesheet version from the manifest. Check the header,
auth forms, preview tabs, a dashboard and a primary action in both themes.
The public route and landing tests compare rendered colours, logo geometry
and successful font loading. To roll back, revert the complete release and
rebuild the matching assets together.
