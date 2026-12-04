# UI checks

Headless checks of the web app with a fake Rust core (`fixture.json`, data produced by the real Rust code). They need Google Chrome installed.

```bash
npx vite --port 5179 --strictPort &
npm run qa:ui
```

- `behaviour.mjs` drives the screens and checks the acceptance criteria in `spec/room-downpayment-and-qol/spec.md` (AC-3 to AC-18). Exits 1 on any failure.
- `layout.mjs` opens every screen at 360, 390, 768 and 1280 px and reports sideways scroll, zoom-out, off-screen or clipped text and touch controls under 36 px (AC-19). Screenshots go to `qa-out/`.
