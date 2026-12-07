import { prisma } from "../lib/prisma.js";

export const healthRepository = {
  // The cheapest real query: it needs a free pool connection and a database that answers.
  async ping() {
    await prisma.$queryRaw`SELECT 1`;
  },
};
