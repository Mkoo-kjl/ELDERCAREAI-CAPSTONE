package com.eldercareai.watch

/** Never treat replayed sensor batches or an old display value as a live stream. */
object HeartStreamPolicy {
    fun isFresh(measuredAt: Long, now: Long): Boolean = measuredAt > 0 && now - measuredAt in 0..15_000

    fun isLive(measuredAt: Long, now: Long, startedAt: Long): Boolean =
        measuredAt >= startedAt && isFresh(measuredAt, now)

    fun shouldUpdateDisplay(storedAt: Long, measuredAt: Long, now: Long): Boolean =
        measuredAt > storedAt || (storedAt > now && isFresh(measuredAt, now))

    // Call with elapsed-realtime values so changing the clock cannot postpone recovery.
    fun recoveryNeeded(now: Long, registeredAt: Long, lastReceivedAt: Long): Boolean =
        now - maxOf(registeredAt, lastReceivedAt) >= 30_000
}
