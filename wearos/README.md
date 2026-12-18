# ElderCareAI Galaxy Watch4 and later

This standalone Wear OS app uploads directly to the linked Supabase project. Pair it in the phone app under Profile → Connect or change watch. Google caregiver sign-in remains separate from watch data.

## Multiple patients and the second watch

Install the updated **phone APK** to get patient management and the dashboard arrows/swipe selector. The existing Watch v1.4.5 APK can be installed on a Galaxy Watch4 as well as Watch6; this change does not require rebuilding the companion. Watch4 does not have a skin-temperature sensor. Samsung's [supported sensor specifications](https://developer.samsung.com/health/sensor/guide/data-specifications.html) describe hardware limits.

Each patient has one active watch and separate vitals, history, care plans, thresholds, contacts and Elle conversations. Pairing a watch for Patient 2 preserves Patient 1's watch. Replacing a watch under the same patient intentionally revokes that patient's previous watch.

All patients share **one safe zone**. Editing or pausing it for any patient applies to everyone. The existing per-patient database rows mirror the same boundary so that each wearer retains separate crossing state, events and alerts. No new tables are added. The location map shows all watches with available coordinates, labels their markers with patient names, and lists watches that are waiting for a fix. Last-known positions are labeled.

SOS, threshold warnings, safe-zone exits, medication reminders and appointment reminders cover the entire caregiver account, regardless of the selected dashboard patient. Foreground popups name the patient, queue distinct simultaneous events and switch to that patient's records when View is tapped. Switching patients does not silence the active SOS. The Alerts page itself shows the selected patient's saved history. Enable background notifications once per caregiver phone for Firebase/Expo push delivery while the app is closed; internet, notification permission and Android delivery restrictions still apply. Android force-stop blocks delivery until the app is reopened.

### Install Galaxy Watch4 for development/testing

