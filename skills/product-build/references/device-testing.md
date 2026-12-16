# Device testing for native and wearable builds

Read this before shipping any build that runs on a real device: watchOS, iOS, macOS, Android, a TestFlight or store build, or anything a demo films on hardware.

It comes from a watch app built under a deadline. Every one of its eleven test builds passed in the simulator. Three of them broke taps on the real watch, and one shipped a button that had only ever been opened through a Debug launch flag. About two hours of the last afternoon went to tap bugs, most of it inside the filming time.

## Rules

1. **Simulator taps don't prove device taps.** Tap-test every build on the real device before it is used for a recording or merged: every screen the change touched, and every control on the main path. A simulator pass is a build check, not a tap check. Report each build as "device-verified" (with the screens and controls tapped) or "simulator only".
2. **A Debug launch flag never stands in for a real tap.** A flag that opens a screen or sets state can produce screenshots, but each flag-driven screen needs a test that taps the real control. Keep flag-only navigation out of Release builds (`#if DEBUG`).
3. **One risky change per build.** Layout, scroll, navigation, screen-lifecycle and build-step changes each ship in their own build, so a regression points at one change. Never stack a design pass on a build that hasn't been device-verified.

## Known watchOS tap killers

Check each before uploading a watch build.

| Killer | Do this instead |
|---|---|
| A fade or mask over a scroll view that takes touches | Give the overlay `.allowsHitTesting(false)`, or draw it outside the tap area |
| A programmatic scroll animation just before a tap target | No scroll animation before a control; let the user scroll |
| Two `.navigationDestination(isPresented:)` on one view | Use a `NavigationLink` for the real path; keep Debug-only destinations under `#if DEBUG` |
| Primary buttons inside the scroll area, or Stop placed where Record just was | Keep primary buttons outside the scroll area, and never put a new control in the spot another one just occupied |
| A screen that keeps rebuilding on a timer or on every appear | Don't re-trigger a load on a timer or on every appear; check the server logs for a reload loop after a device install |
| An audio session mode the hardware rejects (the simulator accepts it) | Use a mode valid for record-only capture (`.default`), and test recording on the device as early as possible |
