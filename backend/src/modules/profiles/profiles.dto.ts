import { z } from "zod";
import { MAX_PROFILE_DESCRIPTION } from "../../infra/freelancer/profilesApi.js";

export const profileIdParam = z.object({ profileId: z.coerce.number().int().positive() });

/** `null` or blank text puts the Freelancer description back. */
export const descriptionBody = z.object({ description: z.string().max(MAX_PROFILE_DESCRIPTION * 2).nullable() });

export const aiMatchBody = z.object({ enabled: z.boolean() });
