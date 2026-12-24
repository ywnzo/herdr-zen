import { agents, terminals } from "herdr";
import { visibleSessions } from "./model.js";

export function sessionsNow() {
  return visibleSessions(agents(), terminals());
}
