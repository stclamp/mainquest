import { describe, expect, it } from "vitest";
import { createDb, inTransaction, openSqlite } from "./client.js";

describe("inTransaction", () => {
  it("keeps nothing of what ran before a failure", () => {
    const db = createDb(openSqlite(":memory:"));
    db.$client.exec("create table t (v integer)");
    expect(() =>
      inTransaction(db, () => {
        db.$client.exec("insert into t values (1)");
        throw new Error("the second write failed");
      }),
    ).toThrow("the second write failed");
    expect(db.$client.prepare("select count(*) as n from t").get()).toEqual({ n: 0 });
  });

  it("keeps everything when nothing fails", () => {
    const db = createDb(openSqlite(":memory:"));
    db.$client.exec("create table t (v integer)");
    expect(
      inTransaction(db, () => {
        db.$client.exec("insert into t values (1)");
        return "done";
      }),
    ).toBe("done");
    expect(db.$client.prepare("select count(*) as n from t").get()).toEqual({ n: 1 });
  });
});
