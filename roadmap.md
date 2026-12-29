# Downtown Toronto racing game: roadmap and standing rules

The owner wants a fully functional, realistic 3D racing game set in downtown Toronto, built end to end. The work arrives as five staged prompts. Build only the current stage, but design so later stages fit without a rewrite.

1. Foundation, realistic vehicle physics, automated test harness
2. Downtown Toronto world built from real map data
3. Race loop, AI opponents, modes, menus and HUD
4. Realism pass: weather, time of day, damage, tire wear, audio, cameras, visuals
5. Adversarial stress test and hardening

## Standing rules for every stage
- Browser-based 3D game that can be published on Grok Build. It should run smoothly on an ordinary laptop (the owner uses a MacBook Air). No paid services or API keys required at runtime. Use only original or properly licensed assets, with no real car-brand or sponsor trademarks, and record credits.
- Races take place on closed street circuits. Keep spectators and pedestrians safely behind barriers; no hitting people.
- Every feature needs automated tests that would actually fail if the feature broke. No stubbed, skipped, or placeholder features presented as done. Never weaken or delete an existing test just to pass.
- Before ending each stage, run the full test suite and the production build, then play the game in a real browser. Fix what you find.
- Keep a running QA log in the repo (for example docs/QA.md) listing each feature, how it was tested, measured results, and known gaps.
- Commit and push at the end of each stage.
- Do not publish the app until I explicitly ask. I will review the evidence first.
- End each stage with an honest report: what works, exact test counts and measured numbers, what is incomplete or faked, and screenshots (plus a short gameplay clip where useful) saved as artifacts and referenced by path.
- Write in-game text naturally and never use em dashes anywhere in the game or docs.
- At the end of this run and each later run, push the full history to the main branch of the owner's public GitHub repository https://github.com/Rsign1279/Downtown-Toronto-Sky-Race, in addition to the normal Origin push. Never force-push. If that repo has gained commits that are not in this history, do not overwrite them; push to a new branch and report that. Because the GitHub repo is public, keep secrets, tokens, personal information, and assets that cannot be redistributed out of the history, and keep individual files under GitHub's 100 MB limit. Use only access already legitimately available. Do not hunt for credentials or work around permissions. If the GitHub push cannot be done, do not let that block the build: save a git bundle of the full history as an artifact (for example /opt/cursor/artifacts/toronto-racer.bundle, or a .tar.gz wrapping it if needed), refresh it at the end of every run, reference its path in each report, and report the exact error. Every report must state whether the GitHub push succeeded and the commit SHA.
