// FIXTURE (deliberate violation): a repository importing another module's code. Joining its *.schema.ts is allowed, but
// its repository (or any other code) is not: behaviour is reached through index.ts only.
import "../alpha/alpha.repository";
import "../alpha/alpha.schema";
export const betaRepository = 1;
