function delay(ms, signal) {
  return new Promise((resolve) => {
    if (!Number.isFinite(ms) || ms <= 0) {
      resolve();
      return;
    }

    const timer = setTimeout(resolve, ms);
    timer.unref?.();

    if (signal) {
      const stop = () => {
        clearTimeout(timer);
        resolve();
      };
      if (signal.aborted) stop();
      else signal.addEventListener("abort", stop, { once: true });
    }
  });
}

export function parseSSEBlock(block) {
  if (typeof block !== "string" || block.length === 0) return null;

  const data = [];
  let event = null;
  let id = null;
  let retry = null;

  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(":")) continue;

    const colon = rawLine.indexOf(":");
    const field = colon >= 0 ? rawLine.slice(0, colon) : rawLine;
    let value = colon >= 0 ? rawLine.slice(colon + 1) : "";
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "data") data.push(value);
    else if (field === "event") event = value;
    else if (field === "id") id = value;
    else if (field === "retry") {
      const parsed = Number(value);
      if (Number.isFinite(parsed) && parsed >= 0) retry = parsed;
    }
  }

  if (data.length === 0) return null;
  return {
    event,
    id,
    retry,
    data: data.join("\n"),
  };
}

export async function consumeSSE(response, {
  onEvent,
  onMalformed,
  signal,
} = {}) {
  if (!response?.body) throw new Error("event stream has no body");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processBlock = async (block) => {
    const parsed = parseSSEBlock(block);
    if (!parsed) return;

    try {
      const payload = JSON.parse(parsed.data);
      await onEvent?.(payload, parsed);
    } catch (error) {
      await onMalformed?.(error, parsed);
    }
  };

  try {
    while (!signal?.aborted) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      while (true) {
        const match = buffer.match(/\r?\n\r?\n/);
        if (!match || match.index == null) break;

        const block = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        await processBlock(block);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) await processBlock(buffer);
  } finally {
    if (signal?.aborted) {
      try { await reader.cancel(); } catch {}
    }
    try { reader.releaseLock(); } catch {}
  }
}

export class ReconnectingEventStream {
  constructor({
    connect,
    onEvent,
    onStatus,
    onMalformed,
    retryMs = 2_000,
    logger = console,
  } = {}) {
    if (typeof connect !== "function") {
      throw new Error("ReconnectingEventStream requires connect()");
    }

    this.connect = connect;
    this.onEvent = onEvent;
    this.onStatus = onStatus;
    this.onMalformed = onMalformed;
    this.retryMs = retryMs;
    this.logger = logger;

    this.running = false;
    this.abortController = null;
    this.loopPromise = null;
    this.connected = false;
    this.lastConnectedAt = 0;
    this.lastDisconnectedAt = 0;
    this.lastEventAt = 0;
    this.lastError = null;
    this.reconnectCount = 0;
  }

  snapshot() {
    return {
      running: this.running,
      connected: this.connected,
      lastConnectedAt: this.lastConnectedAt || null,
      lastDisconnectedAt: this.lastDisconnectedAt || null,
      lastEventAt: this.lastEventAt || null,
      lastError: this.lastError,
      reconnectCount: this.reconnectCount,
    };
  }

  #emitStatus(state, extra = {}) {
    this.onStatus?.({
      state,
      ...this.snapshot(),
      ...extra,
    });
  }

  start() {
    if (this.running) return this.loopPromise;
    this.running = true;
    this.loopPromise = this.#loop();
    return this.loopPromise;
  }

  stop() {
    this.running = false;
    this.abortController?.abort();
    this.abortController = null;
  }

  async #loop() {
    while (this.running) {
      const controller = new AbortController();
      this.abortController = controller;
      this.#emitStatus("connecting");

      try {
        const response = await this.connect(controller.signal);
        if (!this.running) break;

        this.connected = true;
        this.lastConnectedAt = Date.now();
        this.lastError = null;
        this.#emitStatus("connected");

        await consumeSSE(response, {
          signal: controller.signal,
          onEvent: async (event, frame) => {
            this.lastEventAt = Date.now();
            await this.onEvent?.(event, frame);
          },
          onMalformed: this.onMalformed,
        });

        if (this.running) {
          throw new Error("event stream ended");
        }
      } catch (error) {
        if (!this.running && controller.signal.aborted) break;

        this.connected = false;
        this.lastDisconnectedAt = Date.now();
        this.lastError = String(error?.message || error);
        this.#emitStatus("disconnected", { error: this.lastError });
      } finally {
        this.connected = false;
        if (this.abortController === controller) this.abortController = null;
      }

      if (this.running) {
        this.reconnectCount += 1;
        await delay(this.retryMs, controller.signal);
      }
    }

    this.connected = false;
    this.#emitStatus("stopped");
  }
}
