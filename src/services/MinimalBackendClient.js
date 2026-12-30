/**
 * MinimalBackendClient - Thin WebSocket client for Python backend
 *
 * All hardware control and experiment logic is handled by Python experiments.
 *
 * A lost connection stays lost, because the backend ends the experiment of a window that is gone.
 * With the option keepAlive the client pings the backend, and connects again every second until it
 * succeeds. It emits 'connection_lost'; the backend's answer to a new connection is 'connected'.
 *
 * The error of a request that fails says in its `code` what became of it:
 *   NOT_SENT  it never left this page
 *   CLOSED    the connection closed before the answer: the backend may have done it
 *   TIMEOUT   no answer yet. One that comes after all is an event, whose handler gets `error.requestId`
 *             as its second argument
 *   another   the code of the backend's error, if that has one. Most have only words, in `message`
 *
 * Usage:
 *   const backend = new MinimalBackendClient();
 *   await backend.connect();
 *
 *   // Listen for what the experiment sends
 *   backend.on('serial_data', ({ velocity, deltaTheta }) => movePlayer(velocity, deltaTheta));
 *
 *   // Start an experiment. Opening its serial port may take longer than the default time limit
 *   await backend.request('experiment_register', {
 *     filename: 'hallway02_experiment.py',
 *     config: {}
 *   }, 30000);
 *
 *   // Cleanup
 *   backend.send('experiment_unregister');
 *   await backend.disconnect();
 */

const WS_OPEN = 1;  // WebSocket.OPEN
const KEEP_ALIVE_MS = 1000;  // between two pings, and before connecting again
const MAX_UNANSWERED_PINGS = 5;

const requestError = (message, { code, requestId }) => Object.assign(new Error(message), { code, requestId });

export class MinimalBackendClient {
  /**
   * @param {string | null} [url] - Without one, Electron says the port
   * @param {{ keepAlive?: boolean }} [options]
   */
  constructor(url = null, { keepAlive = false } = {}) {
    this.url = url; // Will be set dynamically if null
    this.asksForPort = !url;
    this.ended = false; // by disconnect()
    this.ws = null;
    this.connected = false;
    this.requestId = 0;

    // Map of requestId -> { resolve, reject, timeout }
    this.pendingRequests = new Map();

    // Map of event type -> array of handlers
    this.eventHandlers = new Map();

    // Request timeout
    this.requestTimeout = 5000; // ms

    // Logging
    this.debug = false; // Set to true for debug logs

    this.keepAlive = keepAlive;
    this.keepAliveTimer = null;  // for the next ping, or for connecting again
    this.unansweredPings = 0;
    this.on('pong', () => { this.unansweredPings = 0; });
  }

  // =========================================================================
  // CONNECTION MANAGEMENT
  // =========================================================================

  /**
   * Connect to the Python backend WebSocket server
   * @returns {Promise<void>}
   */
  async connect() {
    this.ended = false;
    // If URL not provided, get WebSocket port from Electron, each time: a backend that was started
    // again may have another port
    if (this.asksForPort) {
      try {
        const port = await window.electron.getWsPort();
        this.url = `ws://localhost:${port}`;
        this.log('Got WebSocket port from Electron:', port);
      } catch (error) {
        this.error('Failed to get WebSocket port from Electron, using default 8765');
        this.url = 'ws://localhost:8765';
      }
      if (this.ended) throw new Error('Disconnected');
    }

    return new Promise((resolve, reject) => {
      this.log('Connecting to Python backend at', this.url);

      try {
        this.ws = new WebSocket(this.url);

        this.ws.onopen = () => {
          this.log('WebSocket connected');
          this.connected = true;
          if (this.keepAlive) this.startPings();

          // Send initial connection message
          this.send('connect', {
            clientId: 'three-maze-renderer',
            version: '1.0.0'
          });

          resolve();
        };

        this.ws.onerror = (error) => {
          this.error('WebSocket error:', error);

          if (!this.connected) {
            reject(new Error('Failed to connect to Python backend'));
          }
        };

        this.ws.onmessage = (event) => {
          this.handleMessage(event.data);
        };

        this.ws.onclose = () => {
          this.log('WebSocket closed');
          this.connected = false;

          // Reject all pending requests
          for (const [id, request] of this.pendingRequests.entries()) {
            clearTimeout(request.timeout);
            request.reject(requestError('Connection closed', { code: 'CLOSED' }));
          }
          this.pendingRequests.clear();

          if (this.keepAlive) this.connectAgain();
        };

      } catch (error) {
        reject(error);
      }
    });
  }

  startPings() {
    this.unansweredPings = 0;
    this.keepAliveTimer = setInterval(() => {
      // The backend answers in order, so a ping would wait behind a request, which has its own time limit
      if (this.pendingRequests.size) return;
      if (this.unansweredPings++ < MAX_UNANSWERED_PINGS) this.send('ping');
      else this.ws.close();
    }, KEEP_ALIVE_MS);
  }

  connectAgain() {
    clearInterval(this.keepAliveTimer);
    this.keepAliveTimer = setTimeout(() => this.connect().catch(() => {}), KEEP_ALIVE_MS);
    this.emit('connection_lost');
  }

