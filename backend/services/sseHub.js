const { canAccessBox, canAccessAlarm } = require('./scopeService');

const clients = new Set();

function addClient(res, user) {
  const client = { res, user };
  clients.add(client);

  const keepAlive = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
    } catch (_) {
      clearInterval(keepAlive);
      clients.delete(client);
    }
  }, 25000);

  const cleanup = () => {
    clearInterval(keepAlive);
    clients.delete(client);
  };

  res.on('close', cleanup);
  res.on('error', cleanup);
  return client;
}

function sendSseEvent(res, eventName, data) {
  try {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch (_) {
    // Client disconnected
  }
}

function broadcastBoxEvent(eventName, box, payload, activeShipment = null) {
  for (const client of Array.from(clients)) {
    if (canAccessBox(client.user, box, activeShipment)) {
      sendSseEvent(client.res, eventName, payload);
    }
  }
}

function broadcastAlarmEvent(eventName, alarm, payload) {
  for (const client of Array.from(clients)) {
    if (canAccessAlarm(client.user, alarm)) {
      sendSseEvent(client.res, eventName, payload);
    }
  }
}

function pushNotificationToUser(userId, notification) {
  for (const client of Array.from(clients)) {
    if (client.user && client.user.id === userId) {
      sendSseEvent(client.res, 'notification_created', notification);
    }
  }
}

function broadcastOrderUpdate(scopeMatcher, payload) {
  for (const client of Array.from(clients)) {
    if (scopeMatcher(client.user)) {
      sendSseEvent(client.res, 'order_updated', payload);
    }
  }
}

/**
 * Sync or terminate open SSE streams when an admin updates a user's approval status or entity scope.
 */
function syncUserStream(userId, updatedUser) {
  for (const client of Array.from(clients)) {
    if (client.user && client.user.id === userId) {
      if (!updatedUser || updatedUser.status !== 'approved') {
        try {
          client.res.end();
        } catch (_err) {
          // Stream already closed by client
        }
        clients.delete(client);
      } else {
        client.user = updatedUser;
      }
    }
  }
}

function closeAllClients() {
  for (const client of Array.from(clients)) {
    try {
      client.res.end();
    } catch (_err) {
      // Stream already closed during shutdown
    }
    clients.delete(client);
  }
}

module.exports = {
  addClient,
  sendSseEvent,
  broadcastBoxEvent,
  broadcastAlarmEvent,
  pushNotificationToUser,
  broadcastOrderUpdate,
  syncUserStream,
  closeAllClients
};
