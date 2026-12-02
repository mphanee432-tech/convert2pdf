// Native toolbar popups are CDP targets outside Playwright's normal page list.
export async function attachPopup(session, targetId) {
  const { sessionId } = await session.send("Target.attachToTarget", {
    targetId,
    flatten: false,
  });
  let nextId = 0;
  return async (method, params = {}) => {
    const id = ++nextId;
    let handle;
    let timer;
    const response = new Promise((resolve, reject) => {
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
        session.send("Target.sendMessageToTarget", {
          sessionId,
          message: JSON.stringify({ id, method, params }),
        }),
        response,
      ]);
      return result;
    } finally {
      clearTimeout(timer);
      session.off("Target.receivedMessageFromTarget", handle);
    }
  };
}
