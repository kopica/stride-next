# Safety

Read this before installing or testing STRIDE Next on a treadmill.

STRIDE Next replaces or runs alongside the console UI on an Android-based FitPro treadmill and drives the motor control board over USB HID. It sets belt speed and moves the incline deck while someone is standing on it.

---

## What can hurt you

- **The belt and deck can move under software control** (e.g., during warm-up, resume ramps, or cooldown).
- **The incline deck shifts real weight under load.**
- **Everything that was dangerous about the treadmill before still is.** The motor, belt, rollers, and mechanical deck are unchanged.

---

## What STRIDE Next does about it

- **The physical safety key (DMK) is the emergency stop — not the software.** Pulling the safety key cuts the belt in hardware independently of anything Android or STRIDE Next is doing. STRIDE Next latches `dmk = true` immediately, blocks outbound moving-mode and non-zero speed frames through `SafetyFrameFirewall`, and requires explicit acknowledgement (`ackSafetyKey()`) after re-insertion.
- **Immediate screen STOP (0 ms delay).** Pressing STOP in the UI immediately sends `WORKOUT_MODE = PAUSE` and lets the FitPro board's own hardware braking ramp stop the belt without software wind-down lag.
- **Physical STOP cancels pre-start countdowns.** During the 3-second start/resume countdown, the engine polls `KeyObject(7)` at 100 ms intervals and verifies again on the boundary tick before entering `WARM_UP`, so a physical STOP press cancels startup with zero moving frames sent.
- **Physical speed buttons take precedence during ramps.** Progressive speed ramps use a Read-Then-Write cycle so pressing a slower physical quick-speed or `−` button is detected before the next ramp step writes `KPH`, aborting the ramp rather than overriding the runner.
- **Hardware limits and warmup ceiling.** Speed and incline ranges (`minKph..maxKph`, `minGrade..maxGrade`) are read directly from the FitPro board at startup and clamped on every command. Warmup and post-safety-key target speeds are capped at `6.0 km/h` (`MAX_WARMUP_KPH`).
- **Isolated motor core (`:engine` + `:core-android`).** Motor control, USB lifecycle, and safety invariants live in dedicated modules isolated from the `:app` UI shell and are verified by automated JVM safety tests, a 10,000-step invariant fuzzer, and GitHub CI on every pull request so UI changes cannot silently alter belt control.

---

## What this is not

- **Not a medical device** and not certified to any safety or fitness standard.
- Consumer BLE heart-rate straps and handlebar grips are informational only. If a reading looks wrong or alarming, trust your body and consult a physician.

---

## Warranty and reversibility

- **Assume your manufacturer warranty is void.**
- **You may lose iFit** if you disable or replace the stock launcher/app.
- **You are replacing the console UI, not flashing the motor controller.** On consoles tested so far, reverting or factory-resetting restores stock behaviour — however, nothing here is supported or guaranteed on your specific hardware.
- **Only install this on a treadmill you own.**

---

## If something goes wrong

1. **Pull the physical safety key.**
2. Step off the belt.
3. Switch off power at the breaker / wall outlet.

The hardware safety key and main power switch always supersede the Android console.

---

## Reporting a safety issue

Anything that moves the belt or incline deck in a way the person on the treadmill did not expect is a **safety issue**, not an ordinary bug. Please report it privately via GitHub Security Advisories (once public) or open an issue with a black-box trace (`adb shell am broadcast -a dev.stride.next.DUMP_FLIGHTBOX`, stored in internal `filesDir/flightbox/` and pulled on debug builds via `adb exec-out run-as dev.stride.next tar -cf - files/flightbox | tar -xf -`).
