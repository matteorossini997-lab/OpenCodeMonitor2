export function isArchivedSession(session) {
  return Boolean(session?.time?.archived);
}

export function sessionIdFromEvent(event) {
  if (!event || typeof event !== "object") return null;
  const data =
    event.data && typeof event.data === "object"
      ? event.data
      : event.properties && typeof event.properties === "object"
        ? event.properties
        : {};

  return (
    data.sessionID ||
    data.sessionId ||
    data.session?.id ||
    data.info?.id ||
    data.id ||
    null
  );
}

export class SessionStore {
  constructor() {
    this.sessions = new Map();
    this.active = new Map();
    this.lastSnapshotAt = 0;
    this.lastEventAt = 0;
    this.lastSnapshotStats = null;
  }

  reconcile(rawSessions, rawActive) {
    const incoming = new Map();
    let archivedFiltered = 0;
    let invalidFiltered = 0;

    for (const session of Array.isArray(rawSessions) ? rawSessions : []) {
      if (!session || typeof session !== "object" || !session.id) {
        invalidFiltered++;
        continue;
      }
      if (isArchivedSession(session)) {
        archivedFiltered++;
        continue;
      }
      incoming.set(session.id, { ...session });
    }

    const previousIds = new Set(this.sessions.keys());
    const removed = [];

    for (const id of previousIds) {
      if (!incoming.has(id)) removed.push(id);
    }

    this.sessions.clear();
    for (const [id, session] of incoming) {
      this.sessions.set(id, session);
    }

    this.active.clear();
    const activeEntries =
      rawActive && typeof rawActive === "object" && !Array.isArray(rawActive)
        ? Object.entries(rawActive)
        : [];

    for (const [id, state] of activeEntries) {
      // Never keep an active ghost that is absent from the authoritative
      // session snapshot.
      if (this.sessions.has(id)) this.active.set(id, state);
    }

    const now = Date.now();
    this.lastSnapshotAt = now;
    this.lastSnapshotStats = {
      totalReceived: Array.isArray(rawSessions) ? rawSessions.length : 0,
      kept: this.sessions.size,
      active: this.active.size,
      removedCount: removed.length,
      archivedFiltered,
      invalidFiltered,
    };

    return {
      ...this.lastSnapshotStats,
      removed,
    };
  }

  upsert(session) {
    if (!session || typeof session !== "object" || !session.id) return false;

    if (isArchivedSession(session)) {
      return this.remove(session.id);
    }

    const existing = this.sessions.get(session.id) || {};
    this.sessions.set(session.id, { ...existing, ...session });
    this.lastEventAt = Date.now();
    return true;
  }

  rename(id, title) {
    const session = this.sessions.get(id);
    if (!session) return false;
    session.title = title;
    this.lastEventAt = Date.now();
    return true;
  }

  remove(id) {
    if (!id) return false;
    const existed = this.sessions.delete(id);
    this.active.delete(id);
    this.lastEventAt = Date.now();
    return existed;
  }

  setActive(id, state = { type: "working" }) {
    if (!id || !this.sessions.has(id)) return false;
    this.active.set(id, state);
    this.lastEventAt = Date.now();
    return true;
  }

  clearActive(id) {
    const existed = this.active.delete(id);
    this.lastEventAt = Date.now();
    return existed;
  }

  debugState() {
    let roots = 0;
    let children = 0;

    for (const session of this.sessions.values()) {
      if (session.parentID || session.parentId) children++;
      else roots++;
    }

    return {
      cached: this.sessions.size,
      roots,
      children,
      active: this.active.size,
      lastSnapshotAt: this.lastSnapshotAt || null,
      lastEventAt: this.lastEventAt || null,
      lastSnapshotStats: this.lastSnapshotStats,
    };
  }
}
