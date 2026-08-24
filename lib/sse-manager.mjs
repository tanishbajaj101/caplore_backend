/**
 * In-memory Server-Sent Events (SSE) connection manager.
 * Tracks active HTTP streaming response objects per user ID.
 */

// Map<userId (number), Set<express.Response>>
const userClients = new Map();

/**
 * Register an active SSE response client for a user.
 * @param {number} userId
 * @param {import('express').Response} response
 */
export function addSseClient(userId, response) {
  const numId = Number(userId);
  if (!userClients.has(numId)) {
    userClients.set(numId, new Set());
  }
  userClients.get(numId).add(response);
}

/**
 * Unregister an SSE client for a user when connection closes.
 * @param {number} userId
 * @param {import('express').Response} response
 */
export function removeSseClient(userId, response) {
  const numId = Number(userId);
  const clients = userClients.get(numId);
  if (clients) {
    clients.delete(response);
    if (clients.size === 0) {
      userClients.delete(numId);
    }
  }
}

/**
 * Check if a user is currently connected to SSE.
 * @param {number} userId
 * @returns {boolean}
 */
export function isUserConnected(userId) {
  const numId = Number(userId);
  const clients = userClients.get(numId);
  return Boolean(clients && clients.size > 0);
}

/**
 * Send an event to all open connections for a given user.
 * @param {number} userId
 * @param {string} eventName
 * @param {object} payload
 */
export function sendToUser(userId, eventName, payload) {
  const numId = Number(userId);
  const clients = userClients.get(numId);
  if (!clients || clients.size === 0) {
    return false;
  }

  const message = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients) {
    try {
      client.write(message);
      if (typeof client.flush === "function") {
        client.flush();
      }
    } catch (err) {
      console.warn(`Failed writing to SSE client for user ${numId}`, err);
    }
  }
  return true;
}

// Global 25s keepalive ping interval to prevent connection timeout by proxies/gateways
setInterval(() => {
  for (const [, clients] of userClients.entries()) {
    for (const client of clients) {
      try {
        client.write(": keepalive\n\n");
      } catch {
        // Ignored; cleanup happens on req close
      }
    }
  }
}, 25000);
