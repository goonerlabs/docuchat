// "authenticate" puts the user on the request; "requirePermission" puts the permissions.
declare global {
  namespace Express {
    interface Request {
      user?: { id: string; tier: string };
      permissions?: Set<string>;
      /** The raw bytes of a webhook body (for the signature check). */
      rawBody?: Buffer;
    }
  }
}

export {};
