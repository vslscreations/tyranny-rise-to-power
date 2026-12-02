> Current delivered pack:80 registered image files. Exact accepted bytes/dimensions: `docs/imap/approved-artwork.json`. Two old billboard rasters are concept references only, inactive and excluded from release artifacts; approved option B uses mounted live screens. See the current production-manifest placement addendum and closed-beta checklist. No approved image was regenerated during takeover.

# iMap artwork

Put iMap image files here, then reference them in `imap/imap-assets.js`.

```
imap/assets/
  landmarks/   12 functional buildings (+ optional -night overlays)
  ordinary/    ordinary building sprites, by style and width
  decorations/ fixed noninteractive city features
  props/       trees, cars, streetlight, bench, rooftop items
  textures/    tileable asphalt, sidewalk, pavers, plaza, lawn
```

The fixed homeless encampment artwork belongs in `decorations/`; its reserved coordinates and rendering restrictions are in the production manifest. Production filenames, sizes, camera angle, transparency, priority and placement rules:
`docs/imap/IMAP_ASSET_PRODUCTION_MANIFEST.md`.
Missing or broken files are safe: iMap falls back to its built-in vector art.