1. Update the watch software, complete its normal Galaxy Wearable setup, and connect it to Wi-Fi. The computer and watch must share a reachable Wi-Fi network for ADB installation. Normal cloud monitoring can use different networks.
2. On Watch4, open Settings → About watch → Software information and tap Software version five times. Open Developer options, enable ADB debugging and Wireless debugging, then allow the network. Menu wording can vary by One UI version. See [Samsung's connection guide](https://developer.samsung.com/health/sensor/guide/connect-watch.html).
3. Open Wireless debugging → Pair new device. In **PowerShell**, use the address/port on that pairing screen and enter its pairing code when prompted:

   ```powershell
   $adb='C:\Users\cedri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
   & $adb pair 'WATCH4_IP:PAIRING_PORT'
   ```

4. Return to the main Wireless debugging screen and use its **connection** address/port. These are different from the pairing port. Install the verified local companion APK specifically onto Watch4:

   ```powershell
   & $adb connect 'WATCH4_IP:CONNECTION_PORT'
   & $adb -s 'WATCH4_IP:CONNECTION_PORT' install -r 'C:\ELDERCAREAI-CAPSTONE\wearos\app\build\outputs\apk\debug\app-debug.apk'
   ```

   Replace the address placeholders. Do not use the phone APK here. See [Android wireless debugging](https://developer.android.com/training/wearables/get-started/debug-wifi).

5. For this unapproved development/test build, open watch Settings → Apps → Health Sensor Service (called Health Platform on some versions). Tap its title about ten times, open Developer mode, review Samsung's agreement and enable test access. Public distribution requires Samsung partner approval. Follow [Samsung's sensor development guide](https://developer.samsung.com/health/sensor/guide/developer-mode.html).
6. On the updated phone app, open Settings → Patients → Add elderly patient. Save Patient 2's details. Under Patient 2 choose Connect watch and generate an eight-digit ElderCareAI code. Enter that code in ElderCareAI on **Watch4** and tap Pair watch. This app code is separate from ADB and Bluetooth pairing.
7. Grant requested sensor, activity, precise location and notification permissions. Enable watch Location and tap Start monitoring. Check that Patient 2 gets fresh timestamps and Patient 1 still updates. With both watches online, use the dashboard arrows/swipe and Location → Show all watches. Turn Wireless debugging off after installation; leave monitoring and internet enabled.
8. In Location, save the shared home boundary once. It applies to Patient 1, Patient 2 and subsequently added patients. Current exit estimates need two fresh outside points at least two seconds apart; returns need three inside points spanning ten seconds. A location estimate can be inaccurate, especially near a small boundary. Fused location may use the paired phone rather than the wearer.
9. In Alerts, enable background notifications and allow Android notification sounds. For a supervised check, leave Patient 1 selected and have Patient 2 tap watch SOS. Confirm a named popup/sound, then View SOS opens Patient 2. Repeat with the phone app in the background. This creates a real saved SOS request; notify the caregiver before testing, and resolve it afterward. Do not create abnormal physical readings to test vital thresholds.

Live heart rate and location upload directly from each watch; Samsung Health is not required for those feeds. Each watch needs internet through Wi-Fi, supported LTE or its own available phone connection. A single phone's Bluetooth connection is not a substitute for independent connectivity on every watch.

Sleep and overnight oxygen still require recorded Samsung Health history. For each patient, connect only that person's actual watch source under Settings → Health history. The app rejects reusing one source for two patients and checks all locally linked sources while open and when Android grants background work. Samsung Health must first make the relevant source's records available on that phone; the app does not turn one Samsung Health account into separate patient accounts. Never choose another person's source to fill a missing sleep reading.

### Verification commands

```powershell
npm run typecheck
npm run lint
npm test -- --silent
node test-support/galaxy-watch-migration.mjs
node test-support/multiple-patients-endpoints.mjs
node test-support/multiple-patients-map.mjs
node test-support/live-map-runtime.mjs
```

The SQL tests run against an isolated local PostgreSQL fixture and do not send real patient alerts. The endpoint/map tests execute the shipped code using isolated service/browser doubles. Physical Watch4 sensor quality and Android push arrival still need on-device confirmation.

For v1.4 SOS, medication notifications and Taken acknowledgements, the experimental stress index, foreground automatic SpO₂ checks and Firebase prerequisites, see [WATCH_CARE_SETUP.md](WATCH_CARE_SETUP.md).

## Watch design

The native watch screens use the ElderCareAI logo, aqua/sage/charcoal palette and Manrope typography. The dashboard keeps heart rate and the monitoring action above the individual vital cards. Sensor controls and diagnostics sit below location and sharing status. The launcher uses the same logo.

## Measurements

| Reading | Collection | Notes |
| --- | --- | --- |
| Heart rate | Continuous while monitoring | Samsung tracker with standard Android heart-sensor fallback; actual event timestamps |
| Wrist skin temperature | Samsung continuous tracker | Watch6 supported; requires valid wrist contact; not core temperature or a fever reading |
| HRV | Estimated RMSSD | Computed from quality-approved Samsung beat intervals over 30–60 seconds, refreshed at most every 5 seconds; not a proprietary Samsung stress score |
| Steps | Watch step counter | Counts increments during monitoring today; excludes steps before monitoring and while stopped |
| SpO₂ | Manual or foreground automatic spot checks | Optional five-minute waits between checks while the oxygen screen stays open; each attempt up to 30 seconds; continuous optical trackers pause during it |
| Location | Hybrid GPS, fused and network | Fused may use the paired phone; original source, accuracy and measurement time accompany fixes |
| Sleep | Imported by the phone | Samsung’s live sensor SDK does not expose sleep; the phone's Samsung Health Data SDK imports the selected watch's actual sleep sessions after synchronization |

The hardware controls sample timing. Continuous monitoring and GPS consume battery; they do not guarantee gap-free clinical monitoring. The process is not automatically restarted after a reboot or force stop.

## Build

1. Download Samsung Health Sensor SDK v1.4.1 from [Samsung Developer](https://developer.samsung.com/health/sensor/overview.html), review its license and copy `samsung-health-sensor-api-1.4.1.aar` into `wearos/app/libs/`. The proprietary library is ignored by Git.
2. Open `C:\ELDERCAREAI-CAPSTONE\wearos` in Android Studio. Install SDK 36 and select JDK 17 or later.
3. Build `app`, select the intended Galaxy Watch4 or later and Run. Updating an existing installation preserves its pairing.
4. On the watch, open Settings → Apps → Health Sensor Service (older name: Health Platform). Tap its title about ten times. Open Developer mode, review Samsung’s agreement and enable it for this test app. Public distribution requires Samsung partner registration of the app package and signing certificate.
5. Start monitoring from the watch screen and grant heart-rate, skin-temperature, location, background health and physical-activity permissions. Blood oxygen asks for its permission when selected.

```powershell
cd C:\ELDERCAREAI-CAPSTONE\wearos
.\gradlew.bat :app:assembleDebug :app:testDebugUnitTest :app:lintDebug
```

APK: `wearos/app/build/outputs/apk/debug/app-debug.apk`.

## Backend

```powershell
cd C:\ELDERCAREAI-CAPSTONE
npx supabase db push
npx supabase functions deploy galaxy-watch --no-verify-jwt
npx supabase functions deploy ai-care-assistant
```

The migrations are `20261102000000_galaxy_watch_live.sql`, `20261102010000_galaxy_watch_sensor_history.sql` and `20261102020000_watch_location_trail.sql`. Review the pending migration list. The second migration makes Galaxy Watch the provider, clears retired cloud OAuth credentials and adds individual sensor history. The third stores received GPS positions with caregiver access controls and Realtime updates. Existing medical logs are preserved.

The old wearable OAuth/sync/webhook functions should be deleted from the linked project. The mobile app no longer invokes them.

## Pair, monitor and verify

Generate an eight-digit code in the phone app’s Galaxy Watch setup, enter it on the watch, and tap Pair. Start monitoring. The watch shows individual sensor statuses, upload age and queued samples. HRV needs at least 30 seconds of valid beat intervals; poor contact or motion restarts that window. SpO₂ requires its own button and a still arm.

The watch persists **each valid delivered vital event** to a per-device SQLite outbox. Batches contain at most 120 samples. The server commits one sparse `vital_sign_logs` row per new measurement timestamp; unchanged numeric values with new timestamps are logged. Sample IDs and device/metric/time uniqueness prevent retry duplicates. Each metric updates its live field independently. Offline samples retain their original times and cannot overwrite newer live data. Keep monitoring running with internet until queued samples reach zero; unsent samples remain across process death. A new pairing never uploads another device’s queue.

Verify real database rows with source `galaxy_watch`, metric-specific `measurement_times` and `watch_sample_id`. Normal heart-rate samples appear about once per sensor event, rather than once per minute. The phone retains thirty recent samples **per metric** in memory; the database retains all accepted rows. Supabase Realtime updates open connected apps; closed-app alerts use the existing registered caregiver push queue.

## Live movement tracking

Version 1.4.5 restores simultaneous satellite GPS (1 s), fused and network (2 s) subscriptions. Continuous requests remain active and selected fixes retain their real source. Fresh current-location probes and long-silence recovery remain, without repeatedly interrupting normal acquisition every 30 seconds. The temporary Live walk client was removed. Actual sensor timing, network and database delivery may be slower than requested intervals. Offline GPS remains a latest-position snapshot rather than a lossless route archive.

The Stress level card displays an experimental, non-medical-grade 0–100 HRV index after collecting a personal reference. It retains raw HRV in milliseconds and does not claim a validated stress measurement or Samsung stress score. See the care setup guide for its formula and calibration requirements.

## Location diagnostics

Enable precise Location on the watch and Location on the paired phone for hybrid estimates. Satellite GPS needs a clear sky view. The watch displays the selected source, accuracy, measured time and satellite diagnostics. A fused position can be derived from the paired phone; if that phone stays behind, it is not proof of the wearer’s position. The current safe-zone evaluator accepts fresh GPS, fused and network estimates with reported uncertainty and jump filtering. Direct watch Wi-Fi, supported LTE or paired-phone networking supplies internet for uploads.

## Checks

- `npm run typecheck`
- `npx jest __tests__/CASE-119.test.tsx __tests__/CASE-120.test.tsx --runInBand`
- `node test-support/galaxy-watch-migration.mjs` (optional isolated PGlite runtime under `tmp/watch-db-check`)
- `node test-support/live-map-runtime.mjs`
- Android assemble, unit tests and lint above
- Physical watch: permissions, fresh location, real temperature/IBI events, offline queue/retry, screen-off monitoring and spot SpO₂

## References

- [Samsung sensor specifications](https://developer.samsung.com/health/sensor/guide/data-specifications.html)
- [Samsung permissions](https://developer.samsung.com/health/sensor/guide/permission-request.html)
- [Samsung sensor developer mode](https://developer.samsung.com/health/sensor/guide/developer-mode.html)
- [Wear OS location](https://developer.android.com/training/wearables/apps/location-detection)

## Uploads and map updates

Watch v1.4.5 keeps validated Wi-Fi requested while monitoring and routes uploads directly through that network. System networking remains available when watch Wi-Fi is unavailable. The sharing card shows the connection and last successful upload separately from the location timestamp. Receiving an estimate and delivering it to the phone are independent prerequisites.

Phone v1.3.4 chooses the newest saved estimate from both route and snapshot streams, with a three-second incremental route reconciliation while the map is active. GPS, fused and network estimates retain their source labels. A phone-assisted estimate can represent the paired phone even when the wearer leaves that phone behind.


## Hybrid restoration in v1.4.5

Watch v1.4.5 uses the Samsung Sensor SDK and Google Play services location client. The temporary Health Services ExerciseClient and Live walk UI were removed after its session was explicitly stopped. Normal Start monitoring controls the restored hybrid feed.

## Heart-rate recovery in v1.4.6

Watch v1.4.6 checks sensor health every two seconds independently of network uploads. A silent Samsung heart-rate subscription or registered Android fallback is retried after 30 seconds without delivered events. Invalid-contact Samsung callbacks keep the subscription alive while the app waits for wrist contact. Blood-oxygen spot measurements continue to pause heart-rate collection until the attempt ends.

Replayed Samsung batches cannot disable a fresh fallback stream. Fresh samples can also replace an incorrectly future-dated display cache after a clock correction. The screen labels old values as **Last saved HR**, shows sensor status below the BPM, and only labels a reading live when it belongs to the current monitoring session and is no more than 15 seconds old. Recovery never generates readings or changes original measurement timestamps. Actual delivery still depends on the watch sensors and permissions.

After an update, open ElderCareAI on the watch and start monitoring again. Wear it securely and verify that the displayed measurement age resets as real samples arrive. The numerical BPM may remain unchanged between valid measurements. Then check with the display off and after a spot SpO₂ measurement. No phone APK or database migration is required for this fix.

Phone v1.3.4 and later and the deployed ingest function accept GPS, fused and network estimates with original source labels. The phone compares both route and snapshot streams and reconciles the route every three seconds while active. The saved safe-zone center is preserved; current crossing alerts use repeated location estimates and clearly disclose phone assistance and uncertainty.
