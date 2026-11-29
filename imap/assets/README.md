# iMap artwork

Put iMap image files here, then reference them in `imap/imap-assets.js`.

```
imap/assets/
  landmarks/   12 functional buildings (+ optional -night overlays)
  ordinary/    ordinary building sprites, by style and width
  props/       trees, cars, streetlight, bench, rooftop items
  textures/    tileable asphalt, sidewalk, pavers, plaza, lawn
```

Production filenames, sizes, camera angle, transparency, priority and placement rules:
`docs/imap/IMAP_ASSET_PRODUCTION_MANIFEST.md`.
Missing or broken files are safe: iMap falls back to its built-in vector art.
