// FIXTURE (allowed): a repository may join another module's tables, so importing its *.schema.ts is not a violation.
import "../alpha/alpha.schema";
export const betaJoins = 1;
