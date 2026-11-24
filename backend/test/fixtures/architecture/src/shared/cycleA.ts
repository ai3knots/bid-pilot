// FIXTURE (deliberate violation): circular dependency (with cycleB).
import "./cycleB";
export const a = 1;
