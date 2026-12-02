import type { Request, Response } from "express";
import { sendData } from "../lib/http-response.js";
import * as rbacService from "../services/rbac.service.js";

export async function listRoles(_req: Request, res: Response) {
  sendData(res, await rbacService.listRoles());
}

export async function assignRole(req: Request, res: Response) {
  const result = await rbacService.assignRole({
    userId: req.params.userId as string,
    roleName: req.body.roleName,
    assignedBy: req.user!.id,
  });
  sendData(res, result);
}

export async function revokeRole(req: Request, res: Response) {
  const result = await rbacService.revokeRole({
    userId: req.params.userId as string,
    roleName: req.params.roleName as string,
    revokedBy: req.user!.id,
  });
  sendData(res, result);
}
