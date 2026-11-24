// FIXTURE (deliberate violation): infrastructure importing a module.
import "../../modules/alpha/index";
export const bad = 1;
