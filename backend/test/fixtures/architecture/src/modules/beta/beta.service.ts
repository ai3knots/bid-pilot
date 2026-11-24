// FIXTURE (deliberate violation): reaching into another module's internals instead of its index.ts.
import "../alpha/alpha.repository";
export const betaService = 1;
