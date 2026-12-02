import type { Request, Response } from "express";
import { pageMeta, sendData } from "../lib/http-response.js";
import * as documentService from "../services/document.service.js";

// requirePermission ran before each handler, so req.permissions is there.
const actor = (req: Request) => ({ id: req.user!.id, permissions: req.permissions ?? new Set<string>() });

export async function create(req: Request, res: Response) {
  const result = await documentService.createDocument({ userId: req.user!.id, ...req.body });
  // 202 Accepted, not 201 Created: the document exists, but it is not READY. The client polls the status.
  res.location(`/api/v1/documents/${result.document.id}/processing-status`);
  sendData(res, result, 202);
}

export async function list(req: Request, res: Response) {
  const q = req.query as unknown as Parameters<typeof documentService.listDocuments>[1];
  const { items, total } = await documentService.listDocuments(actor(req), q);
  sendData(res, items, 200, pageMeta(q.page, q.limit, total));
}

export async function get(req: Request, res: Response) {
  sendData(res, await documentService.getDocument(req.params.id as string, actor(req)));
}

export async function processingStatus(req: Request, res: Response) {
  sendData(res, await documentService.getProcessingStatus(req.params.id as string, actor(req)));
}

export async function update(req: Request, res: Response) {
  sendData(res, await documentService.updateDocument(req.params.id as string, actor(req), req.body));
}

export async function remove(req: Request, res: Response) {
  await documentService.deleteDocument(req.params.id as string, actor(req));
  sendData(res, { id: req.params.id, deleted: true });
}

export async function restore(req: Request, res: Response) {
  sendData(res, await documentService.restoreDocument(req.params.id as string, actor(req)));
}
