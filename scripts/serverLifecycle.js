/**
 * Attach standardized SIGINT/SIGTERM/SIGBREAK/IPC graceful shutdown handlers
 * across backend, frontend, and simulator Node HTTP servers.
 */
function attachGracefulShutdown(startServer, { label = 'Service', onBeforeExit = null } = {}) {
  let activeServer = null;
  let closing = false;

  const finishCleanup = () => {
    if (typeof onBeforeExit === 'function') {
      try {
        onBeforeExit();
      } catch (_err) {
        return;
      }
    }
  };

  const gracefulClose = () => {
    if (closing) return;
    closing = true;
    finishCleanup();

    if (!activeServer) {
      process.exit(0);
      return;
    }

    try {
      if (typeof activeServer.closeAllConnections === 'function') {
        activeServer.closeAllConnections();
      }
    } catch (_err) {
      // Ignore connection teardown errors during exit
    }

    activeServer.close(() => {
      finishCleanup();
      process.exit(0);
    });

    setTimeout(() => {
      finishCleanup();
      process.exit(0);
    }, 1000).unref();
  };

  process.on('SIGINT', gracefulClose);
  process.on('SIGTERM', gracefulClose);
  process.on('SIGBREAK', gracefulClose);
  process.on('message', (msg) => {
    if (msg === 'shutdown') gracefulClose();
  });

  startServer()
    .then((server) => {
      activeServer = server;
      if (closing) gracefulClose();
    })
    .catch((err) => {
      console.error(`[${label} Fatal]`, err);
      process.exit(1);
    });
}

module.exports = { attachGracefulShutdown };
