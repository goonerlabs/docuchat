import type { Request, Response } from "express";
import { pageMeta, sendData } from "../lib/http-response.js";
import * as conversationService from "../services/conversation.service.js";

type Page = { page: number; limit: number };

export async function list(req: Request, res: Response) {
  const { page, limit } = req.query as unknown as Page;
  const { items, total } = await conversationService.listConversations(req.user!.id, page, limit);
  sendData(res, items, 200, pageMeta(page, limit, total));
}

export async function create(req: Request, res: Response) {
  sendData(res, await conversationService.createConversation(req.user!.id, req.body), 201);
}

export async function listMessages(req: Request, res: Response) {
  const { page, limit } = req.query as unknown as Page;
  const { items, total } = await conversationService.listMessages(req.params.id as string, req.user!.id, page, limit);
  sendData(res, items, 200, pageMeta(page, limit, total));
}

export async function sendMessage(req: Request, res: Response) {
  const result = await conversationService.sendMessage({
    conversationId: req.params.id as string,
    userId: req.user!.id,
    ...req.body,
  });
  sendData(res, result, 201);
}
