import { describe, expect, it } from "vitest";
import { splitSql } from "../src/container";

describe("splitSql", () => {
  it("splits statements and drops comments", () => {
    const sql = `-- header; with a semicolon
CREATE TABLE a (id TEXT); /* block; comment */
CREATE INDEX a_id ON a (id);
`;
    expect(splitSql(sql)).toEqual(["CREATE TABLE a (id TEXT)", "CREATE INDEX a_id ON a (id)"]);
  });

  it("keeps semicolons and comment markers inside quotes", () => {
    const sql = `INSERT INTO a VALUES ('x;y -- z', 'it''s');UPDATE "we;ird" SET v = 1`;
    expect(splitSql(sql)).toEqual([
      "INSERT INTO a VALUES ('x;y -- z', 'it''s')",
      'UPDATE "we;ird" SET v = 1',
    ]);
  });
});