  /**
   * Disconnect from the Python backend
   * @returns {Promise<void>}
   */
  disconnect() {
    this.ended = true;
    this.keepAlive = false;
    clearTimeout(this.keepAliveTimer);

    return new Promise((resolve) => {
      if (!this.ws || !this.connected) {
        this.ws?.close();  // it may still be connecting
        resolve();
        return;
      }

      this.log('Disconnecting from Python backend');

      // Send disconnect message
      this.send('disconnect', {});

      // Close WebSocket
      this.ws.onclose = () => {
        this.connected = false;
        this.ws = null;
        resolve();
      };

      this.ws.close();
    });
  }

  // =========================================================================
  // MESSAGE HANDLING
  // =========================================================================

  /**
   * Handle incoming WebSocket message
   * @param {string} messageStr - Raw message string
   */
  handleMessage(messageStr) {
    try {
      const message = JSON.parse(messageStr);
      const { type, data, requestId } = message;

      this.log('Received:', type, requestId ? `(ID: ${requestId})` : '');

      // Handle response to a request
      if (requestId && this.pendingRequests.has(requestId)) {
        const request = this.pendingRequests.get(requestId);
        clearTimeout(request.timeout);
        this.pendingRequests.delete(requestId);

        // Check for errors
        if (type === 'error' || type.endsWith('_error')) {
          request.reject(requestError(data.error || data.message || 'Unknown error', { code: data.code }));
        } else {
          request.resolve(data);
        }
        return;
      }

      // Handle event (broadcast to all handlers)
      this.emit(type, data, requestId);

    } catch (error) {
      this.error('Error handling message:', error);
    }
  }

  /**
   * Send a message to the backend (fire-and-forget)
   * @param {string} type - Message type
   * @param {Object} data - Message payload
   */
  send(type, data = {}) {
    if (!this.connected || !this.ws) {
      throw new Error('Not connected to backend');
    }
    // `connected` turns false only in onclose. When the backend closes the socket (for example at
    // quit), the socket is CLOSING until then: a send would be lost anyway, and Chromium logs
    // "WebSocket is already in CLOSING or CLOSED state". Drop the message instead.
    if (this.ws.readyState !== WS_OPEN) {
      this.log('Dropped (socket closing):', type);
      return;
    }

    const message = {
      type,
      data,
      timestamp: Date.now()
    };

    this.ws.send(JSON.stringify(message));
    this.log('Sent:', type);
  }

  /**
   * Send a request and wait for response
   * @param {string} type - Message type
   * @param {Object} data - Message payload
   * @param {number} [timeoutMs] - Override the default request timeout
   * @returns {Promise<Object>} Response data
   */
  request(type, data = {}, timeoutMs = this.requestTimeout) {
    return new Promise((resolve, reject) => {
      if (!this.connected || !this.ws) {
        reject(requestError('Not connected to backend', { code: 'NOT_SENT' }));
        return;
      }
      if (this.ws.readyState !== WS_OPEN) {  // closing: see send()
        reject(requestError('Connection closed', { code: 'NOT_SENT' }));
        return;
      }

      const requestId = ++this.requestId;

      // Set up timeout
      const timeout = setTimeout(() => {
        if (this.pendingRequests.has(requestId)) {
          this.pendingRequests.delete(requestId);
          // The backend may still handle the request later
          reject(requestError(`Request timeout: ${type}`, { code: 'TIMEOUT', requestId }));
        }
      }, timeoutMs);

      // Store pending request
      this.pendingRequests.set(requestId, { resolve, reject, timeout });

      // Send request
      const message = {
        type,
        data,
        requestId,
        timestamp: Date.now()
      };

      this.ws.send(JSON.stringify(message));
      this.log('Request:', type, `(ID: ${requestId})`);
    });
  }

  /**
   * Register an event handler
   * @param {string} eventType - Event type to listen for
   * @param {Function} handler - Event handler function
   */
  on(eventType, handler) {
    if (!this.eventHandlers.has(eventType)) {
      this.eventHandlers.set(eventType, []);
    }
    this.eventHandlers.get(eventType).push(handler);
  }

  /**
   * Unregister an event handler
   * @param {string} eventType - Event type
   * @param {Function} handler - Handler to remove
   */
  off(eventType, handler) {
    if (!this.eventHandlers.has(eventType)) return;

    const handlers = this.eventHandlers.get(eventType);
    const index = handlers.indexOf(handler);
    if (index > -1) {
      handlers.splice(index, 1);
    }
  }

  /**
   * Emit an event to all registered handlers
   * @param {string} eventType - Event type
   * @param {Object} data - Event data
   * @param {number} [requestId] - Of the request that it answers, if that no longer waits
   */
  emit(eventType, data, requestId) {
    if (!this.eventHandlers.has(eventType)) return;

    const handlers = this.eventHandlers.get(eventType);
    for (const handler of handlers) {
      try {
        handler(data, requestId);
      } catch (error) {
        this.error('Error in event handler:', error);
      }
    }
  }

  // =========================================================================
  // LOGGING
  // =========================================================================

  log(...args) {
    if (this.debug) {
      console.log('[MinimalBackendClient]', ...args);
    }
  }

  error(...args) {
    console.error('[MinimalBackendClient]', ...args);
  }
}
