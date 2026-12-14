import { sessionIdFromEvent } from "./sessions.mjs";

export function eventData(event) {
  if (!event || typeof event !== "object") return {};
  if (event.data && typeof event.data === "object") return event.data;
  if (event.properties && typeof event.properties === "object") {
    return event.properties;
  }
  return {};
}

export function createSessionEventHandler({
  store,
  messageCache,
  onChanged,
  refreshDetails,
  makeAction,
} = {}) {
  if (!store) throw new Error("session event handler requires a store");

  const changed = () => onChanged?.();

  return async function handleSessionEvent(event) {
    if (!event || typeof event.type !== "string") return false;

    const type = event.type;
    const data = eventData(event);
    const sid = sessionIdFromEvent(event);

    if (type === "session.created" && data.session?.id) {
      store.upsert(data.session);
      changed();
      return true;
    }

    if (type === "session.deleted") {
      const deletedID = sessionIdFromEvent(event);
      if (deletedID) {
        store.remove(deletedID);
        messageCache?.delete?.(deletedID);
        changed();
      }
      return true;
    }

    if (type === "session.renamed" && sid) {
      store.rename(sid, data.title);
      changed();
      return true;
    }

    if (
      (type === "session.execution.started" ||
        type === "session.compaction.started") &&
      sid
    ) {
      store.setActive(sid, {
        type: type.includes("compaction") ? "compacting" : "working",
      });
      changed();
      return true;
    }

    if (
      (
        type === "session.execution.succeeded" ||
        type === "session.execution.failed" ||
        type === "session.execution.interrupted" ||
        type === "session.idle"
      ) &&
      sid
    ) {
      store.clearActive(sid);
      changed();
      void refreshDetails?.(sid);
      return true;
    }

    if (type === "session.status" && sid) {
      const status = data.status?.type || data.status || data.type;
      if (status && status !== "idle") {
        store.setActive(sid, { type: status });
      } else {
        store.clearActive(sid);
      }
      changed();
      return true;
    }

    if (type.startsWith("session.tool.") && sid) {
      const session = store.sessions.get(sid);
      if (session) {
        session._action = makeAction?.(event) || null;
        store.setActive(sid, { type: "working" });
        changed();

        if (
          type === "session.tool.success" ||
          type === "session.tool.failed"
        ) {
          void refreshDetails?.(sid);
        }
      }
      return true;
    }

    if (
      (
        type === "session.usage.updated" ||
        type === "session.model.selected" ||
        type === "session.agent.selected"
      ) &&
      sid
    ) {
      void refreshDetails?.(sid);
      return true;
    }

    if (type === "session.updated" && data.session?.id) {
      store.upsert(data.session);
      changed();
      return true;
    }

    return false;
  };
}
