package com.eldercareai.watch

import org.junit.Assert.*
import org.junit.Test

class HeartStreamPolicyTest {
    @Test fun aReplayedBatchCannotTakeOverFromTheLiveFallback() {
        assertFalse(HeartStreamPolicy.isFresh(50_000, 100_000))
        assertFalse(HeartStreamPolicy.isFresh(101_000, 100_000))
        assertFalse(HeartStreamPolicy.isFresh(0, 100_000))
        assertTrue(HeartStreamPolicy.isFresh(99_000, 100_000))
        assertTrue(HeartStreamPolicy.isFresh(85_000, 100_000))
        assertFalse(HeartStreamPolicy.isFresh(84_999, 100_000))
    }
    @Test fun aSilentRegistrationIsRetriedAfterItsAcquisitionGracePeriod() {
        assertFalse(HeartStreamPolicy.recoveryNeeded(39_999, 10_000, 0))
        assertTrue(HeartStreamPolicy.recoveryNeeded(40_000, 10_000, 0))
        // Re-registering gives the replacement listener time to acquire contact.
        assertFalse(HeartStreamPolicy.recoveryNeeded(40_000, 40_000, 0))
    }
    @Test fun deliveredEventsKeepAWorkingSubscriptionAlive() {
        assertFalse(HeartStreamPolicy.recoveryNeeded(100_000, 10_000, 99_000))
        assertTrue(HeartStreamPolicy.recoveryNeeded(130_000, 10_000, 100_000))
    }
    @Test fun restartingDoesNotLabelThePreviousSessionReadingAsLive() {
        assertFalse(HeartStreamPolicy.isLive(99_000, 100_000, 100_000))
        assertTrue(HeartStreamPolicy.isLive(101_000, 102_000, 100_000))
        assertFalse(HeartStreamPolicy.isLive(101_000, 120_000, 100_000))
    }
    @Test fun aClockCorrectionCannotFreezeTheDisplayBehindAFutureCachedTime() {
        assertTrue(HeartStreamPolicy.shouldUpdateDisplay(200_000, 99_000, 100_000))
        assertFalse(HeartStreamPolicy.shouldUpdateDisplay(200_000, 50_000, 100_000))
        assertFalse(HeartStreamPolicy.shouldUpdateDisplay(99_000, 98_000, 100_000))
        // Every newer measurement updates even when the numerical BPM is unchanged.
        assertTrue(HeartStreamPolicy.shouldUpdateDisplay(99_000, 100_000, 100_000))
    }
}
