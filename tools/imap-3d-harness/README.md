# iMap 3D integration harness (test-only)

Runs the real `imap/imap.js` + `imap/imap-city-renderer.js` in headless Chrome against a local
PGlite database built from the real iMap migrations (walking, laps, walk realtime, presence,
encounters with dev fixtures). A pg_cron stand-in runs the presence flush/sweep jobs and a
realtime stand-in relays `realtime.send()` broadcasts. No remote project, credentials or network.

    node tools/imap-3d-harness/server.cjs            # http://127.0.0.1:8799
    node tools/imap-3d-harness/acceptance.mjs out    # 35 checks + screenshots + measurements

Not part of the Pages artifact. Measurements use SwiftShader (software GPU) — not device figures.
