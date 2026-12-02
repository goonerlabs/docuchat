import type { Request, Response } from "express";
import { sendData } from "../lib/http-response.js";
import * as userService from "../services/user.service.js";

export async function me(req: Request, res: Response) {
  // "authenticate" ran before this handler, so req.user is there.
  sendData(res, await userService.getProfile(req.user!.id));
}

export async function listUsers(_req: Request, res: Response) {
  sendData(res, await userService.listUsers());
}
