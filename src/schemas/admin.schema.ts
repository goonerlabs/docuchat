import { z } from "zod";
import { idParam } from "./common.schema.js";

const roleName = z.string().trim().toLowerCase().min(1).max(50);

export const assignRoleSchema = z.object({
  params: z.object({ userId: idParam }),
  body: z.object({ roleName }),
});

export const revokeRoleSchema = z.object({
  params: z.object({ userId: idParam, roleName }),
});
