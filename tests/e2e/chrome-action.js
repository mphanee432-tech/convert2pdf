// Native toolbar popups are CDP targets outside Playwright's normal page list.
export async function attachPopup(session, targetId) {
  const { sessionId } = await session.send("Target.attachToTarget", {
    targetId,
    flatten: false,
  });
  let nextId = 0;
  let detached = false;
  let crashReason = null;
  const pendingRejectors = new Set();

  const cleanupLifecycle = () => {
    session.off("Target.detachedFromTarget", onDetached);
    session.off("Target.targetCrashed", onCrashed);
  };

  const lifecycleError = (method) =>
    crashReason
      ? new Error(`${method} failed: popup-crashed (${crashReason})`)
      : new Error(`${method} failed: popup-detached`);

  const onCrashed = (event) => {
    if (event.targetId !== targetId) return;
    crashReason = event.status || "crashed";
    detached = true;
    cleanupLifecycle();
    for (const reject of pendingRejectors) reject(lifecycleError("CDP"));
    pendingRejectors.clear();
  };

  const onDetached = (event) => {
    if (event.sessionId !== sessionId) return;
    detached = true;
    cleanupLifecycle();
    for (const reject of pendingRejectors) reject(lifecycleError("CDP"));
    pendingRejectors.clear();
  };

  session.on("Target.targetCrashed", onCrashed);
  session.on("Target.detachedFromTarget", onDetached);

  return async (method, params = {}) => {
    if (detached) throw lifecycleError(method);
    const id = ++nextId;
    let handle;
    let timer;
    let rejectPending;
    const response = new Promise((resolve, reject) => {
      rejectPending = reject;
      pendingRejectors.add(reject);
      handle = (event) => {
        if (event.sessionId !== sessionId) return;
        const message = JSON.parse(event.message);
        if (message.id !== id) return;
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      };
      session.on("Target.receivedMessageFromTarget", handle);
      timer = setTimeout(
        () => reject(new Error(method + " timed out")),
        10_000,
      );
    });
    try {
      const [, result] = await Promise.all([
        session
          .send("Target.sendMessageToTarget", {
            sessionId,
            message: JSON.stringify({ id, method, params }),
          })
          .catch((error) => {
            if (detached || /No session with given id/u.test(error.message)) {
              detached = true;
              cleanupLifecycle();
              throw lifecycleError(method);
            }
            throw error;
          }),
        response,
      ]);
      return result;
    } finally {
      clearTimeout(timer);
      pendingRejectors.delete(rejectPending);
      session.off("Target.receivedMessageFromTarget", handle);
    }
  };
}
