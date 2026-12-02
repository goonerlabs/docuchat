import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";

export const webhookEventRepository = {
  async findById(id: string) {
    return prisma.webhookEvent.findUnique({ where: { id } });
  },

  // Record the receipt. A second delivery of the same event changes nothing.
  // createMany + skipDuplicates = INSERT ... ON CONFLICT DO NOTHING: ONE atomic statement.
  // (upsert = a read, then an insert: two deliveries at the same moment can BOTH read "no row",
  // and the second insert fails on the primary key. The race test found this.)
  async recordReceipt(data: { id: string; provider: string; eventType: string; payload: Prisma.InputJsonValue }) {
    return prisma.webhookEvent.createMany({ data: [data], skipDuplicates: true });
  },

  async markProcessed(id: string) {
    return prisma.webhookEvent.update({ where: { id }, data: { processedAt: new Date(), lastError: null } });
  },

  async recordFailure(id: string, error: string) {
    return prisma.webhookEvent.update({ where: { id }, data: { attempts: { increment: 1 }, lastError: error } });
  },
};
