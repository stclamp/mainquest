import { listUsers } from "@mainquest/db";
import { adminOnly } from "../../orpc.js";

export const adminRouter = {
  listUsers: adminOnly.admin.listUsers.handler(({ context }) => ({
    users: listUsers(context.db).map((row) => ({
      ...row,
      role: row.role === "admin" ? ("admin" as const) : ("member" as const),
    })),
  })),
};
