# iMap development takeover

## Starting state

- Worktree/branch: tyranny rise to power - phase6-11-integration / imap/integration-phase6-11. HEAD fe93d82. No tracked modifications at takeover; useful untracked building client and delivered raster files were preserved.
- Props, textures, encampment and ten functional landmark files were already registered. All ordinary arrays were empty; all night and NPC sources were null. Presence, social encounters, occupancy/chat, D19 rules and D22 inspection have local implementations/migrations, not assumed remotely applied.
- The requested remaining-owner-decisions file is absent here. Its sibling-worktree copy is an older proposal, superseded by current owner instructions and approved master-spec/decision-log entries. A reconciled local decision register will distinguish decisions from release gates.

## Artwork integration checkpoint

All 80 delivered images are registered and verified against approved bytes and exact dimensions: 46 base files, 30 lighting-only overlays, four NPC production candidates. Night overlays remain separate emissive artwork above the existing night tint. Both billboard concepts remain inactive. No geometry, destinations, hotspots, walking/economics or artwork pixels were changed in this checkpoint.

Tests: 30/30 focused asset/geometry/NPC checks. Actual guarded TEST index/lazy-loader smoke: 80/80 image decodes, no manifest errors, no runtime exceptions or failed asset requests. Browser was signed out and used no fabricated citizen/session; this does not establish authenticated gameplay acceptance.

Initial full baseline attempt: 381 passed, one PostgreSQL locale failure and one cancelled localhost-server check under host restrictions. Five concurrency subtests were not reached. The reported 388/388 checkpoint has not yet been independently reproduced; rerun with a valid locale and localhost permission is required.

## Remaining work

1. Controlled visual corrections: shelter occlusion, bottom-parcel clipping, mobile labels/squares, ordinary-lot framing and Tower prominence. Preserve the fixed gameplay loop and functional-building geometry.
2. Billboard relocation: preview feasible options; no permanent move without owner approval.
3. Inspect the untracked building client and multiplayer, moderation, settlement and wallet/XP wiring; complete stable-key owner-managed external HTTPS destinations.
4. Reconcile pending migrations and Edge Functions without contacting Production. Prepare controlled TEST steps and authenticated A/B/MOD acceptance.
5. Verify browser/mobile behavior and local concurrency/performance. A 1,000-user target is not a capacity guarantee.

No remote database changes, GitHub Pages deployment, push or Production access is authorized by this checkpoint.
