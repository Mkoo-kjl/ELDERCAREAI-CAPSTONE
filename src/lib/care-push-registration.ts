type Unsubscribe = () => void;
type RegistrationPort = {
  refresh: () => Promise<unknown>;
  onResume: (refresh: () => void) => Unsubscribe;
  onTokenChange: (refresh: () => void) => Unsubscribe;
};

/** Keep an opted-in phone registered across resumes and FCM token rotations. */
export function observeCarePushRegistration(port: RegistrationPort): Unsubscribe {
  let stopped = false, running = false, pending = false;
  const refresh = () => {
    if (stopped) return;
    pending = true;
    if (running) return;
    running = true;
    void (async () => {
      try {
        while (!stopped && pending) {
          pending = false;
          try { await port.refresh(); } catch { /* Retry on resume or token change. */ }
        }
      } finally { running = false; }
    })();
  };
  const stopResume = port.onResume(refresh);
  const stopToken = port.onTokenChange(refresh);
  refresh();
  return () => { stopped = true; pending = false; stopResume(); stopToken(); };
}
