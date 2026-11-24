// FIXTURE (deliberate violation): shared code importing a module.
import "../modules/alpha/index";
export const leaky = 1;
