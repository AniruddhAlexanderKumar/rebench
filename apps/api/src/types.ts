import type { Role } from "@rebench/shared";

export interface AuthContext {
  userId: string;
  organisationId: string;
  email: string;
  name: string;
  role: Role;
  emailVerified: boolean;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      sessionId?: string;
    }
  }
}

export {};
