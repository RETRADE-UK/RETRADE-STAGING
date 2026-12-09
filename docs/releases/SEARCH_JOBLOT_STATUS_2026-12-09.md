# Search lifecycle and Job Lot status — 9 December 2026

## Scope
Search-only UI correction, staged in PR #126. No data migration, mutation, synchronization change or accounting rule change.

## Source of truth
- Active physical Job Lots (`building` or `listed`) own their member items' operational listing status. The child item retains its existing stored `state`, original cost and history; search derives the display status from its active, non-removed `job_lot_items` membership. A child in a listed Job Lot is labelled **Listed**, linked to the parent and not counted as individually unlisted.
- Sold order bundles are a distinct grouping stored in `bundleId` or `resaleBundleId`. Search retains these members and offers the existing combined order view.
- The search query matches item titles, IDs, metadata, active Job Lot names and bundle references.
- By default, exact item name and ID matches rank first, then name prefixes, title matches, Job Lot names, category matches and other metadata; ties use newest lifecycle activity. Optional **Newest first** sorts across the most relevant sourcing, listing, return, disposal or sale activity date.
- The full results page filters by operational status: all, listed, unlisted, sold, returned, in a bundle and disposed. Filter and sort reset on a new query; a render of the same query preserves them.
- Desktop dropdown and mobile quick search share the status resolver. Results remain display-only copies. Matched item details and existing Job Lot/order screens remain the destination.

## Runtime/caching
Core result rendering remains in `src/core/application.js`; the shared search index/status resolver and lightweight controls live in the existing critical `src/platform/navigation.js`, keeping the core under its transfer-size budget. Both files are versioned under `RT_ASSETS.build`. The build identifier in `config/assets.js` was advanced to `20261209-search-joblot-staging-1` so installed PWAs fetch the corrected core and navigation layer as one generation. `sw.js` continues to retain one previous cache generation while allowing already-open tabs to finish.

## Verification
Synthetic `tests/search-revenue-browser.cjs` covers sourced children inside a listed Job Lot, parent links, sold sale bundles, status filters, ranking, newest ordering, mobile quick results and 320/390/1440 px viewport overflow. Run the repository CI (check, build, browser and compatibility jobs) before merging to staging. Verify the Pages deployment and installed-app reload, then promote to production through a separate reviewed release.
